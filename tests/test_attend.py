from __future__ import annotations

from dataclasses import replace
from datetime import timedelta

from fastapi.testclient import TestClient

from app.api.deps import get_client_ip
from app.main import create_app
from app.services import challenge_code, iso, utcnow

from .conftest import (
    LECTURER_EMAIL,
    LECTURER_PASSWORD,
    make_session_row,
    register_student,
    session_token,
    set_client_ip,
    start_session,
)
from .conftest import login, login_student


def _lecturer_client(client):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    return client


def _current_code(lecturer_client, session_id) -> str:
    response = lecturer_client.get(f"/api/lecturer/sessions/{session_id}/challenge")
    assert response.status_code == 200, response.text
    return response.json()["code"]


def test_session_info_returns_course_and_rotation(client, seed, conn):
    _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    student = TestClient(client.app)
    assert register_student(student).status_code == 200

    info = student.get("/api/student/session-info", params={"token": session_token(conn, created["id"])})
    assert info.status_code == 200
    assert info.json() == {
        "course_code": "BIO101",
        "course_title": "Introduction to Biology",
        "status": "open",
        "rotate_seconds": 30,
    }


def test_session_info_invalid_token_leaks_nothing(client, seed):
    student = TestClient(client.app)
    register_student(student)
    response = student.get("/api/student/session-info", params={"token": "not-a-real-token"})
    assert response.status_code == 404
    assert response.json() == {"code": "SESSION_NOT_FOUND"}


def test_session_info_requires_student(client, seed, conn):
    _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    response = client.get("/api/student/session-info", params={"token": session_token(conn, created["id"])})
    assert response.status_code == 403


def test_session_info_expired(client, seed, conn):
    started = utcnow() - timedelta(minutes=30)
    session_id = make_session_row(conn, seed["lecturer_id"], seed["course_id"], started_at=started, duration=5)
    student = TestClient(client.app)
    register_student(student)
    response = student.get("/api/student/session-info", params={"token": session_token(conn, session_id)})
    assert response.status_code == 410
    assert response.json()["code"] == "SESSION_EXPIRED"


