from datetime import date
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.financial.comparison import (
    compare_balance_sheet_reports,
    compare_profit_loss_reports,
    compare_sales_purchases_series,
    compute_variance,
    resolve_comparison_dates,
)
from app.main import app
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.budgets import budget_to_amount_map, parse_tally_budgets, select_budget


def _mock_user():
    return UserContext(
        user_id="user-001",
        allowed_companies=("ABC Pvt Ltd",),
        organization_id="default",
    )


def test_resolve_comparison_dates():
    assert resolve_comparison_dates(
        date(2026, 4, 1), date(2027, 3, 31), "last_fy"
    ) == (date(2025, 4, 1), date(2026, 3, 31))

    # YTD partial period shifts back exact calendar dates in prior FY
    assert resolve_comparison_dates(
        date(2026, 4, 1), date(2026, 9, 30), "last_fy"
    ) == (date(2025, 4, 1), date(2025, 9, 30))

    # Leap-year clamping
    assert resolve_comparison_dates(
        date(2024, 2, 1), date(2024, 2, 29), "last_fy"
    ) == (date(2023, 2, 1), date(2023, 2, 28))

    assert resolve_comparison_dates(
        date(2026, 4, 1), date(2026, 12, 22), "last_month"
    ) == (date(2026, 11, 1), date(2026, 11, 30))

    assert resolve_comparison_dates(
        date(2026, 4, 1), date(2026, 6, 30), "previous_period"
    ) == (date(2026, 1, 1), date(2026, 3, 31))


def test_compute_variance_handles_zero_and_missing():
    # Zero previous with non-zero current -> None pct (never ZeroDivisionError)
    res = compute_variance(1500.0, 0.0)
    assert res == {
        "current": 1500.0,
        "previous": 0.0,
        "variance": 1500.0,
        "change_pct": None,
        "direction": "up",
    }

    # Both zero -> 0.0%
    zero = compute_variance(0.0, 0.0)
    assert zero["variance"] == 0.0
    assert zero["change_pct"] == 0.0
    assert zero["direction"] == "flat"

    # Negative variance
    neg = compute_variance(800.0, 1000.0)
    assert neg["variance"] == -200.0
    assert neg["change_pct"] == -20.0
    assert neg["direction"] == "down"

    # Strict missing mode (for unverified monthly series slots)
    missing = compute_variance(None, 500.0, missing_as_zero=False)
    assert missing["variance"] is None
    assert missing["change_pct"] is None


def test_profit_loss_outer_join_preserves_one_period_only_rows():
    current = {
        "left": [
            {"name": "Add: Purchase Accounts", "amount": 500000.0, "is_group": True},
            {"name": "Travel Expenses", "amount": 25000.0, "is_group": False},
            {"name": "", "amount": 525000.0, "is_subtotal": True},
        ],
        "right": [
            {"name": "Sales Accounts", "amount": 900000.0, "is_group": True},
        ],
        "total_left": 525000.0,
        "total_right": 900000.0,
    }
    previous = {
        "left": [
            {"name": "Purchase Accounts", "amount": 400000.0, "is_group": True},
            {"name": "Legacy Marketing", "amount": 15000.0, "is_group": False},
        ],
        "right": [
            {"name": "Sales Accounts", "amount": 750000.0, "is_group": True},
            {"name": "Discount Received", "amount": 10000.0, "is_group": False},
        ],
        "total_left": 415000.0,
        "total_right": 760000.0,
    }

    cmp = compare_profit_loss_reports(
        current,
        previous,
        compare_with="last_fy",
        current_label="1-Apr-2026 to 31-Mar-2027",
        comparison_label="1-Apr-2025 to 31-Mar-2026",
    )

    left_names = [r["display_name"] for r in cmp["left"]]
    assert left_names == ["Purchase Accounts", "Travel Expenses", "Legacy Marketing"]
    assert cmp["left"][0]["variance"] == 100000.0
    assert cmp["left"][0]["change_pct"] == 25.0
    assert cmp["left"][1]["presence"] == "current_only"
    assert cmp["left"][1]["change_pct"] is None
    assert cmp["left"][2]["presence"] == "previous_only"
    assert cmp["left"][2]["current_amount"] == 0.0
    assert cmp["left"][2]["previous_amount"] == 15000.0
    assert cmp["left"][2]["variance"] == -15000.0

    right_names = [r["display_name"] for r in cmp["right"]]
    assert right_names == ["Sales Accounts", "Discount Received"]
    assert cmp["totals"]["right"]["variance"] == 140000.0


