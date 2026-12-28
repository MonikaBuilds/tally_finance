"""Tests for Day Book CMPINFO filtering, flat native Ledger Vouchers XML,
Ledger Monthly Summary opening balance extraction, and Voucher Register fallback.
"""

from datetime import date
from unittest.mock import AsyncMock

import pytest

from app.tally import service
from app.tally.parsers.day_book import parse_day_book
from app.tally.parsers.ledger import (
    parse_ledger_monthly_opening,
    parse_ledger_report,
)


CMPINFO_EMPTY_COLLECTION = """
<ENVELOPE>
  <HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER>
  <BODY>
    <DESC></DESC>
    <DATA>
      <COLLECTION>
        <CMPINFO><VOUCHER>0</VOUCHER></CMPINFO>
      </COLLECTION>
    </DATA>
  </BODY>
</ENVELOPE>
"""

FLAT_NATIVE_LEDGER_XML = """
<ENVELOPE>
  <DSPVCHDATE>1-Mar-21</DSPVCHDATE>
  <DSPVCHLEDACCOUNT>Salary Payable</DSPVCHLEDACCOUNT>
  <DSPVCHTYPE>Pymt</DSPVCHTYPE>
  <DSPVCHDRAMT></DSPVCHDRAMT>
  <DSPVCHCRAMT>5100.00</DSPVCHCRAMT>
  <DSPVCHLEDBALANCE>-14907.00</DSPVCHLEDBALANCE>
  <DSPVCHDATE></DSPVCHDATE>
  <VCHLEDNARREXPLOSION>being old salary paid</VCHLEDNARREXPLOSION>
  <DSPEXPLVCHNUMBER>(No. :331)</DSPEXPLVCHNUMBER>
  <DSPVCHDATE>1-Mar-21</DSPVCHDATE>
  <DSPVCHLEDACCOUNT>Imprest to Bhavin Gandhi</DSPVCHLEDACCOUNT>
  <DSPVCHTYPE>Pymt</DSPVCHTYPE>
  <DSPVCHDRAMT></DSPVCHDRAMT>
  <DSPVCHCRAMT>4880.00</DSPVCHCRAMT>
  <DSPVCHLEDBALANCE>-10027.00</DSPVCHLEDBALANCE>
  <DSPVCHDATE></DSPVCHDATE>
  <VCHLEDNARREXPLOSION>being amount paid to bhavin gandhi</VCHLEDNARREXPLOSION>
  <DSPEXPLVCHNUMBER>(No. :332)</DSPEXPLVCHNUMBER>
</ENVELOPE>
"""

LEDGER_MONTHLY_SUMMARY_XML = """
<ENVELOPE>
  <DSPPERIOD>April</DSPPERIOD>
  <DSPACCINFO>
    <DSPDRAMT><DSPDRAMTA></DSPDRAMTA></DSPDRAMT>
    <DSPCRAMT><DSPCRAMTA></DSPCRAMTA></DSPCRAMT>
    <DSPCLAMT><DSPCLAMTA>-7.00</DSPCLAMTA></DSPCLAMT>
  </DSPACCINFO>
  <DSPPERIOD>May</DSPPERIOD>
  <DSPACCINFO>
    <DSPDRAMT><DSPDRAMTA>-100.00</DSPDRAMTA></DSPDRAMT>
    <DSPCRAMT><DSPCRAMTA>50.00</DSPCRAMTA></DSPCRAMT>
    <DSPCLAMT><DSPCLAMTA>-57.00</DSPCLAMTA></DSPCLAMT>
  </DSPACCINFO>
</ENVELOPE>
"""

VOUCHER_REGISTER_XML = """
<ENVELOPE>
  <BODY>
    <DATA>
      <TALLYMESSAGE>
        <VOUCHER VCHTYPE="Contra" ACTION="Create">
          <DATE>20210212</DATE>
          <VOUCHERTYPENAME>Contra</VOUCHERTYPENAME>
          <VOUCHERNUMBER>7</VOUCHERNUMBER>
          <PARTYLEDGERNAME>HDFC Bank</PARTYLEDGERNAME>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Cash</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-30000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>HDFC Bank</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>30000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>
    </DATA>
  </BODY>
</ENVELOPE>
"""


