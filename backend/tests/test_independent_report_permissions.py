"""
API-level RBAC tests verifying independent access for:
- account_books
- funds_flow
- ratio_analysis
- tax_center
- exception_reports
plus Day Book (/api/v1/day-book) and backward-compatible `financial` bundle.
"""

from contextlib import ExitStack
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

import app.security.permissions as permissions
from app.cache.config import cache_settings
from app.main import app
from app.security.auth import UserContext, get_current_user


@pytest.fixture
def as_user(monkeypatch):
    monkeypatch.setenv("CHAT_AUTH_ENABLED", "true")
    monkeypatch.setattr(cache_settings, "REDIS_CACHE_ENABLED", False)

    state = {"perms": set(), "roles": {"user"}}

    monkeypatch.setattr(permissions, "is_superadmin", lambda uid: "superadmin" in state["roles"])
    monkeypatch.setattr(permissions, "is_admin", lambda uid: "admin" in state["roles"])
    monkeypatch.setattr(
        permissions,
        "user_has_explicit_permission",
        lambda uid, code: code in state["perms"],
    )

    def _has_perm(uid, code):
        if code in state["perms"]:
            return True
        legacy = permissions.REPORT_PERMISSION_LEGACY_FALLBACK.get(code)
        return bool(legacy and legacy in state["perms"])

    monkeypatch.setattr(permissions, "user_has_permission", _has_perm)

    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="perm-test-user",
        allowed_companies=("ABC Pvt Ltd",),
        organization_id="default",
    )

    def _set(*perms, roles=("user",)):
        state["perms"] = set(perms)
        state["roles"] = set(roles)

    try:
        yield _set
    finally:
        app.dependency_overrides.pop(get_current_user, None)


def _patch_report_fetchers():
    stack = ExitStack()
    from app.api import reports
    from app.api.reports import cash_flow as cf_api
    from app.api.reports import exceptions as exc_api
    from app.api.reports import financial as fin_api
    from app.api.reports import funds_flow as ff_api
    from app.api.reports import inventory as inv_api
    from app.api.reports import ledgers as led_api
    from app.api.reports import outstandings as out_api
    from app.api.reports import ratio_analysis as ra_api
    from app.api.reports import tax_center as tc_api

    stack.enter_context(patch.object(reports, "_resolve_org_id", return_value="qa-org"))
    stack.enter_context(patch.object(ff_api, "fetch_funds_flow_months", new=AsyncMock(return_value={"months": [], "totals": {}})))
    stack.enter_context(patch.object(cf_api, "fetch_cash_flow_report", new=AsyncMock(return_value={"months": [], "totals": {}})))
    stack.enter_context(patch.object(ra_api, "fetch_ratio_analysis", new=AsyncMock(return_value={"principal_groups": [], "ratios": []})))
    stack.enter_context(patch.object(tc_api, "fetch_native_balances", new=AsyncMock(return_value=[])))
    stack.enter_context(patch.object(exc_api, "_real_fetch_negative_ledgers", new=AsyncMock(return_value={"rows": []})))
    stack.enter_context(patch.object(led_api, "fetch_day_book", new=AsyncMock(return_value={"vouchers": []})))
    stack.enter_context(patch.object(inv_api, "fetch_negative_stock", new=AsyncMock(return_value={"rows": []})))
    stack.enter_context(patch.object(out_api, "fetch_bills_receivable", new=AsyncMock(return_value=[])))
    stack.enter_context(patch.object(out_api, "fetch_bills_payable", new=AsyncMock(return_value=[])))
    stack.enter_context(patch.object(led_api, "fetch_ledger_list", new=AsyncMock(return_value=[])))
    stack.enter_context(patch.object(fin_api, "fetch_profit_loss", new=AsyncMock(return_value={"left": [], "right": [], "total_left": 0, "total_right": 0})))
    stack.enter_context(patch.object(fin_api, "fetch_balance_sheet_report", new=AsyncMock(return_value={"liabilities": [], "assets": [], "total_liabilities": 0, "total_assets": 0, "difference": 0})))
    stack.enter_context(patch.object(fin_api, "fetch_trial_balance", new=AsyncMock(return_value={"rows": []})))
    return stack