def test_balance_sheet_outer_join_preserves_parents_and_children():
    current = {
        "liabilities": [
            {
                "name": "Profit & Loss A/c",
                "amount": 300000.0,
                "is_group": True,
                "children": [
                    {"name": "Opening Balance", "amount": 100000.0},
                    {"name": "Current Period", "amount": 200000.0},
                ],
            },
        ],
        "assets": [
            {"name": "Current Assets", "amount": 450000.0, "is_group": True, "children": []},
        ],
        "total_liabilities": 300000.0,
        "total_assets": 450000.0,
    }
    previous = {
        "liabilities": [
            {
                "name": "Profit & Loss A/c",
                "amount": 100000.0,
                "is_group": True,
                "children": [
                    {"name": "Opening Balance", "amount": 100000.0},
                    {"name": "Prior Adjustment", "amount": 5000.0},
                ],
            },
            {"name": "Loans (Liability)", "amount": 250000.0, "is_group": True, "children": []},
        ],
        "assets": [
            {"name": "Current Assets", "amount": 350000.0, "is_group": True, "children": []},
        ],
        "total_liabilities": 350000.0,
        "total_assets": 350000.0,
    }

    cmp = compare_balance_sheet_reports(
        current,
        previous,
        compare_with="last_fy",
        current_label="As on 31-Mar-2027",
        comparison_label="As on 31-Mar-2026",
    )

    assert [r["name"] for r in cmp["liabilities"]] == ["Profit & Loss A/c", "Loans (Liability)"]
    pl_children = cmp["liabilities"][0]["children"]
    assert [c["name"] for c in pl_children] == ["Opening Balance", "Current Period", "Prior Adjustment"]
    assert pl_children[1]["presence"] == "current_only"
    assert pl_children[2]["presence"] == "previous_only"
    assert cmp["totals"]["assets"]["variance"] == 100000.0


def test_parse_tally_budgets_handles_empty_and_valid_xml():
    assert parse_tally_budgets("<ENVELOPE><BODY><DATA><COLLECTION/></DATA></BODY></ENVELOPE>") == []

    sample_xml = """
    <ENVELOPE>
      <BODY>
        <DATA>
          <COLLECTION>
            <BUDGET NAME="FY 2026-27 Operating Budget">
              <NAME>FY 2026-27 Operating Budget</NAME>
              <PERIODFROM>20260401</PERIODFROM>
              <PERIODTO>20270331</PERIODTO>
              <BUDGETGROUPLIST.LIST>
                <GROUPNAME>Sales Accounts</GROUPNAME>
                <BUDGETAMOUNT>1200000.00</BUDGETAMOUNT>
              </BUDGETGROUPLIST.LIST>
              <BUDGETGROUPLIST.LIST>
                <GROUPNAME>Purchase Accounts</GROUPNAME>
                <BUDGETAMOUNT>700000.00</BUDGETAMOUNT>
              </BUDGETGROUPLIST.LIST>
            </BUDGET>
          </COLLECTION>
        </DATA>
      </BODY>
    </ENVELOPE>
    """
    budgets = parse_tally_budgets(sample_xml)
    assert len(budgets) == 1
    assert budgets[0]["name"] == "FY 2026-27 Operating Budget"
    selected = select_budget(budgets, from_date=date(2026, 4, 1), to_date=date(2027, 3, 31))
    bmap = budget_to_amount_map(selected)
    assert bmap["sales accounts"]["amount"] == 1200000.0
    assert bmap["purchase accounts"]["amount"] == 700000.0

    sp_cmp = compare_sales_purchases_series(
        [],
        [],
        compare_with="budget",
        current_label="1-Apr-2026 to 31-Mar-2027",
        comparison_label="Budget (FY 2026-27 Operating Budget)",
        current_totals={"sales": 1500000.0, "purchases": 700000.0},
        budget_map=bmap,
    )
    assert sp_cmp["summary_rows"][0]["variance"] == 300000.0
    assert sp_cmp["summary_rows"][0]["change_pct"] == 25.0


