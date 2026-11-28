"""Stable reason codes and the JSON error envelope they travel in."""

from __future__ import annotations

from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse


class Reason:
    NOT_ON_CLASSROOM_NETWORK = "NOT_ON_CLASSROOM_NETWORK"
    SESSION_NOT_FOUND = "SESSION_NOT_FOUND"
    SESSION_EXPIRED = "SESSION_EXPIRED"
    SESSION_CLOSED = "SESSION_CLOSED"
    NOT_ENROLLED = "NOT_ENROLLED"
    ALREADY_RECORDED = "ALREADY_RECORDED"
    WRONG_CHALLENGE = "WRONG_CHALLENGE"
    LOCKED_OUT_SESSION = "LOCKED_OUT_SESSION"
    RATE_LIMITED = "RATE_LIMITED"
    ACCOUNT_LOCKED = "ACCOUNT_LOCKED"
    BAD_CREDENTIALS = "BAD_CREDENTIALS"
    ROSTER_NOT_FOUND = "ROSTER_NOT_FOUND"
    ALREADY_REGISTERED = "ALREADY_REGISTERED"
    WEAK_PASSWORD = "WEAK_PASSWORD"
    # Internal codes: never rendered verbatim to a person.
    NOT_SIGNED_IN = "NOT_SIGNED_IN"
    FORBIDDEN = "FORBIDDEN"
    NOT_FOUND = "NOT_FOUND"
    INVALID_REQUEST = "INVALID_REQUEST"
    SERVER_ERROR = "SERVER_ERROR"


class ApiError(Exception):
    def __init__(self, status_code: int, code: str, **extra: Any) -> None:
        super().__init__(code)
        self.status_code = status_code
        self.code = code
        self.extra = extra

    def body(self) -> dict[str, Any]:
        return {"code": self.code, **self.extra}


async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content=exc.body())


async def validation_error_handler(_: Request, __: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={"code": Reason.INVALID_REQUEST},
    )
