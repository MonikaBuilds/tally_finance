"""
Audit middleware for export downloads (S8): write one audit_log row per
export request, recording the real outcome.

`export_guard` runs as a route dependency, which means it sits *inside*
the request handling. This middleware wraps the whole request, so it sees
the final response status even when the guard rejected the download
(403 / 429). It writes the row after the response is produced and never
lets an audit failure affect the download.
"""

import logging

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from app.security.audit_store import (
    ACTION_EXPORT,
    RESULT_DENIED,
    RESULT_ERROR,
    RESULT_SUCCESS,
    record_event,
)
from app.security.export_guard import is_export_path

logger = logging.getLogger(__name__)


def _result_for_status(status_code: int) -> str:
    if 200 <= status_code < 300:
        return RESULT_SUCCESS
    if status_code in (401, 403, 410, 429):
        return RESULT_DENIED
    return RESULT_ERROR


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip() or None
    if request.client:
        return request.client.host
    return None


async def export_audit_middleware(request: Request, call_next):
    if not is_export_path(request.url.path):
        return await call_next(request)

    try:
        response = await call_next(request)
    except Exception:
        # Rendering / downstream failure: still leave a trail.
        await _write_row(request, status_code=500)
        raise

    await _write_row(request, status_code=response.status_code)
    return response


async def _write_row(request: Request, status_code: int) -> None:
    data = getattr(request.state, "export_audit", None)

    # No context means the request never reached the export gate (e.g. it
    # was already refused for lacking the report category permission). That
    # is ordinary report access denial, not an export - do not log it here.
    if not data:
        return

    result = _result_for_status(status_code)

    details = {
        "report": data.get("report"),
        "format": data.get("format"),
        "exported_as": data.get("exported_as"),
        "daily_count": data.get("daily_count"),
        "daily_limit": data.get("daily_limit"),
        "status_code": status_code,
    }

    try:
        await run_in_threadpool(
            record_event,
            action=ACTION_EXPORT,
            result=result,
            user_id=data.get("user_id"),
            username=data.get("username"),
            organization_id=data.get("organization_id"),
            company_name=data.get("company_name"),
            resource=data.get("report"),
            ip_address=_client_ip(request),
            user_agent=request.headers.get("user-agent"),
            details=details,
        )
    except Exception:
        # Never surface an audit failure to the caller.
        logger.warning("Export audit middleware failed", exc_info=True)
