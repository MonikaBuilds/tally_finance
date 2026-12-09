"""
Per-request audit context propagation (request_id, IP, User-Agent, actor)
and automatic HTTP-level logging for report views & exports.
"""

from __future__ import annotations

import uuid
from contextvars import ContextVar
from typing import Any

from fastapi import Request

_request_id_var: ContextVar[str | None] = ContextVar("audit_request_id", default=None)
_ip_var: ContextVar[str | None] = ContextVar("audit_ip", default=None)
_user_agent_var: ContextVar[str | None] = ContextVar("audit_user_agent", default=None)
_actor_var: ContextVar[dict[str, Any] | None] = ContextVar("audit_actor", default=None)


def get_audit_request_context() -> dict[str, Any]:
    return {
        "request_id": _request_id_var.get(),
        "ip": _ip_var.get(),
        "user_agent": _user_agent_var.get(),
        "actor": _actor_var.get(),
    }


def set_audit_actor(
    *,
    user_id: str | None,
    username: str | None = None,
    organization_id: str | None = None,
    company: str | None = None,
    request: Request | None = None,
) -> None:
    """Attach the authenticated actor for the current request context."""
    current = _actor_var.get() or {}
    if request is not None:
        state_actor = getattr(request.state, "audit_actor", None)
        if isinstance(state_actor, dict):
            current = {**state_actor, **current}

    actor_data = {
        "user_id": user_id or current.get("user_id"),
        "username": username or current.get("username"),
        "organization_id": organization_id or current.get("organization_id") or "default",
        "company": company if company is not None else current.get("company"),
    }
    _actor_var.set(actor_data)
    if request is not None:
        request.state.audit_actor = actor_data


def extract_client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("X-Forwarded-For", "").strip()
    if forwarded:
        first_hop = forwarded.split(",", 1)[0].strip()
        if first_hop:
            return first_hop[:64]
    if request.client and request.client.host:
        return str(request.client.host)[:64]
    return None


def _is_audited_report_or_export_path(path: str) -> bool:
    return (
        path.startswith("/api/v1/reports/")
        or path.startswith("/api/v1/dashboard/export/")
        or path.startswith("/api/v1/chat/exports/")
    )


_REPORT_TITLE_MAP = {
    "profit-loss": "Profit & Loss",
    "balance-sheet": "Balance Sheet",
    "trial-balance": "Trial Balance",
    "group-summary": "Group Summary",
    "day-book": "Day Book",
    "ledger": "Ledger",
    "ledgers": "Ledger List",
    "voucher": "Voucher Detail",
    "receivables": "Receivables",
    "payables": "Payables",
    "pending-invoices": "Pending Invoices",
    "bill-allocations": "Bill Allocations",
    "stock-summary": "Stock Summary",
    "stock-item": "Stock Item",
    "stock-groups": "Stock Groups",
    "stock-group-items": "Stock Group Items",
    "stock-movement": "Stock Movement",
    "stock-valuation": "Stock Valuation",
    "negative-stock": "Negative Stock",
    "inventory-voucher": "Inventory Voucher",
    "godowns": "Godowns",
    "stock-categories": "Stock Categories",
    "purchase-bills-pending": "Purchase Bills Pending",
    "opening-stock": "Opening Stock",
}


def _describe_report_resource(path: str) -> tuple[str, str | None]:
    """Return (readable_report_name, export_format) for report/export paths."""
    clean = path.strip("/")
    parts = clean.split("/")
    export_format = None

    if clean.startswith("api/v1/chat/exports/") and clean.endswith(".xlsx"):
        return "AI Assistant Export", "Excel"
    if clean.startswith("api/v1/dashboard/export/"):
        fmt = parts[-1].lower() if parts else ""
        export_format = "PDF" if fmt == "pdf" else "Excel" if fmt == "xlsx" else fmt.upper()
        return "Dashboard Summary", export_format

    if "/export/" in f"/{clean}":
        fmt = parts[-1].lower() if parts else ""
        export_format = "PDF" if fmt == "pdf" else "Excel" if fmt == "xlsx" else fmt.upper()

    for segment in reversed(parts):
        if segment in ("export", "pdf", "xlsx", "api", "v1", "reports"):
            continue
        if segment in _REPORT_TITLE_MAP:
            return _REPORT_TITLE_MAP[segment], export_format
        return segment.replace("-", " ").title(), export_format

    return "Financial Report", export_format


async def audit_request_middleware(request: Request, call_next):
    """
    Propagate request_id, client IP, and User-Agent into contextvars and emit
    audit events for report views and downloads without duplicate logging.
    """
    req_id = (request.headers.get("X-Request-ID") or "").strip()[:100] or str(uuid.uuid4())
    ip = extract_client_ip(request)
    user_agent = (request.headers.get("User-Agent") or "").strip()[:512] or None

    t_req = _request_id_var.set(req_id)
    t_ip = _ip_var.set(ip)
    t_ua = _user_agent_var.set(user_agent)
    t_actor = _actor_var.set(None)

    try:
        response = await call_next(request)
        response.headers["X-Request-ID"] = req_id

        path = request.url.path or ""
        is_export = "/export/" in path or path.startswith("/api/v1/chat/exports/")
        if _is_audited_report_or_export_path(path) and is_export and response.status_code < 500:
            state_actor = getattr(request.state, "audit_actor", None)
            actor = (
                state_actor
                if isinstance(state_actor, dict)
                else (_actor_var.get() or {})
            )
            action = "REPORT_EXPORT"
            result = "SUCCESS" if response.status_code < 400 else "DENIED"
            company = actor.get("company") or request.query_params.get("company_name")
            report_name, export_format = _describe_report_resource(path)

            from app.audit.service import record_audit_event

            record_audit_event(
                action=action,
                resource=path,
                result=result,
                user_id=actor.get("user_id"),
                username=actor.get("username"),
                organization_id=actor.get("organization_id") or "default",
                company=company,
                details={
                    "report_name": report_name,
                    **({"format": export_format} if export_format else {}),
                    "method": request.method,
                    "status_code": response.status_code,
                    "query": dict(request.query_params),
                },
            )

        return response
    finally:
        _request_id_var.reset(t_req)
        _ip_var.reset(t_ip)
        _user_agent_var.reset(t_ua)
        _actor_var.reset(t_actor)