def test_parse_day_book_ignores_cmpinfo_voucher_count_element():
    assert parse_day_book(CMPINFO_EMPTY_COLLECTION) == []


def test_parse_ledger_report_parses_flat_native_sibling_rows():
    report = parse_ledger_report(
        FLAT_NATIVE_LEDGER_XML,
        "Cash",
        opening_balance=20007.0,
        from_date="2021-03-01",
        to_date="2021-03-31",
    )

    assert report["entry_count"] == 2
    first, second = report["entries"]
    assert first["date"] == "2021-03-01"
    assert first["particulars"] == "Salary Payable"
    assert first["voucher_type"] == "Pymt"
    assert first["voucher_number"] == "331"
    assert first["credit"] == 5100.0
    assert first["debit"] == 0.0
    assert first["running_balance"] == 14907.0
    assert first["narration"] == "being old salary paid"
    assert second["voucher_number"] == "332"
    assert second["running_balance"] == 10027.0
    assert report["closing_balance"] == 10027.0


def test_parse_ledger_monthly_opening_returns_dr_positive_opening():
    assert parse_ledger_monthly_opening(LEDGER_MONTHLY_SUMMARY_XML) == 7.0
    assert parse_ledger_monthly_opening("<ENVELOPE/>") is None


@pytest.mark.asyncio
async def test_fetch_day_book_falls_back_to_voucher_register_when_collection_empty(monkeypatch):
    calls = []

    async def fake_send_xml(xml_payload, **_kwargs):
        calls.append(xml_payload)
        if "Day Book Vouchers" in xml_payload:
            return CMPINFO_EMPTY_COLLECTION
        if "Day Book Voucher Types" in xml_payload:
            return "<ENVELOPE/>"
        if "<ID>Voucher Register</ID>" in xml_payload:
            return VOUCHER_REGISTER_XML
        return "<ENVELOPE/>"

    monkeypatch.setattr(service.client, "send_xml", fake_send_xml)

    data = await service.fetch_day_book(
        company_name="INFINTRIX",
        from_date=date(2020, 4, 1),
        to_date=date(2021, 3, 31),
    )

    assert any("<ID>Voucher Register</ID>" in c for c in calls)
    assert len(data["rows"]) == 1
    assert data["rows"][0]["voucher_number"] == "7"


@pytest.mark.asyncio
async def test_fetch_ledger_report_uses_monthly_opening_and_voucher_register_fallback(monkeypatch):
    async def fake_send_xml(xml_payload, **_kwargs):
        if "<ID>Single Ledger</ID>" in xml_payload:
            # Simulates Tally active period returning -903.0 as master opening
            return """
            <ENVELOPE><LEDGER NAME="Cash">
              <OPENINGBALANCE>-903.00</OPENINGBALANCE>
              <CLOSINGBALANCE>-903.00</CLOSINGBALANCE>
            </LEDGER></ENVELOPE>"""
        if "<ID>Ledger Monthly Summary</ID>" in xml_payload:
            return LEDGER_MONTHLY_SUMMARY_XML
        if "<ID>Ledger Vouchers</ID>" in xml_payload:
            return FLAT_NATIVE_LEDGER_XML
        if "Ledger Voucher Collection" in xml_payload:
            return CMPINFO_EMPTY_COLLECTION
        if "<ID>Voucher Register</ID>" in xml_payload:
            return VOUCHER_REGISTER_XML
        return "<ENVELOPE/>"

    monkeypatch.setattr(service.client, "send_xml", fake_send_xml)

    report = await service.fetch_ledger_report(
        ledger_name="Cash",
        from_date=date(2020, 4, 1),
        to_date=date(2021, 3, 31),
        company_name="INFINTRIX",
    )

    assert report["opening_balance"] == 7.0
    assert report["entry_count"] == 1
    assert report["total_debit"] == 30000.0
    assert report["closing_balance"] == 30007.0
