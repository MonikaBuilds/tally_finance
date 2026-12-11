"""Dashboard partial visibility: permission-driven redaction (S8-style)."""

import asyncio
import types

import pytest
from fastapi import HTTPException

from app.api import dashboard_visibility as dv
from app.security.auth import UserContext


def _summary_data():
    fields = {
        "total_sales": 7410000.0,
        "total_purchases": 400000.0,
        "net_profit": None,
        "net_loss": 519053.0,
        "sales_breakdown": [{"label": "Sales Accounts", "value": 7410000.0}],
        "expense_breakdown": [{"label": "Direct Expenses", "value": 400000.0}],
        "comparison": {"total_sales": 6000000.0},
        "receivables": 3630000.0,
        "receivables_ageing": [{"key": "over_90", "amount": 3630000.0}],
        "top_receivables": [{"party": "Apex", "amount": 3630000.0}],
        "payables": 12000.0,
        "payables_ageing": [{"key": "not_due", "amount": 12000.0}],
        "top_payables": [{"party": "Vendor", "amount": 12000.0}],
        "cash_in_hand": 5000.0,
        "bank_balance": 3285000.0,
        "cash_bank_accounts": [{"name": "HDFC Bank", "balance": 3285000.0}],
        "gst_payable": 846900.0,
        "tds_payable": 0.0,
    }
    data = dict(fields)
    data["metric_sources"] = {
        field: {"report": "Test", "status": "available"} for field in fields
    }
    return data


def test_dashboard_permission_codes_are_the_expected_set():
    assert dv.DASHBOARD_PERMISSION_CODES == {
        "profit_loss",
        "balance_sheet",
        "trial_balance",
        "receivables",
        "payables",
    }


def test_redact_keeps_everything_when_all_granted():
    data = _summary_data()
    out = dv.redact_dashboard(data, set(dv.DASHBOARD_PERMISSION_CODES))

    assert out["restricted"] == {}
    assert out["total_sales"] == 7410000.0
    assert out["bank_balance"] == 3285000.0
    assert out["gst_payable"] == 846900.0


def test_redact_pl_only_hides_position_bank_and_tax():
    data = _summary_data()
    out = dv.redact_dashboard(data, {"profit_loss"})

    # Permitted: the P&L block (comparison is part of it).
    assert out["total_sales"] == 7410000.0
    assert out["total_purchases"] == 400000.0
    assert out["net_loss"] == 519053.0
    assert out["sales_breakdown"] is not None
    assert out["comparison"] is not None

    # Restricted: receivables, payables, cash/bank and tax.
    for field in (
        "receivables",
        "payables",
        "cash_in_hand",
        "bank_balance",
        "gst_payable",
        "tds_payable",
        "top_receivables",
        "top_payables",
        "cash_bank_accounts",
    ):
        assert out[field] is None
        assert out["restricted"][field] is True

    assert out["metric_sources"]["bank_balance"]["status"] == "restricted"


def test_redact_legacy_financial_keeps_pl_and_parties():
    # financial is the legacy fallback for profit_loss/receivables/payables.
    data = _summary_data()
    out = dv.redact_dashboard(data, {"profit_loss", "receivables", "payables"})

    assert out["total_sales"] == 7410000.0
    assert out["receivables"] == 3630000.0
    assert out["payables"] == 12000.0
    assert out["bank_balance"] is None
    assert out["gst_payable"] is None
    assert set(out["restricted"]) == {
        "cash_in_hand",
        "bank_balance",
        "cash_bank_accounts",
        "gst_payable",
        "tds_payable",
    }


def test_redact_monthly_clears_series_without_profit_loss():
    data = {"income_vs_expense": [{"income": 1, "expense": 2}]}

    hidden = dv.redact_monthly(data, {"banking"})
    assert hidden["income_vs_expense"] == []
    assert hidden["restricted"]["income_vs_expense"] is True

    kept = dv.redact_monthly({"income_vs_expense": [{"income": 1}]}, {"profit_loss"})
    assert kept["income_vs_expense"] == [{"income": 1}]
    assert kept["restricted"] == {}


def test_resolve_granted_superadmin_holds_everything(monkeypatch):
    monkeypatch.setattr(
        dv.permissions_module, "user_has_permission", lambda _uid, _code: True
    )
    assert dv.resolve_granted("u1", True) == set(dv.DASHBOARD_PERMISSION_CODES)


def test_resolve_granted_maps_codes_to_permissions(monkeypatch):
    monkeypatch.setattr(
        dv.permissions_module,
        "user_has_permission",
        lambda _uid, code: code in {"profit_loss", "receivables", "payables"},
    )
    assert dv.resolve_granted("u1", True) == {
        "profit_loss",
        "receivables",
        "payables",
    }


def test_resolve_granted_granular_balance_sheet(monkeypatch):
    monkeypatch.setattr(
        dv.permissions_module,
        "user_has_permission",
        lambda _uid, code: code == "balance_sheet",
    )
    assert dv.resolve_granted("u1", True) == {"balance_sheet"}


def test_granular_permissions_are_authoritative(monkeypatch):
    # Turning the report toggles off hides the block even though the legacy
    # `financial` bundle is still assigned.
    monkeypatch.setattr(
        dv.permissions_module,
        "get_user_access",
        lambda _uid: {"roles": ["user"], "permissions": ["financial", "receivables"]},
    )
    assert dv.resolve_granted("u1", True) == {"receivables"}


def test_legacy_financial_alone_does_not_unlock_dashboard_blocks(monkeypatch):
    # A legacy-only account sees the page (gate allows it) but every block
    # is restricted until a granular report permission is granted.
    monkeypatch.setattr(
        dv.permissions_module,
        "get_user_access",
        lambda _uid: {"roles": ["user"], "permissions": ["financial"]},
    )
    assert dv.resolve_granted("u1", True) == set()


def test_resolve_granted_dev_mode_is_unrestricted():
    assert dv.resolve_granted("development-user", True) == set(
        dv.DASHBOARD_PERMISSION_CODES
    )
    assert dv.resolve_granted("u1", False) == set(dv.DASHBOARD_PERMISSION_CODES)


def _request():
    return types.SimpleNamespace(state=types.SimpleNamespace())


def test_require_any_dashboard_permission_denies_without_any(monkeypatch):
    monkeypatch.setattr(dv, "resolve_granted", lambda _uid, _enabled: set())

    user = UserContext(user_id="u1", allowed_companies=("ABC Pvt Ltd",), organization_id="o")
    with pytest.raises(HTTPException) as exc:
        asyncio.run(dv.require_any_dashboard_permission(_request(), user))

    assert exc.value.status_code == 403


def test_require_any_dashboard_permission_allows_when_any(monkeypatch):
    monkeypatch.setattr(dv, "resolve_granted", lambda _uid, _enabled: {"receivables"})

    user = UserContext(user_id="u1", allowed_companies=("ABC Pvt Ltd",), organization_id="o")
    assert asyncio.run(dv.require_any_dashboard_permission(_request(), user)) is user
