from datetime import date

from app.tally.cash_flow import build_cash_flow, is_cash_bank_ledger, month_windows


def _voucher(day: str, entries, **overrides):
    return {
        "date": day,
        "lines": [
            {
                "kind": "ledger",
                "name": name,
                "debit": debit,
                "credit": credit,
            }
            for name, debit, credit in entries
        ],
        "is_cancelled": False,
        "is_optional": False,
        **overrides,
    }


PARENTS = {
    "hdfc bank": "Bank Accounts",
    "cash": "Cash-in-Hand",
    "bajaj finance": "Loans (Liability)",
    "apex office solutions": "Current Liabilities",
    "rent": "Indirect Expenses",
    "sales": "Sales Accounts",
}


def test_cash_bank_classification():
    assert is_cash_bank_ledger("HDFC Bank", "Bank Accounts") is True
    assert is_cash_bank_ledger("Cash", "Cash-in-Hand") is True
    assert is_cash_bank_ledger("HDFC Bank", "HDFC Bank") is True
    assert is_cash_bank_ledger("Rent", "Indirect Expenses") is False
    assert is_cash_bank_ledger("Petty Cash", "") is True


def test_month_windows_cover_the_whole_period():
    windows = month_windows(date(2025, 4, 1), date(2026, 3, 31))

    assert [w["month"] for w in windows] == [
        "April", "May", "June", "July", "August", "September",
        "October", "November", "December", "January", "February", "March",
    ]
    assert windows[0]["from_date"] == "2025-04-01"
    assert windows[0]["to_date"] == "2025-04-30"
    assert windows[-1]["from_date"] == "2026-03-01"
    assert windows[-1]["to_date"] == "2026-03-31"


def test_monthly_flow_groups_and_ledger_details():
    vouchers = [
        # Loan received: bank debit, Loans (Liability) credit.
        _voucher("2025-04-10", [("HDFC Bank", 2_000_000, 0), ("Bajaj Finance", 0, 2_000_000)]),
        # Loan repayment.
        _voucher("2025-04-15", [("Bajaj Finance", 500_000, 0), ("HDFC Bank", 0, 500_000)]),
        # Supplier payment from cash.
        _voucher("2025-04-20", [
            ("Apex Office Solutions", 1_000_000, 0),
            ("Cash", 0, 1_000_000),
        ]),
    ]

    report = build_cash_flow(vouchers, PARENTS, date(2025, 4, 1), date(2026, 3, 31))

    april = report["months"][0]
    assert april["month"] == "April"
    assert april["inflow"] == 2_000_000
    assert april["outflow"] == 1_500_000
    assert april["net"] == 500_000

    assert report["totals"] == {
        "inflow": 2_000_000,
        "outflow": 1_500_000,
        "net": 500_000,
    }

    assert report["inflow_groups"] == [
        {"group": "Loans (Liability)", "amount": 2_000_000},
    ]
    assert report["outflow_groups"] == [
        {"group": "Current Liabilities", "amount": 1_000_000},
        {"group": "Loans (Liability)", "amount": 500_000},
    ]

    inflow_detail = report["group_ledgers"]["inflow::Loans (Liability)"]
    assert inflow_detail == [
        {"ledger": "Bajaj Finance", "amount": 2_000_000, "count": 1},
    ]


def test_contra_between_cash_and_bank_is_not_a_cash_flow():
    vouchers = [
        _voucher("2025-05-01", [("HDFC Bank", 100_000, 0), ("Cash", 0, 100_000)]),
        _voucher("2025-05-02", [("HDFC Bank", 200_000, 0), ("Bajaj Finance", 0, 200_000)]),
    ]

    report = build_cash_flow(vouchers, PARENTS, date(2025, 5, 1), date(2025, 5, 31))

    assert report["months"][0]["inflow"] == 200_000
    assert report["months"][0]["outflow"] == 0
    assert [row["amount"] for row in report["inflow_groups"]] == [200_000]
    assert "outflow::Loans (Liability)" not in report["group_ledgers"]