def test_attend_success_payload(client, seed, conn):
    lecturer = _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    code = _current_code(lecturer, created["id"])

    student = TestClient(client.app)
    register_student(student)
    response = student.post(
        "/api/student/attend",
        json={"token": session_token(conn, created["id"]), "code": code},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["course_code"] == "BIO101"
    assert body["course_title"] == "Introduction to Biology"
    assert body["student_name"] == "Ada Obi"
    assert body["matric_no"] == "21/0123"
    assert body["recorded_at"].endswith("Z")


def test_attend_already_recorded_returns_payload(client, seed, conn):
    lecturer = _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    code = _current_code(lecturer, created["id"])
    token = session_token(conn, created["id"])

    student = TestClient(client.app)
    register_student(student)
    first = student.post("/api/student/attend", json={"token": token, "code": code})
    assert first.status_code == 200
    recorded_at = first.json()["recorded_at"]

    again = student.post("/api/student/attend", json={"token": token, "code": code})
    assert again.status_code == 409
    body = again.json()
    assert body["code"] == "ALREADY_RECORDED"
    assert body["recorded_at"] == recorded_at
    assert body["course_code"] == "BIO101"
    assert body["course_title"] == "Introduction to Biology"


def test_wrong_code_reports_attempts_left(client, seed, conn):
    lecturer = _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    token = session_token(conn, created["id"])

    student = TestClient(client.app)
    register_student(student)
    response = student.post("/api/student/attend", json={"token": token, "code": "0000"})
    assert response.status_code == 400
    assert response.json()["code"] == "WRONG_CHALLENGE"
    assert response.json()["attempts_left"] == 4


def test_five_wrong_codes_lock_the_student_out(client, seed, conn):
    lecturer = _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    token = session_token(conn, created["id"])

    student = TestClient(client.app)
    register_student(student)
    codes = ["0000", "1111", "2222", "3333", "4444"]
    responses = [student.post("/api/student/attend", json={"token": token, "code": code}) for code in codes]
    assert [r.status_code for r in responses[:4]] == [400, 400, 400, 400]
    assert responses[-1].status_code == 423
    assert responses[-1].json()["code"] == "LOCKED_OUT_SESSION"

    blocked = student.post("/api/student/attend", json={"token": token, "code": _current_code(lecturer, created["id"])})
    assert blocked.status_code == 423
    assert blocked.json()["code"] == "LOCKED_OUT_SESSION"

    rejected = conn.execute("SELECT COUNT(*) AS c FROM rejected_attempts").fetchone()["c"]
    assert rejected == 5


def test_not_on_classroom_network(client, seed, application, conn):
    lecturer = _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    code = _current_code(lecturer, created["id"])
    student = TestClient(client.app)
    register_student(student)

    set_client_ip(application, "203.0.113.9")
    try:
        response = student.post(
            "/api/student/attend",
            json={"token": session_token(conn, created["id"]), "code": code},
        )
    finally:
        application.dependency_overrides.pop(get_client_ip, None)
    assert response.status_code == 403
    assert response.json()["code"] == "NOT_ON_CLASSROOM_NETWORK"



def test_not_enrolled(client, seed, conn):
    lecturer = _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    code = _current_code(lecturer, created["id"])

    # A second course/roster where this student *is* enrolled.
    from .conftest import add_course, add_roster

    other_course = add_course(conn, seed["lecturer_id"], code="CHM102", title="General Chemistry")
    add_roster(conn, other_course, "21/5555", "Tunde Bakare")
    student = TestClient(client.app)
    response = student.post(
        "/api/auth/register",
        json={"course_code": "CHM102", "matric_no": "21/5555", "full_name": "Tunde Bakare", "password": "student1234"},
    )
    assert response.status_code == 200

    attempt = student.post(
        "/api/student/attend",
        json={"token": session_token(conn, created["id"]), "code": code},
    )
    assert attempt.status_code == 403
    assert attempt.json()["code"] == "NOT_ENROLLED"


def test_closed_and_expired_sessions(client, seed, conn):
    _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    student = TestClient(client.app)
    register_student(student)
    token = session_token(conn, created["id"])

    conn.execute("UPDATE attendance_sessions SET status = 'closed', closed_at = ? WHERE id = ?", (iso(utcnow()), created["id"]))
    conn.commit()
    closed = student.post("/api/student/attend", json={"token": token, "code": "1234"})
    assert closed.status_code == 410
    assert closed.json()["code"] == "SESSION_CLOSED"

    expired_id = make_session_row(
        conn, seed["lecturer_id"], seed["course_id"], started_at=utcnow() - timedelta(minutes=40), duration=5
    )
    expired = student.post(
        "/api/student/attend", json={"token": session_token(conn, expired_id), "code": "1234"}
    )
    assert expired.status_code == 410
    assert expired.json()["code"] == "SESSION_EXPIRED"


def test_rate_limited(client, seed, application, conn):
    lecturer = _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    token = session_token(conn, created["id"])
    student = TestClient(client.app)
    register_student(student)

    application.state.settings.attend_rate_limit = 1
    first = student.post("/api/student/attend", json={"token": token, "code": "0000"})
    assert first.status_code == 400
    second = student.post("/api/student/attend", json={"token": token, "code": "0000"})
    assert second.status_code == 429
    assert second.json()["code"] == "RATE_LIMITED"
    assert second.json()["retry_after_seconds"] > 0


def _session_with_previous_window(conn, seed):
    started = utcnow() - timedelta(seconds=35)
    session_id = make_session_row(conn, seed["lecturer_id"], seed["course_id"], started_at=started, duration=10)
    return started, session_id


def test_previous_window_accepted_by_default(client, seed, conn, settings):
    lecturer = _lecturer_client(client)
    started, session_id = _session_with_previous_window(conn, seed)
    window = int((utcnow() - started).total_seconds() // settings.challenge_rotate_seconds)
    assert window >= 1
    previous_code = challenge_code(settings.secret_key, session_id, window - 1)

    student = TestClient(client.app)
    register_student(student)
    response = student.post(
        "/api/student/attend",
        json={"token": session_token(conn, session_id), "code": previous_code},
    )
    assert response.status_code == 200, response.text


def test_previous_window_rejected_when_disabled(settings, seed, conn):
    strict = replace(settings, challenge_accept_previous=False)
    app = create_app(strict)
    app.dependency_overrides[get_client_ip] = lambda: "127.0.0.1"
    client = TestClient(app)
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)

    started, session_id = _session_with_previous_window(conn, seed)
    window = int((utcnow() - started).total_seconds() // strict.challenge_rotate_seconds)
    previous_code = challenge_code(strict.secret_key, session_id, window - 1)
    current_code = challenge_code(strict.secret_key, session_id, window)

    student = TestClient(app)
    register_student(student)
    rejected = student.post(
        "/api/student/attend",
        json={"token": session_token(conn, session_id), "code": previous_code},
    )
    assert rejected.status_code == 400
    assert rejected.json()["code"] == "WRONG_CHALLENGE"

    accepted = student.post(
        "/api/student/attend",
        json={"token": session_token(conn, session_id), "code": current_code},
    )
    assert accepted.status_code == 200, accepted.text


def test_attend_requires_login(client, seed, conn):
    _lecturer_client(client)
    created = start_session(client, seed["course_id"])
    anonymous = TestClient(client.app)
    response = anonymous.post(
        "/api/student/attend", json={"token": session_token(conn, created["id"]), "code": "1234"}
    )
    assert response.status_code == 401
