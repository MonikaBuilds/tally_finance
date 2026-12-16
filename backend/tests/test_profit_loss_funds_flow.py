"""Tests for Profit & Loss parsing and period snapping when opened from Funds Flow."""

from datetime import date
from pathlib import Path

import pytest

from app.tally import service
from app.tally.parsers.financial import parse_profit_loss

FIXTURES = Path(__file__).parent / "fixtures" / "tally_abc"


def _fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def _html_for_period(company: str, period_text: str) -> str:
    return (
        "<HTML><BODY><TABLE>"
        f"<TR><TD>{company}</TD><TD>{period_text}</TD></TR>"
        "</TABLE></BODY></HTML>"
    )


def test_parse_profit_loss_with_zero_cost_of_sales_preserves_sales_and_sides():
    """
    When Opening Stock == Closing Stock and Purchase/Direct Expenses are 0,
    Tally exports <BSMAINAMT></BSMAINAMT> for 'Cost of Sales :'.
    parse_profit_loss must NOT treat Sales Accounts as a container and drop it,
    and must keep empty expense heads on Expenditure (left).
    """
    xml_text = """
    <ENVELOPE>
     <DSPACCNAME><DSPDISPNAME>Sales Accounts</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT>500000.00</BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Cost of Sales :</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Opening Stock</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT>-5094896.11</PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Add: Purchase Accounts</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Less: Closing Stock</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT>-5094896.11</PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Direct Expenses</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Indirect Expenses</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
    </ENVELOPE>
    """

    report = parse_profit_loss(xml_text)

    assert [(r["name"], r["amount"]) for r in report["left"]] == [
        ("Opening Stock", 5094896.11),
        ("Add: Purchase Accounts", 0.0),
        ("Direct Expenses", 0.0),
        ("Gross Profit c/o", 500000.0),
        ("", 5594896.11),
        ("Indirect Expenses", 0.0),
        ("Net Profit", 500000.0),
    ]
    assert [(r["name"], r["amount"]) for r in report["right"]] == [
        ("Sales Accounts", 500000.0),
        ("Less: Closing Stock", 5094896.11),
        ("", 5594896.11),
        ("Gross Profit b/f", 500000.0),
    ]
    assert report["total_left"] == 500000.0
    assert report["total_right"] == 500000.0
    assert report["summary"]["gross_result"] == 500000.0
    assert report["summary"]["net_result"] == 500000.0


def test_parse_profit_loss_fy2526_fixture():
    report = parse_profit_loss(_fixture("pl_fy2526.xml"))

    assert [(r["name"], r["amount"]) for r in report["left"]] == [
        ("Opening Stock", 10500000.0),
        ("Add: Purchase Accounts", 400000.0),
        ("Direct Expenses", 2305000.0),
        ("", 13205000.0),
        ("Gross Loss b/f", 249053.47),
        ("Indirect Expenses", 270000.0),
    ]
    assert [(r["name"], r["amount"]) for r in report["right"]] == [
        ("Sales Accounts", 7410000.0),
        ("Less: Closing Stock", 5545946.53),
        ("Gross Loss c/o", 249053.47),
        ("", 13205000.0),
        ("Nett Loss", 519053.47),
    ]
    assert report["total_left"] == 519053.47
    assert report["total_right"] == 519053.47
    assert report["summary"]["net_result"] == -519053.47


def test_parse_profit_loss_partial_empty_fixture():
    report = parse_profit_loss(_fixture("pl_fy2627_partial.xml"))

    assert [(r["name"], r["amount"]) for r in report["left"]] == [
        ("Opening Stock", 5545946.53),
        ("Add: Purchase Accounts", 0.0),
        ("Direct Expenses", 0.0),
        ("Gross Profit c/o", 0.0),
        ("", 5545946.53),
        ("Indirect Expenses", 0.0),
        ("Net Profit", 0.0),
    ]
    assert [(r["name"], r["amount"]) for r in report["right"]] == [
        ("Sales Accounts", 0.0),
        ("Less: Closing Stock", 5545946.53),
        ("", 5545946.53),
        ("Gross Profit b/f", 0.0),
    ]
    assert report["total_left"] == 0.0
    assert report["total_right"] == 0.0


@pytest.mark.asyncio
async def test_fetch_profit_loss_snaps_when_tally_substitutes_period(monkeypatch):
    """
    When TallyPrime EDU rejects a month-end like 2025-06-30 and silently
    answers for the FY, fetch_profit_loss snaps to June's voucher dates
    and returns June's exact P&L figures.
    """
    june_xml = """
    <ENVELOPE>
     <DSPACCNAME><DSPDISPNAME>Sales Accounts</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT>500000.00</BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Cost of Sales :</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Opening Stock</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT>-5094896.11</PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Add: Purchase Accounts</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Less: Closing Stock</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT>-5094896.11</PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Direct Expenses</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
     <DSPACCNAME><DSPDISPNAME>Indirect Expenses</DSPDISPNAME></DSPACCNAME>
     <PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT></BSMAINAMT></PLAMT>
    </ENVELOPE>
    """

    async def fake_send_xml(xml_text: str):
        is_html = "$$SysName:HTML" in xml_text
        if "<SVTODATE>20250630</SVTODATE>" in xml_text:
            return (
                _html_for_period("ABC Pvt Ltd", "1-Apr-25 to 31-Mar-26")
                if is_html
                else _fixture("pl_fy2526.xml")
            )
        if (
            "<SVFROMDATE>20250601</SVFROMDATE>" in xml_text
            and "<SVTODATE>20250602</SVTODATE>" in xml_text
        ):
            return (
                _html_for_period("ABC Pvt Ltd", "1-Jun-25 to 2-Jun-25")
                if is_html
                else june_xml
            )
        raise AssertionError(f"Unexpected XML request: {xml_text}")

    async def fake_day_book(**_kwargs):
        return {
            "rows": [
                {"date": "2025-06-01"},
                {"date": "2025-06-02"},
            ]
        }

    async def fake_books_from(_company):
        return date(2025, 4, 1)

    monkeypatch.setattr(service.client, "send_xml", fake_send_xml)
    monkeypatch.setattr(service, "fetch_day_book", fake_day_book)
    monkeypatch.setattr("app.tally.funds_flow._books_from", fake_books_from)

    report = await service.fetch_profit_loss(
        from_date=date(2025, 6, 1),
        to_date=date(2025, 6, 30),
        company_name="ABC Pvt Ltd",
    )

    assert report["summary"]["net_result"] == 500000.0
    assert ("Sales Accounts", 500000.0) in [
        (r["name"], r["amount"]) for r in report["right"]
    ]
