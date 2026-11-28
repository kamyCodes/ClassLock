"""Tests for Phase 2: subnet allowlist hardening."""

from __future__ import annotations

import os
import sys
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.deps import get_client_ip
from app.config import Settings, _validate_subnets
from app.db import init_db
from app.main import create_app

from .conftest import (
    LECTURER_EMAIL,
    LECTURER_PASSWORD,
    add_course,
    add_roster,
    add_user,
    login,
    make_session_row,
    register_student,
    session_token,
    set_client_ip,
    start_session,
)
from .conftest import login_lecturer, login_student


# ---------------------------------------------------------------------------
# 1. Client outside configured subnet is rejected with 403
# ---------------------------------------------------------------------------

def test_attend_rejected_from_outside_subnet(client, seed, conn, application):
    """A client whose IP is not in ALLOWED_SUBNETS gets 403 NOT_ON_CLASSROOM_NETWORK."""
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    created = start_session(client, seed["course_id"])
    code = client.get(f"/api/lecturer/sessions/{created['id']}/challenge").json()["code"]

    student = TestClient(client.app)
    register_student(student)

    # Override so attend requests come from a public IP outside any configured subnet
    set_client_ip(application, "1.2.3.4")
    try:
        resp = student.post(
            "/api/student/attend",
            json={"token": session_token(conn, created["id"]), "code": code},
        )
    finally:
        set_client_ip(application, "127.0.0.1")

    assert resp.status_code == 403
    assert resp.json()["code"] == "NOT_ON_CLASSROOM_NETWORK"


# ---------------------------------------------------------------------------
# 2. X-Forwarded-For spoofing does NOT bypass the check
# ---------------------------------------------------------------------------

def test_x_forwarded_for_spoofing_does_not_bypass(client, seed, conn, application):
    """X-Forwarded-For header must not be trusted for IP checking."""
    login(client, LECTURER_EMAIL, LECTURER_PASSWORD)
    created = start_session(client, seed["course_id"])
    code = client.get(f"/api/lecturer/sessions/{created['id']}/challenge").json()["code"]

    student = TestClient(client.app)
    register_student(student)

    # Set real IP to outside subnet; add spoof header claiming classroom IP
    set_client_ip(application, "1.2.3.4")
    try:
        resp = student.post(
            "/api/student/attend",
            json={"token": session_token(conn, created["id"]), "code": code},
            headers={"X-Forwarded-For": "127.0.0.1"},
        )
    finally:
        set_client_ip(application, "127.0.0.1")

    assert resp.status_code == 403
    assert resp.json()["code"] == "NOT_ON_CLASSROOM_NETWORK"


# ---------------------------------------------------------------------------
# 3. Broad ranges trigger a warning (logged, not fatal)
# ---------------------------------------------------------------------------

def test_broad_range_logs_warning(tmp_path, caplog):
    """A subnet broader than /20 should log a warning."""
    import logging
    with caplog.at_level(logging.WARNING, logger="classlock.config"):
        result = _validate_subnets(("10.0.0.0/8",), "dev")
    assert result == ("10.0.0.0/8",)
    assert any("broader than /20" in record.message for record in caplog.records)


# ---------------------------------------------------------------------------
# 4. 0.0.0.0/0 is rejected at startup (sys.exit)
# ---------------------------------------------------------------------------

def test_zero_cidr_rejected():
    """0.0.0.0/0 must cause a sys.exit at startup."""
    with pytest.raises(SystemExit) as exc_info:
        _validate_subnets(("0.0.0.0/0",), "dev")
    assert exc_info.value.code != 0 or isinstance(exc_info.value.code, str)


def test_ipv6_zero_cidr_rejected():
    """::/0 must cause a sys.exit at startup."""
    with pytest.raises(SystemExit):
        _validate_subnets(("::/0",), "dev")


# ---------------------------------------------------------------------------
# 5. Prod refuses to start without ALLOWED_SUBNETS
# ---------------------------------------------------------------------------

def test_prod_refuses_without_allowed_subnets(tmp_path, monkeypatch):
    """APP_ENV=prod without ALLOWED_SUBNETS must sys.exit."""
    monkeypatch.setenv("APP_ENV", "prod")
    monkeypatch.delenv("ALLOWED_SUBNETS", raising=False)
    monkeypatch.delenv("CLASSROOM_NETWORKS", raising=False)
    monkeypatch.setenv("SECRET_KEY", "a-real-secret-that-is-not-dev-default-x1234567890")
    with pytest.raises(SystemExit):
        Settings.from_env()
    monkeypatch.undo()


def test_prod_refuses_with_dev_secret(tmp_path, monkeypatch):
    """APP_ENV=prod with the default dev SECRET_KEY must sys.exit."""
    monkeypatch.setenv("APP_ENV", "prod")
    monkeypatch.setenv("ALLOWED_SUBNETS", "192.168.1.0/24")
    monkeypatch.setenv("SECRET_KEY", "classlock-development-secret")
    with pytest.raises(SystemExit):
        Settings.from_env()
    monkeypatch.undo()
