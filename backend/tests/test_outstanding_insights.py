from datetime import date
from fastapi.testclient import TestClient
import pytest

from app.api import reports
from app.financial.outstanding_insights import (
    classify_ageing_bucket,
    enrich_outstanding_with_insights,
)
from app.main import app
from app.tally.parsers.ledger import parse_ledger_list
from app.tally.xml_builders.ledger import build_ledger_list_request

pytestmark = pytest.mark.usefixtures("signed_in_superadmin")

client = TestClient(app)


def test_ledger_xml_builder_and_parser_handle_credit_limits():
    xml_req = build_ledger_list_request("ABC Pvt Ltd")
    assert "CREDITLIMIT" in xml_req

    xml_resp = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <LEDGER NAME="Customer A">
        <PARENT>Sundry Debtors</PARENT>
        <OPENINGBALANCE>-1000.00</OPENINGBALANCE>
        <CLOSINGBALANCE>-60000.00</CLOSINGBALANCE>
        <CREDITLIMIT>50000.00</CREDITLIMIT>
      </LEDGER>
      <LEDGER NAME="Customer B">
        <PARENT>Sundry Debtors</PARENT>
        <CLOSINGBALANCE>-10000.00</CLOSINGBALANCE>
        <CREDITLIMIT></CREDITLIMIT>
      </LEDGER>
      <LEDGER NAME="Supplier C">
        <PARENT>Sundry Creditors</PARENT>
        <CLOSINGBALANCE>25000.00</CLOSINGBALANCE>
        <CREDITLIMIT>0.00</CREDITLIMIT>
      </LEDGER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    parsed = parse_ledger_list(xml_resp)["ledgers"]
    by_name = {item["name"]: item for item in parsed}
    assert by_name["Customer A"]["credit_limit"] == 50000.0
    assert by_name["Customer B"]["credit_limit"] is None
    assert by_name["Supplier C"]["credit_limit"] is None


@pytest.mark.parametrize(
    "days,expected",
    [
        (None, "not_due"),
        (-5, "not_due"),
        (0, "not_due"),
        (1, "1_30"),
        (30, "1_30"),
        (31, "31_60"),
        (60, "31_60"),
        (61, "61_90"),
        (90, "61_90"),
        (91, "over_90"),
        (364, "over_90"),
    ],
)
def test_classify_ageing_bucket_boundaries(days, expected):
    assert classify_ageing_bucket(days) == expected


def test_enrich_outstanding_computes_ageing_and_credit_limit_breaches():
    report = {
        "total_receivable": 135000.0,
        "count": 4,
        "bills": [
            {"party": "Alpha Traders", "bill_reference": "INV-1", "outstanding_amount": 40000.0, "overdue_days": 95},
            {"party": "Alpha Traders", "bill_reference": "INV-2", "outstanding_amount": 30000.0, "overdue_days": 20},
            {"party": "Beta Corp", "bill_reference": "INV-3", "outstanding_amount": 45000.0, "overdue_days": 0},
            {"party": "Gamma Ltd", "bill_reference": "INV-4", "outstanding_amount": 20000.0, "overdue_days": None},
        ],
    }
    ledgers = [
        {"name": "Alpha Traders", "credit_limit": 50000.0},
        {"name": "Beta Corp", "credit_limit": 60000.0},
        {"name": "Gamma Ltd", "credit_limit": None},
    ]

    enriched = enrich_outstanding_with_insights(report, ledgers=ledgers)
    assert enriched["total_receivable"] == 135000.0
    assert [b["ageing_bucket"] for b in enriched["bills"]] == [
        "over_90",
        "1_30",
        "not_due",
        "not_due",
    ]
    assert {b["key"]: (b["count"], b["amount"]) for b in enriched["ageing"]} == {
        "not_due": (2, 65000.0),
        "1_30": (1, 30000.0),
        "31_60": (0, 0.0),
        "61_90": (0, 0.0),
        "over_90": (1, 40000.0),
    }

    assert enriched["credit_limits_available"] is True
    assert enriched["credit_limits_configured_count"] == 2
    assert len(enriched["credit_limit_alerts"]) == 1
    alert = enriched["credit_limit_alerts"][0]
    assert alert["party"] == "Alpha Traders"
    assert alert["credit_limit"] == 50000.0
    assert alert["current_outstanding"] == 70000.0
    assert alert["exceeded_amount"] == 20000.0
    assert alert["credit_limit_exceeded"] is True

    by_party = {p["party"]: p for p in enriched["party_summaries"]}
    assert by_party["Beta Corp"]["credit_limit_exceeded"] is False
    assert by_party["Beta Corp"]["exceeded_amount"] == 0.0
    assert by_party["Gamma Ltd"]["credit_limit"] is None
    assert by_party["Gamma Ltd"]["exceeded_amount"] is None


def test_receivables_and_payables_api_with_credit_limit_and_soft_ledger_failure(monkeypatch):
    async def fake_rec(**_):
        return [
            {
                "party": "Apex Traders",
                "bill_reference": "B-101",
                "bill_date": "2025-01-01",
                "outstanding_amount": 120000.0,
                "due_date": "2025-01-31",
                "overdue_days": 120,
                "type": "receivable",
            }
        ]

    async def fake_pay(**_):
        return [
            {
                "party": "Vendor One",
                "bill_reference": "P-202",
                "bill_date": "2025-02-01",
                "outstanding_amount": 90000.0,
                "due_date": "2025-03-01",
                "overdue_days": 45,
                "type": "payable",
            }
        ]

    async def fake_alloc(**_):
        return []

    async def fake_ledgers(**_):
        return [
            {"name": "Apex Traders", "credit_limit": 100000.0},
            {"name": "Vendor One", "credit_limit": 75000.0},
        ]

    monkeypatch.setattr(reports, "fetch_bills_receivable", fake_rec)
    monkeypatch.setattr(reports, "fetch_bills_payable", fake_pay)
    monkeypatch.setattr(reports, "fetch_bill_allocations", fake_alloc)
    monkeypatch.setattr(reports, "fetch_ledger_list", fake_ledgers)

    rec_res = client.get("/api/v1/reports/receivables", params={"force_refresh": True})
    assert rec_res.status_code == 200
    rec_data = rec_res.json()["data"]
    assert rec_data["credit_limit_alerts"][0]["party"] == "Apex Traders"
    assert rec_data["credit_limit_alerts"][0]["exceeded_amount"] == 20000.0

    pay_res = client.get("/api/v1/reports/payables", params={"force_refresh": True})
    assert pay_res.status_code == 200
    pay_data = pay_res.json()["data"]
    assert pay_data["credit_limit_alerts"][0]["party"] == "Vendor One"
    assert pay_data["credit_limit_alerts"][0]["exceeded_amount"] == 15000.0

    # If Tally ledger fetch fails, receivables must still succeed without fabricating credit limits.
    async def failing_ledgers(**_):
        raise RuntimeError("Tally ledger timeout")

    monkeypatch.setattr(reports, "fetch_ledger_list", failing_ledgers)
    fallback_res = client.get("/api/v1/reports/receivables", params={"force_refresh": True})
    assert fallback_res.status_code == 200
    fallback_data = fallback_res.json()["data"]
    assert fallback_data["credit_limits_available"] is False
    assert fallback_data["credit_limit_alerts"] == []
    assert fallback_data["party_summaries"][0]["credit_limit"] is None
