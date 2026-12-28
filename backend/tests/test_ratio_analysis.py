"""Ratio Analysis arithmetic, checked against recorded TallyPrime responses."""

from datetime import date
from pathlib import Path

from app.tally.parsers.financial import parse_profit_loss
from app.tally.payment_performance import (
    parse_group_payment_performance,
    parse_ledger_payment_performance,
)
from app.tally.ratio_analysis import (
    build_ratio_analysis,
    due_till_today,
    ledgers_under_group,
    parse_balance_collection,
)

FIXTURES = Path(__file__).parent / "fixtures" / "tally_abc"


def _fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def _balances():
    groups = parse_balance_collection(_fixture("groups.xml"), "group")
    ledgers = parse_balance_collection(_fixture("ledgers.xml"), "ledger")
    return groups, ledgers


def _balance_sheet():
    # Current Liabilities carries a debit balance in this dataset, so
    # Tally prints it on the Assets side - exactly what this mirrors.
    return {
        "assets": [
            {"name": "Current Assets", "amount": 8224746.53},
            {"name": "Current Liabilities", "amount": 2256200.00},
        ],
        "liabilities": [],
        "total_assets": 10480946.53,
        "total_liabilities": 10480946.53,
        "difference": 0.0,
    }


def _report(
    groups,
    ledgers,
    *,
    due_receivable=80000.0,
    due_payable=472000.0,
    receivable_days=None,
):
    return build_ratio_analysis(
        _balance_sheet(),
        parse_profit_loss(_fixture("pl_fy2526.xml")),
        groups,
        ledger_parents={k: v["parent"] for k, v in ledgers.items()},
        group_parents={k: v["parent"] for k, v in groups.items()},
        due_receivable=due_receivable,
        due_payable=due_payable,
        receivable_days=receivable_days,
        from_date=date(2025, 4, 1),
        to_date=date(2026, 3, 31),
    )


def test_principal_groups_match_the_tally_screen():
    groups, ledgers = _balances()
    report = _report(groups, ledgers)

    rows = {row["key"]: row for row in report["principal_groups"]}

    assert rows["working_capital"]["amount"] == 10480946.53
    assert rows["working_capital"]["side"] == "Dr"
    assert rows["cash_in_hand"]["amount"] == 10000.00
    assert rows["bank_accounts"]["amount"] == 3285000.00
    assert rows["bank_od"]["amount"] is None
    assert rows["sundry_debtors"]["amount"] == 616200.00
    assert rows["sundry_debtors"]["side"] == "Cr"
    assert rows["sundry_creditors"]["amount"] == 3308100.00
    assert rows["sundry_creditors"]["side"] == "Dr"
    assert rows["sales_accounts"]["amount"] == 7410000.00
    assert rows["sales_accounts"]["side"] == "Cr"
    assert rows["purchase_accounts"]["amount"] == 400000.00
    assert rows["purchase_accounts"]["side"] == "Dr"
    assert rows["stock_in_hand"]["amount"] == 5545946.53
    assert rows["stock_in_hand"]["side"] == "Dr"
    assert rows["nett_result"]["label"] == "Nett Loss"
    assert rows["nett_result"]["amount"] == 519053.47
    assert rows["nett_result"]["side"] == "Dr"
    assert rows["working_capital_turnover"]["display"] == "0.71"
    assert rows["inventory_turnover"]["display"] == "1.34"


def test_due_till_today_sub_lines():
    groups, ledgers = _balances()
    report = _report(groups, ledgers)
    rows = {row["key"]: row for row in report["principal_groups"]}

    debtor_due = rows["sundry_debtors"]["children"][0]
    creditor_due = rows["sundry_creditors"]["children"][0]

    assert debtor_due["label"] == "(due till today)"
    assert (debtor_due["amount"], debtor_due["side"]) == (80000.00, "Dr")
    assert (creditor_due["amount"], creditor_due["side"]) == (472000.00, "Cr")


