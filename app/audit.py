"""Append-only session audit trail (shown in the report, never edited)."""
from __future__ import annotations

import sqlite3

from .services import iso, utcnow


def record_event(
    conn: sqlite3.Connection,
    session_id: int,
    actor_id: int | None,
    action: str,
    detail: str = "",
) -> None:
    conn.execute(
        "INSERT INTO session_events (session_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)",
        (session_id, actor_id, action, detail, iso(utcnow())),
    )