def test_one_inflow_is_split_across_contra_ledgers_by_amount():
    parents = dict(PARENTS, **{"party a": "Group A", "party b": "Group B"})
    vouchers = [
        _voucher("2025-06-01", [
            ("HDFC Bank", 1_000_000, 0),
            ("Party A", 0, 600_000),
            ("Party B", 0, 400_000),
        ]),
    ]

    report = build_cash_flow(vouchers, parents, date(2025, 6, 1), date(2025, 6, 30))

    assert report["inflow_groups"] == [
        {"group": "Group A", "amount": 600_000},
        {"group": "Group B", "amount": 400_000},
    ]
    assert report["group_ledgers"]["inflow::Group A"][0]["amount"] == 600_000
    assert report["group_ledgers"]["inflow::Group B"][0]["amount"] == 400_000


def test_sub_group_rolls_up_to_the_primary_group():
    parents = {"hdfc bank": "Bank Accounts", "supplier": "Sundry Creditors"}
    group_parents = {
        "sundry creditors": "Current Liabilities",
        "current liabilities": "Current Liabilities",
    }
    vouchers = [
        _voucher("2025-08-01", [
            ("Supplier", 750_000, 0),
            ("HDFC Bank", 0, 750_000),
        ]),
    ]

    report = build_cash_flow(
        vouchers,
        parents,
        date(2025, 8, 1),
        date(2025, 8, 31),
        group_parents=group_parents,
    )

    assert report["outflow_groups"] == [
        {"group": "Current Liabilities", "amount": 750_000},
    ]
    assert report["group_ledgers"]["outflow::Current Liabilities"] == [
        {"ledger": "Supplier", "amount": 750_000, "count": 1},
    ]
    assert report["group_children"]["outflow::Current Liabilities"] == [
        {"kind": "group", "name": "Sundry Creditors", "group": "Sundry Creditors", "amount": 750_000, "count": 1},
    ]
    assert report["group_children"]["outflow::Sundry Creditors"] == [
        {"kind": "ledger", "name": "Supplier", "ledger": "Supplier", "amount": 750_000, "count": 1},
    ]


def test_ledger_vouchers_carry_cash_contra_particulars_and_dr_cr():
    parents = {"hdfc bank": "Bank Accounts", "apex office solutions": "Sundry Creditors"}
    vouchers = [
        _voucher(
            "2025-04-02",
            [("Apex Office Solutions", 1_000_000, 0), ("HDFC Bank", 0, 1_000_000)],
            voucher_type="Payment",
            voucher_number="1",
        ),
        # Non-cash purchase voucher for the same party must not appear in cash flow.
        _voucher(
            "2025-04-03",
            [("Purchase", 500_000, 0), ("Apex Office Solutions", 0, 500_000)],
            voucher_type="Purchase",
            voucher_number="10",
        ),
    ]

    report = build_cash_flow(vouchers, parents, date(2025, 4, 1), date(2025, 4, 30))

    assert report["ledger_vouchers"]["outflow::apex office solutions"] == [
        {
            "date": "2025-04-02",
            "particulars": "HDFC Bank",
            "voucher_type": "Payment",
            "voucher_number": "1",
            "debit": 1_000_000.0,
            "credit": 0.0,
            "narration": "",
        }
    ]


def test_cancelled_and_optional_vouchers_are_ignored():
    vouchers = [
        _voucher(
            "2025-07-01",
            [("HDFC Bank", 500_000, 0), ("Bajaj Finance", 0, 500_000)],
            is_cancelled=True,
        ),
        _voucher(
            "2025-07-02",
            [("HDFC Bank", 700_000, 0), ("Bajaj Finance", 0, 700_000)],
            is_optional=True,
        ),
        _voucher(
            "2025-07-03",
            [("HDFC Bank", 900_000, 0), ("Bajaj Finance", 0, 900_000)],
            is_postdated=True,
        ),
    ]

    report = build_cash_flow(vouchers, PARENTS, date(2025, 7, 1), date(2025, 7, 31))

    assert report["totals"]["inflow"] == 0
    assert report["inflow_groups"] == []