def test_principal_ratios_match_the_tally_screen():
    groups, ledgers = _balances()
    report = _report(groups, ledgers)
    ratios = {row["key"]: row["display"] for row in report["principal_ratios"]}

    assert ratios["current_ratio"] == "3.65 : 1"
    assert ratios["quick_ratio"] == "1.19 : 1"
    assert ratios["debt_equity_ratio"] == "0.96 : 1"
    assert ratios["gross_profit_pct"] == "(-)3.36 %"
    assert ratios["nett_profit_pct"] == "(-)7.00 %"
    assert ratios["operating_cost_pct"] == "107.00 %"
    assert ratios["return_on_investment_pct"] == "100.00 %"
    assert ratios["return_on_working_capital_pct"] == "(-)4.95 %"


def test_ratio_rows_drill_into_the_statement_they_come_from():
    groups, ledgers = _balances()
    report = _report(groups, ledgers)

    ratios = {row["key"]: row["drill"] for row in report["principal_ratios"]}
    assert ratios["current_ratio"] == {"kind": "balance_sheet"}
    assert ratios["quick_ratio"] == {"kind": "balance_sheet"}
    assert ratios["debt_equity_ratio"] == {"kind": "balance_sheet"}
    assert ratios["gross_profit_pct"] == {"kind": "profit_loss"}
    assert ratios["nett_profit_pct"] == {"kind": "profit_loss"}
    assert ratios["operating_cost_pct"] == {"kind": "profit_loss"}
    assert ratios["return_on_investment_pct"] == {"kind": "balance_sheet"}
    assert ratios["return_on_working_capital_pct"] == {"kind": "balance_sheet"}
    assert ratios["receivable_turnover_days"] == {
        "kind": "payment_performance",
        "group": "Sundry Debtors",
    }

    row_drills = {row["key"]: row["drill"] for row in report["principal_groups"]}
    assert row_drills["working_capital_turnover"] == {"kind": "profit_loss"}
    assert row_drills["inventory_turnover"] == {"kind": "profit_loss"}


def test_receivable_days_use_average_debtors():
    groups, ledgers = _balances()
    groups = dict(groups)
    groups["sundry debtors"] = {
        **groups["sundry debtors"],
        "opening": 350960.00,
    }

    report = _report(groups, ledgers)
    ratios = {row["key"]: row["display"] for row in report["principal_ratios"]}

    # (3,50,960 opening + 6,16,200 closing) / 2 = 4,83,580
    # 4,83,580 / 74,10,000 * 365 = 23.82 days, as Tally prints.
    assert ratios["receivable_turnover_days"] == "23.82 days"


def test_tally_payment_performance_days_override_the_average():
    groups, ledgers = _balances()
    report = _report(groups, ledgers, receivable_days=19.50)
    ratios = {row["key"]: row["display"] for row in report["principal_ratios"]}

    assert ratios["receivable_turnover_days"] == "19.50 days"


def test_parse_group_payment_performance():
    raw = """
    <HTML><BODY><TABLE>
      <TR><TD>Group Payment Performance</TD></TR>
      <TR><TD>Sundry Debtors</TD></TR>
      <TR><TD>ABC Pvt Ltd</TD></TR>
      <TR><TD>Particulars</TD><TD>1-Apr-25 to 31-Mar-26</TD></TR>
      <TR><TD>Using Receivables Formula</TD><TD>Using Actual Bill Clearance Dates</TD></TR>
      <TR><TD>Eagle Paradise Pvt. Ltd.</TD><TD>23.82 days</TD></TR>
      <TR><TD>Performance for the Group</TD><TD>23.82 days</TD><TD>0.00 days</TD></TR>
    </TABLE></BODY></HTML>
    """

    report = parse_group_payment_performance(raw)

    assert report["total_days"] == 23.82
    assert report["actual_total_days"] == 0.0
    assert report["total_label"] == "Performance for the Group"
    assert report["columns"] == [
        "Particulars",
        "Using Receivables Formula",
        "Using Actual Bill Clearance Dates",
    ]
    assert report["total_days_text"] == "23.82 days"
    assert report["actual_total_days_text"] == "0.00 days"
    assert report["rows"] == [
        {
            "ledger": "Eagle Paradise Pvt. Ltd.",
            "days": 23.82,
            "days_text": "23.82 days",
            "actual_days": None,
            "actual_days_text": None,
        }
    ]
    assert report["tally_from_date"] == "2025-04-01"
    assert report["tally_to_date"] == "2026-03-31"


