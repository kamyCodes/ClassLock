"""Student-facing attendance endpoints."""

from __future__ import annotations

import sqlite3
import time

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from ..errors import ApiError, Reason
from ..services import (
    attendance_payload,
    checked_in_count,
    code_is_valid,
    current_challenge,
    enrolled_count,
    fetch_session_by_token,
    hit_rate_limit,
    iso,
    parse_dt,
    session_state,
    utcnow,
)
from ..config import Settings
from .deps import get_client_ip, get_db, get_settings, require_classroom_network, require_student

router = APIRouter(prefix="/student", tags=["student"])

_RETRY_DELAYS = (0.05, 0.1, 0.2)


class AttendIn(BaseModel):
    token: str
    code: str


def _open_session_or_error(conn: sqlite3.Connection, token: str) -> sqlite3.Row:
    session_row = fetch_session_by_token(conn, token.strip()) if token else None
    if session_row is None:
        raise ApiError(404, Reason.SESSION_NOT_FOUND)
    state = session_state(session_row)
    if state == "closed":
        raise ApiError(410, Reason.SESSION_CLOSED)
    if state == "expired":
        raise ApiError(410, Reason.SESSION_EXPIRED)
    return session_row


@router.get("/session-info")
def session_info(
    token: str = Query(default=""),
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ip: str = Depends(require_classroom_network),
    _student: sqlite3.Row = Depends(require_student),
) -> dict:
    moment = utcnow()
    retry = hit_rate_limit(
        conn, f"session-info:{ip}", settings.session_info_rate_limit, 60, moment
    )
    if retry is not None:
        raise ApiError(429, Reason.RATE_LIMITED, retry_after_seconds=retry)
    session_row = _open_session_or_error(conn, token)
    return {
        "course_code": session_row["course_code"],
        "course_title": session_row["course_title"],
        "status": "open",
        "rotate_seconds": settings.challenge_rotate_seconds,
    }


@router.post("/attend")
def attend(
    payload: AttendIn,
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ip: str = Depends(require_classroom_network),
    student: sqlite3.Row = Depends(require_student),
) -> dict:
    moment = utcnow()
    retry = hit_rate_limit(conn, f"attend:{ip}", settings.attend_rate_limit, settings.attend_rate_window_seconds, moment)
    if retry is not None:
        raise ApiError(429, Reason.RATE_LIMITED, retry_after_seconds=retry)

    session_row = _open_session_or_error(conn, payload.token)

    roster_row = conn.execute(
        "SELECT id FROM roster WHERE course_id = ? AND matric_no = ?",
        (session_row["course_id"], student["matric_no"]),
    ).fetchone()
    if roster_row is None:
        conn.execute(
            "INSERT INTO rejected_attempts (session_id, course_id, student_id, ip, reason, code_attempted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (session_row["id"], session_row["course_id"], student["id"], ip, Reason.NOT_ENROLLED, None, iso(moment)),
        )
        conn.commit()
        raise ApiError(403, Reason.NOT_ENROLLED)

    recorded = conn.execute(
        "SELECT recorded_at FROM attendance WHERE session_id = ? AND student_id = ? AND voided_at IS NULL",
        (session_row["id"], student["id"]),
    ).fetchone()
    if recorded is not None:
        raise ApiError(409, Reason.ALREADY_RECORDED, **attendance_payload(conn, session_row, student, recorded["recorded_at"]))

    attempt = conn.execute(
        "SELECT wrong_count, locked_at FROM session_attempts WHERE session_id = ? AND student_id = ?",
        (session_row["id"], student["id"]),
    ).fetchone()
    if attempt is not None and attempt["locked_at"]:
        raise ApiError(423, Reason.LOCKED_OUT_SESSION)

    if not code_is_valid(settings, session_row, payload.code, moment):
        wrong = int(attempt["wrong_count"]) if attempt is not None else 0
        wrong += 1
        locked_at = iso(moment) if wrong >= settings.challenge_max_attempts else None
        conn.execute(
            """
            INSERT INTO session_attempts (session_id, student_id, wrong_count, locked_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(session_id, student_id) DO UPDATE SET wrong_count = excluded.wrong_count, locked_at = excluded.locked_at
            """,
            (session_row["id"], student["id"], wrong, locked_at),
        )
        conn.execute(
            "INSERT INTO rejected_attempts (session_id, course_id, student_id, ip, reason, code_attempted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                session_row["id"],
                session_row["course_id"],
                student["id"],
                ip,
                Reason.WRONG_CHALLENGE,
                str(payload.code).strip()[:8],
                iso(moment),
            ),
        )
        conn.commit()
        if locked_at is not None:
            raise ApiError(423, Reason.LOCKED_OUT_SESSION)
        raise ApiError(400, Reason.WRONG_CHALLENGE, attempts_left=settings.challenge_max_attempts - wrong)

    # --- Write with retry on OperationalError (database locked) ---
    recorded_at = iso(moment)
    last_error: Exception | None = None
    for attempt_num, delay in enumerate((-1,) + _RETRY_DELAYS):
        if attempt_num > 0:
            time.sleep(delay)
        try:
            conn.execute(
                "INSERT INTO attendance (session_id, student_id, recorded_at, method, ip) VALUES (?, ?, ?, 'self', ?)",
                (session_row["id"], student["id"], recorded_at, ip),
            )
            conn.commit()
            last_error = None
            break
        except sqlite3.IntegrityError:
            # Race: another request already inserted this record — treat as already recorded.
            recorded_row = conn.execute(
                "SELECT recorded_at FROM attendance WHERE session_id = ? AND student_id = ? AND voided_at IS NULL",
                (session_row["id"], student["id"]),
            ).fetchone()
            at = recorded_row["recorded_at"] if recorded_row else recorded_at
            raise ApiError(409, Reason.ALREADY_RECORDED, **attendance_payload(conn, session_row, student, at))
        except sqlite3.OperationalError as exc:
            last_error = exc
            continue

    if last_error is not None:
        raise ApiError(503, Reason.SERVER_ERROR, message="Database temporarily busy. Please try again.")

    return attendance_payload(conn, session_row, student, recorded_at)


