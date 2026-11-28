from __future__ import annotations

from app.api.deps import get_client_ip

from .conftest import LECTURER_EMAIL, LECTURER_PASSWORD, add_course, add_roster, add_user, login, login_student, register_student


def test_register_and_login_student(client, seed):
    response = register_student(client)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["role"] == "student"
    assert body["full_name"] == "Ada Obi"
    assert body["matric_no"] == "21/0123"

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["first_name"] == "Ada"


def test_register_roster_not_found(client, seed):
    response = register_student(client, matric="99/9999")
    assert response.status_code == 404
    assert response.json() == {"code": "ROSTER_NOT_FOUND"}


def test_register_already_registered(client, seed):
    assert register_student(client).status_code == 200
    second = register_student(client, matric="21/0123")
    assert second.status_code == 409
    assert second.json()["code"] == "ALREADY_REGISTERED"


def test_register_weak_password(client, seed):
    response = register_student(client, password="abcdefgh")
    assert response.status_code == 400
    assert response.json()["code"] == "WEAK_PASSWORD"


def test_login_bad_credentials(client, seed):
    response = login(client, LECTURER_EMAIL, "wrong-password")
    assert response.status_code == 401
    assert response.json() == {"code": "BAD_CREDENTIALS"}


def test_login_lockout_countdown(client, seed, application):
    application.state.settings.login_max_attempts = 2
    login(client, LECTURER_EMAIL, "wrong-password")
    second = login(client, LECTURER_EMAIL, "wrong-password")
    assert second.status_code == 423
    body = second.json()
    assert body["code"] == "ACCOUNT_LOCKED"
    assert body["retry_after_seconds"] > 0

    locked = login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    assert locked.status_code == 423
    assert locked.json()["code"] == "ACCOUNT_LOCKED"


def test_logout_clears_session(client, seed):
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    assert client.get("/api/auth/me").status_code == 200
    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").status_code == 401


def test_lecturer_login_by_email(client, seed):
    response = login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    assert response.status_code == 200
    assert response.json()["role"] == "lecturer"
