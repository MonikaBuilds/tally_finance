from datetime import date
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.security.auth import UserContext, get_authorized_company, get_current_user


def _mock_user():
    return UserContext(
        user_id="test-admin",
        allowed_companies=("ABC Pvt Ltd",),
        organization_id="default",
    )


def test_account_books_cash_bank_and_groups_and_registers():
    app.dependency_overrides[get_current_user] = _mock_user
    app.dependency_overrides[get_authorized_company] = lambda: "ABC Pvt Ltd"

    mock_groups = [
        {"name": "Cash-in-Hand", "reserved_name": "Cash-in-Hand", "parent": "Current Assets", "amount": -50000.0},
        {"name": "Bank Accounts", "reserved_name": "Bank Accounts", "parent": "Current Assets", "amount": -3295000.0},
        {"name": "Sundry Debtors", "reserved_name": "Sundry Debtors", "parent": "Current Assets", "amount": -3630000.0},
    ]
    mock_ledgers = [
        {"name": "Cash", "parent": "Cash-in-Hand", "amount": -50000.0},
        {"name": "HDFC Bank", "parent": "Bank Accounts", "amount": -3295000.0},
        {"name": "Apex Office Solutions", "parent": "Sundry Debtors", "amount": -3630000.0},
    ]
    mock_day_book = {
        "vouchers": [
            {
                "date": "2025-05-10",
                "party": "HDFC Bank",
                "particulars": "HDFC Bank",
                "voucher_type": "Contra",
                "voucher_number": "1",
                "debit": 10000.0,
                "credit": None,
                "amount": 10000.0,
                "guid": "guid-101",
                "is_cancelled": False,
                "is_optional": False,
                "lines": [{"kind": "ledger", "name": "Cash", "debit": 0.0, "credit": 10000.0}, {"kind": "ledger", "name": "HDFC Bank", "debit": 10000.0, "credit": 0.0}],
            },
            {
                "date": "2025-06-15",
                "party": "Apex Office Solutions",
                "particulars": "Apex Office Solutions",
                "voucher_type": "Sales",
                "voucher_number": "S-1",
                "debit": 50000.0,
                "credit": None,
                "amount": 50000.0,
                "guid": "guid-102",
                "is_cancelled": False,
                "is_optional": False,
                "lines": [{"kind": "ledger", "name": "Apex Office Solutions", "debit": 50000.0, "credit": 0.0}],
            },
        ]
    }

    async def fake_balances(kind, company_name=None, as_of=None):
        return mock_groups if kind == "group" else mock_ledgers

    try:
        with (
            patch("app.security.permissions.user_has_permission", return_value=True),
            patch("app.security.permissions.user_has_explicit_permission", return_value=True),
            patch("app.security.user_store.get_user_organization_id", return_value="default"),
            patch("app.api.reports.account_books.fetch_native_balances", side_effect=fake_balances),
            patch("app.api.reports.account_books.fetch_day_book", new=AsyncMock(return_value=mock_day_book)),
        ):
            client = TestClient(app)

            r_cb = client.get("/api/v1/reports/account-books/cash-bank?to_date=2026-03-31")
            assert r_cb.status_code == 200
            body_cb = r_cb.json()
            assert body_cb["success"] is True
            assert body_cb["report_name"] == "Cash/Bank Summary"
            ledger_rows = {row["particulars"]: row for row in body_cb["rows"] if not row.get("is_group")}
            assert ledger_rows["Cash"]["debit"] == 50000.0
            assert ledger_rows["HDFC Bank"]["debit"] == 3295000.0
            assert body_cb["grand_total_debit"] == 3345000.0

            r_groups = client.get("/api/v1/reports/account-books/groups")
            assert r_groups.status_code == 200
            assert len(r_groups.json()["groups"]) == 3

            r_gv = client.get(
                "/api/v1/reports/account-books/group-vouchers?group=Sundry%20Debtors&from_date=2025-04-01&to_date=2026-03-31"
            )
            assert r_gv.status_code == 200
            gv_rows = r_gv.json()["rows"]
            assert len(gv_rows) == 1
            assert gv_rows[0]["voucher_number"] == "S-1"

            r_reg = client.get(
                "/api/v1/reports/account-books/registers/contra?from_date=2025-04-01&to_date=2026-03-31"
            )
            assert r_reg.status_code == 200
            assert r_reg.json()["grand_total"] == 1

            r_reg_v = client.get(
                "/api/v1/reports/account-books/registers/contra/vouchers?from_date=2025-05-01&to_date=2025-05-31"
            )
            assert r_reg_v.status_code == 200
            assert len(r_reg_v.json()["rows"]) == 1
            assert r_reg_v.json()["rows"][0]["voucher_type"] == "Contra"

            r_vc = client.get(
                "/api/v1/reports/account-books/voucher-clarification?from_date=2025-04-01&to_date=2026-03-31&page=1&page_size=10"
            )
            assert r_vc.status_code == 200
            assert r_vc.json()["total"] == 0
    finally:
        app.dependency_overrides.clear()
