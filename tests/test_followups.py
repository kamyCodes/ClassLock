from __future__ import annotations

from tests.conftest import (
    login_lecturer,
    login_student,
    register_student,
    session_token,
    start_session,
)


def _session(client, seed, duration=10):
    login_lecturer(client)
    return start_session(client, seed["course_id"], duration)


def test_extend_and_reopen_are_audited(client, seed):
    session = _session(client, seed)
    extended = client.post(f"/api/lecturer/sessions/{session['id']}/extend", json={"minutes": 3})
    assert extended.status_code == 200, extended.text
    assert extended.json()["expires_at"] > session["expires_at"]

    closed = client.post(
        f"/api/lecturer/sessions/{session['id']}/close", json={"head_count": 12}
    )
    assert closed.status_code == 200
    assert closed.json()["status"] == "closed"

    reopened = client.post(f"/api/lecturer/sessions/{session['id']}/reopen", json={"minutes": 5})
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["status"] == "open"
    assert reopened.json()["head_count"] is None

    report = client.get(f"/api/lecturer/sessions/{session['id']}/report").json()
    actions = [event["action"] for event in report["events"]]
    assert actions[:4] == ["started", "extended", "closed", "reopened"]


def test_reopen_rejects_an_open_session(client, seed):
    session = _session(client, seed)
    response = client.post(f"/api/lecturer/sessions/{session['id']}/reopen", json={"minutes": 5})
    assert response.status_code == 409
    assert response.json()["code"] == "INVALID_REQUEST"


def test_manual_mark_can_be_removed_with_a_reason(client, seed, conn):
    session = _session(client, seed)
    register_student(client)
    login_lecturer(client)
    response = client.post(
        f"/api/lecturer/sessions/{session['id']}/attendance",
        json={"matric_no": "21/0123", "reason": "Was in class"},
    )
    assert response.status_code == 200, response.text
    student_id = conn.execute("SELECT id FROM users WHERE matric_no = '21/0123'").fetchone()[0]

    removed = client.request(
        "DELETE",
        f"/api/lecturer/sessions/{session['id']}/attendance/{student_id}",
        json={"reason": "Marked the wrong student"},
    )
    assert removed.status_code == 200, removed.text
    assert removed.json()["checked_in_count"] == 0

    report = client.get(f"/api/lecturer/sessions/{session['id']}/report").json()
    assert report["checked_in_count"] == 0
    # Row is voided, not deleted — still present in checked_in with status=voided
    voided = [item for item in report["checked_in"] if item["status"] == "voided"]
    assert len(voided) == 1
    # Session event action is "voided" (previously "unmarked")
    assert "voided" in [event["action"] for event in report["events"]]


def test_report_has_course_insights_and_integrity_fields(client, seed, conn):
    session = _session(client, seed)
    register_student(client)
    login_lecturer(client)
    marked = client.post(
        f"/api/lecturer/sessions/{session['id']}/attendance",
        json={"matric_no": "21/0123", "reason": "Was in class"},
    )
    assert marked.status_code == 200
    report = client.get(f"/api/lecturer/sessions/{session['id']}/report").json()
    assert report["insights"]["trend"]
    assert "at_risk" in report["insights"]
    assert "clusters" in report["insights"]["integrity"]
    assert report["checked_in"][0]["student_id"]


def test_integrity_clusters_are_counted_without_exposing_ips(client, seed, conn):
    session = _session(client, seed)
    student_ids = []
    for index in range(3):
        cursor = conn.execute(
            "INSERT INTO users (role, full_name, matric_no, password_hash, created_at) VALUES ('student', ?, ?, 'x', '2026-01-01T00:00:00Z')",
            (f"Same Wifi {index}", f"W/{index}"),
        )
        student_ids.append(int(cursor.lastrowid))
        conn.execute(
            "INSERT INTO attendance (session_id, student_id, recorded_at, method, ip) VALUES (?, ?, ?, 'self', '192.168.1.44')",
            (session["id"], student_ids[-1], f"2026-01-01T08:00:0{index}Z"),
        )
    conn.commit()
    report = client.get(f"/api/lecturer/sessions/{session['id']}/report").json()
    assert report["insights"]["integrity"]["clusters"] == [{"check_ins": 3}]
    assert "192.168.1.44" not in str(report)


def test_attendance_stores_the_request_ip(client, seed, conn):
    session = _session(client, seed)
    register_student(client)
    login_lecturer(client)
    challenge = client.get(f"/api/lecturer/sessions/{session['id']}/challenge")
    assert challenge.status_code == 200
    code = challenge.json()["code"]
    login_student(client)
    token = session_token(conn, session["id"])
    response = client.post("/api/student/attend", json={"token": token, "code": code})
    assert response.status_code == 200, response.text
    row = conn.execute("SELECT ip FROM attendance WHERE session_id = ?", (session["id"],)).fetchone()
    assert row["ip"] == "127.0.0.1"


def test_security_headers_are_sent(client):
    response = client.get("/login")
    assert response.status_code == 200
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["x-content-type-options"] == "nosniff"


def test_cross_origin_mutation_is_rejected(client, seed):
    login_lecturer(client)
    response = client.post(
        "/api/lecturer/sessions",
        json={"course_id": seed["course_id"], "duration_minutes": 5},
        headers={"Origin": "http://evil.example", "Sec-Fetch-Site": "cross-site"},
    )
    assert response.status_code == 403
    assert response.json()["code"] == "FORBIDDEN"

    same_origin = client.post(
        "/api/lecturer/sessions",
        json={"course_id": seed["course_id"], "duration_minutes": 5},
        headers={"Origin": "http://testserver", "Sec-Fetch-Site": "same-origin"},
    )
    assert same_origin.status_code == 200
