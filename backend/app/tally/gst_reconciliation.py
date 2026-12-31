"""Live Tally XML parsers and fetchers for e-Way Bill, GST Reconciliations, and Challan Reconciliation.

All amounts, statuses, party names, GSTINs, e-Way Bill attributes, and Challan
fields are extracted directly from TallyPrime XML responses for the requested
date window without fabricating or recalculating sensitive values.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from app.tally.client import TallyClient
from app.tally.parsers.common import parse_xml
from app.tally.tax_summary import is_gst_ledger, resolve_duties_and_taxes_groups
from app.tally.gst_reports import (
    _extract_company_gst,
    _first_nonempty,
    _map_duty_head,
    _number,
    _request,
    _text,
    parse_gst_vouchers_from_xml,
)


def parse_tally_date(raw_date: str | None) -> date | None:
    """Parse Tally dates such as YYYYMMDD, YYYY-MM-DD, DD-MMM-YY, DD-MMM-YYYY."""
    text = str(raw_date or "").strip()
    if not text:
        return None
    if len(text) == 8 and text.isdigit():
        try:
            return date(int(text[:4]), int(text[4:6]), int(text[6:8]))
        except ValueError:
            return None
    for fmt in ("%Y-%m-%d", "%d-%b-%y", "%d-%b-%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _format_iso_or_raw(raw_val: str | None) -> str:
    parsed = parse_tally_date(raw_val)
    if parsed is not None:
        return parsed.isoformat()
    return str(raw_val or "").strip()


def _field_value(node, name: str) -> str:
    target = name.casefold()
    for child in node.iter():
        if child.tag.rsplit(".", 1)[-1].casefold() == target and child.text:
            return child.text.strip()
    return ""


def _invoice_amount_from_tally(raw_amount: str) -> str:
    cleaned = str(raw_amount or "").strip().replace(",", "")
    if not cleaned:
        return ""
    if cleaned.startswith("(-)"):
        cleaned = "-" + cleaned[3:]
    try:
        return format(-Decimal(cleaned), ".2f")
    except InvalidOperation:
        return ""


def _party_amount_text(node) -> str:
    amt = _text(node, "AMOUNT")
    if amt:
        return amt
    entries = node.findall("ALLLEDGERENTRIES.LIST") or node.findall("LEDGERENTRIES.LIST")
    for entry in entries:
        if _text(entry, "ISPARTYLEDGER").casefold() == "yes":
            val = _text(entry, "AMOUNT")
            if val:
                return val
    return ""


async def _fetch_company_context(client: TallyClient, company: str | None, start: date, end: date) -> tuple[str, str]:
    company_xml = await client.send_xml(
        _request(
            "Company",
            "NAME, GSTIN, CMPGSTIN, GSTREGISTRATIONTYPE, STATENAME, PRIORSTATENAME, GSTREGISTRATIONDETAILS.LIST.*",
            company,
            start,
            end,
        )
    )
    tax_unit_xml = ""
    try:
        tax_unit_xml = await client.send_xml(
            _request("TaxUnit", "NAME, GSTIN, GSTREGNUMBER, GSTREGISTRATIONTYPE, STATENAME", company, start, end)
        )
    except Exception:
        tax_unit_xml = ""
    return company_xml, tax_unit_xml


# ============================================================
# 1. e-WAY BILL
# ============================================================


def parse_eway_bill_from_xml(
    *,
    voucher_xml: str,
    company_xml: str = "",
    tax_unit_xml: str = "",
    company: str | None = None,
    start: date,
    end: date,
) -> dict[str, Any]:
    """Parse e-Way Bill vouchers and summary buckets directly from Tally XML."""
    company_info = (
        _extract_company_gst(company_xml, tax_unit_xml, company)
        if company_xml
        else {"name": company or "", "gstin": "", "gst_registration_type": "", "state": ""}
    )

    vouchers: list[dict[str, Any]] = []
    status_counts: dict[str, int] = {}

    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        voucher_date = parse_tally_date(_text(node, "DATE"))
        if voucher_date is None or not (start <= voucher_date <= end):
            continue
        if _text(node, "ISCANCELLED").casefold() == "yes" or _text(node, "ISOPTIONAL").casefold() == "yes":
            continue

        ewb_nodes = [
            el for el in node.iter()
            if "EWAYBILL" in el.tag.upper() and el.tag.upper().endswith(".LIST")
        ]
        ewb_raw: dict[str, str] = {}
        for ewb_node in ewb_nodes:
            for child in ewb_node.iter():
                if len(child) == 0 and child.text and child.text.strip():
                    tag_key = child.tag.rsplit(".", 1)[-1].upper()
                    ewb_raw.setdefault(tag_key, child.text.strip())

        err_code = _first_nonempty(node, "EXCHERRORCODE") or ewb_raw.get("EXCHERRORCODE", "")
        err_msg = _first_nonempty(node, "EXCHERRORMSG") or ewb_raw.get("EXCHERRORMSG", "")
        ewb_no = (
            ewb_raw.get("BILLNUMBER")
            or ewb_raw.get("EWAYBILLNO")
            or ewb_raw.get("EWBNO")
            or _first_nonempty(node, "EWAYBILLNO", "EWBNO")
        )
        isewb_app = (_first_nonempty(node, "ISEWAYBILLAPPLICABLE") or ewb_raw.get("ISEWAYBILLAPPLICABLE", "")).casefold()

        # Include vouchers that carry e-Way Bill details, an e-Way Bill number,
        # an e-Way Bill portal error, or explicit e-Way Bill applicability.
        if not ewb_raw and not ewb_no and isewb_app != "yes":
            continue

        cmp_gstin = _text(node, "CMPGSTIN")
        if cmp_gstin and not company_info["gstin"]:
            company_info["gstin"] = cmp_gstin
        cmp_reg = _text(node, "CMPGSTREGISTRATIONTYPE")
        if cmp_reg and not company_info["gst_registration_type"]:
            company_info["gst_registration_type"] = cmp_reg
        cmp_state = _text(node, "CMPGSTSTATE")
        if cmp_state and not company_info["state"]:
            company_info["state"] = cmp_state

        raw_amount = _party_amount_text(node)
        ewb_cancelled = (
            ewb_raw.get("ISEWAYBILLCANCELLED")
            or ewb_raw.get("CANCELLED")
            or _first_nonempty(node, "ISEWAYBILLCANCELLED")
        )
        tally_status = ewb_raw.get("EWAYBILLSTATUS") or ewb_raw.get("STATUS") or ""
        uncertain = _text(node, "VCHGSTSTATUSISUNCERTAIN").casefold() == "yes"

        if tally_status:
            status = tally_status
        elif ewb_cancelled.casefold() == "yes":
            status = "e-Way Bill Cancelled"
        elif err_msg or err_code:
            status = "Rejected by e-Way Bill Portal"
        elif uncertain:
            status = "Uncertain Transactions (Corrections needed)"
        elif ewb_no:
            status = "e-Way Bill Generated"
        else:
            status = "Pending for e-Way Bill Generation"

        status_counts[status] = status_counts.get(status, 0) + 1

        vouchers.append({
            "guid": _text(node, "GUID"),
            "date": voucher_date.isoformat(),
            "voucher_type": _text(node, "VOUCHERTYPENAME"),
            "voucher_number": _text(node, "VOUCHERNUMBER"),
            "party": _text(node, "PARTYLEDGERNAME"),
            "party_gstin": _first_nonempty(node, "PARTYGSTIN"),
            "place_of_supply": _first_nonempty(node, "PLACEOFSUPPLY", "STATENAME"),
            "amount": raw_amount,
            "invoice_amount": _invoice_amount_from_tally(raw_amount),
            "eway_bill_no": ewb_no,
            "eway_bill_date": _format_iso_or_raw(
                ewb_raw.get("BILLDATE") or ewb_raw.get("EWAYBILLDATE") or ewb_raw.get("EWBDATE")
            ),
            "valid_upto": _format_iso_or_raw(ewb_raw.get("VALIDUPTO") or ewb_raw.get("VALIDTILLDATE")),
            "document_type": ewb_raw.get("DOCUMENTTYPE", ""),
            "sub_type": ewb_raw.get("SUBTYPE") or ewb_raw.get("SUPPLYTYPE", ""),
            "transport_mode": ewb_raw.get("TRANSPORTMODE") or ewb_raw.get("TRANSMODE", ""),
            "transporter_name": ewb_raw.get("TRANSPORTERNAME", ""),
            "transporter_id": ewb_raw.get("TRANSPORTERID", ""),
            "vehicle_number": ewb_raw.get("VEHICLENUMBER") or ewb_raw.get("VEHICLENO", ""),
            "vehicle_type": ewb_raw.get("VEHICLETYPE", ""),
            "lr_number": ewb_raw.get("LRNUMBER") or ewb_raw.get("DOCNUMBER") or ewb_raw.get("TRANSPORTERDOCNO", ""),
            "lr_date": _format_iso_or_raw(
                ewb_raw.get("LRDATE") or ewb_raw.get("DOCDATE") or ewb_raw.get("TRANSPORTERDOCDATE")
            ),
            "distance": ewb_raw.get("DISTANCE", ""),
            "from_place": ewb_raw.get("CONSIGNORPLACE") or ewb_raw.get("FROMPLACE") or ewb_raw.get("DISPATCHFROMPLACE", ""),
            "from_state": ewb_raw.get("CONSIGNORSTATE") or ewb_raw.get("FROMSTATE", ""),
            "from_pincode": ewb_raw.get("CONSIGNORPINCODE") or ewb_raw.get("FROMPINCODE", ""),
            "to_place": ewb_raw.get("CONSIGNEEPLACE") or ewb_raw.get("TOPLACE") or ewb_raw.get("SHIPTOPLACE", ""),
            "to_state": ewb_raw.get("CONSIGNEESTATE") or ewb_raw.get("TOSTATE", ""),
            "to_pincode": ewb_raw.get("CONSIGNEEPINCODE") or ewb_raw.get("TOPINCODE", ""),
            "ewb_cancelled": ewb_cancelled,
            "cancel_reason": ewb_raw.get("CANCELREASON", ""),
            "error_code": err_code,
            "error_message": err_msg,
            "status": status,
        })

    vouchers.sort(key=lambda row: (row["date"], row["voucher_number"]))
    summary_rows = [
        {"particulars": status_label, "voucher_count": count}
        for status_label, count in status_counts.items()
    ]
    return {
        "company": company_info,
        "summary_rows": summary_rows,
        "vouchers": vouchers,
    }


async def fetch_eway_bill_report(company: str | None, start: date, end: date) -> dict[str, Any]:
    client = TallyClient()
    company_xml, tax_unit_xml = await _fetch_company_context(client, company, start, end)
    fetch = (
        "GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, AMOUNT, "
        "PARTYGSTIN, PLACEOFSUPPLY, STATENAME, CMPGSTIN, CMPGSTREGISTRATIONTYPE, CMPGSTSTATE, "
        "ISEWAYBILLAPPLICABLE, EWAYBILLNO, EWBNO, EXCHERRORCODE, EXCHERRORMSG, "
        "VCHGSTSTATUSISUNCERTAIN, ISCANCELLED, ISOPTIONAL, "
        "EWAYBILLDETAILS.LIST.*, EWAYBILLERRORLIST.*, ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST"
    )
    voucher_xml = await client.send_xml(_request("Voucher", fetch, company, start, end), timeout=90.0)
    return parse_eway_bill_from_xml(
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )


# ============================================================
# 2. CHALLAN RECONCILIATION
# ============================================================


def parse_challan_reconciliation_from_xml(
    *,
    group_xml: str = "",
    ledger_xml: str = "",
    voucher_xml: str,
    company_xml: str = "",
    tax_unit_xml: str = "",
    company: str | None = None,
    start: date,
    end: date,
) -> dict[str, Any]:
    """Parse GST Challan Reconciliation records directly from Tally XML."""
    company_info = (
        _extract_company_gst(company_xml, tax_unit_xml, company)
        if company_xml
        else {"name": company or "", "gstin": "", "gst_registration_type": "", "state": ""}
    )
    groups = [
        {"name": _text(node, "NAME") or (node.get("NAME") or "").strip(), "parent": _text(node, "PARENT")}
        for node in parse_xml(group_xml).iter("GROUP")
    ] if group_xml else []
    duties_groups = resolve_duties_and_taxes_groups(groups)

    ledgers: dict[str, dict[str, Any]] = {}
    for node in parse_xml(ledger_xml).iter("LEDGER"):
        name = (node.get("NAME") or _text(node, "NAME")).strip()
        if not name:
            continue
        parent = _text(node, "PARENT")
        tax_type = _first_nonempty(node, "TAXTYPE", ".//GSTDETAILS.LIST/TAXTYPE")
        duty_head = _first_nonempty(node, "GSTDUTYHEAD", ".//GSTDETAILS.LIST/GSTDUTYHEAD")
        head, _ = _map_duty_head(duty_head, name, parent, tax_type, duties_groups)
        is_gst = bool(head) or is_gst_ledger(name, parent, duties_groups=duties_groups)
        ledgers[name.casefold()] = {"name": name, "parent": parent, "is_gst": is_gst}

    records: list[dict[str, Any]] = []
    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        voucher_date = parse_tally_date(_text(node, "DATE"))
        if voucher_date is None or not (start <= voucher_date <= end):
            continue
        if _text(node, "ISCANCELLED").casefold() == "yes" or _text(node, "ISOPTIONAL").casefold() == "yes":
            continue

        challan_nodes = [
            el for el in node.iter()
            if "CHALLAN" in el.tag.upper() and el.tag.upper().endswith(".LIST")
        ]
        challan_raw: dict[str, str] = {}
        for cnode in challan_nodes:
            for child in cnode.iter():
                if len(child) == 0 and child.text and child.text.strip():
                    challan_raw.setdefault(child.tag.rsplit(".", 1)[-1].upper(), child.text.strip())

        bank_raw: dict[str, str] = {}
        for bnode in node.iter():
            if "BANKALLOCATIONS" in bnode.tag.upper() and bnode.tag.upper().endswith(".LIST"):
                for child in bnode.iter():
                    if len(child) == 0 and child.text and child.text.strip():
                        bank_raw.setdefault(child.tag.rsplit(".", 1)[-1].upper(), child.text.strip())

        entries = node.findall("ALLLEDGERENTRIES.LIST") or node.findall("LEDGERENTRIES.LIST")
        gst_ledgers: list[str] = []
        gst_total = 0.0
        bank_ledger_name = ""
        for entry in entries:
            lname = _text(entry, "LEDGERNAME")
            linfo = ledgers.get(lname.casefold(), {})
            lparent = (linfo.get("parent") or "").casefold()
            if linfo.get("is_gst"):
                if lname and lname not in gst_ledgers:
                    gst_ledgers.append(lname)
                gst_total += abs(_number(_text(entry, "AMOUNT")))
            elif not bank_ledger_name and ("bank" in lparent or "cash" in lparent):
                bank_ledger_name = lname

        vtype = _text(node, "VOUCHERTYPENAME")
        base = _text(node, "BASETYPE") or vtype
        stat_adj = _text(node, "STATADJUSTMENTTYPE")
        cpin = challan_raw.get("CPIN") or challan_raw.get("CPINNUMBER") or _first_nonempty(node, "CPIN", "CPINNUMBER")
        cin = challan_raw.get("CIN") or challan_raw.get("CINNUMBER") or challan_raw.get("CHALLANNO") or challan_raw.get("CHALLANNUMBER") or _first_nonempty(node, "CIN", "CHALLANNO")
        brn_utr = challan_raw.get("BRN") or challan_raw.get("UTR") or challan_raw.get("BRNUTR") or bank_raw.get("UNIQUEREFNUMBER") or bank_raw.get("BANKREFNUMBER") or ""

        has_gst_payment = (
            bool(challan_raw)
            or bool(cpin)
            or bool(cin)
            or (base in ("Payment", "Journal") and bool(gst_ledgers) and ("gst" in stat_adj.casefold() or "tax" in stat_adj.casefold() or base == "Payment"))
        )
        if not has_gst_payment:
            continue

        raw_challan_amt = challan_raw.get("AMOUNT") or ""
        amount_val = abs(_number(raw_challan_amt)) if raw_challan_amt else (round(gst_total, 2) if gst_total else abs(_number(_party_amount_text(node))))

        payment_date_raw = (
            challan_raw.get("PAYMENTDATE")
            or challan_raw.get("CHALLANDATE")
            or challan_raw.get("CHALLANPAYMENTDATE")
            or ""
        )
        tally_status = challan_raw.get("STATUS") or challan_raw.get("RECONSTATUS") or challan_raw.get("CHALLANSTATUS") or ""
        recon_status = tally_status or ("Reconciled" if (cin or payment_date_raw) else "Unreconciled")

        records.append({
            "guid": _text(node, "GUID"),
            "date": voucher_date.isoformat(),
            "particulars": ", ".join(gst_ledgers) or _text(node, "PARTYLEDGERNAME") or vtype,
            "voucher_type": vtype,
            "voucher_number": _text(node, "VOUCHERNUMBER"),
            "type_of_tax_payment": (
                challan_raw.get("TYPEOFTAXPAYMENT")
                or stat_adj
                or _text(node, "GSTNATUREOFTRANSACTION")
            ),
            "period_from": _format_iso_or_raw(
                challan_raw.get("PAYMENTFROMDATE") or challan_raw.get("PERIODFROM") or challan_raw.get("FROMDATE")
            ),
            "period_to": _format_iso_or_raw(
                challan_raw.get("PAYMENTTODATE") or challan_raw.get("PERIODTO") or challan_raw.get("TODATE")
            ),
            "type_of_payment": challan_raw.get("TYPEOFPAYMENT") or challan_raw.get("GSTPAYMENTTYPE") or "",
            "mode_of_payment": (
                challan_raw.get("MODEOFPAYMENT")
                or challan_raw.get("PAYMENTMODE")
                or bank_raw.get("TRANSACTIONTYPE")
                or ""
            ),
            "bank_name": challan_raw.get("BANKNAME") or bank_raw.get("BANKERSNAME") or bank_ledger_name,
            "cpin": cpin,
            "cin": cin,
            "brn_utr": brn_utr,
            "instrument_number": challan_raw.get("INSTRUMENTNUMBER") or bank_raw.get("INSTRUMENTNUMBER") or "",
            "instrument_date": _format_iso_or_raw(
                challan_raw.get("INSTRUMENTDATE") or bank_raw.get("INSTRUMENTDATE")
            ),
            "payment_date": _format_iso_or_raw(payment_date_raw),
            "amount": round(amount_val, 2),
            "reconciliation_status": recon_status,
            "party": _text(node, "PARTYLEDGERNAME") or bank_ledger_name,
        })

    records.sort(key=lambda row: (row["date"], row["voucher_number"]))
    return {"company": company_info, "records": records}


async def fetch_challan_reconciliation_report(company: str | None, start: date, end: date) -> dict[str, Any]:
    client = TallyClient()
    group_xml = await client.send_xml(_request("Group", "NAME, PARENT", company, start, end))
    ledger_xml = await client.send_xml(
        _request(
            "Ledger",
            "NAME, PARENT, GSTDUTYHEAD, TAXTYPE, GSTDETAILS.LIST",
            company,
            start,
            end,
        )
    )
    company_xml, tax_unit_xml = await _fetch_company_context(client, company, start, end)
    fetch = (
        "GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, AMOUNT, "
        "STATADJUSTMENTTYPE, GSTNATUREOFTRANSACTION, CPIN, CIN, CHALLANNO, "
        "ISCANCELLED, ISOPTIONAL, "
        "GSTCHALLANDETAILS.LIST.*, ALLLEDGERENTRIES.LIST.*, LEDGERENTRIES.LIST.*"
    )
    voucher_xml = await client.send_xml(
        _request(
            "Voucher",
            fetch,
            company,
            start,
            end,
            "<COMPUTE>BASETYPE : $Parent:VoucherType:$VoucherTypeName</COMPUTE>",
        ),
        timeout=90.0,
    )
    return parse_challan_reconciliation_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )


# ============================================================
# 3. GSTR-1 / GSTR-2A / GSTR-2B RECONCILIATION
# ============================================================


def _recon_meta_by_voucher(voucher_xml: str, start: date, end: date) -> dict[tuple[str, str, str], dict[str, Any]]:
    """Extract GUID and Tally reconciliation/uncertain fields per voucher."""
    meta: dict[tuple[str, str, str], dict[str, Any]] = {}
    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        vdate = parse_tally_date(_text(node, "DATE"))
        if vdate is None or not (start <= vdate <= end):
            continue
        if _text(node, "ISCANCELLED").casefold() == "yes" or _text(node, "ISOPTIONAL").casefold() == "yes":
            continue
        key = (vdate.isoformat(), _text(node, "VOUCHERTYPENAME"), _text(node, "VOUCHERNUMBER"))

        recon_raw: dict[str, str] = {}
        for rnode in node.iter():
            if "RECON" in rnode.tag.upper() and rnode.tag.upper().endswith(".LIST"):
                for child in rnode.iter():
                    if len(child) == 0 and child.text and child.text.strip():
                        recon_raw.setdefault(child.tag.rsplit(".", 1)[-1].upper(), child.text.strip())

        tally_uncertain = _text(node, "VCHGSTSTATUSISUNCERTAIN").casefold() == "yes"
        tally_recon_status = (
            recon_raw.get("RECONSTATUS")
            or recon_raw.get("STATUS")
            or recon_raw.get("MATCHINGSTATUS")
            or _first_nonempty(node, "GSTRECONSTATUS", "PORTALRECONSTATUS")
        )
        meta[key] = {
            "guid": _text(node, "GUID"),
            "tally_uncertain": tally_uncertain,
            "tally_recon_status": tally_recon_status,
            "portal_status": recon_raw.get("PORTALSTATUS", ""),
            "last_activity": _format_iso_or_raw(
                recon_raw.get("RECONDATE")
                or recon_raw.get("PORTALDATE")
                or recon_raw.get("LASTACTIVITY")
                or recon_raw.get("UPDATEDON")
                or ""
            ),
        }
    return meta


def _classify_recon_status(v: dict[str, Any]) -> str:
    if v.get("tally_uncertain") or v.get("issue"):
        return "Uncertain"
    raw = (v.get("tally_recon_status") or "").casefold()
    if raw and ("reconcil" in raw or "match" in raw) and "unreconcil" not in raw and "mismatch" not in raw:
        return "Reconciled"
    return "Unreconciled"


def _voucher_sign(v: dict[str, Any]) -> int:
    return -1 if v.get("base") == ("Credit Note" if v.get("outward") else "Debit Note") else 1


def _sum_vouchers(vouchers: list[dict[str, Any]]) -> dict[str, Any]:
    totals = {"voucher_count": len(vouchers), "taxable": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0, "tax": 0.0, "invoice": 0.0}
    for v in vouchers:
        s = _voucher_sign(v)
        for field in ("taxable", "igst", "cgst", "sgst", "cess", "tax", "invoice"):
            totals[field] += s * float(v.get(field) or 0.0)
    for field in ("taxable", "igst", "cgst", "sgst", "cess", "tax", "invoice"):
        totals[field] = round(totals[field], 2)

    statuses = {_classify_recon_status(v) for v in vouchers}
    if not vouchers:
        row_status = ""
    elif statuses == {"Reconciled"}:
        row_status = "Reconciled"
    elif "Uncertain" in statuses:
        row_status = "Uncertain"
    else:
        row_status = "Unreconciled"
    totals["status"] = row_status
    return totals


def _build_party_rows(vouchers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_party: dict[str, list[dict[str, Any]]] = {}
    for v in vouchers:
        party = v.get("party") or "(no party)"
        by_party.setdefault(party, []).append(v)

    rows = []
    for party, plist in sorted(by_party.items(), key=lambda kv: kv[0].casefold()):
        sample = plist[0]
        sums = _sum_vouchers(plist)
        rows.append({
            "particulars": sample.get("gstin") or party,
            "party_name": party,
            "gstin": sample.get("gstin") or "",
            "place_of_supply": sample.get("place_of_supply") or "",
            **sums,
        })
    return rows


def _make_leaf_section(key: str, label: str, matched: list[dict[str, Any]], *, group: str = "") -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "group": group,
        **_sum_vouchers(matched),
        "parties": _build_party_rows(matched),
    }


def _classify_gstr1_sections(
    vouchers: list[dict[str, Any]],
    hsn_summary: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    def note(v):
        return v.get("base") in ("Credit Note", "Debit Note")

    def exp(v):
        return v.get("outward") and v.get("country", "") not in ("", "India")

    def b2b(v):
        return v.get("outward") and bool(v.get("gstin")) and not exp(v)

    def b2c(v):
        return v.get("outward") and not v.get("gstin") and not exp(v)

    def large(v):
        return b2c(v) and not note(v) and v.get("igst", 0) > 0 and v.get("invoice", 0) > 100000

    rules = [
        ("b2b", "B2B Invoices - 4A, 4B, 4C, 6B, 6C", lambda v: b2b(v) and not note(v) and not v.get("is_nil_exempt") and not v.get("amended")),
        ("b2cl", "B2C (Large) Invoices - 5A, 5B", lambda v: large(v) and not v.get("amended")),
        ("exp", "Exports Invoices - 6A", lambda v: exp(v) and not note(v) and not v.get("amended")),
        ("cdnr", "Credit or Debit Notes (Registered) - 9B", lambda v: b2b(v) and note(v) and not v.get("amended")),
        ("cdnur", "Credit or Debit Notes (Unregistered) - 9B", lambda v: b2c(v) and note(v) and not v.get("amended")),
        ("ab2b", "Amended B2B Invoices - 9A", lambda v: bool(v.get("amended")) and b2b(v) and not note(v)),
        ("ab2cl", "Amended B2C (Large) Invoices - 9A", lambda v: bool(v.get("amended")) and large(v)),
        ("aexp", "Amended Exports Invoices - 9A", lambda v: bool(v.get("amended")) and exp(v) and not note(v)),
        ("acdnr", "Amended Credit or Debit Notes (Registered) - 9C", lambda v: bool(v.get("amended")) and b2b(v) and note(v)),
        ("acdnur", "Amended Credit or Debit Notes (Unregistered) - 9C", lambda v: bool(v.get("amended")) and b2c(v) and note(v)),
        ("b2cs", "B2C (Small) Invoices - 7", lambda v: b2c(v) and not note(v) and not large(v) and not v.get("is_nil_exempt") and not v.get("amended")),
        ("nil-rated", "Nil Rated Invoices - 8A, 8B, 8C, 8D", lambda v: bool(v.get("is_nil_exempt"))),
        ("ab2cs", "Amendment B2C (Small) Invoices - 10", lambda v: bool(v.get("amended")) and b2c(v) and not note(v) and not large(v) and not v.get("is_nil_exempt")),
        ("adv-rec", "Tax Liability (Advances Received) - 11A(1), 11A(2)", lambda v: bool(v.get("is_advance_receipt")) and not v.get("amended")),
        ("adv-adj", "Adjustment of Advances - 11B(1), 11B(2)", lambda v: bool(v.get("is_advance_adjustment")) and not v.get("amended")),
        ("aadv-rec", "Amended Tax Liability (Advances Received) - 11A", lambda v: bool(v.get("amended")) and bool(v.get("is_advance_receipt"))),
        ("aadv-adj", "Amendment of Adjusted Advances - 11B", lambda v: bool(v.get("amended")) and bool(v.get("is_advance_adjustment"))),
    ]

    valid = [
        v for v in vouchers
        if (v.get("outward") or v.get("is_advance_receipt") or v.get("is_advance_adjustment"))
        and _classify_recon_status(v) != "Uncertain"
    ]
    sections = [_make_leaf_section(key, label, [v for v in valid if match(v)]) for key, label, match in rules]

    hsn_rows = hsn_summary or []
    sections.append({
        "key": "hsn-summary",
        "label": "HSN Summary - 12 (B2B - B2C Supplies)",
        "group": "",
        "voucher_count": sum(int(r.get("count") or 0) for r in hsn_rows),
        "taxable": round(sum(float(r.get("taxable") or 0.0) for r in hsn_rows), 2),
        "igst": round(sum(float(r.get("igst") or 0.0) for r in hsn_rows), 2),
        "cgst": round(sum(float(r.get("cgst") or 0.0) for r in hsn_rows), 2),
        "sgst": round(sum(float(r.get("sgst") or 0.0) for r in hsn_rows), 2),
        "cess": round(sum(float(r.get("cess") or 0.0) for r in hsn_rows), 2),
        "tax": round(sum(float(r.get("tax") or 0.0) for r in hsn_rows), 2),
        "invoice": round(sum(float(r.get("total_value") or 0.0) for r in hsn_rows), 2),
        "status": "",
        "parties": [],
        "hsn_rows": hsn_rows,
    })

    nil_section = next((s for s in sections if s["key"] == "nil-rated"), None)
    if nil_section is not None:
        nil_vouchers = [v for v in valid if v.get("is_nil_exempt")]
        nil_buckets = [
            ("inter-reg", "Interstate supplies to registered person", lambda v: bool(v.get("is_inter_state")) and bool(v.get("gstin"))),
            ("inter-unreg", "Interstate supplies to unregistered person", lambda v: bool(v.get("is_inter_state")) and not v.get("gstin")),
            ("intra-reg", "Intrastate supplies to registered person", lambda v: not v.get("is_inter_state") and bool(v.get("gstin"))),
            ("intra-unreg", "Intrastate supplies to unregistered person", lambda v: not v.get("is_inter_state") and not v.get("gstin")),
        ]
        nil_summary_rows = []
        for nkey, nlabel, nmatch in nil_buckets:
            matched = [v for v in nil_vouchers if nmatch(v)]
            nil_amt = 0.0
            exempt_amt = 0.0
            non_gst_amt = 0.0
            for v in matched:
                amt = _voucher_sign(v) * float(v.get("taxable") or 0.0)
                taxability_str = (v.get("taxability") or "").casefold()
                reg_str = (v.get("reg_type") or "").casefold()
                type_str = (v.get("type") or "").casefold()
                nature_str = (v.get("nature_of_txn") or "").casefold()
                if v.get("is_non_gst"):
                    non_gst_amt += amt
                elif "nil" in taxability_str or "nil" in reg_str or "nil" in type_str or "nil" in nature_str:
                    nil_amt += amt
                else:
                    exempt_amt += amt
            statuses = {_classify_recon_status(v) for v in matched}
            gst_status = (
                "" if not matched
                else "Reconciled" if statuses == {"Reconciled"}
                else "Uncertain" if "Uncertain" in statuses
                else "Unreconciled"
            )
            nil_summary_rows.append({
                "key": nkey,
                "label": nlabel,
                "voucher_count": len(matched),
                "nil_rated": round(nil_amt, 2),
                "exempted": round(exempt_amt, 2),
                "non_gst": round(non_gst_amt, 2),
                "status": gst_status,
            })
        nil_section["nil_summary"] = nil_summary_rows

    return sections


def _classify_gstr2a_sections(vouchers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    def note(v):
        return v.get("base") in ("Credit Note", "Debit Note")

    def sez(v):
        return "sez" in (v.get("reg_type") or "").casefold()

    def is_b2b(v):
        return bool(v.get("gstin")) and not v.get("is_import_goods") and not v.get("is_isd")

    rules = [
        ("b2b", "B2B Invoices", lambda v: is_b2b(v) and not note(v) and not v.get("amended")),
        ("ab2b", "Amendments to B2B Invoices", lambda v: is_b2b(v) and not note(v) and bool(v.get("amended"))),
        ("cdn", "Credit/Debit Notes", lambda v: not v.get("is_import_goods") and not v.get("is_isd") and note(v) and not v.get("amended")),
        ("acdn", "Amendments to Credit/Debit Notes", lambda v: not v.get("is_import_goods") and not v.get("is_isd") and note(v) and bool(v.get("amended"))),
        ("isd", "ISD Credits", lambda v: bool(v.get("is_isd"))),
        ("imp-overseas", "Import of Goods from overseas on Bill of Entry", lambda v: bool(v.get("is_import_goods")) and not sez(v)),
        ("imp-sez", "Import of Goods from SEZ Units/Developers on Bill of Entry", lambda v: bool(v.get("is_import_goods")) and sez(v)),
    ]

    valid = [v for v in vouchers if v.get("relevant") and not v.get("outward") and _classify_recon_status(v) != "Uncertain"]
    sections = [_make_leaf_section(key, label, [v for v in valid if match(v)]) for key, label, match in rules]

    matched_ids = {id(v) for s_key, _, match in rules for v in valid if match(v)}
    unregistered = [v for v in valid if id(v) not in matched_ids]
    if unregistered:
        sections.append(_make_leaf_section("other-inward", "Other Inward Supplies (Unregistered / Exempt)", unregistered))
    return sections


def _classify_gstr2b_sections(vouchers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    def note(v):
        return v.get("base") in ("Credit Note", "Debit Note")

    valid = [v for v in vouchers if v.get("relevant") and not v.get("outward") and _classify_recon_status(v) != "Uncertain"]

    def make_group(key: str, label: str, part: str, children_rules: list[tuple[str, str, Any]]) -> dict[str, Any]:
        children = []
        combined: list[dict[str, Any]] = []
        for ckey, clabel, cmatch in children_rules:
            matched = [v for v in valid if cmatch(v)]
            combined.extend(matched)
            children.append(_make_leaf_section(ckey, clabel, matched, group=label))
        return {
            "key": key,
            "label": label,
            "part": part,
            **_sum_vouchers(combined),
            "children": children,
        }

    all_other = make_group(
        "all-other-itc",
        "All other ITC from Registered Persons (Excluding Reverse Charge)",
        "Input Tax Credit Available - Part A",
        [
            ("b2b", "B2B Invoices", lambda v: not v.get("is_rcm") and not v.get("is_isd") and not v.get("is_import_goods") and not v.get("is_itc_reversal") and not v.get("is_itc_ineligible") and not note(v) and not v.get("amended")),
            ("b2b-dn", "B2B Debit Notes", lambda v: not v.get("is_rcm") and not v.get("is_isd") and not v.get("is_import_goods") and not v.get("is_itc_reversal") and not v.get("is_itc_ineligible") and note(v) and not v.get("amended")),
            ("ab2b", "Amended B2B Invoices", lambda v: not v.get("is_rcm") and not v.get("is_isd") and not v.get("is_import_goods") and not v.get("is_itc_reversal") and not v.get("is_itc_ineligible") and not note(v) and bool(v.get("amended"))),
            ("ab2b-dn", "Amended B2B Debit Notes", lambda v: not v.get("is_rcm") and not v.get("is_isd") and not v.get("is_import_goods") and not v.get("is_itc_reversal") and not v.get("is_itc_ineligible") and note(v) and bool(v.get("amended"))),
        ],
    )
    isd_group = make_group(
        "inward-isd",
        "Inward Supplies from ISD",
        "Input Tax Credit Available - Part A",
        [
            ("isd-inv", "ISD Invoices", lambda v: bool(v.get("is_isd")) and not note(v)),
            ("isd-cn", "ISD Credit Notes", lambda v: bool(v.get("is_isd")) and note(v)),
        ],
    )
    rcm_group = make_group(
        "inward-rcm",
        "Inward Supplies Liable for Reverse Charge",
        "Input Tax Credit Available - Part A",
        [
            ("rcm-b2b", "B2B Invoices (Reverse Charge)", lambda v: bool(v.get("is_rcm")) and not v.get("is_import_services")),
            ("rcm-imps", "Import of Services", lambda v: bool(v.get("is_import_services"))),
        ],
    )
    import_group = make_group(
        "import-goods",
        "Import of Goods",
        "Input Tax Credit Available - Part A",
        [
            ("imp-overseas", "Import of Goods from Overseas", lambda v: bool(v.get("is_import_goods")) and "sez" not in (v.get("reg_type") or "").casefold()),
            ("imp-sez", "Import of Goods from SEZ", lambda v: bool(v.get("is_import_goods")) and "sez" in (v.get("reg_type") or "").casefold()),
        ],
    )
    reversal_group = make_group(
        "part-b-others",
        "Others",
        "Reversal of Available ITC (Purchase Return) - Part B",
        [
            ("itc-rev", "Credit/Debit Notes (ITC Reversal)", lambda v: bool(v.get("is_itc_reversal"))),
        ],
    )
    ineligible_group = make_group(
        "ineligible-itc",
        "Ineligible Input Tax Credit",
        "Input Tax Credit Unavailable - Part A",
        [
            ("itc-inelig", "Ineligible ITC Vouchers", lambda v: bool(v.get("is_itc_ineligible"))),
        ],
    )

    return [all_other, isd_group, rcm_group, import_group, reversal_group, ineligible_group]


def parse_gst_reconciliation_from_xml(
    recon_type: str,
    *,
    group_xml: str,
    ledger_xml: str,
    voucher_xml: str,
    company_xml: str = "",
    tax_unit_xml: str = "",
    company: str | None = None,
    start: date,
    end: date,
) -> dict[str, Any]:
    """Build GSTR-1 / GSTR-2A / GSTR-2B Reconciliation directly from Tally XML."""
    parsed = parse_gst_vouchers_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    recon_meta = _recon_meta_by_voucher(voucher_xml, start, end)
    vouchers: list[dict[str, Any]] = []
    for v in parsed["vouchers"]:
        m = recon_meta.get((v["date"], v["type"], v["number"]), {})
        enriched = {
            **v,
            "guid": m.get("guid", ""),
            "tally_uncertain": m.get("tally_uncertain", False),
            "tally_recon_status": m.get("tally_recon_status", ""),
            "portal_status": m.get("portal_status", ""),
        }
        enriched["recon_status"] = _classify_recon_status(enriched)
        vouchers.append(enriched)

    if recon_type == "gstr1":
        scoped = [
            v for v in vouchers
            if v.get("outward") or v.get("is_advance_receipt") or v.get("is_advance_adjustment")
        ]
        sections = _classify_gstr1_sections(scoped, parsed.get("hsn_summary") or [])
        title = "GSTR-1 Reconciliation"
    elif recon_type == "gstr2a":
        scoped = [v for v in vouchers if v.get("relevant") and not v.get("outward")]
        sections = _classify_gstr2a_sections(scoped)
        title = "GSTR-2A Reconciliation"
    elif recon_type == "gstr2b":
        scoped = [v for v in vouchers if v.get("relevant") and not v.get("outward")]
        sections = _classify_gstr2b_sections(scoped)
        title = "GSTR-2B Reconciliation"
    else:
        raise ValueError(f"Unsupported reconciliation type: {recon_type}")

    reconciled = [v for v in scoped if v["recon_status"] == "Reconciled"]
    unreconciled = [v for v in scoped if v["recon_status"] == "Unreconciled"]
    uncertain = [v for v in scoped if v["recon_status"] == "Uncertain"]

    activities = sorted(
        {m.get("last_activity", "") for m in recon_meta.values() if m.get("last_activity")}
    )
    company_info = {
        **(parsed.get("company") or {}),
        "status": "Reconciled" if scoped and len(reconciled) == len(scoped) else "Unreconciled",
        "last_online_activity": activities[-1] if activities else "",
    }

    return {
        "recon_type": recon_type,
        "report_title": title,
        "company": company_info,
        "status_summary": {
            "reconciled_count": len(reconciled),
            "unreconciled_count": len(unreconciled),
            "uncertain_count": len(uncertain),
            "total_count": len(scoped),
        },
        "sections": sections,
        "totals": _sum_vouchers([v for v in scoped if v["recon_status"] != "Uncertain"]),
        "vouchers": scoped,
    }


async def fetch_gst_reconciliation_report(
    recon_type: str,
    company: str | None,
    start: date,
    end: date,
) -> dict[str, Any]:
    client = TallyClient()
    group_xml = await client.send_xml(_request("Group", "NAME, PARENT", company, start, end))
    ledger_xml = await client.send_xml(
        _request(
            "Ledger",
            "NAME, PARENT, GSTDUTYHEAD, TAXTYPE, PARTYGSTIN, GSTREGISTRATIONTYPE, "
            "LEDSTATENAME, PRIORSTATENAME, COUNTRYOFRESIDENCE, LEDGSTREGDETAILS.LIST, GSTDETAILS.LIST",
            company,
            start,
            end,
        )
    )
    company_xml, tax_unit_xml = await _fetch_company_context(client, company, start, end)
    voucher_xml = await client.send_xml(
        _request(
            "Voucher",
            "GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, PARTYGSTIN, "
            "GSTREGISTRATIONTYPE, PLACEOFSUPPLY, STATENAME, COUNTRYOFRESIDENCE, "
            "CMPGSTIN, CMPGSTREGISTRATIONTYPE, CMPGSTSTATE, STATADJUSTMENTTYPE, "
            "ISREVERSECHARGEAPPLICABLE, GSTNATUREOFTRANSACTION, GSTOVRDNTAXABILITY, "
            "ISAMENDED, ORIGINALINVOICENO, ISADVANCERECEIPT, "
            "VCHGSTSTATUSISUNCERTAIN, VCHGSTSTATUSISINCLUDED, VCHGSTSTATUSISEXCLUDED, VCHGSTSTATUSISAPPLICABLE, "
            "GSTRECONSTATUS, PORTALRECONSTATUS, "
            "ISCANCELLED, ISOPTIONAL, GSTRECONDETAILS.LIST.*, "
            "ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST, ALLINVENTORYENTRIES.LIST, INVENTORYENTRIES.LIST",
            company,
            start,
            end,
            "<COMPUTE>BASETYPE : $Parent:VoucherType:$VoucherTypeName</COMPUTE>",
        ),
        timeout=90.0,
    )
    return parse_gst_reconciliation_from_xml(
        recon_type,
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )


# ============================================================
# 4. TRACK GST RETURN ACTIVITIES
# ============================================================


def _summarize_einvoice_counts(voucher_xml: str, start: date, end: date) -> dict[str, int]:
    """Summarize live e-Invoice status counts directly from Tally Voucher XML."""
    counts = {"total": 0, "generated": 0, "pending": 0, "rejected": 0, "uncertain": 0}
    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        vdate = parse_tally_date(_text(node, "DATE"))
        if vdate is None or not (start <= vdate <= end):
            continue
        if _text(node, "ISCANCELLED").casefold() == "yes" or _text(node, "ISOPTIONAL").casefold() == "yes":
            continue
        irn = _first_nonempty(node, "IRN")
        irn_cancelled = _first_nonempty(node, "IRNCANCELLED").casefold() == "yes"
        err_msg = _first_nonempty(node, "EXCHERRORMSG", "EXCHERRORCODE")
        uncertain = _text(node, "VCHGSTSTATUSISUNCERTAIN").casefold() == "yes"
        basetype = (_text(node, "BASETYPE") or _text(node, "VOUCHERTYPENAME")).casefold()
        is_outward_doc = any(k in basetype for k in ("sales", "credit note", "debit note"))
        has_einv_data = bool(irn or irn_cancelled or err_msg)
        if not has_einv_data and not (is_outward_doc and _text(node, "PARTYGSTIN")):
            continue
        counts["total"] += 1
        if uncertain:
            counts["uncertain"] += 1
        elif err_msg:
            counts["rejected"] += 1
        elif irn and not irn_cancelled:
            counts["generated"] += 1
        else:
            counts["pending"] += 1
    return counts


def parse_track_gst_activities_from_xml(
    *,
    group_xml: str,
    ledger_xml: str,
    voucher_xml: str,
    company_xml: str = "",
    tax_unit_xml: str = "",
    company: str | None = None,
    start: date,
    end: date,
) -> dict[str, Any]:
    """Build live Track GST Return Activities summary directly from Tally XML."""
    from app.tally.gst_ims import parse_ims_from_xml

    parsed = parse_gst_vouchers_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    vouchers = parsed.get("vouchers") or []
    company_info = parsed.get("company") or {}

    gstr1_rel = [v for v in vouchers if v.get("gstr1_relevant")]
    gstr1_uncertain = [v for v in gstr1_rel if v.get("issue")]
    gstr1_included = [v for v in gstr1_rel if not v.get("issue")]

    gstr3b_rel = [v for v in vouchers if v.get("relevant")]
    gstr3b_uncertain = [v for v in gstr3b_rel if v.get("issue")]
    gstr3b_included = [v for v in gstr3b_rel if not v.get("issue")]

    recon_1 = parse_gst_reconciliation_from_xml(
        "gstr1",
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    recon_2a = parse_gst_reconciliation_from_xml(
        "gstr2a",
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    recon_2b = parse_gst_reconciliation_from_xml(
        "gstr2b",
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    ims = parse_ims_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    eway = parse_eway_bill_from_xml(
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    challan = parse_challan_reconciliation_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
    einv = _summarize_einvoice_counts(voucher_xml, start, end)

    def _recon_row(key: str, label: str, route: str, recon: dict[str, Any]) -> dict[str, Any]:
        ss = recon.get("status_summary") or {}
        total_c = int(ss.get("total_count") or 0)
        rec_c = int(ss.get("reconciled_count") or 0)
        unrec_c = int(ss.get("unreconciled_count") or 0)
        unc_c = int(ss.get("uncertain_count") or 0)
        status = (
            "No Transactions"
            if total_c == 0
            else "Reconciled"
            if unrec_c == 0 and unc_c == 0
            else "Action Required"
        )
        return {
            "key": key,
            "label": label,
            "route": route,
            "total_vouchers": total_c,
            "completed": rec_c,
            "pending": unrec_c,
            "uncertain": unc_c,
            "status": status,
            "last_activity": (recon.get("company") or {}).get("last_online_activity") or "",
        }

    ims_summary = ims.get("action_summary") or {}
    ims_filed = ims_summary.get("filed_by_supplier") or {}
    ims_yet = ims_summary.get("yet_to_be_filed_by_supplier") or {}
    ims_total = int(ims_summary.get("total_count") or 0)
    ims_uploaded = int(ims_filed.get("uploaded") or 0) + int(ims_yet.get("uploaded") or 0)
    ims_pending = (
        int(ims_filed.get("action_required") or 0)
        + int(ims_yet.get("action_required") or 0)
        + int(ims_filed.get("ready_for_upload") or 0)
        + int(ims_yet.get("ready_for_upload") or 0)
    )
    ims_uncertain = int(ims_summary.get("uncertain") or 0)

    ewb_vouchers = eway.get("vouchers") or []
    ewb_gen = sum(1 for v in ewb_vouchers if v.get("status") == "e-Way Bill Generated")
    ewb_unc = sum(1 for v in ewb_vouchers if "Uncertain" in (v.get("status") or ""))
    ewb_pend = len(ewb_vouchers) - ewb_gen - ewb_unc

    ch_records = challan.get("records") or []
    ch_rec = sum(1 for r in ch_records if (r.get("reconciliation_status") or "").casefold() == "reconciled")
    ch_unrec = len(ch_records) - ch_rec

    activities = [
        {
            "key": "gstr1",
            "label": "GSTR-1",
            "route": "/reports/statutory/gst/gstr-1",
            "total_vouchers": len(gstr1_rel),
            "completed": len(gstr1_included),
            "pending": int((recon_1.get("status_summary") or {}).get("unreconciled_count") or 0),
            "uncertain": len(gstr1_uncertain),
            "status": (
                "No Transactions"
                if not gstr1_rel
                else "Corrections Needed"
                if gstr1_uncertain
                else "Ready for Return"
            ),
            "last_activity": (recon_1.get("company") or {}).get("last_online_activity") or "",
        },
        {
            "key": "gstr3b",
            "label": "GSTR-3B",
            "route": "/reports/statutory/gst/gstr-3b",
            "total_vouchers": len(gstr3b_rel),
            "completed": len(gstr3b_included),
            "pending": 0,
            "uncertain": len(gstr3b_uncertain),
            "status": (
                "No Transactions"
                if not gstr3b_rel
                else "Corrections Needed"
                if gstr3b_uncertain
                else "Ready for Return"
            ),
            "last_activity": "",
        },
        _recon_row("gstr1-recon", "GSTR-1 Reconciliation", "/reports/statutory/gst/gstr-1-reconciliation", recon_1),
        _recon_row("gstr2a-recon", "GSTR-2A Reconciliation", "/reports/statutory/gst/gstr-2a-reconciliation", recon_2a),
        _recon_row("gstr2b-recon", "GSTR-2B Reconciliation", "/reports/statutory/gst/gstr-2b-reconciliation", recon_2b),
        {
            "key": "ims",
            "label": "Invoice Management System (IMS)",
            "route": "/reports/statutory/gst/ims",
            "total_vouchers": ims_total,
            "completed": ims_uploaded,
            "pending": ims_pending,
            "uncertain": ims_uncertain,
            "status": (ims.get("company") or {}).get("status") or ("No Inward Supplies" if ims_total == 0 else "Action Required"),
            "last_activity": (ims.get("company") or {}).get("last_online_activity") or "",
        },
        {
            "key": "einvoice",
            "label": "e-Invoice",
            "route": "/reports/statutory/gst/e-invoice",
            "total_vouchers": einv["total"],
            "completed": einv["generated"],
            "pending": einv["pending"] + einv["rejected"],
            "uncertain": einv["uncertain"],
            "status": (
                "No Transactions"
                if einv["total"] == 0
                else "Completed"
                if einv["pending"] == 0 and einv["rejected"] == 0 and einv["uncertain"] == 0
                else "Action Required"
            ),
            "last_activity": "",
        },
        {
            "key": "eway-bill",
            "label": "e-Way Bill",
            "route": "/reports/statutory/gst/e-way-bill",
            "total_vouchers": len(ewb_vouchers),
            "completed": ewb_gen,
            "pending": ewb_pend,
            "uncertain": ewb_unc,
            "status": (
                "No Transactions"
                if not ewb_vouchers
                else "Completed"
                if ewb_pend == 0 and ewb_unc == 0
                else "Action Required"
            ),
            "last_activity": "",
        },
        {
            "key": "challan-recon",
            "label": "GST Challan Reconciliation",
            "route": "/reports/statutory/gst/challan-reconciliation",
            "total_vouchers": len(ch_records),
            "completed": ch_rec,
            "pending": ch_unrec,
            "uncertain": 0,
            "status": (
                "No Challans"
                if not ch_records
                else "Reconciled"
                if ch_unrec == 0
                else "Unreconciled"
            ),
            "last_activity": "",
        },
        {
            "key": "annual",
            "label": "GST Annual Computation",
            "route": "/reports/statutory/gst/annual-computation",
            "total_vouchers": len(gstr3b_rel),
            "completed": len(gstr3b_included),
            "pending": 0,
            "uncertain": len(gstr3b_uncertain),
            "status": (
                "No Transactions"
                if not gstr3b_rel
                else "Corrections Needed"
                if gstr3b_uncertain
                else "Computed"
            ),
            "last_activity": "",
        },
    ]

    last_dates = sorted({a["last_activity"] for a in activities if a.get("last_activity")})

    # Build TallyPrime's month-by-month Track GST Return Activities view
    recon_meta = _recon_meta_by_voucher(voucher_xml, start, end)

    # Extract live Tally filing, upload, and reconciliation exception flags per voucher
    vch_flags: dict[tuple[str, str, str], dict[str, Any]] = {}
    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        vdate = parse_tally_date(_text(node, "DATE"))
        if vdate is None or not (start <= vdate <= end):
            continue
        if _text(node, "ISCANCELLED").casefold() == "yes" or _text(node, "ISOPTIONAL").casefold() == "yes":
            continue
        vkey = (vdate.isoformat(), _text(node, "VOUCHERTYPENAME"), _text(node, "VOUCHERNUMBER"))
        m = recon_meta.get(vkey, {})
        activity_raw = (_text(node, "GSTACTIVITYSTATUS") or m.get("portal_status") or "").casefold()
        recon_raw = (m.get("tally_recon_status") or "").casefold()
        has_exception = any([
            _text(node, "VCHGSTSTATUSISGSTR2BMISMATCH").casefold() == "yes",
            _text(node, "VCHGSTSTATUSISGSTR2BONLYINBOOKS").casefold() == "yes",
            _text(node, "VCHGSTSTATUSISGSTR2BONLYINPORTAL").casefold() == "yes",
            _text(node, "VCHGSTSTATUSISGSTR2BINDIFFPERIOD").casefold() == "yes",
            "mismatch" in recon_raw or "exception" in recon_raw,
        ])
        pending_upload = "ready for upload" in activity_raw or "pending for upload" in activity_raw
        is_filed = "filed" in activity_raw and "not filed" not in activity_raw and "yet to" not in activity_raw
        vch_flags[vkey] = {
            "has_exception": has_exception,
            "pending_upload": pending_upload,
            "is_filed": is_filed,
        }

    months_map: dict[str, list[dict[str, Any]]] = {}
    for v in vouchers:
        if not (v.get("gstr1_relevant") or v.get("relevant")):
            continue
        ym = str(v.get("date") or "")[:7]
        if len(ym) == 7:
            months_map.setdefault(ym, []).append(v)

    def _flag_for(v: dict[str, Any], field: str) -> bool:
        return bool(vch_flags.get((v["date"], v["type"], v["number"]), {}).get(field))

    all_months: list[str] = []
    cur_y, cur_m = start.year, start.month
    end_ym = f"{end.year:04d}-{end.month:02d}"
    while f"{cur_y:04d}-{cur_m:02d}" <= end_ym:
        all_months.append(f"{cur_y:04d}-{cur_m:02d}")
        cur_m += 1
        if cur_m > 12:
            cur_m = 1
            cur_y += 1

    periods: list[dict[str, Any]] = []
    for ym in all_months:
        mv = months_map.get(ym, [])
        y, m = int(ym[:4]), int(ym[5:7])
        month_start = date(y, m, 1)
        if m == 12:
            month_end = date(y, 12, 31)
        else:
            from datetime import timedelta
            month_end = date(y, m + 1, 1) - timedelta(days=1)
        month_label = month_start.strftime("%b-%y")

        m_gstr1 = [v for v in mv if v.get("gstr1_relevant")]
        m_gstr1_unc = [v for v in m_gstr1 if v.get("issue")]
        m_gstr1_exc = any(_flag_for(v, "has_exception") for v in m_gstr1)
        m_gstr1_pend_upload = any(_flag_for(v, "pending_upload") for v in m_gstr1)
        m_gstr1_filed = bool(m_gstr1) and all(_flag_for(v, "is_filed") for v in m_gstr1)

        m_inward = [v for v in mv if v.get("relevant") and not v.get("outward")]
        m_inward_unc = [v for v in m_inward if v.get("issue")]
        m_inward_exc = any(_flag_for(v, "has_exception") for v in m_inward)

        m_gstr3b = [v for v in mv if v.get("relevant")]
        m_gstr3b_unc = [v for v in m_gstr3b if v.get("issue")]
        m_gstr3b_exc = any(_flag_for(v, "has_exception") for v in m_gstr3b)
        m_gstr3b_filed = bool(m_gstr3b) and all(_flag_for(v, "is_filed") for v in m_gstr3b)

        returns = [
            {
                "key": "gstr1",
                "label": "GSTR-1",
                "route": "/reports/statutory/gst/gstr-1",
                "from_date": month_start.isoformat(),
                "to_date": month_end.isoformat(),
                "corrections_needed": "Yes" if m_gstr1_unc else "No",
                "pending_for_upload": "Yes" if m_gstr1_pend_upload else "No",
                "exceptions_in_reconciliation": "Yes" if m_gstr1_exc else "No",
                "pending_to_be_filed": "No" if (not m_gstr1 or m_gstr1_filed) else "Yes",
            },
            {
                "key": "gstr2a",
                "label": "GSTR-2A",
                "route": "/reports/statutory/gst/gstr-2a-reconciliation",
                "from_date": month_start.isoformat(),
                "to_date": month_end.isoformat(),
                "corrections_needed": "Yes" if m_inward_unc else "No",
                "pending_for_upload": "",
                "exceptions_in_reconciliation": "Yes" if m_inward_exc else "No",
                "pending_to_be_filed": "",
            },
            {
                "key": "gstr2b",
                "label": "GSTR-2B",
                "route": "/reports/statutory/gst/gstr-2b-reconciliation",
                "from_date": month_start.isoformat(),
                "to_date": month_end.isoformat(),
                "corrections_needed": "Yes" if m_inward_unc else "No",
                "pending_for_upload": "",
                "exceptions_in_reconciliation": "Yes" if m_inward_exc else "No",
                "pending_to_be_filed": "",
            },
            {
                "key": "gstr3b",
                "label": "GSTR-3B",
                "route": "/reports/statutory/gst/gstr-3b",
                "from_date": month_start.isoformat(),
                "to_date": month_end.isoformat(),
                "corrections_needed": "Yes" if m_gstr3b_unc else "No",
                "pending_for_upload": "",
                "exceptions_in_reconciliation": "Yes" if m_gstr3b_exc else "No",
                "pending_to_be_filed": "No" if (not m_gstr3b or m_gstr3b_filed) else "Yes",
            },
        ]
        periods.append({
            "month": ym,
            "label": month_label,
            "from_date": month_start.isoformat(),
            "to_date": month_end.isoformat(),
            "returns": returns,
        })

    return {
        "company": {
            **company_info,
            "reports_to_display": "All Returns",
            "last_online_activity": last_dates[-1] if last_dates else "",
        },
        "summary": {
            "total_vouchers": len(vouchers),
            "gstr1_vouchers": len(gstr1_rel),
            "gstr3b_vouchers": len(gstr3b_rel),
            "uncertain_count": sum(1 for v in vouchers if v.get("relevant") and v.get("issue")),
            "pending_actions": sum(int(a["pending"] or 0) for a in activities),
        },
        "periods": periods,
        "activities": activities,
    }


async def fetch_track_gst_activities(company: str | None, start: date, end: date) -> dict[str, Any]:
    """Fetch live TallyPrime XML data once and build Track GST Return Activities."""
    client = TallyClient()
    group_xml = await client.send_xml(_request("Group", "NAME, PARENT", company, start, end))
    ledger_xml = await client.send_xml(
        _request(
            "Ledger",
            "NAME, PARENT, GSTDUTYHEAD, TAXTYPE, PARTYGSTIN, GSTREGISTRATIONTYPE, "
            "LEDSTATENAME, PRIORSTATENAME, COUNTRYOFRESIDENCE, LEDGSTREGDETAILS.LIST, GSTDETAILS.LIST",
            company,
            start,
            end,
        )
    )
    company_xml, tax_unit_xml = await _fetch_company_context(client, company, start, end)
    voucher_xml = await client.send_xml(
        _request(
            "Voucher",
            "GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, REFERENCE, REFERENCEDATE, PARTYLEDGERNAME, AMOUNT, "
            "PARTYGSTIN, GSTREGISTRATIONTYPE, PLACEOFSUPPLY, STATENAME, COUNTRYOFRESIDENCE, "
            "CMPGSTIN, CMPGSTREGISTRATIONTYPE, CMPGSTSTATE, STATADJUSTMENTTYPE, "
            "ISREVERSECHARGEAPPLICABLE, GSTNATUREOFTRANSACTION, GSTOVRDNTAXABILITY, "
            "ISAMENDED, ORIGINALINVOICENO, ISADVANCERECEIPT, "
            "IRN, IRNACKNO, IRNACKDATE, IRNCANCELLED, ISEWAYBILLAPPLICABLE, EWAYBILLNO, EWBNO, "
            "EXCHERRORCODE, EXCHERRORMSG, CPIN, CIN, CHALLANNO, "
            "VCHGSTSTATUSISUNCERTAIN, VCHGSTSTATUSISINCLUDED, VCHGSTSTATUSISEXCLUDED, VCHGSTSTATUSISAPPLICABLE, "
            "VCHGSTSTATUSISGSTR2BRECONCILED, VCHGSTSTATUSISGSTR2BMISMATCH, "
            "VCHGSTSTATUSISGSTR2BONLYINBOOKS, VCHGSTSTATUSISGSTR2BONLYINPORTAL, VCHGSTSTATUSISGSTR2BINDIFFPERIOD, "
            "GSTRECONSTATUS, PORTALRECONSTATUS, GSTACTIVITYSTATUS, RECONCILATIONDATE, "
            "GSTREASONFORREJECTION, GSTITCDOCUMENTTYPE, IMSACTION, IMSSTATUS, GSTIMSSTATUS, "
            "ISCANCELLED, ISOPTIONAL, "
            "EWAYBILLDETAILS.LIST.*, GSTCHALLANDETAILS.LIST.*, GSTRECONDETAILS.LIST.*, IMSDETAILS.LIST.*, "
            "ALLLEDGERENTRIES.LIST.*, LEDGERENTRIES.LIST.*, ALLINVENTORYENTRIES.LIST, INVENTORYENTRIES.LIST",
            company,
            start,
            end,
            "<COMPUTE>BASETYPE : $Parent:VoucherType:$VoucherTypeName</COMPUTE>",
        ),
        timeout=90.0,
    )
    return parse_track_gst_activities_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
