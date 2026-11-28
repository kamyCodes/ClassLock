"""FastAPI dependencies shared by the API routers."""

from __future__ import annotations

import sqlite3
from typing import Iterator

from fastapi import Depends, Request

from ..config import Settings
from ..db import connect
from ..errors import ApiError, Reason
from ..security import COOKIE_NAME, hash_token
from ..services import is_classroom_ip, parse_dt, utcnow


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_db(request: Request) -> Iterator[sqlite3.Connection]:
    conn = connect(request.app.state.settings.database_path)
    try:
        yield conn
    finally:
        conn.close()


def get_client_ip(request: Request) -> str:
    return request.client.host if request.client else ""


def get_current_user(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> sqlite3.Row | None:
    raw = request.cookies.get(COOKIE_NAME)
    if not raw:
        return None
    row = conn.execute(
        """
        SELECT u.*, a.expires_at AS auth_expires
        FROM auth_sessions a
        JOIN users u ON u.id = a.user_id
        WHERE a.token_hash = ?
        """,
        (hash_token(raw),),
    ).fetchone()
    if row is None:
        return None
    expires = parse_dt(row["auth_expires"])
    if expires is None or expires <= utcnow():
        return None
    return row


def require_user(user: sqlite3.Row | None = Depends(get_current_user)) -> sqlite3.Row:
    if user is None:
        raise ApiError(401, Reason.NOT_SIGNED_IN)
    return user


def require_student(user: sqlite3.Row = Depends(require_user)) -> sqlite3.Row:
    if user["role"] != "student":
        raise ApiError(403, Reason.FORBIDDEN)
    return user


def require_lecturer(user: sqlite3.Row = Depends(require_user)) -> sqlite3.Row:
    if user["role"] != "lecturer":
        raise ApiError(403, Reason.FORBIDDEN)
    return user


def require_classroom_network(
    ip: str = Depends(get_client_ip),
    settings: Settings = Depends(get_settings),
) -> str:
    if not is_classroom_ip(ip, settings.classroom_networks):
        raise ApiError(403, Reason.NOT_ON_CLASSROOM_NETWORK)
    return ip
