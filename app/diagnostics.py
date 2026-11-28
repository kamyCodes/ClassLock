"""Local-only diagnostics for an offline installation.

    python -m app.diagnostics [--json]

Prints no secrets and makes no network requests. Use it when a lecturer reports
that the server is not behaving: it reports the database, secret state, data
counts and the address phones should use.
"""
from __future__ import annotations

import argparse
import json
import socket
import sqlite3
from dataclasses import replace
from pathlib import Path

from .config import DEFAULT_DB, Settings
from .db import connect


def lan_address() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def collect(settings: Settings) -> dict:
    path = Path(settings.database_path)
    result: dict = {
        "database_path": str(path),
        "database_exists": path.exists(),
        "secret_configured": settings.secret_key != "classlock-development-secret",
        "lan_url": f"http://{lan_address()}:8000",
        "schema": {},
        "counts": {},
        "integrity": "not checked",
    }
    if not path.exists():
        return result
    conn: sqlite3.Connection = connect(path)
    try:
        result["integrity"] = conn.execute("PRAGMA integrity_check").fetchone()[0]
        result["schema"] = {
            "session_events": bool(
                conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'session_events'").fetchone()
            ),
            "attendance_ip": "ip"
            in {row["name"] for row in conn.execute("PRAGMA table_info(attendance)").fetchall()},
        }
        for table in ("users", "courses", "roster", "attendance_sessions", "attendance"):
            result["counts"][table] = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        last = conn.execute(
            "SELECT id, started_at, status FROM attendance_sessions ORDER BY started_at DESC LIMIT 1"
        ).fetchone()
        result["latest_session"] = dict(last) if last else None
    finally:
        conn.close()
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="ClassLock local diagnostics")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--db", default=str(DEFAULT_DB))
    args = parser.parse_args()
    settings = Settings.from_env()
    if args.db != str(DEFAULT_DB):
        settings = replace(settings, database_path=Path(args.db))
    result = collect(settings)
    if args.json:
        print(json.dumps(result, indent=2))
        return
    print("ClassLock diagnostics")
    print(f"  Database:  {result['database_path']} ({'found' if result['database_exists'] else 'missing'})")
    print(f"  Integrity: {result['integrity']}")
    print(f"  Secret:    {'configured' if result['secret_configured'] else 'DEFAULT — set SECRET_KEY'}")
    print(f"  LAN URL:   {result['lan_url']}/login")
    print(f"  Counts:    {result['counts']}")
    print(f"  Schema:    {result['schema']}")
    if result.get("latest_session"):
        print(f"  Latest:    session {result['latest_session']['id']} · {result['latest_session']['status']}")


if __name__ == "__main__":
    main()