def test_parse_ledger_payment_performance():
    raw = """
    <HTML><BODY><TABLE>
      <TR><TD>Ledger Payment Performance</TD></TR>
      <TR><TD>Ledger :</TD><TD>Eagle Paradise Pvt. Ltd.</TD><TD>1-Apr-25 to 31-Mar-26</TD></TR>
      <TR><TD>Performance by Formula (Closing Balance / Total Sales) * Number of Days :</TD></TR>
      <TR><TD>(6,16,200.00 Cr / 94,40,000.00 Dr ) * 365 = 23.82 days</TD></TR>
      <TR>
        <TD>Date of Bill</TD><TD>Particulars</TD><TD>Cleared on</TD>
        <TD>Number of days</TD><TD>Due on</TD><TD>Number of days from Due Date</TD>
      </TR>
      <TR>
        <TD>1-Apr-25</TD><TD>FIN/01/202526</TD><TD>31-Mar-26</TD>
        <TD>364</TD><TD>1-Apr-25</TD><TD>364</TD>
      </TR>
      <TR><TD>Average Performance</TD></TR>
    </TABLE></BODY></HTML>
    """

    report = parse_ledger_payment_performance(raw, "Eagle Paradise Pvt. Ltd.")

    assert report["days"] == 23.82
    assert "94,40,000.00" in report["formula"]
    assert report["bill_columns"] == [
        "Date of Bill",
        "Particulars",
        "Cleared on",
        "Number of days",
        "Due on",
        "Number of days from Due Date",
    ]
    assert report["average_label"] == "Average Performance"
    assert report["bills"] == [
        {
            "Date of Bill": "1-Apr-25",
            "Particulars": "FIN/01/202526",
            "Cleared on": "31-Mar-26",
            "Number of days": "364",
            "Due on": "1-Apr-25",
            "Number of days from Due Date": "364",
        }
    ]


def test_due_till_today_filters_party_and_due_date():
    groups, ledgers = _balances()
    group_parents = {k: v["parent"] for k, v in groups.items()}
    ledger_parents = {k: v["parent"] for k, v in ledgers.items()}

    debtors = ledgers_under_group(ledger_parents, group_parents, "Sundry Debtors")
    assert "eagle paradise pvt. ltd." in debtors
    assert "apex office solutions" not in debtors

    bills = [
        {
            "party": "Eagle Paradise Pvt. Ltd.",
            "due_date": "2025-04-01",
            "outstanding_amount": 80000.00,
        },
        {
            "party": "Eagle Paradise Pvt. Ltd.",
            "due_date": "2026-06-01",
            "outstanding_amount": 5000.00,
        },
        {
            "party": "Apex Office Solutions",
            "due_date": "2025-04-01",
            "outstanding_amount": 3550000.00,
        },
    ]

    assert due_till_today(bills, debtors, date(2026, 3, 31)) == 80000.00


def test_missing_groups_leave_ratio_blank_not_zero():
    report = build_ratio_analysis(
        {"assets": [], "liabilities": []},
        {"left": [], "right": [], "summary": {}},
        {},
        from_date=date(2025, 4, 1),
        to_date=date(2026, 3, 31),
    )

    rows = {row["key"]: row for row in report["principal_groups"]}
    ratios = {row["key"]: row for row in report["principal_ratios"]}

    assert rows["cash_in_hand"]["amount"] is None
    assert rows["sundry_debtors"]["amount"] is None
    assert ratios["current_ratio"]["display"] is None
    assert ratios["nett_profit_pct"]["display"] is None


