"""Domain helpers: challenges, classroom network, counters, rate limits."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import math
import sqlite3
from datetime import datetime, timedelta, timezone

from .config import Settings


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    moment = datetime.fromisoformat(text)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc)


def first_name(full_name: str) -> str:
    parts = [part for part in str(full_name).split() if part]
    return parts[0] if parts else str(full_name)


def user_payload(row: sqlite3.Row | dict) -> dict:
    full_name = row["full_name"]
    return {
        "id": row["id"],
        "role": row["role"],
        "full_name": full_name,
        "first_name": first_name(full_name),
        "matric_no": row["matric_no"] if "matric_no" in row.keys() else None,
    }


def rotation_window(started_at: datetime, rotate_seconds: int, moment: datetime) -> int:
    rotate = max(1, int(rotate_seconds))
    return max(0, int((moment - started_at).total_seconds() // rotate))


def challenge_code(secret: str, session_id: int, window: int) -> str:
    """Deterministic code per rotation window.

    Deriving the code from a secret keeps the projector honest across a server
    restart: the code valid right now is the same code before and after restart,
    so a stale code can never be shown as if it were current.
    """
    message = f"classlock:{session_id}:{window}".encode("utf-8")
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return f"{int.from_bytes(digest[:4], 'big') % 10000:04d}"


def current_challenge(settings: Settings, session_row: sqlite3.Row, moment: datetime | None = None) -> dict:
    moment = moment or utcnow()
    rotate = max(1, int(settings.challenge_rotate_seconds))
    started = parse_dt(session_row["started_at"]) or moment
    window = rotation_window(started, rotate, moment)
    window_end = started + timedelta(seconds=(window + 1) * rotate)
    return {
        "code": challenge_code(settings.secret_key, session_row["id"], window),
        "seconds_remaining": max(0, math.ceil((window_end - moment).total_seconds())),
        "expires_at": iso(window_end),
        "rotate_seconds": rotate,
    }


def code_is_valid(settings: Settings, session_row: sqlite3.Row, submitted: str, moment: datetime | None = None) -> bool:
    moment = moment or utcnow()
    candidate = str(submitted or "").strip()
    if not candidate.isdigit() or len(candidate) != 4:
        return False
    rotate = max(1, int(settings.challenge_rotate_seconds))
    started = parse_dt(session_row["started_at"]) or moment
    window = rotation_window(started, rotate, moment)
    secret = settings.secret_key
    if hmac.compare_digest(candidate, challenge_code(secret, session_row["id"], window)):
        return True
    if settings.challenge_accept_previous and window >= 1:
        return hmac.compare_digest(candidate, challenge_code(secret, session_row["id"], window - 1))
    return False


def session_state(session_row: sqlite3.Row, moment: datetime | None = None) -> str:
    """open | expired | closed, computed without mutating stored status."""
    moment = moment or utcnow()
    if session_row["status"] == "closed":
        return "closed"
    expires_at = parse_dt(session_row["expires_at"])
    if expires_at is not None and expires_at <= moment:
        return "expired"
    return "open"


def normalized_ipv4(host: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        address = ipaddress.ip_address(str(host).strip())
    except ValueError:
        return None
    if address.version == 6 and address.ipv4_mapped is not None:
        return address.ipv4_mapped
    return address


def is_classroom_ip(host: str | None, networks: tuple[str, ...] | list[str]) -> bool:
    address = normalized_ipv4(host or "")
    if address is None:
        return False
    for entry in networks:
        try:
            network = ipaddress.ip_network(str(entry), strict=False)
        except ValueError:
            continue
        if network.version == address.version and address in network:
            return True
    return False


def hit_rate_limit(
    conn: sqlite3.Connection,
    key: str,
    limit: int,
    window_seconds: int,
    moment: datetime,
) -> int | None:
    """Return retry-after seconds when the limit is exceeded; otherwise record a hit."""
    cutoff = iso(moment - timedelta(seconds=window_seconds))
    conn.execute("DELETE FROM rate_events WHERE created_at < ?", (iso(moment - timedelta(days=1)),))
    row = conn.execute(
        "SELECT COUNT(*) AS total, MIN(created_at) AS first_at FROM rate_events WHERE key = ? AND created_at >= ?",
        (key, cutoff),
    ).fetchone()
    if row["total"] >= limit:
        first_at = parse_dt(row["first_at"]) or moment
        retry = int(window_seconds - (moment - first_at).total_seconds())
        return max(1, min(window_seconds, retry))
    conn.execute("INSERT INTO rate_events (key, created_at) VALUES (?, ?)", (key, iso(moment)))
    conn.commit()
    return None


def enrolled_count(conn: sqlite3.Connection, course_id: int) -> int:
    row = conn.execute("SELECT COUNT(*) AS total FROM roster WHERE course_id = ?", (course_id,)).fetchone()
    return int(row["total"])


def checked_in_count(conn: sqlite3.Connection, session_id: int) -> int:
    row = conn.execute(
        "SELECT COUNT(*) AS total FROM attendance WHERE session_id = ? AND voided_at IS NULL", (session_id,)
    ).fetchone()
    return int(row["total"])


def rejected_count(conn: sqlite3.Connection, session_id: int) -> int:
    row = conn.execute(
        "SELECT COUNT(*) AS total FROM rejected_attempts WHERE session_id = ?", (session_id,)
    ).fetchone()
    return int(row["total"])


def attendance_payload(conn: sqlite3.Connection, session_row: sqlite3.Row, student_row: sqlite3.Row, recorded_at: str) -> dict:
    return {
        "course_code": session_row["course_code"],
        "course_title": session_row["course_title"],
        "recorded_at": recorded_at,
        "student_name": student_row["full_name"],
        "matric_no": student_row["matric_no"],
    }


def fetch_session(conn: sqlite3.Connection, session_id: int) -> sqlite3.Row | None:
    return conn.execute(
        """
        SELECT s.*, c.code AS course_code, c.title AS course_title
        FROM attendance_sessions s
        JOIN courses c ON c.id = s.course_id
        WHERE s.id = ?
        """,
        (session_id,),
    ).fetchone()


def fetch_session_by_token(conn: sqlite3.Connection, token: str) -> sqlite3.Row | None:
    return conn.execute(
        """
        SELECT s.*, c.code AS course_code, c.title AS course_title
        FROM attendance_sessions s
        JOIN courses c ON c.id = s.course_id
        WHERE s.token = ?
        """,
        (token,),
    ).fetchone()
