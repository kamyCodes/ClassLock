"""Sign in, registration and sign out."""

from __future__ import annotations

import sqlite3
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel

from ..config import Settings
from ..errors import ApiError, Reason
from ..security import COOKIE_NAME, hash_password, hash_token, new_token, verify_password
from ..services import iso, parse_dt, utcnow, user_payload
from .deps import get_db, get_settings, require_user

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginIn(BaseModel):
    identifier: str
    password: str


class RegisterIn(BaseModel):
    course_code: str
    matric_no: str
    full_name: str
    password: str


def _start_session(conn: sqlite3.Connection, response: Response, user_id: int, settings: Settings) -> None:
    token = new_token()
    moment = utcnow()
    expires = moment + timedelta(hours=settings.auth_session_hours)
    conn.execute(
        "INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (hash_token(token), user_id, iso(moment), iso(expires)),
    )
    conn.commit()
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=settings.auth_session_hours * 3600,
        httponly=True,
        samesite="lax",
        path="/",
    )


@router.post("/login")
def login(
    payload: LoginIn,
    response: Response,
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict:
    identifier = payload.identifier.strip()
    row = conn.execute(
        "SELECT * FROM users WHERE lower(email) = lower(?) OR matric_no = upper(?)",
        (identifier, identifier),
    ).fetchone()
    moment = utcnow()

    if row is None:
        raise ApiError(401, Reason.BAD_CREDENTIALS)

    locked_until = parse_dt(row["locked_until"])
    if locked_until is not None and locked_until > moment:
        raise ApiError(
            423,
            Reason.ACCOUNT_LOCKED,
            retry_after_seconds=max(1, int((locked_until - moment).total_seconds())),
        )

    if not verify_password(payload.password, row["password_hash"]):
        attempts = int(row["failed_attempts"]) + 1
        if attempts >= settings.login_max_attempts:
            lock_until = moment + timedelta(seconds=settings.login_lockout_seconds)
            conn.execute(
                "UPDATE users SET failed_attempts = 0, locked_until = ? WHERE id = ?",
                (iso(lock_until), row["id"]),
            )
            conn.commit()
            raise ApiError(423, Reason.ACCOUNT_LOCKED, retry_after_seconds=settings.login_lockout_seconds)
        conn.execute("UPDATE users SET failed_attempts = ? WHERE id = ?", (attempts, row["id"]))
        conn.commit()
        raise ApiError(401, Reason.BAD_CREDENTIALS)

    conn.execute(
        "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?", (row["id"],)
    )
    conn.commit()
    _start_session(conn, response, row["id"], settings)
    return user_payload(row)


@router.post("/register")
def register(
    payload: RegisterIn,
    response: Response,
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict:
    course_code = payload.course_code.strip().upper()
    matric_no = payload.matric_no.strip().upper()
    full_name = " ".join(payload.full_name.split())

    course = conn.execute("SELECT * FROM courses WHERE code = ?", (course_code,)).fetchone()
    roster_row = None
    if course is not None and matric_no:
        roster_row = conn.execute(
            "SELECT * FROM roster WHERE course_id = ? AND matric_no = ?",
            (course["id"], matric_no),
        ).fetchone()
    if roster_row is None:
        raise ApiError(404, Reason.ROSTER_NOT_FOUND)

    existing = conn.execute("SELECT id FROM users WHERE matric_no = ?", (matric_no,)).fetchone()
    if existing is not None:
        raise ApiError(409, Reason.ALREADY_REGISTERED)

    password = payload.password
    if (
        len(password) < settings.enroll_min_password_length
        or not any(ch.isalpha() for ch in password)
        or not any(ch.isdigit() for ch in password)
    ):
        raise ApiError(400, Reason.WEAK_PASSWORD)

    moment = utcnow()
    cursor = conn.execute(
        """
        INSERT INTO users (role, full_name, email, matric_no, password_hash, created_at)
        VALUES ('student', ?, NULL, ?, ?, ?)
        """,
        (roster_row["full_name"] or full_name, matric_no, hash_password(password), iso(moment)),
    )
    user_id = int(cursor.lastrowid)
    conn.execute("UPDATE roster SET user_id = ? WHERE id = ?", (user_id, roster_row["id"]))
    conn.commit()

    user = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    _start_session(conn, response, user_id, settings)
    return user_payload(user)


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    conn: sqlite3.Connection = Depends(get_db),
) -> dict:
    raw = request.cookies.get(COOKIE_NAME)
    if raw:
        conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (hash_token(raw),))
        conn.commit()
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: sqlite3.Row = Depends(require_user)) -> dict:
    return user_payload(user)
