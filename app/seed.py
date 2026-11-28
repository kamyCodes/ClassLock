"""Create a realistic local dataset for demos and manual testing.

    python -m app.seed [--reset]

Lecturer:  okoro@classlock.local / lecturer1234
Students:  matric numbers on each course roster, password student1234
           (Ada Obi, 21/0123 is deliberately left unregistered so the
           registration flow can be tried end to end.)
"""

from __future__ import annotations

import argparse
import random
import sqlite3
from datetime import timedelta
from pathlib import Path

from .config import DEFAULT_DB
from .db import connect, init_db
from .security import hash_password
from .services import iso, utcnow

FIRST_NAMES = [
    "Ada", "Ifeoma", "Tunde", "Grace", "Emeka", "Amara", "Yusuf", "Ngozi",
    "Kelechi", "Chidi", "Fatima", "Bola", "Nnamdi", "Zainab", "Segun", "Chioma",
    "Ibrahim", "Funke", "Obinna", "Halima", "Damilola", "Uche", "Aisha", "Femi",
    "Chinelo", "Musa", "Temi", "Ifeanyi", "Kemi", "Sadiq", "Nneka", "Bayo",
    "Hauwa", "Chinedu", "Yemi", "Oluwaseun", "Adaeze", "Bashir", "Tola", "Ikenna",
]
LAST_NAMES = [
    "Obi", "Chukwuemeka-Adebayo", "Bakare", "Etim", "Nwosu", "Eze", "Danjuma", "Ibe",
    "Anosike", "Okonkwo", "Bello", "Adeyemi", "Okafor", "Yusuf", "Adebayo", "Nwachukwu",
    "Suleiman", "Oladipo", "Ezeani", "Abubakar", "Ojo", "Ezeoha", "Mohammed", "Alabi",
    "Onu", "Sanusi", "Afolabi", "Uzo", "Oyelaran", "Musa", "Ijeoma", "Balogun",
]

COURSES = [
    ("BIO101", "Introduction to Biology", 48),
    ("CHM102", "General Chemistry", 80),
    ("PHY103", "Mechanics", 86),
]


def _roster_names(count: int, rng: random.Random) -> list[tuple[str, str]]:
    names: list[tuple[str, str]] = []
    used: set[tuple[str, str]] = set()
    while len(names) < count:
        pair = (rng.choice(FIRST_NAMES), rng.choice(LAST_NAMES))
        if pair in used:
            continue
        used.add(pair)
        names.append(pair)
    return names


def seed(db_path: Path | str = DEFAULT_DB, reset: bool = False) -> dict:
    init_db(db_path)
    conn = connect(db_path)
    try:
        if reset:
            for table in (
                "rate_events", "session_attempts", "rejected_attempts", "attendance",
                "attendance_sessions", "roster", "courses", "auth_sessions", "users",
            ):
                conn.execute(f"DELETE FROM {table}")
            conn.commit()

        if conn.execute("SELECT 1 FROM users WHERE role = 'lecturer'").fetchone():
            return {"created": False}

        rng = random.Random(1187)
        now = utcnow()
        lecturer_hash = hash_password("lecturer1234")
        student_hash = hash_password("student1234")

        cursor = conn.execute(
            "INSERT INTO users (role, full_name, email, matric_no, password_hash, created_at) VALUES ('lecturer', ?, ?, NULL, ?, ?)",
            ("Dr. Chinedu Okoro", "okoro@classlock.local", lecturer_hash, iso(now)),
        )
        lecturer_id = int(cursor.lastrowid)

        for order, (code, title, size) in enumerate(COURSES):
            cursor = conn.execute(
                "INSERT INTO courses (code, title, lecturer_id, created_at) VALUES (?, ?, ?, ?)",
                (code, title, lecturer_id, iso(now)),
            )
            course_id = int(cursor.lastrowid)
            names = _roster_names(size, rng)
            for index, (first, last) in enumerate(names):
                matric = f"21/{1000 + order * 300 + index:04d}"
                full_name = f"{first} {last}"
                if order == 0 and index == 0:
                    full_name = "Ada Obi"
                    matric = "21/0123"
                user_id = None
                if not (order == 0 and index == 0):
                    ucur = conn.execute(
                        "INSERT INTO users (role, full_name, email, matric_no, password_hash, created_at) VALUES ('student', ?, NULL, ?, ?, ?)",
                        (full_name, matric, student_hash, iso(now)),
                    )
                    user_id = int(ucur.lastrowid)
                conn.execute(
                    "INSERT INTO roster (course_id, matric_no, full_name, user_id, created_at) VALUES (?, ?, ?, ?, ?)",
                    (course_id, matric, full_name, user_id, iso(now)),
                )

            # A few closed sessions during the last week with believable turnout.
            turnout = [0.92, 0.86, 0.80, 0.75, 0.9]
            for offset, ratio in enumerate(turnout[: 2 + order % 3]):
                started = now - timedelta(days=1 + offset, hours=order)
                ended = started + timedelta(minutes=10)
                scur = conn.execute(
                    """
                    INSERT INTO attendance_sessions
                        (course_id, lecturer_id, token, started_at, expires_at, status, closed_at, head_count, created_at)
                    VALUES (?, ?, ?, ?, ?, 'closed', ?, NULL, ?)
                    """,
                    (
                        course_id,
                        lecturer_id,
                        f"seed-{course_id}-{offset}-{rng.randrange(10**8):08d}",
                        iso(started),
                        iso(ended),
                        iso(ended),
                        iso(started),
                    ),
                )
                session_id = int(scur.lastrowid)
                students = conn.execute(
                    "SELECT user_id FROM roster WHERE course_id = ? AND user_id IS NOT NULL", (course_id,)
                ).fetchall()
                take = int(round(size * ratio))
                for row in students[:take]:
                    conn.execute(
                        "INSERT INTO attendance (session_id, student_id, recorded_at, method) VALUES (?, ?, ?, 'self')",
                        (session_id, row["user_id"], iso(started + timedelta(minutes=rng.randint(0, 5)))),
                    )
        conn.commit()
        return {"created": True, "lecturer": "okoro@classlock.local", "password": "lecturer1234"}
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed ClassLock demo data")
    parser.add_argument("--db", default=str(DEFAULT_DB))
    parser.add_argument("--reset", action="store_true")
    args = parser.parse_args()
    result = seed(args.db, reset=args.reset)
    if result.get("created"):
        print("Seeded ClassLock.")
        print("Lecturer: okoro@classlock.local / lecturer1234")
        print("Student:  register with a roster matric number (e.g. 21/0123, BIO101) and any password with 8+ characters, letters and digits.")
    else:
        print("Database already has a lecturer; nothing seeded. Use --reset to rebuild.")


if __name__ == "__main__":
    main()