def test_parse_native_ratio_analysis_from_tally_xml():
    from app.tally.ratio_analysis import parse_native_ratio_analysis

    xml = """
    <ENVELOPE>
      <RATIONAME>Working Capital</RATIONAME>
      <RATIOVALUE>30,17,640.01 Dr</RATIOVALUE>
      <RATIONAME>Cash-in-Hand</RATIONAME>
      <RATIOVALUE>903.00 Dr</RATIOVALUE>
      <RATIONAME>Bank Accounts</RATIONAME>
      <RATIOVALUE>23,51,017.05 Dr</RATIOVALUE>
      <RATIONAME>Bank OD A/c</RATIONAME>
      <RATIOVALUE></RATIOVALUE>
      <RATIONAME>Sundry Debtors</RATIONAME>
      <RATIOVALUE>11,01,384.17 Dr</RATIOVALUE>
      <RATIONAME>(due till today)</RATIONAME>
      <RATIOVALUE>68,51,384.17 Dr</RATIOVALUE>
      <RATIONAME>Sundry Creditors</RATIONAME>
      <RATIOVALUE>20,34,807.80 Cr</RATIOVALUE>
      <RATIONAME>(due till today)</RATIONAME>
      <RATIOVALUE>33,69,493.30 Cr</RATIOVALUE>
      <RATIONAME>Sales Accounts</RATIONAME>
      <RATIOVALUE>2,74,51,802.00 Cr</RATIOVALUE>
      <RATIONAME>Purchase Accounts</RATIONAME>
      <RATIOVALUE></RATIOVALUE>
      <RATIONAME>Stock-in-Hand</RATIONAME>
      <RATIOVALUE></RATIOVALUE>
      <RATIONAME>Nett Profit</RATIONAME>
      <RATIOVALUE>19,62,650.86 Cr</RATIOVALUE>
      <RATIONAME>Wkg. Capital Turnover</RATIONAME>
      <RATIOVALUE>9.10</RATIOVALUE>
      <RATIONAME>Inventory Turnover</RATIONAME>
      <RATIOVALUE>0.00</RATIOVALUE>
      <RATIONAME>Current Ratio</RATIONAME>
      <RATIOVALUE>1.56 : 1</RATIOVALUE>
      <RATIONAME>Quick Ratio</RATIONAME>
      <RATIOVALUE>1.56 : 1</RATIOVALUE>
      <RATIONAME>Debt/Equity Ratio</RATIONAME>
      <RATIOVALUE>0.32 : 1</RATIOVALUE>
      <RATIONAME>Gross Profit %</RATIONAME>
      <RATIOVALUE>89.51 %</RATIOVALUE>
      <RATIONAME>Nett Profit %</RATIONAME>
      <RATIOVALUE>7.15 %</RATIOVALUE>
      <RATIONAME>Operating Cost %</RATIONAME>
      <RATIOVALUE>92.85 %</RATIOVALUE>
      <RATIONAME>Recv. Turnover in days</RATIONAME>
      <RATIOVALUE>13.33 days</RATIOVALUE>
      <RATIONAME>Return on Investment %</RATIONAME>
      <RATIOVALUE>49.85 %</RATIOVALUE>
      <RATIONAME>Return on Wkg. Capital %</RATIONAME>
      <RATIOVALUE>65.04 %</RATIOVALUE>
    </ENVELOPE>
    """
    report = parse_native_ratio_analysis(xml, date(2020, 4, 1), date(2021, 3, 31))
    assert report is not None
    assert report["source"] == "tally_native"
    groups = {r["key"]: r for r in report["principal_groups"]}
    ratios = {r["key"]: r for r in report["principal_ratios"]}

    assert groups["working_capital"]["amount"] == 3017640.01
    assert groups["sundry_debtors"]["children"][0]["amount"] == 6851384.17
    assert groups["sundry_creditors"]["children"][0]["amount"] == 3369493.30
    assert groups["nett_result"]["label"] == "Nett Profit"
    assert groups["nett_result"]["amount"] == 1962650.86
    assert ratios["gross_profit_pct"]["display"] == "89.51 %"
    assert ratios["gross_profit_pct"]["value"] == 89.51
    assert ratios["receivable_turnover_days"]["display"] == "13.33 days"
    assert ratios["current_ratio"]["display"] == "1.56 : 1"
