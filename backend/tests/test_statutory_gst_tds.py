from datetime import date
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.reports import _resolve_report_permission_for_path
from app.api.reports.gst import router as gst_router
from app.api.reports.tds import router as tds_router
from app.cache.manager import CacheResult
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.gst_reports import parse_gst_vouchers_from_xml
from app.tally.parsers.company import parse_companies
from app.tally.tds_reports import parse_tds_report_from_xml


def _mock_user():
    return UserContext(
        user_id="test-accountant",
        allowed_companies=("ABC Pvt Ltd",),
        organization_id="default",
    )


def test_parse_companies_reads_multi_gstin_and_tan():
    xml = """
    <ENVELOPE>
      <BODY><DATA><COLLECTION>
        <COMPANY NAME="ABC Pvt Ltd">
          <NAME>ABC Pvt Ltd</NAME>
          <GUID>guid-1</GUID>
          <BOOKSFROM>20250401</BOOKSFROM>
          <STARTINGFROM>20250401</STARTINGFROM>
          <TANNUMBER>MUMT12345A</TANNUMBER>
          <TANDEDUCTORTYPE>Company</TANDEDUCTORTYPE>
          <GSTREGISTRATIONDETAILS.LIST>
            <GSTIN>27ABCDE1234F1Z5</GSTIN>
            <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>
          </GSTREGISTRATIONDETAILS.LIST>
        </COMPANY>
      </COLLECTION></DATA></BODY>
    </ENVELOPE>
    """
    res = parse_companies(xml)
    assert res["count"] == 1
    co = res["companies"][0]
    assert co["gstin"] == "27ABCDE1234F1Z5"
    assert co["gst_registration_type"] == "Regular"
    assert co["tan"] == "MUMT12345A"
    assert co["tan_deductor_type"] == "Company"


