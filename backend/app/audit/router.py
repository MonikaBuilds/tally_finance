"""
Admin API endpoints for the Audit Trail (`GET /api/v1/admin/audit`, export, verify).
"""

from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse

from app.audit.redaction import sanitize_csv_cell
from app.audit.service import record_audit_event
from app.audit.store import (
    export_audit_logs,
    query_audit_logs,
    verify_audit_integrity,
)
from app.security.auth import UserContext
from app.security.permissions import is_superadmin, require_admin
from app.security.user_store import get_user_organization_id

router = APIRouter()


def _resolve_audit_scope(current_user: UserContext) -> tuple[str, bool, tuple[str, ...]]:
    org_id = (
        current_user.organization_id
        or get_user_organization_id(current_user.user_id)
        or "default"
    )
    superadmin_flag = is_superadmin(current_user.user_id)
    return str(org_id), superadmin_flag, tuple(current_user.allowed_companies or ())


def _enforce_company_filter(
    requested_company: str | None,
    *,
    is_super: bool,
    allowed_companies: tuple[str, ...],
) -> None:
    if is_super or not requested_company or not requested_company.strip():
        return
    allowed_keys = {c.casefold() for c in allowed_companies if c and c != "*"}
    if requested_company.strip().casefold() not in allowed_keys:
        raise HTTPException(
            status_code=403,
            detail="You are not authorized to view audit logs for this company.",
        )


@router.get("/audit")
def get_audit_trail(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=200),
    q: str | None = Query(default=None, max_length=200),
    username: str | None = Query(default=None, max_length=255),
    action: str | None = Query(default=None, max_length=80),
    category: str | None = Query(default=None, max_length=40),
    company: str | None = Query(default=None, max_length=255),
    result: str | None = Query(default=None, max_length=32),
    from_date: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    to_date: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    sort_by: str = Query(default="id"),
    sort_dir: str = Query(default="desc"),
    current_user: UserContext = Depends(require_admin),
):
    """
    Return paginated, filtered audit events.

    - Superadmin: sees all events in their organization.
    - Admin: restricted to events within their authorized companies.
    """
    org_id, is_super, allowed_companies = _resolve_audit_scope(current_user)
    _enforce_company_filter(
        company,
        is_super=is_super,
        allowed_companies=allowed_companies,
    )

    return query_audit_logs(
        organization_id=org_id,
        is_superadmin=is_super,
        allowed_companies=allowed_companies,
        actor_user_id=current_user.user_id,
        page=page,
        page_size=page_size,
        q=q,
        username=username,
        action=action,
        category=category,
        company=company,
        result=result,
        from_date=from_date,
        to_date=to_date,
        sort_by=sort_by,
        sort_dir=sort_dir,
    )


@router.get("/audit/verify")
def verify_audit_trail_integrity(
    limit: int | None = Query(default=None, ge=1, le=10000),
    current_user: UserContext = Depends(require_admin),
):
    """Verify SHA-256 hash-chain integrity across stored audit records."""
    return verify_audit_integrity(limit=limit)


@router.get("/audit/export")
def export_audit_trail_csv(
    q: str | None = Query(default=None, max_length=200),
    username: str | None = Query(default=None, max_length=255),
    action: str | None = Query(default=None, max_length=80),
    category: str | None = Query(default=None, max_length=40),
    company: str | None = Query(default=None, max_length=255),
    result: str | None = Query(default=None, max_length=32),
    from_date: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    to_date: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    current_user: UserContext = Depends(require_admin),
):
    """Export filtered audit records as sanitized CSV respecting RBAC & company scope."""
    org_id, is_super, allowed_companies = _resolve_audit_scope(current_user)
    _enforce_company_filter(
        company,
        is_super=is_super,
        allowed_companies=allowed_companies,
    )

    rows = export_audit_logs(
        organization_id=org_id,
        is_superadmin=is_super,
        allowed_companies=allowed_companies,
        actor_user_id=current_user.user_id,
        q=q,
        username=username,
        action=action,
        category=category,
        company=company,
        result=result,
        from_date=from_date,
        to_date=to_date,
    )

    record_audit_event(
        action="REPORT_EXPORT",
        result="SUCCESS",
        user_id=current_user.user_id,
        organization_id=org_id,
        company=company or (allowed_companies[0] if len(allowed_companies) == 1 else None),
        resource="/api/v1/admin/audit/export",
        details={
            "report_name": "Activity Log",
            "format": "CSV",
            "row_count": len(rows),
        },
    )

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "ID",
            "Time (UTC)",
            "User ID",
            "Username",
            "Company",
            "Action",
            "Resource",
            "IP Address",
            "Request ID",
            "Result",
            "Details",
        ]
    )
    for row in rows:
        writer.writerow(
            [
                sanitize_csv_cell(row.get("id")),
                sanitize_csv_cell(row.get("time_utc")),
                sanitize_csv_cell(row.get("user_id")),
                sanitize_csv_cell(row.get("username")),
                sanitize_csv_cell(row.get("company")),
                sanitize_csv_cell(row.get("action")),
                sanitize_csv_cell(row.get("resource")),
                sanitize_csv_cell(row.get("ip")),
                sanitize_csv_cell(row.get("request_id")),
                sanitize_csv_cell(row.get("result")),
                sanitize_csv_cell(row.get("details_json")),
            ]
        )

    csv_bytes = buffer.getvalue().encode("utf-8")
    return StreamingResponse(
        iter([csv_bytes]),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="audit_trail.csv"',
        },
    )
