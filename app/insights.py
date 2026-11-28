"""Course-level attendance insights and neutral integrity signals."""
from __future__ import annotations

import sqlite3

from .services import checked_in_count, enrolled_count, parse_dt


def course_insights(conn: sqlite3.Connection, session_row: sqlite3.Row) -> dict:
    course_id = session_row["course_id"]
    session_rows = conn.execute(
        """
        SELECT s.id, s.started_at, s.expires_at, s.status
        FROM attendance_sessions s
        WHERE s.course_id = ?
        ORDER BY s.started_at DESC LIMIT 12
        """,
        (course_id,),
    ).fetchall()
    enrolled = enrolled_count(conn, course_id)
    trend = []
    for item in reversed(session_rows):
        checked = checked_in_count(conn, item["id"])
        trend.append(
            {
                "id": item["id"],
                "started_at": item["started_at"],
                "checked_in_count": checked,
                "enrolled_count": enrolled,
                "attendance_pct": round(checked / enrolled * 100) if enrolled else 0,
            }
        )

    total_sessions = conn.execute(
        "SELECT COUNT(*) AS total FROM attendance_sessions WHERE course_id = ?", (course_id,)
    ).fetchone()["total"]
    roster_rows = conn.execute(
        """
        SELECT r.full_name AS name, r.matric_no,
               COUNT(DISTINCT CASE WHEN s.course_id = r.course_id THEN a.session_id END) AS attended
        FROM roster r
        LEFT JOIN attendance a ON a.student_id = r.user_id
        LEFT JOIN attendance_sessions s ON s.id = a.session_id
        WHERE r.course_id = ? AND r.user_id IS NOT NULL
        GROUP BY r.id
        ORDER BY attended ASC, r.full_name ASC
        """,
        (course_id,),
    ).fetchall()
    at_risk = []
    if total_sessions >= 2:
        for item in roster_rows:
            rate = round(int(item["attended"]) / total_sessions * 100)
            if rate < 75:
                at_risk.append(
                    {
                        "name": item["name"],
                        "matric_no": item["matric_no"],
                        "attended": int(item["attended"]),
                        "sessions": int(total_sessions),
                        "rate": rate,
                    }
                )

    cluster_rows = conn.execute(
        """
        SELECT COUNT(*) AS check_ins FROM attendance
        WHERE session_id = ? AND ip IS NOT NULL
        GROUP BY ip HAVING COUNT(*) >= 3 ORDER BY check_ins DESC
        """,
        (session_row["id"],),
    ).fetchall()
    moments = [
        parse_dt(item["recorded_at"])
        for item in conn.execute(
            "SELECT recorded_at FROM attendance WHERE session_id = ? ORDER BY recorded_at",
            (session_row["id"],),
        ).fetchall()
    ]
    burst = 0
    for index, moment in enumerate(moments):
        if moment is None:
            continue
        window = [later for later in moments[index:] if later and (later - moment).total_seconds() <= 15]
        burst = max(burst, len(window))

    return {
        "trend": trend,
        "at_risk": at_risk[:8],
        "sessions": int(total_sessions),
        "integrity": {
            "clusters": [{"check_ins": int(item["check_ins"])} for item in cluster_rows],
            "burst_check_ins": burst,
        },
    }
