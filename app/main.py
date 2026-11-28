"""ClassLock application factory: API routers, pretty routes, static files."""

from __future__ import annotations

import logging
import sqlite3
from pathlib import Path
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from .api import auth, lecturer, student
from .config import STATIC_DIR, Settings
from .db import connect, ensure_column, init_db, table_exists
from .errors import ApiError, api_error_handler, validation_error_handler
from .security import COOKIE_NAME, hash_token
from .services import parse_dt, utcnow

log = logging.getLogger("classlock.main")

PAGES = {
    "/login": "login.html",
    "/register": "register.html",
    "/attend": "attend.html",
    "/student": "student.html",
    "/lecturer": "lecturer.html",
    "/lecturer/course": "course.html",
    "/lecturer/report": "report.html",
    "/components": "components.html",
    "/not-found": "not-found.html",
    "/session-unavailable": "not-found.html",
}


def _prepare_database(path: Path) -> None:
    init_db(path)
    conn = connect(path)
    try:
        # Existing additive migrations
        ensure_column(conn, "attendance_sessions", "head_count", "INTEGER")
        ensure_column(conn, "attendance", "ip", "TEXT")
        # Phase 3: voiding columns
        ensure_column(conn, "attendance", "manual", "INTEGER NOT NULL DEFAULT 0")
        ensure_column(conn, "attendance", "voided_at", "TEXT")
        ensure_column(conn, "attendance", "voided_by", "INTEGER REFERENCES users(id) ON DELETE SET NULL")
        ensure_column(conn, "attendance", "void_reason", "TEXT")
        # Phase 3: audit_log table (created by SCHEMA if new DB; ensure here for existing DBs)
        if not table_exists(conn, "audit_log"):
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS audit_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    at TEXT NOT NULL,
                    actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                    action TEXT NOT NULL,
                    session_id INTEGER REFERENCES attendance_sessions(id) ON DELETE SET NULL,
                    student_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                    reason TEXT,
                    client_ip TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_audit_log_session ON audit_log(session_id, at);
                """
            )
            conn.commit()
    finally:
        conn.close()


def _role_for_request(conn: sqlite3.Connection, request: Request) -> str | None:
    raw = request.cookies.get(COOKIE_NAME)
    if not raw:
        return None
    row = conn.execute(
        "SELECT u.role, a.expires_at FROM auth_sessions a JOIN users u ON u.id = a.user_id WHERE a.token_hash = ?",
        (hash_token(raw),),
    ).fetchone()
    if row is None:
        return None
    expires = parse_dt(row["expires_at"])
    if expires is None or expires <= utcnow():
        return None
    return row["role"]


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    _prepare_database(settings.database_path)

    # In prod: docs disabled (already off), log subnet config
    is_prod = settings.app_env == "prod"
    log.info(
        "ClassLock starting app_env=%s subnets=%s",
        settings.app_env,
        ",".join(settings.classroom_networks),
    )

    app = FastAPI(title="ClassLock", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.add_exception_handler(ApiError, api_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)

    unsafe_methods = {"POST", "PUT", "PATCH", "DELETE"}

    @app.middleware("http")
    async def security_layer(request: Request, call_next):
        """Same-origin guard for cookie mutations plus conservative headers."""
        if request.method in unsafe_methods and request.cookies.get(COOKIE_NAME):
            origin = request.headers.get("origin")
            host = request.headers.get("host", "")
            cross_site = request.headers.get("sec-fetch-site") == "cross-site"
            if cross_site or (origin and urlparse(origin).netloc != host):
                return JSONResponse(status_code=403, content={"code": "FORBIDDEN"})
        response = await call_next(request)
        # Security headers on every response
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; "
            "base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
        )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        # Phase 6: Cache-Control: no-store on all /api responses
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(auth.router, prefix="/api")
    app.include_router(student.router, prefix="/api")
    app.include_router(lecturer.router, prefix="/api")

    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

    def page(filename: str) -> FileResponse:
        return FileResponse(
            STATIC_DIR / "pages" / filename,
            media_type="text/html",
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/", include_in_schema=False)
    def index(request: Request) -> RedirectResponse:
        conn = connect(settings.database_path)
        try:
            role = _role_for_request(conn, request)
        finally:
            conn.close()
        if role == "lecturer":
            return RedirectResponse("/lecturer", status_code=303)
        if role == "student":
            return RedirectResponse("/student", status_code=303)
        return RedirectResponse("/login", status_code=303)

    @app.get("/favicon.svg", include_in_schema=False)
    def favicon() -> FileResponse:
        return FileResponse(STATIC_DIR / "shared" / "favicon.svg", media_type="image/svg+xml")

    @app.get("/api/health", include_in_schema=False)
    def health() -> dict:
        return {"ok": True}

    def make_page(filename: str):
        def endpoint() -> FileResponse:
            return page(filename)

        return endpoint

    for route, filename in PAGES.items():
        app.add_api_route(route, make_page(filename), methods=["GET"], include_in_schema=False)

    @app.get("/lecturer/session/{session_id}", include_in_schema=False)
    def session_page(session_id: int) -> FileResponse:
        return page("session.html")

    @app.get("/{full_path:path}", include_in_schema=False)
    def not_found(full_path: str) -> Response:
        if full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"code": "NOT_FOUND"})
        return FileResponse(
            STATIC_DIR / "pages" / "not-found.html",
            status_code=404,
            media_type="text/html",
            headers={"Cache-Control": "no-store"},
        )

    return app


app = create_app()