def test_comparison_endpoints_and_excel_exports():
    app.dependency_overrides[get_current_user] = _mock_user
    app.dependency_overrides[get_authorized_company] = lambda: "ABC Pvt Ltd"

    pl_cur = {
        "left": [{"name": "Purchase Accounts", "amount": 400000.0, "is_group": True}],
        "right": [{"name": "Sales Accounts", "amount": 950000.0, "is_group": True}],
        "total_left": 400000.0,
        "total_right": 950000.0,
    }
    pl_prev = {
        "left": [{"name": "Purchase Accounts", "amount": 300000.0, "is_group": True}],
        "right": [{"name": "Sales Accounts", "amount": 800000.0, "is_group": True}],
        "total_left": 300000.0,
        "total_right": 800000.0,
    }

    bs_cur = {
        "liabilities": [{"name": "Capital Account", "amount": 500000.0, "is_group": True, "children": []}],
        "assets": [{"name": "Current Assets", "amount": 500000.0, "is_group": True, "children": []}],
        "total_liabilities": 500000.0,
        "total_assets": 500000.0,
        "difference": 0.0,
    }
    bs_prev = {
        "liabilities": [{"name": "Capital Account", "amount": 400000.0, "is_group": True, "children": []}],
        "assets": [{"name": "Current Assets", "amount": 400000.0, "is_group": True, "children": []}],
        "total_liabilities": 400000.0,
        "total_assets": 400000.0,
        "difference": 0.0,
    }

    async def fake_fetch_pl(from_date=None, to_date=None, company_name=None):
        return pl_cur if from_date and from_date.year == 2026 else pl_prev

    async def fake_fetch_bs(company_name=None, from_date=None, to_date=None):
        return bs_cur if to_date and to_date.year == 2027 else bs_prev

    try:
        client = TestClient(app)

        with (
            patch("app.api.reports.financial.fetch_profit_loss", side_effect=fake_fetch_pl),
            patch("app.api.reports.financial.fetch_balance_sheet_report", side_effect=fake_fetch_bs),
            patch("app.api.reports.financial.fetch_tally_budgets", new=AsyncMock(return_value={"available": False, "budgets": []})),
            patch("app.api.tally.fetch_tally_budgets", new=AsyncMock(return_value={"available": False, "budgets": []})),
        ):
            # Budget availability endpoint returns available=False when absent in Tally
            b_resp = client.get("/api/v1/tally/budgets")
            assert b_resp.status_code == 200
            assert b_resp.json()["available"] is False

            # Requesting budget compare when absent fails cleanly with 404 (no dummy data)
            no_budget = client.get(
                "/api/v1/reports/profit-loss/compare",
                params={"compare_with": "budget", "from_date": "2026-04-01", "to_date": "2027-03-31"},
            )
            assert no_budget.status_code == 404

            # P&L comparison JSON
            pl_resp = client.get(
                "/api/v1/reports/profit-loss/compare",
                params={"compare_with": "last_fy", "from_date": "2026-04-01", "to_date": "2027-03-31"},
            )
            assert pl_resp.status_code == 200
            pl_data = pl_resp.json()
            assert pl_data["comparison"]["right"][0]["variance"] == 150000.0
            assert pl_data["comparison"]["right"][0]["change_pct"] == 18.75

            # P&L comparison Excel export
            pl_xlsx = client.get(
                "/api/v1/reports/profit-loss/compare/export/xlsx",
                params={"compare_with": "last_fy", "from_date": "2026-04-01", "to_date": "2027-03-31"},
            )
            assert pl_xlsx.status_code == 200
            assert pl_xlsx.content[:2] == b"PK"

            # Balance Sheet comparison JSON & Excel
            bs_resp = client.get(
                "/api/v1/reports/balance-sheet/compare",
                params={"compare_with": "last_fy", "from_date": "2026-04-01", "to_date": "2027-03-31"},
            )
            assert bs_resp.status_code == 200
            assert bs_resp.json()["comparison"]["totals"]["assets"]["variance"] == 100000.0

            bs_xlsx = client.get(
                "/api/v1/reports/balance-sheet/compare/export/xlsx",
                params={"compare_with": "last_fy", "from_date": "2026-04-01", "to_date": "2027-03-31"},
            )
            assert bs_xlsx.status_code == 200
            assert bs_xlsx.content[:2] == b"PK"

        # Dashboard Sales vs Purchases compare + Excel export
        mock_series_cur = [
            {"month": "Apr 2026", "from_date": "2026-04-01", "to_date": "2026-04-30", "income": 200000.0, "expense": 100000.0, "status": "available"},
        ]
        mock_series_prev = [
            {"month": "Apr 2025", "from_date": "2025-04-01", "to_date": "2025-04-30", "income": 150000.0, "expense": 80000.0, "status": "available"},
        ]

        async def fake_monthly(company, start, end, **kwargs):
            return mock_series_cur if start.year == 2026 else mock_series_prev

        async def fake_totals(*, company_name, effective_org_id, start, end, is_force):
            return {"sales": 200000.0, "purchases": 100000.0} if start.year == 2026 else {"sales": 150000.0, "purchases": 80000.0}

        with (
            patch("app.api.dashboard._fetch_monthly_income_expense_series", side_effect=fake_monthly),
            patch("app.api.dashboard._fetch_sales_purchase_totals", side_effect=fake_totals),
        ):
            sp_resp = client.get(
                "/api/v1/dashboard/sales-purchases/compare",
                params={"compare_with": "last_fy", "from_date": "2026-04-01", "to_date": "2026-04-30"},
            )
            assert sp_resp.status_code == 200
            sp_cmp = sp_resp.json()["comparison"]
            assert sp_cmp["summary_rows"][0]["variance"] == 50000.0
            assert sp_cmp["summary_rows"][1]["variance"] == 20000.0

            sp_xlsx = client.get(
                "/api/v1/dashboard/sales-purchases/compare/export/xlsx",
                params={"compare_with": "last_fy", "from_date": "2026-04-01", "to_date": "2026-04-30"},
            )
            assert sp_xlsx.status_code == 200
            assert sp_xlsx.content[:2] == b"PK"
    finally:
        app.dependency_overrides.clear()
