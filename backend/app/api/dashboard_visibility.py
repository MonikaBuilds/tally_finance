"""
Dashboard partial visibility (permission-driven redaction).

The dashboard is a summary of many reports. Each block below is shown only
when the user holds the permission for the report it summarises; otherwise
the value is removed from the response and flagged as `restricted`, so the
number never reaches the browser (a UI-only hide would leak it in the
network tab).

Redaction runs *after* the Redis cache lookup: the cache keeps the full
summary (shared, one entry per company/period), and each response is
trimmed per user. The same filter is applied by the JSON endpoints and by
the PDF/Excel export.
"""

import copy

from fastapi import Depends, HTTPException, Request, status
from starlette.concurrency import run_in_threadpool

from app.security.auth import UserContext, get_current_user
from app.security.config import get_auth_settings
from app.security import permissions as permissions_module

# Dashboard block -> the permission of the report it summarises (the same
# report each card links to). Cash/bank come from the Balance Sheet and
# GST/TDS from the Trial Balance, so those report toggles control them.
BLOCK_PERMISSIONS: dict[str, str] = {
    "total_sales": "profit_loss",
    "total_purchases": "profit_loss",
    "net_profit": "profit_loss",
    "net_loss": "profit_loss",
    "sales_breakdown": "profit_loss",
    "expense_breakdown": "profit_loss",
    "comparison": "profit_loss",
    "receivables": "receivables",
    "receivables_ageing": "receivables",
    "top_receivables": "receivables",
    "payables": "payables",
    "payables_ageing": "payables",
    "top_payables": "payables",
    "cash_in_hand": "balance_sheet",
    "bank_balance": "balance_sheet",
    "cash_bank_accounts": "balance_sheet",
    "gst_payable": "trial_balance",
    "tds_payable": "trial_balance",
}

# The monthly sales-vs-purchases chart summarises the P&L.
MONTHLY_PERMISSION = "profit_loss"

DASHBOARD_PERMISSION_CODES: frozenset[str] = frozenset(BLOCK_PERMISSIONS.values())

RESTRICTED_MESSAGE = "Restricted"


def resolve_granted(user_id: str, auth_enabled: bool = True) -> set[str]:
    """
    The dashboard report permissions the user holds **explicitly**.

    The dashboard follows the report toggles exactly: a block shows only
    when its report code is actually assigned. The legacy `financial`
    bundle no longer silently unlocks the dashboard — so turning a report
    off really hides it. Superadmins still see everything.
    """
    codes = set(DASHBOARD_PERMISSION_CODES)

    if not auth_enabled or not user_id or user_id == "development-user":
        return codes

    try:
        access = permissions_module.get_user_access(user_id) or {}
    except Exception:
        access = {}

    roles = set(access.get("roles") or [])
    if "superadmin" in roles:
        return codes

    perms = set(access.get("permissions") or [])

    # No MySQL row (synthetic test users, or a token for a deleted account):
    # defer to user_has_permission so the RBAC tests keep working.
    if not perms:
        try:
            return {
                code
                for code in codes
                if permissions_module.user_has_permission(user_id, code)
            }
        except Exception:
            return set()

    return {code for code in codes if code in perms}


def _mark_restricted(data: dict, restricted: dict[str, bool], field: str) -> None:
    restricted[field] = True
    data[field] = None

    sources = data.get("metric_sources")
    if isinstance(sources, dict):
        source = sources.get(field)
        if isinstance(source, dict):
            source["status"] = "restricted"
            source["message"] = RESTRICTED_MESSAGE


def redact_dashboard(data: dict | None, granted: set[str]) -> dict:
    """Return a copy of the summary with unpermitted blocks removed + flagged."""
    data = copy.deepcopy(data) if isinstance(data, dict) else {}
    restricted: dict[str, bool] = {}

    for field, code in BLOCK_PERMISSIONS.items():
        if code in granted or field not in data:
            continue
        _mark_restricted(data, restricted, field)

    data["restricted"] = restricted
    return data


def redact_monthly(data: dict | None, granted: set[str]) -> dict:
    """Hide the sales-vs-purchases series when the P&L block is not permitted."""
    data = copy.deepcopy(data) if isinstance(data, dict) else {}
    restricted: dict[str, bool] = {}

    if MONTHLY_PERMISSION not in granted and "income_vs_expense" in data:
        data["income_vs_expense"] = []
        restricted["income_vs_expense"] = True

    data["restricted"] = restricted
    return data


async def _granted_for(request: Request | None, current_user: UserContext) -> set[str]:
    """
    Resolve the granted codes once per request.

    The router dependency stores them on request.state; endpoints reuse that
    instead of paying for a second MySQL lookup.
    """
    cached = getattr(getattr(request, "state", None), "dashboard_granted", None)
    if isinstance(cached, set):
        return cached

    granted = await run_in_threadpool(
        resolve_granted,
        current_user.user_id,
        get_auth_settings().auth_enabled,
    )
    if request is not None:
        request.state.dashboard_granted = granted
    return granted


def granted_for_request(request: Request | None, current_user: UserContext):
    """Public alias used by the dashboard router/export."""
    return _granted_for(request, current_user)


async def require_any_dashboard_permission(
    request: Request,
    current_user: UserContext = Depends(get_current_user),
) -> UserContext:
    """
    Router gate: let the user open the dashboard if they hold any report
    that feeds it. Per-block redaction then trims the rest, so a user with
    no explicit report permission sees the page fully restricted rather
    than every number.

    A user with none of the reports at all (e.g. inventory-only) is still
    refused, as before.
    """
    if not get_auth_settings().auth_enabled:
        return current_user

    granted = await run_in_threadpool(
        resolve_granted,
        current_user.user_id,
        True,
    )
    request.state.dashboard_granted = granted

    if granted:
        return current_user

    # No explicit report permission. Allow the page (all restricted) only
    # if the user has legacy access to a report that feeds the dashboard;
    # an inventory-only user still gets 403.
    def _has_any_report_access() -> bool:
        return any(
            permissions_module.user_has_permission(current_user.user_id, code)
            for code in DASHBOARD_PERMISSION_CODES
        )

    if not await run_in_threadpool(_has_any_report_access):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "You do not have permission to view any dashboard data. "
                "Ask your administrator for access to at least one report."
            ),
        )

    return current_user
