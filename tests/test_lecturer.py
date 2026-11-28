from __future__ import annotations

from fastapi.testclient import TestClient

from .conftest import (
    LECTURER_EMAIL,
    LECTURER_PASSWORD,
    add_user,
    login,
    register_student,
    session_token,
    start_session,
)


def _setup_open_session(client, seed, conn):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    created = start_session(client, seed["course_id"])
    student = TestClient(client.app)
    register_student(student)
    code = client.get(f"/api/lecturer/sessions/{created['id']}/challenge").json()["code"]
    attended = student.post(
        "/api/student/attend", json={"token": session_token(conn, created["id"]), "code": code}
    )
    assert attended.status_code == 200, attended.text
    return created, student


def test_sessions_list_has_counts(client, seed):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    created = start_session(client, seed["course_id"])
    listing = client.get("/api/lecturer/sessions", params={"course_id": seed["course_id"]})
    assert listing.status_code == 200
    sessions = listing.json()["sessions"]
    assert len(sessions) == 1
    item = sessions[0]
    assert item["id"] == created["id"]
    assert item["course_code"] == "BIO101"
    assert item["status"] == "open"
    assert item["checked_in_count"] == 0
    assert item["enrolled_count"] == 3


def test_live_payload(client, seed, conn):
    created, _student = _setup_open_session(client, seed, conn)
    live = client.get(f"/api/lecturer/sessions/{created['id']}/live")
    assert live.status_code == 200
    body = live.json()
    assert body["course_code"] == "BIO101"
    assert body["status"] == "open"
    assert body["rotate_seconds"] == 30
    assert body["enrolled_count"] == 3
    assert body["checked_in_count"] == 1
    assert body["rejected_count"] == 0
    assert body["head_count"] is None
    assert body["expires_at"].endswith("Z")
    assert body["attend_path"].startswith("/attend?t=")
    assert body["check_ins"][0]["name"] == "Ada Obi"
    assert body["check_ins"][0]["matric_no"] == "21/0123"


def test_close_with_head_count_and_report(client, seed, conn):
    created, _student = _setup_open_session(client, seed, conn)
    closed = client.post(
        f"/api/lecturer/sessions/{created['id']}/close", json={"head_count": 38}
    )
    assert closed.status_code == 200
    assert closed.json()["status"] == "closed"

    report = client.get(f"/api/lecturer/sessions/{created['id']}/report")
    assert report.status_code == 200
    body = report.json()
    assert body["head_count"] == 38
    assert body["checked_in_count"] == 1
    assert body["enrolled_count"] == 3
    assert body["attendance_pct"] == 33
    assert body["checked_in"][0]["name"] == "Ada Obi"
    assert body["checked_in"][0]["method"] == "self"

    live = client.get(f"/api/lecturer/sessions/{created['id']}/live")
    assert live.json()["head_count"] == 38
    assert live.json()["status"] == "closed"


def test_head_count_validation(client, seed):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    created = start_session(client, seed["course_id"])
    bad = client.post(f"/api/lecturer/sessions/{created['id']}/close", json={"head_count": 1001})
    assert bad.status_code == 422
    assert bad.json()["code"] == "INVALID_REQUEST"


def test_challenge_closed_session(client, seed):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    created = start_session(client, seed["course_id"])
    client.post(f"/api/lecturer/sessions/{created['id']}/close", json={})
    response = client.get(f"/api/lecturer/sessions/{created['id']}/challenge")
    assert response.status_code == 410
    assert response.json()["code"] == "SESSION_CLOSED"


def test_roster_flags_checked_in(client, seed, conn):
    created, _student = _setup_open_session(client, seed, conn)
    roster = client.get(f"/api/lecturer/sessions/{created['id']}/roster")
    assert roster.status_code == 200
    students = roster.json()["students"]
    assert len(students) == 3
    ada = next(item for item in students if item["matric_no"] == "21/0123")
    assert ada["checked_in"] is True
    assert ada["name"] == "Ada Obi"


def test_manual_mark(client, seed, conn):
    created, _student = _setup_open_session(client, seed, conn)

    other = TestClient(client.app)
    assert register_student(other, matric="21/0456").status_code == 200

    marked = client.post(
        f"/api/lecturer/sessions/{created['id']}/attendance",
        json={"matric_no": "21/0456", "reason": "Phone died at the door"},
    )
    assert marked.status_code == 200, marked.text
    assert marked.json()["student_name"] == "Bola Adeyemi"

    report = client.get(f"/api/lecturer/sessions/{created['id']}/report").json()
    assert report["manual_count"] == 1
    manual = next(item for item in report["checked_in"] if item["method"] == "manual")
    assert manual["reason"] == "Phone died at the door"

    duplicate = client.post(
        f"/api/lecturer/sessions/{created['id']}/attendance",
        json={"matric_no": "21/0456", "reason": "Again"},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == "ALREADY_RECORDED"

    missing_reason = client.post(
        f"/api/lecturer/sessions/{created['id']}/attendance",
        json={"matric_no": "21/0789", "reason": "  "},
    )
    assert missing_reason.status_code == 400


def test_enroll_csv(client, seed):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    content = "matric,name\n21/9999,New Student\n21/0123,Ada Obi\n,Broken Row\n21/8888,\n"
    response = client.post(
        f"/api/lecturer/courses/{seed['course_id']}/enroll-csv", json={"content": content}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["added"] == 1
    assert body["already_enrolled"] == 1
    assert [problem["line"] for problem in body["problems"]] == [4, 5]
    assert len(body["problems"]) == 2

    courses = client.get("/api/lecturer/courses").json()["courses"]
    assert courses[0]["enrolled_count"] == 4


def test_dashboard_stats(client, seed, conn):
    created, _student = _setup_open_session(client, seed, conn)
    client.post(f"/api/lecturer/sessions/{created['id']}/close", json={})
    stats = client.get("/api/lecturer/dashboard-stats")
    assert stats.status_code == 200
    body = stats.json()
    assert body["sessions_this_week"] == 1
    assert body["average_attendance_pct"] == 33
    assert body["enrolled_total"] == 3


def test_export_csv(client, seed, conn):
    created, _student = _setup_open_session(client, seed, conn)
    response = client.get(f"/api/lecturer/sessions/{created['id']}/export.csv")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert "Ada Obi" in response.text
    assert "21/0123" in response.text
    assert response.text.splitlines()[0].startswith("Time")


def test_lecturer_cannot_read_other_lecturers_session(client, seed, conn):
    created, _student = _setup_open_session(client, seed, conn)

    second = TestClient(client.app)
    add_user(conn, "lecturer", "Dr. Other Person", email="other@classlock.test")
    assert login(second, "other@classlock.test", "password123").status_code == 200
    assert second.get(f"/api/lecturer/sessions/{created['id']}/live").status_code == 404
    assert second.get(f"/api/lecturer/sessions/{created['id']}/report").status_code == 404
    assert second.post(f"/api/lecturer/sessions/{created['id']}/close", json={}).status_code == 404


def test_starting_twice_resumes_the_open_session(client, seed):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    first = start_session(client, seed["course_id"])
    second = start_session(client, seed["course_id"])
    assert second["id"] == first["id"]
    assert second["reused"] is True