def test_parse_gst_vouchers_computes_cgst_sgst_taxable_and_company_gstin():
    group_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <GROUP NAME="Duties &amp; Taxes"><NAME>Duties &amp; Taxes</NAME><PARENT/></GROUP>
      <GROUP NAME="Sundry Debtors"><NAME>Sundry Debtors</NAME><PARENT/></GROUP>
      <GROUP NAME="Sundry Creditors"><NAME>Sundry Creditors</NAME><PARENT/></GROUP>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    ledger_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <LEDGER NAME="Output CGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>CGST</GSTDUTYHEAD></LEDGER>
      <LEDGER NAME="Output SGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>SGST/UTGST</GSTDUTYHEAD></LEDGER>
      <LEDGER NAME="Input CGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>Central Tax</GSTDUTYHEAD></LEDGER>
      <LEDGER NAME="Input SGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>State Tax</GSTDUTYHEAD></LEDGER>
      <LEDGER NAME="Eagle Paradise Pvt. Ltd.">
        <PARENT>Sundry Debtors</PARENT>
        <PARTYGSTIN>27AABCU9603R1ZM</PARTYGSTIN>
        <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>
        <LEDSTATENAME>Maharashtra</LEDSTATENAME>
      </LEDGER>
      <LEDGER NAME="Apex Office Solutions">
        <PARENT>Sundry Creditors</PARENT>
        <PARTYGSTIN>27AAACA1234B1Z5</PARTYGSTIN>
        <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>
        <LEDSTATENAME>Maharashtra</LEDSTATENAME>
      </LEDGER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    company_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <COMPANY NAME="ABC Pvt Ltd">
        <NAME>ABC Pvt Ltd</NAME>
        <STATENAME>Maharashtra</STATENAME>
        <GSTREGISTRATIONDETAILS.LIST>
          <GSTIN>27ABCDE1234F1Z5</GSTIN>
          <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>
        </GSTREGISTRATIONDETAILS.LIST>
      </COMPANY>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    voucher_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <VOUCHER>
        <DATE>20250410</DATE>
        <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
        <BASETYPE>Sales</BASETYPE>
        <VOUCHERNUMBER>INV-001</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Eagle Paradise Pvt. Ltd.</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Eagle Paradise Pvt. Ltd.</LEDGERNAME>
          <AMOUNT>-1770000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Domestic Professional Services</LEDGERNAME>
          <AMOUNT>1500000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Output CGST</LEDGERNAME>
          <AMOUNT>135000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Output SGST</LEDGERNAME>
          <AMOUNT>135000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
      <VOUCHER>
        <DATE>20250412</DATE>
        <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
        <BASETYPE>Purchase</BASETYPE>
        <VOUCHERNUMBER>PUR-001</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Apex Office Solutions</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Apex Office Solutions</LEDGERNAME>
          <AMOUNT>118000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Software</LEDGERNAME>
          <AMOUNT>-100000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Input CGST</LEDGERNAME>
          <AMOUNT>-9000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Input SGST</LEDGERNAME>
          <AMOUNT>-9000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
      <VOUCHER>
        <DATE>20250415</DATE>
        <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
        <BASETYPE>Sales</BASETYPE>
        <VOUCHERNUMBER>INV-002</VOUCHERNUMBER>
        <ISCANCELLED>Yes</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
      </VOUCHER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """

    res = parse_gst_vouchers_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        company="ABC Pvt Ltd",
        start=date(2025, 4, 1),
        end=date(2025, 4, 30),
    )

    assert res["company"]["gstin"] == "27ABCDE1234F1Z5"
    assert res["company"]["gst_registration_type"] == "Regular"
    assert len(res["vouchers"]) == 2

    sales = res["vouchers"][0]
    assert sales["outward"] is True
    assert sales["gstr1_relevant"] is True
    assert sales["particulars"] == "Domestic Professional Services"
    assert sales["taxable"] == 1500000.0
    assert sales["cgst"] == 135000.0
    assert sales["sgst"] == 135000.0
    assert sales["tax"] == 270000.0
    assert sales["invoice"] == 1770000.0
    assert sales["gstin"] == "27AABCU9603R1ZM"
    assert sales["place_of_supply"] == "Maharashtra"
    assert sales["issue"] == ""

    purchase = res["vouchers"][1]
    assert purchase["outward"] is False
    assert purchase["gstr1_relevant"] is False
    assert purchase["relevant"] is True
    assert purchase["particulars"] == "Software"

    docs = res["document_summary"]
    assert len(docs) == 1
    assert docs[0]["total"] == 2
    assert docs[0]["cancelled"] == 1
    assert docs[0]["net_issued"] == 1

    assert len(res["hsn_summary"]) == 1
    assert res["hsn_summary"][0]["taxable"] == 1500000.0
    assert len(res["hsn_inward_summary"]) == 1
    assert res["hsn_inward_summary"][0]["taxable"] == 100000.0


def test_parse_gst_vouchers_flags_unconfigured_duty_head_but_preserves_amounts():
    group_xml = "<ENVELOPE><BODY><DATA><COLLECTION><GROUP NAME=\"Duties &amp; Taxes\"><NAME>Duties &amp; Taxes</NAME></GROUP></COLLECTION></DATA></BODY></ENVELOPE>"
    ledger_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <LEDGER NAME="Output CGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD/></LEDGER>
      <LEDGER NAME="Output SGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>SGST/UTGST</GSTDUTYHEAD></LEDGER>
      <LEDGER NAME="Party A"><PARENT>Sundry Debtors</PARENT><PARTYGSTIN>27AABCU9603R1ZM</PARTYGSTIN><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE></LEDGER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    voucher_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <VOUCHER>
        <DATE>20250410</DATE>
        <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
        <BASETYPE>Sales</BASETYPE>
        <VOUCHERNUMBER>INV-001</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Party A</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Party A</LEDGERNAME><AMOUNT>-1770000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Sales</LEDGERNAME><AMOUNT>1500000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><AMOUNT>135000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST</LEDGERNAME><AMOUNT>135000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    res = parse_gst_vouchers_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        start=date(2025, 4, 1),
        end=date(2025, 4, 30),
    )
    v = res["vouchers"][0]
    assert v["cgst"] == 135000.0
    assert v["sgst"] == 135000.0
    assert v["taxable"] == 1500000.0
    assert "Output CGST" in v["issue"]


def test_parse_gst_vouchers_classifies_rcm_inward_exempt_and_tax_payment():
    group_xml = "<ENVELOPE><BODY><DATA><COLLECTION><GROUP NAME=\"Duties &amp; Taxes\"><NAME>Duties &amp; Taxes</NAME></GROUP></COLLECTION></DATA></BODY></ENVELOPE>"
    ledger_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <LEDGER NAME="Output IGST"><PARENT>Duties &amp; Taxes</PARENT><GSTDUTYHEAD>IGST</GSTDUTYHEAD></LEDGER>
      <LEDGER NAME="HDFC Bank"><PARENT>Bank Accounts</PARENT></LEDGER>
      <LEDGER NAME="Exempt Vendor"><PARENT>Sundry Creditors</PARENT><GSTREGISTRATIONTYPE>Exempt</GSTREGISTRATIONTYPE><LEDSTATENAME>Karnataka</LEDSTATENAME></LEDGER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    company_xml = "<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME=\"ABC Pvt Ltd\"><NAME>ABC Pvt Ltd</NAME><STATENAME>Maharashtra</STATENAME></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>"
    voucher_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <VOUCHER>
        <DATE>20250410</DATE>
        <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
        <BASETYPE>Purchase</BASETYPE>
        <VOUCHERNUMBER>PUR-EX-1</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Exempt Vendor</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Exempt Vendor</LEDGERNAME><AMOUNT>10000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Stationery</LEDGERNAME><AMOUNT>-10000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
      </VOUCHER>
      <VOUCHER>
        <DATE>20250420</DATE>
        <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
        <BASETYPE>Payment</BASETYPE>
        <VOUCHERNUMBER>PMT-01</VOUCHERNUMBER>
        <PARTYLEDGERNAME>HDFC Bank</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>HDFC Bank</LEDGERNAME><AMOUNT>25000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output IGST</LEDGERNAME><AMOUNT>-25000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    res = parse_gst_vouchers_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        company="ABC Pvt Ltd",
        start=date(2025, 4, 1),
        end=date(2025, 4, 30),
    )
    pur, pmt = res["vouchers"]
    assert pur["is_inward_nil_exempt"] is True
    assert pur["is_inter_state"] is True
    assert pur["issue"] == ""
    assert pmt["is_tax_payment"] is True
    assert pmt["igst"] == 25000.0
    assert pmt["paid_cash"] == 25000.0


def test_parse_gst_vouchers_reads_tallyprime_nested_ledger_gst_details():
    group_xml = "<ENVELOPE><BODY><DATA><COLLECTION><GROUP NAME=\"Duties &amp; Taxes\"><NAME>Duties &amp; Taxes</NAME></GROUP></COLLECTION></DATA></BODY></ENVELOPE>"
    ledger_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <LEDGER NAME="Output CGST">
        <PARENT>Duties &amp; Taxes</PARENT>
        <GSTDETAILS.LIST><TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>Central Tax</GSTDUTYHEAD></GSTDETAILS.LIST>
      </LEDGER>
      <LEDGER NAME="Output SGST">
        <PARENT>Duties &amp; Taxes</PARENT>
        <GSTDETAILS.LIST><TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>State/UT Tax</GSTDUTYHEAD></GSTDETAILS.LIST>
      </LEDGER>
      <LEDGER NAME="TallyPrime Party">
        <PARENT>Sundry Debtors</PARENT>
        <LEDGSTREGDETAILS.LIST>
          <GSTIN>27AABCU9603R1ZM</GSTIN>
          <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>
          <STATENAME>Maharashtra</STATENAME>
        </LEDGSTREGDETAILS.LIST>
      </LEDGER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    voucher_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <VOUCHER>
        <DATE>20250410</DATE>
        <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
        <BASETYPE>Sales</BASETYPE>
        <VOUCHERNUMBER>INV-TP-1</VOUCHERNUMBER>
        <PARTYLEDGERNAME>TallyPrime Party</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>TallyPrime Party</LEDGERNAME><AMOUNT>-118000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Sales</LEDGERNAME><AMOUNT>100000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><AMOUNT>9000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST</LEDGERNAME><AMOUNT>9000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    res = parse_gst_vouchers_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        start=date(2025, 4, 1),
        end=date(2025, 4, 30),
    )
    v = res["vouchers"][0]
    assert v["gstin"] == "27AABCU9603R1ZM"
    assert v["reg_type"] == "Regular"
    assert v["place_of_supply"] == "Maharashtra"
    assert v["cgst"] == 9000.0
    assert v["sgst"] == 9000.0
    assert v["issue"] == ""


def test_parse_tds_report_from_xml():
    ledger_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <LEDGER NAME="TDS Payable 194C">
        <PARENT>Duties &amp; Taxes</PARENT>
        <TDSNATUREOFPAYMENT>Payment to Contractors</TDSNATUREOFPAYMENT>
      </LEDGER>
      <LEDGER NAME="Vendor One">
        <PARENT>Sundry Creditors</PARENT>
        <INCOMETAXNUMBER>ABCDE1234F</INCOMETAXNUMBER>
      </LEDGER>
      <LEDGER NAME="Vendor NoPan">
        <PARENT>Sundry Creditors</PARENT>
      </LEDGER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    company_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <COMPANY NAME="ABC Pvt Ltd">
        <NAME>ABC Pvt Ltd</NAME>
        <TANNUMBER>MUMT99999B</TANNUMBER>
        <TANDEDUCTORTYPE>Company</TANDEDUCTORTYPE>
      </COMPANY>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    voucher_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <VOUCHER>
        <DATE>20250415</DATE>
        <VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>
        <VOUCHERNUMBER>JV-1</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Vendor One</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Vendor One</LEDGERNAME><AMOUNT>98000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Contract Charges</LEDGERNAME><AMOUNT>-100000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>TDS Payable 194C</LEDGERNAME><AMOUNT>2000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
      </VOUCHER>
      <VOUCHER>
        <DATE>20250420</DATE>
        <VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>
        <VOUCHERNUMBER>JV-2</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Vendor NoPan</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Vendor NoPan</LEDGERNAME><AMOUNT>45000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Contract Charges</LEDGERNAME><AMOUNT>-50000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>TDS Payable 194C</LEDGERNAME><AMOUNT>5000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    native_ledgers = [
        {"name": "TDS Payable 194C", "parent": "Duties & Taxes", "amount": 7000.0},
    ]

    report = parse_tds_report_from_xml(
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        native_ledgers=native_ledgers,
        native_groups=[],
        company="ABC Pvt Ltd",
        start=date(2025, 4, 1),
        end=date(2025, 4, 30),
    )

    assert report["company"]["tan"] == "MUMT99999B"
    assert report["summary"]["total_payable"] == 7000.0
    assert report["period_totals"]["tds_deducted"] == 7000.0
    assert report["period_totals"]["uncertain_count"] == 1
    assert report["sections"][0]["nature_of_payment"] == "Payment to Contractors"
    assert report["vouchers"][1]["issue"] == "Party PAN missing"


def test_gst_and_tds_api_endpoints_and_exports():
    assert _resolve_report_permission_for_path("/api/v1/reports/gst/vouchers", "profit_loss") == "trial_balance"
    assert _resolve_report_permission_for_path("/api/v1/reports/gst/gstr1/export/pdf", "profit_loss") == "trial_balance"
    assert _resolve_report_permission_for_path("/api/v1/reports/tds", "profit_loss") == "trial_balance"
    assert _resolve_report_permission_for_path("/api/v1/reports/tds/export/xlsx", "profit_loss") == "trial_balance"

    test_app = FastAPI()
    test_app.include_router(gst_router, prefix="/api/v1/reports")
    test_app.include_router(tds_router, prefix="/api/v1/reports")
    test_app.dependency_overrides[get_current_user] = _mock_user
    test_app.dependency_overrides[get_authorized_company] = lambda: "ABC Pvt Ltd"

    mock_gst_payload = {
        "company": {"name": "ABC Pvt Ltd", "gstin": "27ABCDE1234F1Z5", "gst_registration_type": "Regular", "state": "Maharashtra"},
        "vouchers": [
            {
                "date": "2025-04-10", "type": "Sales", "base": "Sales", "number": "INV-1",
                "party": "Eagle Paradise Pvt. Ltd.", "gstin": "27AABCU9603R1ZM",
                "reg_type": "Regular", "place_of_supply": "Maharashtra", "country": "India",
                "relevant": True, "outward": True, "gstr1_relevant": True,
                "is_nil_exempt": False, "amended": False, "issue": "",
                "invoice": 1770000.0, "taxable": 1500000.0, "tax": 270000.0,
                "igst": 0.0, "cgst": 135000.0, "sgst": 135000.0, "cess": 0.0, "hsn_items": [],
            }
        ],
        "document_summary": [{"nature": "Invoices for outward supply", "sr_from": "INV-1", "sr_to": "INV-1", "total": 1, "cancelled": 0, "net_issued": 1}],
        "hsn_summary": [],
    }
    mock_tds_payload = {
        "company": {"name": "ABC Pvt Ltd", "tan": "MUMT99999B", "tan_deductor_type": "Company"},
        "summary": {"total_payable": 7000.0, "total_advance": 0.0, "ledger_count": 1, "status_code": "active", "status_message": "1 TDS ledger(s)", "ledgers": []},
        "period_totals": {"voucher_count": 1, "deduction_count": 1, "payment_count": 0, "gross_amount": 100000.0, "tds_deducted": 7000.0, "tds_paid": 0.0, "balance_payable": 7000.0, "uncertain_count": 0},
        "sections": [{"tds_ledger": "TDS 194C", "nature_of_payment": "Contractors", "parent": "Duties & Taxes", "vouchers": 1, "gross_amount": 100000.0, "tds_deducted": 7000.0, "tds_paid": 0.0, "balance_payable": 7000.0, "uncertain_count": 0}],
        "vouchers": [],
    }

    async def fake_get_or_fetch(*, fetcher, **_kwargs):
        return CacheResult(data=await fetcher(), source="tally", is_stale=False)

    try:
        with (
            patch("app.security.user_store.get_user_organization_id", return_value="default"),
            patch("app.api.reports.common.cache_manager.get_or_fetch", side_effect=fake_get_or_fetch),
            patch("app.api.reports.gst.fetch_gst_vouchers", AsyncMock(return_value=mock_gst_payload)),
            patch("app.api.reports.tds.fetch_tds_report", AsyncMock(return_value=mock_tds_payload)),
        ):
            client = TestClient(test_app)

            gst_resp = client.get("/api/v1/reports/gst/vouchers?from_date=2025-04-01&to_date=2025-04-30")
            assert gst_resp.status_code == 200
            gst_body = gst_resp.json()
            assert gst_body["company"]["gstin"] == "27ABCDE1234F1Z5"
            assert gst_body["vouchers"][0]["cgst"] == 135000.0

            tds_resp = client.get("/api/v1/reports/tds?from_date=2025-04-01&to_date=2025-04-30")
            assert tds_resp.status_code == 200
            tds_body = tds_resp.json()
            assert tds_body["company"]["tan"] == "MUMT99999B"
            assert tds_body["period_totals"]["tds_deducted"] == 7000.0

            for url, content_type in (
                ("/api/v1/reports/gst/gstr1/export/xlsx?from_date=2025-04-01&to_date=2025-04-30", "spreadsheetml.sheet"),
                ("/api/v1/reports/gst/gstr1/export/pdf?from_date=2025-04-01&to_date=2025-04-30", "application/pdf"),
                ("/api/v1/reports/gst/annual/export/xlsx?from_date=2025-04-01&to_date=2025-04-30", "spreadsheetml.sheet"),
                ("/api/v1/reports/gst/annual/export/pdf?from_date=2025-04-01&to_date=2025-04-30", "application/pdf"),
                ("/api/v1/reports/tds/export/xlsx?from_date=2025-04-01&to_date=2025-04-30", "spreadsheetml.sheet"),
                ("/api/v1/reports/tds/export/pdf?from_date=2025-04-01&to_date=2025-04-30", "application/pdf"),
            ):
                exp = client.get(url)
                assert exp.status_code == 200
                assert content_type in exp.headers["content-type"]
                assert len(exp.content) > 0
    finally:
        test_app.dependency_overrides.clear()


def test_parse_msme_report_from_xml_computes_pan_wise_and_incomplete_parties():
    from app.tally.msme_reports import parse_msme_report_from_xml

    group_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <GROUP NAME="Sundry Creditors"><NAME>Sundry Creditors</NAME><PARENT/></GROUP>
      <GROUP NAME="Branch / Divisions"><NAME>Branch / Divisions</NAME><PARENT/></GROUP>
      <GROUP NAME="Capital Account"><NAME>Capital Account</NAME><PARENT/></GROUP>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    ledger_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <LEDGER NAME="Micro Supplier Co">
        <PARENT>Sundry Creditors</PARENT>
        <ISBILLWISEON>Yes</ISBILLWISEON>
        <BILLCREDITPERIOD>30 Days</BILLCREDITPERIOD>
        <LEDSTATENAME>Maharashtra</LEDSTATENAME>
        <COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>
        <INCOMETAXNUMBER>AABCM1234F</INCOMETAXNUMBER>
        <MSMEREGDETAILS.LIST>
          <ENTERPRISETYPE>Micro</ENTERPRISETYPE>
          <UDYAMREGNUMBER>UDYAM-MH-01-0000123</UDYAMREGNUMBER>
          <ACTIVITYTYPE>Manufacturing</ACTIVITYTYPE>
        </MSMEREGDETAILS.LIST>
      </LEDGER>
      <LEDGER NAME="Mumbai Branch">
        <PARENT>Branch / Divisions</PARENT>
        <ISBILLWISEON>No</ISBILLWISEON>
      </LEDGER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    voucher_xml = """
    <ENVELOPE><BODY><DATA><COLLECTION>
      <VOUCHER>
        <DATE>20251001</DATE>
        <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
        <BASETYPE>Purchase</BASETYPE>
        <VOUCHERNUMBER>PUR-1</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Micro Supplier Co</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Micro Supplier Co</LEDGERNAME>
          <BILLALLOCATIONS.LIST>
            <NAME>BILL-WITHIN</NAME>
            <BILLTYPE>New Ref</BILLTYPE>
          </BILLALLOCATIONS.LIST>
          <BILLALLOCATIONS.LIST>
            <NAME>BILL-LATE</NAME>
            <BILLTYPE>New Ref</BILLTYPE>
          </BILLALLOCATIONS.LIST>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
      <VOUCHER>
        <DATE>20251020</DATE>
        <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
        <BASETYPE>Payment</BASETYPE>
        <VOUCHERNUMBER>PMT-1</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Micro Supplier Co</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Micro Supplier Co</LEDGERNAME>
          <BILLALLOCATIONS.LIST>
            <NAME>BILL-WITHIN</NAME>
            <BILLTYPE>Agst Ref</BILLTYPE>
            <AMOUNT>-10000</AMOUNT>
          </BILLALLOCATIONS.LIST>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
      <VOUCHER>
        <DATE>20251205</DATE>
        <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
        <BASETYPE>Payment</BASETYPE>
        <VOUCHERNUMBER>PMT-2</VOUCHERNUMBER>
        <PARTYLEDGERNAME>Micro Supplier Co</PARTYLEDGERNAME>
        <ISCANCELLED>No</ISCANCELLED>
        <ISOPTIONAL>No</ISOPTIONAL>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Micro Supplier Co</LEDGERNAME>
          <BILLALLOCATIONS.LIST>
            <NAME>BILL-LATE</NAME>
            <BILLTYPE>Agst Ref</BILLTYPE>
            <AMOUNT>-25000</AMOUNT>
          </BILLALLOCATIONS.LIST>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </COLLECTION></DATA></BODY></ENVELOPE>
    """
    payable_bills = [
        {
            "party": "Micro Supplier Co",
            "bill_reference": "BILL-PEND-OK",
            "bill_date": "2026-03-01",
            "due_date": "2026-03-31",
            "outstanding_amount": 5000.0,
            "overdue_days": 0,
        },
        {
            "party": "Micro Supplier Co",
            "bill_reference": "BILL-PEND-LATE",
            "bill_date": "2026-01-01",
            "due_date": "2026-02-15",
            "outstanding_amount": 15000.0,
            "overdue_days": 44,
        },
    ]

    report = parse_msme_report_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml="",
        payable_bills=payable_bills,
        company="ABC Pvt Ltd",
        start=date(2025, 10, 1),
        end=date(2026, 3, 31),
    )

    assert report["summary"]["total_parties"] == 2
    assert report["summary"]["incomplete_parties"] == 1
    assert report["summary"]["micro_small_suppliers"] == 1
    assert len(report["pan_wise_summary"]) == 1
    pan_row = report["pan_wise_summary"][0]
    assert pan_row["party"] == "Micro Supplier Co"
    assert pan_row["pan"] == "AABCM1234F"
    assert pan_row["paid_within_count"] == 1
    assert pan_row["paid_within_amount"] == 10000.0
    assert pan_row["paid_after_count"] == 1
    assert pan_row["paid_after_amount"] == 25000.0
    assert pan_row["outstanding_within_count"] == 1
    assert pan_row["outstanding_within_amount"] == 5000.0
    assert pan_row["outstanding_after_count"] == 1
    assert pan_row["outstanding_after_amount"] == 15000.0

    assert _resolve_report_permission_for_path("/api/v1/reports/msme", "profit_loss") == "trial_balance"
