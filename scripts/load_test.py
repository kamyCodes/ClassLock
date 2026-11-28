#!/usr/bin/env python3
"""Burst test: N students submit the same code at once against real uvicorn.

    python scripts/load_test.py --students 300

Creates a temporary database and server, pre-creates student sessions so the
test measures the check-in write path rather than PBKDF2. Exits non-zero when any
request fails.
"""
from __future__ import annotations

import argparse
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.db import connect, init_db  # noqa: E402
from app.security import COOKIE_NAME, hash_password, hash_token, new_token  # noqa: E402
from app.services import challenge_code, iso, utcnow  # noqa: E402


def free_port() -> int:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def prepare(db_path: Path, students: int, secret: str) -> tuple[int, str, str, list[str]]:
    init_db(db_path)
    conn = connect(db_path)
    try:
        now = utcnow()
        cursor = conn.execute(
            "INSERT INTO users (role, full_name, email, password_hash, created_at) VALUES ('lecturer', 'Load Lecturer', 'load@test.local', ?, ?)",
            (hash_password("loadpass123"), iso(now)),
        )
        lecturer_id = int(cursor.lastrowid)
        cursor = conn.execute(
            "INSERT INTO courses (code, title, lecturer_id, created_at) VALUES ('LOAD101', 'Load Test', ?, ?)",
            (lecturer_id, iso(now)),
        )
        course_id = int(cursor.lastrowid)
        student_hash = hash_password("loadpass123")
        tokens: list[str] = []
        for index in range(students):
            cursor = conn.execute(
                "INSERT INTO users (role, full_name, matric_no, password_hash, created_at) VALUES ('student', ?, ?, ?, ?)",
                (f"Student {index:03d}", f"L/{index:04d}", student_hash, iso(now)),
            )
            student_id = int(cursor.lastrowid)
            conn.execute(
                "INSERT INTO roster (course_id, matric_no, full_name, user_id, created_at) VALUES (?, ?, ?, ?, ?)",
                (course_id, f"L/{index:04d}", f"Student {index:03d}", student_id, iso(now)),
            )
            token = new_token()
            tokens.append(token)
            conn.execute(
                "INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
                (hash_token(token), student_id, iso(now), iso(now + timedelta(hours=2))),
            )
        cursor = conn.execute(
            """INSERT INTO attendance_sessions (course_id, lecturer_id, token, started_at, expires_at, status, created_at)
               VALUES (?, ?, ?, ?, ?, 'open', ?)""",
            (course_id, lecturer_id, "load-token", iso(now), iso(now + timedelta(minutes=15)), iso(now)),
        )
        session_id = int(cursor.lastrowid)
        conn.commit()
        return session_id, challenge_code(secret, session_id, 0), "load-token", tokens
    finally:
        conn.close()


def wait_ready(url: str, timeout: float = 20.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except OSError:
            pass
        time.sleep(0.2)
    raise RuntimeError("server did not become ready")


def submit(base: str, session_token: str, code: str, cookie: str) -> tuple[int, float, str]:
    body = json.dumps({"token": session_token, "code": code}).encode()
    request = urllib.request.Request(
        f"{base}/api/student/attend",
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "Cookie": f"{COOKIE_NAME}={cookie}"},
    )
    start = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            response.read()
            return response.status, (time.perf_counter() - start) * 1000, ""
    except urllib.error.HTTPError as error:
        try:
            detail = error.read().decode(errors="replace")[:160]
        except OSError:
            detail = "server closed the response"
        return error.code, (time.perf_counter() - start) * 1000, detail
    except OSError as error:
        return 0, (time.perf_counter() - start) * 1000, str(error)


def main() -> int:
    parser = argparse.ArgumentParser(description="ClassLock 300-student burst test")
    parser.add_argument("--students", type=int, default=300)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()

    secret = "load-test-secret"
    port = free_port()
    temp = tempfile.TemporaryDirectory(prefix="classlock-load-")
    db_path = Path(temp.name) / "load.db"
    session_id, code, session_token, cookies = prepare(db_path, args.students, secret)
    env = {
        **os.environ,
        "DATABASE_PATH": str(db_path),
        "SECRET_KEY": secret,
        "CHALLENGE_ROTATE_SECONDS": "300",
        "ATTEND_RATE_LIMIT": "100000",
        "ATTEND_RATE_WINDOW_SECONDS": "60",
        "SESSION_DEFAULT_MINUTES": "15",
    }
    server_log = Path(temp.name) / "server.log"
    server = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=server_log.open("w", encoding="utf-8"),
    )
    base = f"http://127.0.0.1:{port}"
    try:
        wait_ready(f"{base}/api/health")
        started = time.perf_counter()
        with ThreadPoolExecutor(max_workers=min(300, args.students)) as pool:
            results = list(pool.map(lambda cookie: submit(base, session_token, code, cookie), cookies))
        elapsed = (time.perf_counter() - started) * 1000
        statuses = {}
        for status, _, _ in results:
            statuses[status] = statuses.get(status, 0) + 1
        latencies = sorted(item[1] for item in results)
        p50 = latencies[len(latencies) // 2]
        p95 = latencies[int(len(latencies) * 0.95) - 1]
        failures = [item for item in results if item[0] != 200]
        print(f"session={session_id} students={args.students} elapsed={elapsed:.0f}ms")
        print(f"statuses={statuses} p50={p50:.0f}ms p95={p95:.0f}ms max={latencies[-1]:.0f}ms")
        if failures:
            print("server log tail:")
            print("\n".join(server_log.read_text(encoding="utf-8", errors="replace").splitlines()[-12:]))
        for item in failures[:5]:
            print(f"  failure {item[0]}: {item[2]}")
        return 0 if not failures else 1
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
        if args.keep:
            print(f"database kept at {db_path}")
        else:
            temp.cleanup()


if __name__ == "__main__":
    raise SystemExit(main())