@router.get("/courses")
def courses(
    conn: sqlite3.Connection = Depends(get_db),
    student: sqlite3.Row = Depends(require_student),
) -> dict:
    rows = conn.execute(
        """
        SELECT c.id, c.code, c.title,
               (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id = c.id AND s.status = 'closed') AS total_sessions,
               (SELECT COUNT(*) FROM attendance a
                  JOIN attendance_sessions s2 ON s2.id = a.session_id
                 WHERE a.student_id = ? AND s2.course_id = c.id AND s2.status = 'closed' AND a.voided_at IS NULL) AS attended
        FROM roster r
        JOIN courses c ON c.id = r.course_id
        WHERE r.user_id = ?
        ORDER BY c.code
        """,
        (student["id"], student["id"]),
    ).fetchall()
    items = []
    for row in rows:
        total = int(row["total_sessions"])
        attended = int(row["attended"])
        items.append(
            {
                "id": row["id"],
                "code": row["code"],
                "title": row["title"],
                "attended": attended,
                "total_sessions": total,
                "attendance_pct": round(attended / total * 100) if total else None,
            }
        )
    return {"courses": items}


@router.get("/history")
def history(
    conn: sqlite3.Connection = Depends(get_db),
    student: sqlite3.Row = Depends(require_student),
) -> dict:
    rows = conn.execute(
        """
        SELECT a.recorded_at, a.method, c.code AS course_code, c.title AS course_title
        FROM attendance a
        JOIN attendance_sessions s ON s.id = a.session_id
        JOIN courses c ON c.id = s.course_id
        WHERE a.student_id = ? AND a.voided_at IS NULL
        ORDER BY a.recorded_at DESC, a.id DESC
        LIMIT 50
        """,
        (student["id"],),
    ).fetchall()
    return {
        "records": [
            {
                "course_code": row["course_code"],
                "course_title": row["course_title"],
                "recorded_at": row["recorded_at"],
                "method": row["method"],
            }
            for row in rows
        ]
    }