REPORT_PROBE_ENDPOINTS = {
    "funds_flow": "/api/v1/reports/funds-flow",
    "ratio_analysis": "/api/v1/reports/ratio-analysis",
    "tax_center": "/api/v1/reports/tax-center",
    "account_books": "/api/v1/reports/account-books/ledgers",
    "exception_reports": "/api/v1/reports/exception-reports/negative-ledgers",
    "profit_loss": "/api/v1/reports/profit-loss",
    "balance_sheet": "/api/v1/reports/balance-sheet",
    "trial_balance": "/api/v1/reports/trial-balance",
    "cash_flow": "/api/v1/reports/cash-flow",
    "day_book": "/api/v1/reports/day-book",
    "ledger": "/api/v1/reports/ledgers",
}


@pytest.mark.parametrize(
    "granted_code",
    ["account_books", "funds_flow", "ratio_analysis", "tax_center", "exception_reports"],
)
def test_each_new_report_permission_grants_only_its_own_report(as_user, granted_code):
    client = TestClient(app)

    with _patch_report_fetchers():
        # Missing sensitive_data is denied
        as_user(granted_code)
        denied = client.get(REPORT_PROBE_ENDPOINTS[granted_code], params={"company_name": "ABC Pvt Ltd"})
        assert denied.status_code == 403
        assert "sensitive_data" in denied.json()["detail"]

        # With sensitive_data, only the granted report succeeds; all others return 403
        as_user(granted_code, "sensitive_data")
        for target_code, path in REPORT_PROBE_ENDPOINTS.items():
            resp = client.get(path, params={"company_name": "ABC Pvt Ltd"})
            if target_code == granted_code:
                assert resp.status_code == 200, f"{granted_code} should access {path}"
            else:
                assert resp.status_code == 403, f"{granted_code} must NOT access {path}"


def test_exception_reports_tabs_work_without_day_book_inventory_or_outstandings(as_user, monkeypatch):
    client = TestClient(app)
    as_user("exception_reports", "sensitive_data")

    monkeypatch.setattr("app.api.reports.inventory.fetch_negative_stock", AsyncMock(return_value={"rows": []}))

    with _patch_report_fetchers():
        assert client.get(
            "/api/v1/reports/exception-reports/vouchers",
            params={"company_name": "ABC Pvt Ltd", "view": "optional"},
        ).status_code == 200
        assert client.get(
            "/api/v1/reports/exception-reports/negative-ledgers",
            params={"company_name": "ABC Pvt Ltd"},
        ).status_code == 200
        assert client.get(
            "/api/v1/reports/exception-reports/negative-stock",
            params={"company_name": "ABC Pvt Ltd"},
        ).status_code == 200
        assert client.get(
            "/api/v1/reports/exception-reports/overdue-bills",
            params={"company_name": "ABC Pvt Ltd", "bill_type": "receivables"},
        ).status_code == 200

        # Direct non-exception reports stay blocked
        assert client.get("/api/v1/reports/day-book", params={"company_name": "ABC Pvt Ltd"}).status_code == 403
        assert client.get("/api/v1/reports/receivables", params={"company_name": "ABC Pvt Ltd"}).status_code == 403
        assert client.get("/api/v1/reports/stock-summary", params={"company_name": "ABC Pvt Ltd"}).status_code == 403


def test_daybook_notes_api_requires_day_book_and_keeps_legacy_financial(as_user, monkeypatch):
    monkeypatch.setattr("app.api.daybook.list_reviews", lambda **kwargs: {})
    monkeypatch.setattr("app.api.daybook.list_comments", lambda **kwargs: {})
    client = TestClient(app)

    # Profit & Loss alone must not access Day Book notes API
    as_user("profit_loss", "sensitive_data")
    assert client.get("/api/v1/day-book/notes", params={"company_name": "ABC Pvt Ltd"}).status_code == 403

    # Granular day_book + sensitive_data works
    as_user("day_book", "sensitive_data")
    assert client.get("/api/v1/day-book/notes", params={"company_name": "ABC Pvt Ltd"}).status_code == 200

    # Legacy financial + sensitive_data stays backward-compatible
    as_user("financial", "sensitive_data")
    assert client.get("/api/v1/day-book/notes", params={"company_name": "ABC Pvt Ltd"}).status_code == 200
