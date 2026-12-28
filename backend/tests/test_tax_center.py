from datetime import date
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.tax_summary import (
    build_tax_center_summary,
    classify_gst_head,
    is_gst_ledger,
    is_tds_ledger,
)


def _mock_user():
    return UserContext(
        user_id="test-accountant",
        allowed_companies=("ABC Pvt Ltd",),
        organization_id="default",
    )


def test_tax_ledger_classification_and_summary():
    assert classify_gst_head("Output CGST") == "CGST"
    assert classify_gst_head("Input SGST") == "SGST"
    assert classify_gst_head("IGST Payable") == "IGST"
    assert is_gst_ledger("Output CGST", "Duties & Taxes") is True
    assert is_tds_ledger("TDS on Contractors", "Duties & Taxes") is True
    assert is_gst_ledger("TDS on Contractors", "Duties & Taxes") is False
    # Non-tax expense/party ledgers containing "GST" must NOT be classified as GST tax accounts.
    assert is_gst_ledger("GST Audit Fees", "Indirect Expenses") is False
    assert is_gst_ledger("GST Late Fee", "Indirect Expenses") is False
    assert is_gst_ledger("ABC GST Consultants", "Sundry Creditors") is False

    ledgers = [
        {"name": "Output CGST", "parent": "Duties & Taxes", "amount": 450000.0},
        {"name": "Output SGST", "parent": "Duties & Taxes", "amount": 450000.0},
        {"name": "Input CGST", "parent": "Duties & Taxes", "amount": -26550.0},
        {"name": "Input SGST", "parent": "Duties & Taxes", "amount": -26550.0},
        {"name": "GST Audit Fees", "parent": "Indirect Expenses", "amount": -15000.0},
        {"name": "ABC GST Consultants", "parent": "Sundry Creditors", "amount": 50000.0},
        {"name": "TDS Payable 194C", "parent": "Duties & Taxes", "amount": 15000.0},
    ]

    summary = build_tax_center_summary(ledgers, as_of=date(2026, 3, 31))
    assert summary["gst"]["output_total"] == 900000.0
    assert summary["gst"]["input_itc_total"] == 53100.0
    assert summary["gst"]["net_payable"] == 846900.0
    assert summary["gst"]["net_itc_credit"] == 0.0
    assert summary["gst"]["ledger_count"] == 4
    assert [h["head"] for h in summary["gst"]["heads"]] == ["CGST", "SGST"]
    assert summary["tds"]["total_payable"] == 15000.0
    assert summary["tds"]["status_code"] == "active"


def test_gst_subgroups_under_duties_and_taxes_are_included():
    groups = [
        {"name": "GST", "parent": "Duties & Taxes"},
        {"name": "Indirect Expenses", "parent": "Primary"},
    ]
    ledgers = [
        {"name": "Output IGST", "parent": "GST", "amount": 18000.0},
        {"name": "GST Late Fee", "parent": "Indirect Expenses", "amount": -500.0},
    ]
    summary = build_tax_center_summary(ledgers, as_of=date(2026, 3, 31), groups=groups)
    assert summary["gst"]["output_total"] == 18000.0
    assert summary["gst"]["input_itc_total"] == 0.0
    assert summary["gst"]["net_payable"] == 18000.0
    assert [row["name"] for row in summary["gst"]["ledgers"]] == ["Output IGST"]


def test_tds_nil_and_missing_states():
    no_tds = build_tax_center_summary([
        {"name": "Output CGST", "parent": "Duties & Taxes", "amount": 1000.0},
    ])
    assert no_tds["tds"]["status_code"] == "no_ledgers"
    assert no_tds["tds"]["ledger_count"] == 0

    zero_tds = build_tax_center_summary([
        {"name": "TDS Payable 194J", "parent": "Duties & Taxes", "amount": 0.0},
    ])
    assert zero_tds["tds"]["status_code"] == "nil_balance"
    assert zero_tds["tds"]["ledger_count"] == 1


def test_tax_center_endpoint():
    app.dependency_overrides[get_current_user] = _mock_user
    app.dependency_overrides[get_authorized_company] = lambda: "ABC Pvt Ltd"

    mock_ledgers = [
        {"name": "Output CGST", "parent": "Duties & Taxes", "amount": 450000.0},
        {"name": "Output SGST", "parent": "Duties & Taxes", "amount": 450000.0},
        {"name": "Input CGST", "parent": "Duties & Taxes", "amount": -26550.0},
        {"name": "Input SGST", "parent": "Duties & Taxes", "amount": -26550.0},
        {"name": "GST Audit Fees", "parent": "Indirect Expenses", "amount": -10000.0},
    ]

    async def fake_balances(kind, company_name=None, as_of=None):
        return [] if kind == "group" else mock_ledgers

    try:
        with (
            patch("app.security.permissions.user_has_permission", return_value=True),
            patch("app.security.export_guard.user_has_permission", return_value=True),
            patch("app.security.permissions.user_has_explicit_permission", return_value=True),
            patch("app.security.user_store.get_user_organization_id", return_value="default"),
            patch("app.api.reports.tax_center.fetch_native_balances", side_effect=fake_balances),
        ):
            client = TestClient(app)
            resp = client.get("/api/v1/reports/tax-center?as_on=2026-03-31")
            assert resp.status_code == 200
            body = resp.json()
            assert body["success"] is True
            assert body["gst"]["net_payable"] == 846900.0
            assert body["tds"]["status_code"] == "no_ledgers"

            for fmt, content_type in (
                ("xlsx", "spreadsheetml.sheet"),
                ("pdf", "application/pdf"),
            ):
                for tab in ("gst", "tds"):
                    exp = client.get(
                        f"/api/v1/reports/tax-center/export/{fmt}?tab={tab}&as_on=2026-03-31"
                    )
                    assert exp.status_code == 200
                    assert content_type in exp.headers["content-type"]
                    assert len(exp.content) > 0
    finally:
        app.dependency_overrides.clear()


def test_tds_subgroups_under_duties_and_taxes_are_included():
    groups = [
        {"name": "Duties & Taxes", "parent": "Current Liabilities"},
        {"name": "TDS", "parent": "Duties & Taxes"},
        {"name": "Current Assets", "parent": "Primary"},
    ]
    ledgers = [
        {"name": "TDS on Professional Fees", "parent": "TDS", "amount": 156286.0},
        {"name": "TDS on Salary", "parent": "TDS", "amount": 214463.0},
        # Asset-side TDS receivable must stay out of Duties & Taxes liability TDS
        {"name": "TDS Receivable for FY 2020-21", "parent": "Current Assets", "amount": -2113145.13},
    ]
    summary = build_tax_center_summary(ledgers, as_of=date(2021, 3, 31), groups=groups)
    assert summary["tds"]["status_code"] == "active"
    assert summary["tds"]["ledger_count"] == 2
    assert summary["tds"]["total_payable"] == 370749.0
    assert [row["name"] for row in summary["tds"]["ledgers"]] == [
        "TDS on Professional Fees",
        "TDS on Salary",
    ]
