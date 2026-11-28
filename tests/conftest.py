from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.deps import get_client_ip
from app.config import Settings
from app.db import connect, init_db
from app.main import create_app
from app.security import hash_password
from app.services import iso, utcnow

LECTURER_EMAIL = "lecturer@classlock.test"
LECTURER_PASSWORD = "lecturer1234"
STUDENT_PASSWORD = "student1234"


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return Settings(
        database_path=tmp_path / "test.db",
        secret_key="test-secret-key",
        session_default_minutes=10,
        challenge_rotate_seconds=30,
        challenge_accept_previous=True,
        challenge_max_attempts=5,
        attend_rate_limit=200,
        session_info_rate_limit=200,
    )


@pytest.fixture()
def db_path(settings: Settings) -> Path:
    init_db(settings.database_path)
    return settings.database_path


@pytest.fixture()
def conn(db_path: Path):
    connection = connect(db_path)
    try:
        yield connection
    finally:
        connection.close()


@pytest.fixture()
def application(settings: Settings):
    application = create_app(settings)
    # TestClient has no real peer address; behave like a device on the LAN.
    application.dependency_overrides[get_client_ip] = lambda: "127.0.0.1"
    return application


@pytest.fixture()
def client(application):
    with TestClient(application) as test_client:
        yield test_client


def add_user(conn: sqlite3.Connection, role: str, name: str, *, email=None, matric=None, password=None) -> int:
    cursor = conn.execute(
        """
        INSERT INTO users (role, full_name, email, matric_no, password_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (role, name, email, matric, hash_password(password or "password123"), iso(utcnow())),
    )
    conn.commit()
    return int(cursor.lastrowid)


def add_course(conn: sqlite3.Connection, lecturer_id: int, code="BIO101", title="Introduction to Biology") -> int:
    cursor = conn.execute(
        "INSERT INTO courses (code, title, lecturer_id, created_at) VALUES (?, ?, ?, ?)",
        (code, title, lecturer_id, iso(utcnow())),
    )
    conn.commit()
    return int(cursor.lastrowid)


def add_roster(conn: sqlite3.Connection, course_id: int, matric: str, name: str, user_id: int | None = None) -> int:
    cursor = conn.execute(
        "INSERT INTO roster (course_id, matric_no, full_name, user_id, created_at) VALUES (?, ?, ?, ?, ?)",
        (course_id, matric.upper(), name, user_id, iso(utcnow())),
    )
    conn.commit()
    return int(cursor.lastrowid)


@pytest.fixture()
def seed(conn):
    lecturer_id = add_user(conn, "lecturer", "Dr. Chinedu Okoro", email=LECTURER_EMAIL, password=LECTURER_PASSWORD)
    course_id = add_course(conn, lecturer_id)
    add_roster(conn, course_id, "21/0123", "Ada Obi")
    add_roster(conn, course_id, "21/0456", "Bola Adeyemi")
    add_roster(conn, course_id, "21/0789", "Chidi Okonkwo")
    return {"lecturer_id": lecturer_id, "course_id": course_id}


def login(client: TestClient, identifier: str, password: str):
    return client.post("/api/auth/login", json={"identifier": identifier, "password": password})


def login_lecturer(client: TestClient):
    response = login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    assert response.status_code == 200, response.text
    return response


def register_student(client: TestClient, matric="21/0123", course_code="BIO101", password=STUDENT_PASSWORD):
    return client.post(
        "/api/auth/register",
        json={
            "course_code": course_code,
            "matric_no": matric,
            "full_name": "Ada Obi",
            "password": password,
        },
    )


def login_student(client: TestClient, matric="21/0123", password=STUDENT_PASSWORD):
    response = login(client, matric, password)
    assert response.status_code == 200, response.text
    return response


def start_session(client: TestClient, course_id: int, duration=10) -> dict:
    response = client.post("/api/lecturer/sessions", json={"course_id": course_id, "duration_minutes": duration})
    assert response.status_code == 200, response.text
    return response.json()


def make_session_row(conn: sqlite3.Connection, lecturer_id: int, course_id: int, *, started_at: datetime, duration=10, status="open") -> int:
    cursor = conn.execute(
        """
        INSERT INTO attendance_sessions (course_id, lecturer_id, token, started_at, expires_at, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            course_id,
            lecturer_id,
            f"token-{started_at.timestamp()}",
            iso(started_at),
            iso(started_at + timedelta(minutes=duration)),
            status,
            iso(started_at),
        ),
    )
    conn.commit()
    return int(cursor.lastrowid)


def session_token(conn: sqlite3.Connection, session_id: int) -> str:
    return conn.execute("SELECT token FROM attendance_sessions WHERE id = ?", (session_id,)).fetchone()["token"]


def set_client_ip(app, ip: str | None) -> None:
    if ip is None:
        app.dependency_overrides.pop(get_client_ip, None)
        return
    app.dependency_overrides[get_client_ip] = lambda: ip


def naive_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)
