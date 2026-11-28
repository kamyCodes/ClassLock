#!/usr/bin/env python3
"""One-command classroom server for lecturers.

    python launch.py [--port 8000] [--no-browser]

Starts the FastAPI app on the LAN, prints the phone URL, opens the dashboard and
persists a random SECRET_KEY in .classlock_secret so challenge codes survive a
restart. Nothing here changes the app's security model.
"""
from __future__ import annotations

import argparse
import os
import secrets
import socket
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SECRET_FILE = ROOT / ".classlock_secret"


def lan_address() -> str:
    """Best-effort LAN address; the UDP connect only asks the OS for a route."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def ensure_secret() -> str:
    if os.environ.get("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    if SECRET_FILE.exists():
        value = SECRET_FILE.read_text(encoding="utf-8").strip()
        if value:
            return value
    value = secrets.token_hex(32)
    SECRET_FILE.write_text(value + "\n", encoding="utf-8")
    try:
        SECRET_FILE.chmod(0o600)
    except OSError:
        pass
    return value


def main() -> None:
    parser = argparse.ArgumentParser(description="Start ClassLock on the classroom LAN")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    os.environ.setdefault("SECRET_KEY", ensure_secret())
    ip = lan_address()
    local_url = f"http://127.0.0.1:{args.port}"
    phone_url = f"http://{ip}:{args.port}"
    print("ClassLock is starting")
    print(f"  This computer: {local_url}")
    print(f"  Phones on Wi-Fi: {phone_url}/login")
    print(f"  Keep this window open. Firewall: allow TCP {args.port} on private networks.")
    print(f"  Secret: {'stored in .classlock_secret' if SECRET_FILE.exists() else 'from environment'}")

    if not args.no_browser:
        threading.Timer(1.2, lambda: webbrowser.open(f"{phone_url}/lecturer")).start()

    import uvicorn

    from app.main import app

    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
