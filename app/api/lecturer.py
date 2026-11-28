"""Lecturer endpoints: sessions, live projector data, reports, roster."""

from __future__ import annotations

import csv
import io
import sqlite3
from datetime import timedelta
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field

from ..audit import record_event
from ..config import Settings
from ..errors import ApiError, Reason
from ..insights import course_insights
from ..security import new_token
from ..services import (
    checked_in_count,
    current_challenge,
    enrolled_count,
    fetch_session,
    hit_rate_limit,
    iso,
    parse_dt,
    rejected_count,
    session_state,
    utcnow,
)
from .deps import get_client_ip, get_db, get_settings, require_lecturer

router = APIRouter(prefix="/lecturer", tags=["lecturer"])

_MIN_REASON_LEN = 5


class StartSessionIn(BaseModel):
    course_id: int
    duration_minutes: Optional[int] = Field(default=None, ge=1, le=180)


class CloseSessionIn(BaseModel):
    head_count: Optional[int] = Field(default=None, ge=0, le=1000)


class CsvIn(BaseModel):
    content: str


class ManualMarkIn(BaseModel):
    matric_no: Optional[str] = None
    student_id: Optional[int] = None
    reason: str = ""


class ExtendSessionIn(BaseModel):
    minutes: int = Field(default=5, ge=1, le=180)


class ReopenSessionIn(BaseModel):
    minutes: int = Field(default=5, ge=1, le=180)


class UnmarkIn(BaseModel):
    reason: str


class RestoreIn(BaseModel):
    reason: str


def _own_course(conn: sqlite3.Connection, course_id: int, lecturer_id: int) -> sqlite3.Row:
    row = conn.execute(
        "SELECT * FROM courses WHERE id = ? AND lecturer_id = ?", (course_id, lecturer_id)
    ).fetchone()
    if row is None:
        raise ApiError(404, Reason.NOT_FOUND)
    return row


def _own_session(conn: sqlite3.Connection, session_id: int, lecturer_id: int) -> sqlite3.Row:
    row = fetch_session(conn, session_id)
    if row is None or row["lecturer_id"] != lecturer_id:
        raise ApiError(404, Reason.SESSION_NOT_FOUND)
    return row


def _session_summary(conn: sqlite3.Connection, row: sqlite3.Row, moment=None) -> dict:
    moment = moment or utcnow()
    return {
        "id": row["id"],
        "course_id": row["course_id"],
        "course_code": row["course_code"],
        "course_title": row["course_title"],
        "started_at": row["started_at"],
        "expires_at": row["expires_at"],
        "closed_at": row["closed_at"],
        "head_count": row["head_count"],
        "status": session_state(row, moment),
        "checked_in_count": checked_in_count(conn, row["id"]),
        "enrolled_count": enrolled_count(conn, row["course_id"]),
    }