def test_cash_bank_classification_uses_group_hierarchy():
    group_parents = {
        "treasury": "Bank Accounts",
        "bank loans": "Loans (Liability)",
    }

    assert is_cash_bank_ledger("Current A/c", "Treasury", group_parents=group_parents) is True
    assert is_cash_bank_ledger("Term Loan", "Bank Loans", group_parents=group_parents) is False


def test_day_book_request_includes_tally_date_filter():
    from app.tally.xml_builders.ledger import build_day_book_request

    xml = build_day_book_request(
        company_name="ABC Pvt Ltd",
        from_date=date(2025, 4, 1),
        to_date=date(2025, 4, 30),
    )

    assert "<SVFROMDATE>20250401</SVFROMDATE>" in xml
    assert "<SVTODATE>20250430</SVTODATE>" in xml
    assert "<FILTER>DayBookDateFilter</FILTER>" in xml
    assert "$Date &gt;= $$SystemPeriodFrom AND $Date &lt;= $$SystemPeriodTo" in xml

    unfiltered = build_day_book_request(company_name="ABC Pvt Ltd")
    assert "DayBookDateFilter" not in unfiltered


def test_parse_native_cash_flow_and_funds_flow_signs():
    from app.tally.cash_flow import parse_native_cash_flow
    from app.tally.funds_flow import parse_native_funds_flow

    cash_xml = """
    <ENVELOPE>
      <DSPPERIOD>April</DSPPERIOD>
      <DSPACCINFO>
        <DSPDRAMT><DSPDRAMTA>-2120000.00</DSPDRAMTA></DSPDRAMT>
        <DSPCRAMT><DSPCRAMTA>3969443.55</DSPCRAMTA></DSPCRAMT>
        <DSPCLAMT><DSPCLAMTA>1849443.55</DSPCLAMTA></DSPCLAMT>
      </DSPACCINFO>
      <DSPPERIOD>May</DSPPERIOD>
      <DSPACCINFO>
        <DSPDRAMT><DSPDRAMTA>-2240082.00</DSPDRAMTA></DSPDRAMT>
        <DSPCRAMT><DSPCRAMTA>1727132.30</DSPCRAMTA></DSPCRAMT>
        <DSPCLAMT><DSPCLAMTA>-512949.70</DSPCLAMTA></DSPCLAMT>
      </DSPACCINFO>
    </ENVELOPE>
    """
    cf_rows = parse_native_cash_flow(cash_xml, date(2020, 4, 1), date(2020, 5, 31))
    assert cf_rows[0]["month"] == "April"
    assert cf_rows[0]["inflow"] == 2120000.0
    assert cf_rows[0]["outflow"] == 3969443.55
    assert cf_rows[0]["net"] == -1849443.55
    assert cf_rows[1]["net"] == 512949.70

    funds_xml = """
    <ENVELOPE>
      <DSPPERIOD>April</DSPPERIOD>
      <DSPACCINFO>
        <DSPDRAMT><DSPDRAMTA>-1399401.75</DSPDRAMTA></DSPDRAMT>
        <DSPCRAMT><DSPCRAMTA>763155.89</DSPCRAMTA></DSPCRAMT>
        <DSPCLAMT><DSPCLAMTA>2162557.64</DSPCLAMTA></DSPCLAMT>
      </DSPACCINFO>
      <DSPPERIOD>May</DSPPERIOD>
      <DSPACCINFO>
        <DSPDRAMT><DSPDRAMTA>763155.89</DSPDRAMTA></DSPDRAMT>
        <DSPCRAMT><DSPCRAMTA>670377.69</DSPCRAMTA></DSPCRAMT>
        <DSPCLAMT><DSPCLAMTA>-92778.20</DSPCLAMTA></DSPCLAMT>
      </DSPACCINFO>
    </ENVELOPE>
    """
    ff_rows = parse_native_funds_flow(funds_xml, date(2020, 4, 1), date(2020, 5, 31))
    assert ff_rows[0]["opening"] == 1399401.75
    assert ff_rows[0]["closing"] == -763155.89
    assert ff_rows[0]["funds_flow"] == -2162557.64
    assert ff_rows[1]["opening"] == -763155.89
    assert ff_rows[1]["closing"] == -670377.69
    assert ff_rows[1]["funds_flow"] == 92778.20
