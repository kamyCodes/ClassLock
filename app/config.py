"""Runtime configuration for ClassLock.

Everything is environment-driven so the LAN deployment can be tuned without
code changes (see README.md). Defaults match the design pack.
"""

from __future__ import annotations

import ipaddress
import logging
import os
import socket
import sys
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DEFAULT_DB = BASE_DIR / "classlock.db"

# Example / dev default secret — prod startup rejects this value.
_DEV_SECRET = "classlock-development-secret"

log = logging.getLogger("classlock.config")


def _lan_cidr() -> str:
    """Return the /24 of the server's LAN address (best-effort)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
    except OSError:
        ip = "127.0.0.1"
    finally:
        sock.close()
    try:
        net = ipaddress.IPv4Network(f"{ip}/24", strict=False)
        return str(net)
    except ValueError:
        return "127.0.0.0/8"


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_list(name: str, default: tuple[str, ...]) -> tuple[str, ...]:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return tuple(part.strip() for part in raw.split(",") if part.strip())


def _validate_subnets(subnets: tuple[str, ...], app_env: str) -> tuple[str, ...]:
    """
    Validate every CIDR.  Rules:
    - 0.0.0.0/0 and ::/0 are always rejected (startup error).
    - Any prefix broader than /20 triggers a loud warning.
    Returns the validated tuple unchanged.
    """
    FORBIDDEN = {"0.0.0.0/0", "::/0"}
    for entry in subnets:
        entry_stripped = entry.strip()
        if entry_stripped in FORBIDDEN:
            sys.exit(
                f"[ClassLock] FATAL: ALLOWED_SUBNETS contains '{entry_stripped}' which "
                "would allow any address.  Remove it and set a real classroom CIDR."
            )
        try:
            net = ipaddress.ip_network(entry_stripped, strict=False)
        except ValueError:
            sys.exit(
                f"[ClassLock] FATAL: ALLOWED_SUBNETS contains invalid CIDR '{entry_stripped}'."
            )
        if net.prefixlen < 20:
            log.warning(
                "CLASSLOCK WARNING: subnet %s is broader than /20 — it allows a very "
                "large address range.  Consider tightening ALLOWED_SUBNETS.",
                entry_stripped,
            )
    return subnets


@dataclass(slots=True)
class Settings:
    database_path: Path = DEFAULT_DB
    secret_key: str = _DEV_SECRET
    app_env: str = "dev"
    allow_loopback: bool = True
    session_default_minutes: int = 3
    challenge_rotate_seconds: int = 30
    challenge_accept_previous: bool = True
    challenge_max_attempts: int = 5
    login_max_attempts: int = 5
    login_lockout_seconds: int = 300
    auth_session_hours: int = 12
    classroom_networks: tuple[str, ...] = field(default_factory=lambda: ("127.0.0.0/8", "::1/128"))
    attend_rate_limit: int = 15
    attend_rate_window_seconds: int = 60
    session_info_rate_limit: int = 60
    enroll_min_password_length: int = 8
    attempt_log_retention_days: int = 90

    @classmethod
    def from_env(cls) -> "Settings":
        secret = os.environ.get("SECRET_KEY", "").strip()
        if not secret:
            secret_file = BASE_DIR.parent / ".classlock_secret"
            if secret_file.exists():
                secret = secret_file.read_text(encoding="utf-8").strip()
        secret = secret or _DEV_SECRET

        app_env = os.environ.get("APP_ENV", "dev").strip().lower()
        allow_loopback_default = True if app_env != "prod" else False
        allow_loopback = _env_bool("ALLOW_LOOPBACK", allow_loopback_default)

        # --- ALLOWED_SUBNETS / CLASSROOM_NETWORKS ---
        # Honour the existing env var name too so existing deployments don't break.
        raw_subnets = os.environ.get("ALLOWED_SUBNETS", "").strip() or \
                      os.environ.get("CLASSROOM_NETWORKS", "").strip()

        if app_env == "prod":
            # In prod, refuse to start without an explicit subnet list.
            if not raw_subnets:
                sys.exit(
                    "[ClassLock] FATAL: APP_ENV=prod requires ALLOWED_SUBNETS to be set "
                    "explicitly.  Example:\n"
                    "  ALLOWED_SUBNETS=192.168.1.0/24\n"
                    "Run 'python scripts/show_lan_ip.py' to find the right value."
                )
            # In prod, refuse to start with the default dev secret.
            if secret == _DEV_SECRET:
                sys.exit(
                    "[ClassLock] FATAL: APP_ENV=prod requires SECRET_KEY to be set to a "
                    "real random value (not the development default).  Generate one with:\n"
                    "  python -c \"import secrets; print(secrets.token_hex(32))\""
                )
            # In prod, disable mock mode guard handled at import time — no action needed here.

        if raw_subnets:
            subnets_list = tuple(p.strip() for p in raw_subnets.split(",") if p.strip())
        else:
            # Dev default: detected LAN /24 plus loopback if enabled.
            lan = _lan_cidr()
            subnets_list = (lan,)
            if allow_loopback:
                subnets_list = ("127.0.0.0/8", "::1/128") + subnets_list

        # Always validate (this will sys.exit on 0.0.0.0/0 etc.)
        subnets_list = _validate_subnets(subnets_list, app_env)

        # Log what we're using.
        log.info("ClassLock allowed subnets: %s", ", ".join(subnets_list))

        return cls(
            database_path=Path(os.environ.get("DATABASE_PATH", str(DEFAULT_DB))),
            secret_key=secret,
            app_env=app_env,
            allow_loopback=allow_loopback,
            session_default_minutes=_env_int("SESSION_DEFAULT_MINUTES", 3),
            challenge_rotate_seconds=max(5, _env_int("CHALLENGE_ROTATE_SECONDS", 30)),
            challenge_accept_previous=_env_bool("CHALLENGE_ACCEPT_PREVIOUS", True),
            challenge_max_attempts=max(1, _env_int("CHALLENGE_MAX_ATTEMPTS", 5)),
            login_max_attempts=max(1, _env_int("LOGIN_MAX_ATTEMPTS", 5)),
            login_lockout_seconds=max(1, _env_int("LOGIN_LOCKOUT_SECONDS", 300)),
            auth_session_hours=max(1, _env_int("AUTH_SESSION_HOURS", 12)),
            classroom_networks=subnets_list,
            attend_rate_limit=max(1, _env_int("ATTEND_RATE_LIMIT", 15)),
            attend_rate_window_seconds=max(1, _env_int("ATTEND_RATE_WINDOW_SECONDS", 60)),
            session_info_rate_limit=max(1, _env_int("SESSION_INFO_RATE_LIMIT", 60)),
            enroll_min_password_length=max(6, _env_int("ENROLL_MIN_PASSWORD_LENGTH", 8)),
            attempt_log_retention_days=max(1, _env_int("ATTEMPT_LOG_RETENTION_DAYS", 90)),
        )
