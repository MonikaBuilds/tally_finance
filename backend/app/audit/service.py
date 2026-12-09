"""
High-level fail-safe Audit Trail recording helper.
"""

from __future__ import annotations

import logging
from typing import Any

from app.audit.context import get_audit_request_context
from app.audit.store import append_audit_event

logger = logging.getLogger(__name__)


def record_audit_event(
    *,
    action: str,
    result: str = "SUCCESS",
    user_id: str | None = None,
    username: str | None = None,
    organization_id: str | None = None,
    company: str | None = None,
    resource: str | None = None,
    ip: str | None = None,
    user_agent: str | None = None,
    request_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """
    Record an audit event with automatic contextvars enrichment and redaction.

    Never raises to callers so transient DB issues cannot break auth or business flows.
    """
    ctx = get_audit_request_context()
    actor = ctx.get("actor") or {}

    resolved_user_id = user_id if user_id is not None else actor.get("user_id")
    resolved_username = username if username is not None else actor.get("username")
    resolved_org = organization_id or actor.get("organization_id") or "default"
    resolved_company = company if company is not None else actor.get("company")
    resolved_ip = ip if ip is not None else ctx.get("ip")
    resolved_ua = user_agent if user_agent is not None else ctx.get("user_agent")
    resolved_req_id = request_id if request_id is not None else ctx.get("request_id")

    try:
        return append_audit_event(
            action=action,
            result=result,
            user_id=resolved_user_id,
            username=resolved_username,
            organization_id=resolved_org,
            company=resolved_company,
            resource=resource,
            ip=resolved_ip,
            user_agent=resolved_ua,
            request_id=resolved_req_id,
            details=details,
        )
    except Exception:
        logger.warning(
            "Audit event recording failed for action=%s resource=%s",
            action,
            resource,
            exc_info=True,
        )
        return None