def _write_audit(
    conn: sqlite3.Connection,
    action: str,
    actor_id: int,
    session_id: int,
    student_id: int | None,
    reason: str,
    client_ip: str,
) -> None:
    conn.execute(
        """
        INSERT INTO audit_log (at, actor_id, action, session_id, student_id, reason, client_ip)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (iso(utcnow()), actor_id, action, session_id, student_id, reason, client_ip),
    )


@router.get("/courses")
def courses(
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    rows = conn.execute(
        "SELECT * FROM courses WHERE lecturer_id = ? ORDER BY code", (lecturer["id"],)
    ).fetchall()
    return {
        "courses": [
            {
                "id": row["id"],
                "code": row["code"],
                "title": row["title"],
                "enrolled_count": enrolled_count(conn, row["id"]),
            }
            for row in rows
        ]
    }


@router.post("/sessions")
def start_session(
    payload: StartSessionIn,
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    course = _own_course(conn, payload.course_id, lecturer["id"])
    moment = utcnow()

    open_row = conn.execute(
        "SELECT * FROM attendance_sessions WHERE course_id = ? AND status = 'open' ORDER BY started_at DESC",
        (course["id"],),
    ).fetchone()
    if open_row is not None:
        existing = _own_session(conn, int(open_row["id"]), lecturer["id"])
        if session_state(existing, moment) == "open":
            return {**_session_summary(conn, existing, moment), "reused": True}

    duration = payload.duration_minutes or settings.session_default_minutes
    expires = moment + timedelta(minutes=duration)
    cursor = conn.execute(
        """
        INSERT INTO attendance_sessions (course_id, lecturer_id, token, started_at, expires_at, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'open', ?)
        """,
        (course["id"], lecturer["id"], new_token(), iso(moment), iso(expires), iso(moment)),
    )
    record_event(conn, int(cursor.lastrowid), lecturer["id"], "started", f"{duration} minutes")
    conn.commit()
    row = _own_session(conn, int(cursor.lastrowid), lecturer["id"])
    return {**_session_summary(conn, row, moment), "reused": False}


@router.get("/sessions")
def sessions(
    course_id: Optional[int] = Query(default=None),
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    moment = utcnow()
    sql = """
        SELECT s.*, c.code AS course_code, c.title AS course_title
        FROM attendance_sessions s
        JOIN courses c ON c.id = s.course_id
        WHERE s.lecturer_id = ?
    """
    params: list[object] = [lecturer["id"]]
    if course_id is not None:
        sql += " AND s.course_id = ?"
        params.append(course_id)
    sql += " ORDER BY s.started_at DESC LIMIT 50"
    rows = conn.execute(sql, params).fetchall()
    return {"sessions": [_session_summary(conn, row, moment) for row in rows]}


@router.get("/dashboard-stats")
def dashboard_stats(
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    moment = utcnow()
    week_start = iso(moment - timedelta(days=7))
    sessions_this_week = conn.execute(
        "SELECT COUNT(*) AS total FROM attendance_sessions WHERE lecturer_id = ? AND started_at >= ?",
        (lecturer["id"], week_start),
    ).fetchone()["total"]

    closed = conn.execute(
        """
        SELECT s.id, s.course_id FROM attendance_sessions s
        WHERE s.lecturer_id = ? AND s.status = 'closed' AND s.started_at >= ?
        """,
        (lecturer["id"], week_start),
    ).fetchall()
    percentages = []
    for row in closed:
        enrolled = enrolled_count(conn, row["course_id"])
        if enrolled:
            percentages.append(checked_in_count(conn, row["id"]) / enrolled * 100)
    average = round(sum(percentages) / len(percentages)) if percentages else 0

    enrolled_total = conn.execute(
        """
        SELECT COUNT(*) AS total FROM roster r
        JOIN courses c ON c.id = r.course_id
        WHERE c.lecturer_id = ?
        """,
        (lecturer["id"],),
    ).fetchone()["total"]

    return {
        "sessions_this_week": int(sessions_this_week),
        "average_attendance_pct": int(average),
        "enrolled_total": int(enrolled_total),
    }


@router.get("/sessions/{session_id}/live")
def live(
    session_id: int,
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    moment = utcnow()
    check_ins = conn.execute(
        """
        SELECT a.recorded_at, u.full_name AS name, u.matric_no
        FROM attendance a
        JOIN users u ON u.id = a.student_id
        WHERE a.session_id = ? AND (a.voided_at IS NULL)
        ORDER BY a.recorded_at DESC, a.id DESC
        LIMIT 30
        """,
        (session_id,),
    ).fetchall()
    return {
        "id": row["id"],
        "course_code": row["course_code"],
        "course_title": row["course_title"],
        "status": session_state(row, moment),
        "started_at": row["started_at"],
        "expires_at": row["expires_at"],
        "enrolled_count": enrolled_count(conn, row["course_id"]),
        "checked_in_count": checked_in_count(conn, session_id),
        "rejected_count": rejected_count(conn, session_id),
        "rotate_seconds": settings.challenge_rotate_seconds,
        "head_count": row["head_count"],
        "check_ins": [
            {"name": item["name"], "matric_no": item["matric_no"], "recorded_at": item["recorded_at"]}
            for item in check_ins
        ],
        "attend_path": f"/attend?t={row['token']}",
    }


@router.get("/sessions/{session_id}/challenge")
def challenge(
    session_id: int,
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    state = session_state(row)
    if state != "open":
        raise ApiError(410, Reason.SESSION_CLOSED)
    payload = current_challenge(settings, row)
    payload["status"] = "open"
    return payload


@router.post("/sessions/{session_id}/close")
def close_session(
    session_id: int,
    payload: CloseSessionIn,
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
    ip: str = Depends(get_client_ip),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    if row["status"] == "open":
        conn.execute(
            "UPDATE attendance_sessions SET status = 'closed', closed_at = ?, head_count = ? WHERE id = ?",
            (iso(utcnow()), payload.head_count, session_id),
        )
        record_event(conn, session_id, lecturer["id"], "closed", "head count recorded" if payload.head_count is not None else "")
        _write_audit(conn, "close_session", lecturer["id"], session_id, None, "", ip)
        conn.commit()
    elif payload.head_count is not None:
        conn.execute(
            "UPDATE attendance_sessions SET head_count = ? WHERE id = ?", (payload.head_count, session_id)
        )
        conn.commit()
    updated = _own_session(conn, session_id, lecturer["id"])
    return _session_summary(conn, updated)


@router.post("/sessions/{session_id}/extend")
def extend_session(
    session_id: int,
    payload: ExtendSessionIn,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    moment = utcnow()
    if session_state(row, moment) != "open":
        raise ApiError(410, Reason.SESSION_CLOSED)
    current_end = parse_dt(row["expires_at"]) or moment
    new_end = max(current_end, moment) + timedelta(minutes=payload.minutes)
    conn.execute("UPDATE attendance_sessions SET expires_at = ? WHERE id = ?", (iso(new_end), session_id))
    record_event(conn, session_id, lecturer["id"], "extended", f"+{payload.minutes} minutes")
    conn.commit()
    updated = _own_session(conn, session_id, lecturer["id"])
    return _session_summary(conn, updated, moment)


@router.post("/sessions/{session_id}/reopen")
def reopen_session(
    session_id: int,
    payload: ReopenSessionIn,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    moment = utcnow()
    if session_state(row, moment) == "open":
        raise ApiError(409, Reason.INVALID_REQUEST, message="Session is already open")
    expires = moment + timedelta(minutes=payload.minutes)
    conn.execute(
        "UPDATE attendance_sessions SET status = 'open', closed_at = NULL, head_count = NULL, expires_at = ? WHERE id = ?",
        (iso(expires), session_id),
    )
    record_event(conn, session_id, lecturer["id"], "reopened", f"{payload.minutes} minutes")
    conn.commit()
    updated = _own_session(conn, session_id, lecturer["id"])
    return {**_session_summary(conn, updated, moment), "reopened": True}


@router.get("/sessions/{session_id}/roster")
def roster(
    session_id: int,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    students = conn.execute(
        """
        SELECT r.id, r.full_name AS name, r.matric_no, r.user_id,
               a.recorded_at, a.method, a.voided_at
        FROM roster r
        LEFT JOIN attendance a ON a.student_id = r.user_id AND a.session_id = ?
        WHERE r.course_id = ?
        ORDER BY r.full_name
        """,
        (session_id, row["course_id"]),
    ).fetchall()
    return {
        "students": [
            {
                "roster_id": item["id"],
                "student_id": item["user_id"],
                "name": item["name"],
                "matric_no": item["matric_no"],
                "checked_in": item["recorded_at"] is not None and item["voided_at"] is None,
                "recorded_at": item["recorded_at"],
                "method": item["method"],
                "voided": item["voided_at"] is not None,
            }
            for item in students
        ]
    }


@router.post("/sessions/{session_id}/attendance")
def manual_mark(
    session_id: int,
    payload: ManualMarkIn,
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
    ip: str = Depends(get_client_ip),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    reason = payload.reason.strip()
    if len(reason) < _MIN_REASON_LEN:
        raise ApiError(400, Reason.INVALID_REQUEST, message="Reason must be at least 5 characters")

    student = None
    if payload.matric_no:
        student = conn.execute(
            """
            SELECT r.*, u.id AS user_id_resolved FROM roster r
            LEFT JOIN users u ON u.id = r.user_id
            WHERE r.course_id = ? AND r.matric_no = ?
            """,
            (row["course_id"], payload.matric_no.strip().upper()),
        ).fetchone()
    elif payload.student_id is not None:
        student = conn.execute(
            """
            SELECT r.*, r.user_id AS user_id_resolved FROM roster r
            WHERE r.course_id = ? AND r.user_id = ?
            """,
            (row["course_id"], payload.student_id),
        ).fetchone()
    if student is None:
        raise ApiError(404, Reason.ROSTER_NOT_FOUND)

    student_id = student["user_id_resolved"] if "user_id_resolved" in student.keys() else student["user_id"]
    if student_id is None:
        raise ApiError(409, Reason.NOT_ENROLLED, message="Student has not registered yet")

    existing = conn.execute(
        "SELECT recorded_at, voided_at FROM attendance WHERE session_id = ? AND student_id = ?",
        (session_id, student_id),
    ).fetchone()
    if existing is not None and existing["voided_at"] is None:
        raise ApiError(409, Reason.ALREADY_RECORDED, recorded_at=existing["recorded_at"])

    recorded_at = iso(utcnow())
    if existing is not None:
        # Previously voided — restore by inserting a fresh record is not allowed;
        # use the restore endpoint. Here we reject if a non-voided row exists.
        raise ApiError(409, Reason.ALREADY_RECORDED, recorded_at=existing["recorded_at"])

    conn.execute(
        "INSERT INTO attendance (session_id, student_id, recorded_at, method, reason, manual) VALUES (?, ?, ?, 'manual', ?, 1)",
        (session_id, student_id, recorded_at, reason),
    )
    record_event(conn, session_id, lecturer["id"], "marked", f"{student['full_name']} · {reason}")
    _write_audit(conn, "manual_mark", lecturer["id"], session_id, student_id, reason, ip)
    conn.commit()
    return {
        "student_name": student["full_name"],
        "matric_no": student["matric_no"],
        "recorded_at": recorded_at,
        "reason": reason,
    }


@router.delete("/sessions/{session_id}/attendance/{student_id}")
def void_attendance(
    session_id: int,
    student_id: int,
    payload: UnmarkIn,
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
    ip: str = Depends(get_client_ip),
) -> dict:
    """Void (soft-delete) an attendance record. The row is kept; voided_at and void_reason are set."""
    row = _own_session(conn, session_id, lecturer["id"])
    reason = payload.reason.strip()
    if len(reason) < _MIN_REASON_LEN:
        raise ApiError(400, Reason.INVALID_REQUEST, message="Reason must be at least 5 characters")
    existing = conn.execute(
        """
        SELECT a.id, u.full_name, a.voided_at FROM attendance a
        JOIN users u ON u.id = a.student_id
        WHERE a.session_id = ? AND a.student_id = ?
        """,
        (session_id, student_id),
    ).fetchone()
    if existing is None:
        raise ApiError(404, Reason.NOT_FOUND)
    if existing["voided_at"] is not None:
        raise ApiError(409, Reason.INVALID_REQUEST, message="Record is already voided")
    conn.execute(
        "UPDATE attendance SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?",
        (iso(utcnow()), lecturer["id"], reason, existing["id"]),
    )
    record_event(conn, session_id, lecturer["id"], "voided", f"{existing['full_name']} · {reason}")
    _write_audit(conn, "void", lecturer["id"], session_id, student_id, reason, ip)
    conn.commit()
    return {
        "ok": True,
        "student_name": existing["full_name"],
        "checked_in_count": checked_in_count(conn, session_id),
        "enrolled_count": enrolled_count(conn, row["course_id"]),
    }


@router.post("/sessions/{session_id}/attendance/{student_id}/restore")
def restore_attendance(
    session_id: int,
    student_id: int,
    payload: RestoreIn,
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
    ip: str = Depends(get_client_ip),
) -> dict:
    """Restore a previously voided attendance record."""
    row = _own_session(conn, session_id, lecturer["id"])
    reason = payload.reason.strip()
    if len(reason) < _MIN_REASON_LEN:
        raise ApiError(400, Reason.INVALID_REQUEST, message="Reason must be at least 5 characters")
    existing = conn.execute(
        """
        SELECT a.id, u.full_name, a.voided_at FROM attendance a
        JOIN users u ON u.id = a.student_id
        WHERE a.session_id = ? AND a.student_id = ?
        """,
        (session_id, student_id),
    ).fetchone()
    if existing is None:
        raise ApiError(404, Reason.NOT_FOUND)
    if existing["voided_at"] is None:
        raise ApiError(409, Reason.INVALID_REQUEST, message="Record is not voided")
    conn.execute(
        "UPDATE attendance SET voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = ?",
        (existing["id"],),
    )
    record_event(conn, session_id, lecturer["id"], "restored", f"{existing['full_name']} · {reason}")
    _write_audit(conn, "restore", lecturer["id"], session_id, student_id, reason, ip)
    conn.commit()
    return {
        "ok": True,
        "student_name": existing["full_name"],
        "checked_in_count": checked_in_count(conn, session_id),
        "enrolled_count": enrolled_count(conn, row["course_id"]),
    }


def _report_payload(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    query: str = "",
    reason: str = "",
) -> dict:
    checked_rows = conn.execute(
        """
        SELECT u.full_name AS name, u.matric_no, a.student_id, a.recorded_at, a.method, a.reason,
               a.voided_at, a.void_reason
        FROM attendance a
        JOIN users u ON u.id = a.student_id
        WHERE a.session_id = ?
        ORDER BY a.recorded_at ASC, a.id ASC
        """,
        (row["id"],),
    ).fetchall()
    rejected_rows = conn.execute(
        """
        SELECT ra.created_at, ra.ip, ra.reason, ra.code_attempted,
               u.full_name AS name, u.matric_no
        FROM rejected_attempts ra
        LEFT JOIN users u ON u.id = ra.student_id
        WHERE ra.session_id = ?
        ORDER BY ra.created_at ASC, ra.id ASC
        """,
        (row["id"],),
    ).fetchall()
    audit_rows = conn.execute(
        """
        SELECT al.at, al.action, al.reason, al.client_ip,
               u.full_name AS actor_name
        FROM audit_log al
        LEFT JOIN users u ON u.id = al.actor_id
        WHERE al.session_id = ?
        ORDER BY al.at ASC, al.id ASC
        """,
        (row["id"],),
    ).fetchall()

    needle = query.strip().lower()
    checked = []
    for item in checked_rows:
        if needle and needle not in (item["name"] or "").lower() and needle not in (item["matric_no"] or "").lower():
            continue
        is_voided = item["voided_at"] is not None
        status = "voided" if is_voided else ("manual" if item["method"] == "manual" else "present")
        checked.append(
            {
                "student_id": item["student_id"],
                "name": item["name"],
                "matric_no": item["matric_no"],
                "recorded_at": item["recorded_at"],
                "method": item["method"],
                "reason": item["reason"],
                "status": status,
                "voided_at": item["voided_at"],
                "void_reason": item["void_reason"],
            }
        )
    rejected = [
        {
            "created_at": item["created_at"],
            "ip": item["ip"],
            "reason": item["reason"],
            "code_attempted": item["code_attempted"],
            "name": item["name"],
            "matric_no": item["matric_no"],
        }
        for item in rejected_rows
        if (not needle or needle in (item["name"] or "").lower() or needle in (item["matric_no"] or "").lower())
        and (not reason or item["reason"] == reason)
    ]

    enrolled = enrolled_count(conn, row["course_id"])
    checked_total = checked_in_count(conn, row["id"])
    manual_total = conn.execute(
        "SELECT COUNT(*) AS total FROM attendance WHERE session_id = ? AND method = 'manual' AND voided_at IS NULL",
        (row["id"],),
    ).fetchone()["total"]
    events = conn.execute(
        """
        SELECT e.action, e.detail, e.created_at, u.full_name AS actor
        FROM session_events e LEFT JOIN users u ON u.id = e.actor_id
        WHERE e.session_id = ? ORDER BY e.created_at ASC, e.id ASC
        """,
        (row["id"],),
    ).fetchall()
    return {
        "id": row["id"],
        "course_id": row["course_id"],
        "course_code": row["course_code"],
        "course_title": row["course_title"],
        "started_at": row["started_at"],
        "closed_at": row["closed_at"],
        "status": session_state(row),
        "head_count": row["head_count"],
        "enrolled_count": enrolled,
        "checked_in_count": checked_total,
        "rejected_count": rejected_count(conn, row["id"]),
        "manual_count": int(manual_total),
        "attendance_pct": round(checked_total / enrolled * 100) if enrolled else 0,
        "checked_in": checked,
        "rejected": rejected,
        "events": [dict(item) for item in events],
        "audit_log": [
            {
                "at": item["at"],
                "action": item["action"],
                "reason": item["reason"],
                "actor": item["actor_name"],
            }
            for item in audit_rows
        ],
        "insights": course_insights(conn, row),
    }


@router.get("/sessions/{session_id}/report")
def report(
    session_id: int,
    q: str = Query(default=""),
    reason: str = Query(default=""),
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    row = _own_session(conn, session_id, lecturer["id"])
    return _report_payload(conn, row, q, reason)


@router.get("/sessions/{session_id}/export.csv")
def export_csv(
    session_id: int,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> Response:
    row = _own_session(conn, session_id, lecturer["id"])
    payload = _report_payload(conn, row)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["Time", "Course code", "Course title", "Student", "Matric number", "Method", "Note", "Status"])
    for item in payload["checked_in"]:
        method_label = "Manual" if item["method"] == "manual" else "Checked in"
        writer.writerow(
            [
                item["recorded_at"],
                payload["course_code"],
                payload["course_title"],
                item["name"],
                item["matric_no"],
                method_label,
                item["reason"] or "",
                item["status"],
            ]
        )
    filename = f"{payload['course_code']}-{session_id}-attendance.csv"
    return Response(
        content=buffer.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/courses/{course_id}/enroll-csv")
def enroll_csv(
    course_id: int,
    payload: CsvIn,
    conn: sqlite3.Connection = Depends(get_db),
    lecturer: sqlite3.Row = Depends(require_lecturer),
) -> dict:
    course = _own_course(conn, course_id, lecturer["id"])
    reader = csv.reader(io.StringIO(payload.content))
    rows = list(reader)
    if not rows:
        raise ApiError(400, Reason.INVALID_REQUEST)

    start = 0
    header = [cell.strip().lower() for cell in rows[0]]
    if any("matric" in cell for cell in header) or any(cell in {"name", "full name", "student"} for cell in header):
        start = 1

    added = 0
    already = 0
    problems: list[dict] = []
    seen: set[str] = set()
    moment = iso(utcnow())

    for index in range(start, len(rows)):
        cells = [cell.strip() for cell in rows[index]]
        if not any(cells):
            continue
        line = index + 1
        matric = cells[0].upper() if cells else ""
        name = " ".join(cells[1].split()) if len(cells) > 1 else ""
        if not matric:
            problems.append({"line": line, "reason": "Matric number is missing"})
            continue
        if not name:
            problems.append({"line": line, "reason": "Student name is missing"})
            continue
        if matric in seen:
            already += 1
            continue
        seen.add(matric)
        existing = conn.execute(
            "SELECT id FROM roster WHERE course_id = ? AND matric_no = ?", (course["id"], matric)
        ).fetchone()
        if existing is not None:
            already += 1
            continue
        conn.execute(
            "INSERT INTO roster (course_id, matric_no, full_name, created_at) VALUES (?, ?, ?, ?)",
            (course["id"], matric, name, moment),
        )
        added += 1
    conn.commit()
    return {"added": added, "already_enrolled": already, "problems": problems}
