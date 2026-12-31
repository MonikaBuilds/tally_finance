"""Vouchers and GSTR-1/GSTR-3B metadata of a period, read from TallyPrime."""

from __future__ import annotations

import logging
import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from xml.etree import ElementTree as ET

from app.tally.client import TallyClient
from app.tally.parsers.common import parse_xml
from app.tally.tax_summary import (
    classify_gst_head,
    is_gst_ledger,
    resolve_duties_and_taxes_groups,
)
from app.tally.xml_builders.common import _date_variable, build_company_variable
from app.tally.xml_builders.financial import build_profit_loss_request
from app.tally.dashboard import parse_native_table, report_request

logger = logging.getLogger(__name__)

HEADS: dict[str, str] = {
    "igst": "igst",
    "integrated tax": "igst",
    "cgst": "cgst",
    "central tax": "cgst",
    "sgst/utgst": "sgst",
    "sgst": "sgst",
    "utgst": "sgst",
    "state tax": "sgst",
    "state/ut tax": "sgst",
    "ut tax": "sgst",
    "union territory tax": "sgst",
    "cess": "cess",
    "gst cess": "cess",
}
OUTWARD, INWARD, NOTES = "Sales", "Purchase", ("Credit Note", "Debit Note")
_GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")


def _request(kind: str, fetch: str, company: str | None, start: date, end: date, extra: str = "") -> str:
    return (
        "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>"
        f"<TYPE>Collection</TYPE><ID>Gst{kind}</ID></HEADER><BODY><DESC><STATICVARIABLES>"
        f"<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>{build_company_variable(company)}"
        f"{_date_variable('SVFROMDATE', start)}{_date_variable('SVTODATE', end)}</STATICVARIABLES>"
        f"<TDL><TDLMESSAGE><COLLECTION NAME=\"Gst{kind}\" ISMODIFY=\"No\"><TYPE>{kind}</TYPE>"
        f"<FETCH>{fetch}</FETCH>{extra}</COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"
    )


def _company_object_request(company: str) -> str:
    """Fetch Company fields whose native Tally definition is a collection."""
    envelope = ET.Element("ENVELOPE")
    header = ET.SubElement(envelope, "HEADER")
    ET.SubElement(header, "VERSION").text = "1"
    ET.SubElement(header, "TALLYREQUEST").text = "Export"
    ET.SubElement(header, "TYPE").text = "Object"
    ET.SubElement(header, "SUBTYPE").text = "Company"
    ET.SubElement(header, "ID", {"TYPE": "Name"}).text = company

    body = ET.SubElement(envelope, "BODY")
    desc = ET.SubElement(body, "DESC")
    variables = ET.SubElement(desc, "STATICVARIABLES")
    ET.SubElement(variables, "SVEXPORTFORMAT").text = "$$SysName:XML"
    fetch_list = ET.SubElement(desc, "FETCHLIST")
    for field in ("Name", "Address", "Email", "PinCode", "PhoneNumber"):
        ET.SubElement(fetch_list, "FETCH").text = field
    return ET.tostring(envelope, encoding="unicode")


def _text(node, tag: str) -> str:
    return (node.findtext(tag) or "").strip()


def _first_nonempty(node, *paths: str) -> str:
    for path in paths:
        found = node.find(path)
        if found is not None and found.text and found.text.strip():
            return found.text.strip()
    return ""


def _number(value: str) -> float:
    try:
        return float((value or "").replace(",", ""))
    except ValueError:
        return 0.0


def _map_duty_head(duty_head_raw: str, ledger_name: str, parent: str, tax_type: str, duties_groups: frozenset[str]) -> tuple[str | None, bool]:
    """Return (tax_head, configured_in_tally) for a Tally ledger."""
    configured = HEADS.get((duty_head_raw or "").strip().casefold())
    if configured:
        return configured, True

    if parent.casefold() in duties_groups:
        lower = (ledger_name or "").strip().casefold()
        if "cess" in lower and ("gst" in lower or lower == "cess" or tax_type.casefold() == "gst"):
            return "cess", False
        if is_gst_ledger(ledger_name, parent, duties_groups=duties_groups):
            head = classify_gst_head(ledger_name)
            mapped = {"CGST": "cgst", "SGST": "sgst", "UTGST": "sgst", "IGST": "igst"}.get(head)
            if mapped:
                return mapped, False

    return None, True


def _extract_company_gst(company_xml: str, tax_unit_xml: str, target_company: str | None) -> dict[str, str]:
    info = {"name": target_company or "", "gstin": "", "gst_registration_type": "", "state": ""}

    for node in parse_xml(company_xml).iter("COMPANY"):
        name = _text(node, "NAME") or (node.get("NAME") or "").strip()
        if target_company and name and name.casefold() != target_company.casefold():
            continue
        info["name"] = info["name"] or name
        info["gstin"] = _first_nonempty(
            node,
            "GSTIN",
            "CMPGSTIN",
            ".//GSTREGISTRATIONDETAILS.LIST/GSTIN",
            ".//GSTREGISTRATIONDETAILS.LIST/GSTREGNUMBER",
            ".//TAXREGISTRATIONDETAILS.LIST/GSTIN",
            ".//TAXREGISTRATIONDETAILS.LIST/GSTREGNUMBER",
        )
        info["gst_registration_type"] = _first_nonempty(
            node,
            "GSTREGISTRATIONTYPE",
            "CMPGSTREGISTRATIONTYPE",
            ".//GSTREGISTRATIONDETAILS.LIST/GSTREGISTRATIONTYPE",
            ".//TAXREGISTRATIONDETAILS.LIST/GSTREGISTRATIONTYPE",
        )
        info["state"] = _first_nonempty(node, "STATENAME", "PRIORSTATENAME")
        if info["gstin"]:
            break

    if tax_unit_xml and (not info["gstin"] or not info["gst_registration_type"]):
        try:
            for unit in parse_xml(tax_unit_xml).iter("TAXUNIT"):
                gstin = _first_nonempty(unit, "GSTIN", "GSTREGNUMBER")
                reg_type = _first_nonempty(unit, "GSTREGISTRATIONTYPE")
                state = _first_nonempty(unit, "STATENAME")
                if gstin and not info["gstin"]:
                    info["gstin"] = gstin
                if reg_type and not info["gst_registration_type"]:
                    info["gst_registration_type"] = reg_type
                if state and not info["state"]:
                    info["state"] = state
        except Exception:
            pass

    return info


def _extract_hsn_entries(node) -> list[dict]:
    items = []
    inv_nodes = node.findall("ALLINVENTORYENTRIES.LIST") or node.findall("INVENTORYENTRIES.LIST")
    for inv in inv_nodes:
        item_name = _text(inv, "STOCKITEMNAME")
        hsn = _first_nonempty(inv, "GSTHSNCODE", "HSNCODE", "TEMPGSTHSNCODE", ".//HSNCODE")
        qty_text = _text(inv, "BILLEDQTY") or _text(inv, "ACTUALQTY")
        amt = abs(_number(_text(inv, "AMOUNT")))
        if hsn or item_name:
            items.append({
                "hsn": hsn or "Not specified",
                "description": item_name,
                "uqc": qty_text.split()[1] if len(qty_text.split()) > 1 else "",
                "qty_text": qty_text,
                "taxable": round(amt, 2),
            })
    return items


def _build_document_summary(vouchers: list[dict], cancelled_docs: dict[str, int]) -> list[dict]:
    buckets: dict[str, dict] = {}

    def ensure(doc_type: str) -> dict:
        if doc_type not in buckets:
            buckets[doc_type] = {
                "nature": doc_type,
                "numbers": [],
                "total": 0,
                "cancelled": cancelled_docs.get(doc_type, 0),
            }
        return buckets[doc_type]

    for doc_type, count in cancelled_docs.items():
        if count:
            b = ensure(doc_type)
            b["total"] += count

    for v in vouchers:
        if not v.get("outward"):
            continue
        base = v.get("base") or v.get("type")
        if base == "Credit Note":
            nature = "Credit Note"
        elif base == "Debit Note":
            nature = "Debit Note"
        else:
            nature = "Invoices for outward supply"
        b = ensure(nature)
        b["total"] += 1
        if v.get("number"):
            b["numbers"].append(v["number"])

    result = []
    for nature, b in buckets.items():
        nums = b["numbers"]
        result.append({
            "nature": nature,
            "sr_from": nums[0] if nums else "—",
            "sr_to": nums[-1] if nums else "—",
            "total": b["total"],
            "cancelled": b["cancelled"],
            "net_issued": max(b["total"] - b["cancelled"], 0),
        })
    return result


def _build_hsn_summary(vouchers: list[dict], *, outward: bool = True) -> list[dict]:
    buckets: dict[tuple[str, str], dict] = {}
    for v in vouchers:
        if bool(v.get("outward")) != outward or not v.get("relevant") or v.get("issue"):
            continue
        sign = -1 if v.get("base") == ("Credit Note" if outward else "Debit Note") else 1
        items = v.get("hsn_items") or []
        if not items:
            key = ("Not specified", v.get("type") or "Supplies")
            row = buckets.setdefault(key, {
                "hsn": key[0],
                "description": key[1],
                "uqc": "—",
                "count": 0,
                "total_value": 0.0,
                "taxable": 0.0,
                "igst": 0.0,
                "cgst": 0.0,
                "sgst": 0.0,
                "cess": 0.0,
            })
            row["count"] += 1
            row["total_value"] += sign * v.get("invoice", 0.0)
            row["taxable"] += sign * v.get("taxable", 0.0)
            row["igst"] += sign * v.get("igst", 0.0)
            row["cgst"] += sign * v.get("cgst", 0.0)
            row["sgst"] += sign * v.get("sgst", 0.0)
            row["cess"] += sign * v.get("cess", 0.0)
            continue

        total_item_taxable = sum(i["taxable"] for i in items) or v.get("taxable", 0.0) or 1.0
        for item in items:
            share = (item["taxable"] / total_item_taxable) if total_item_taxable else (1.0 / len(items))
            key = (item["hsn"], item["description"] or "Supplies")
            row = buckets.setdefault(key, {
                "hsn": key[0],
                "description": key[1],
                "quantity": 0.0,
                "uqc": item.get("uqc") or "—",
                "count": 0,
                "total_value": 0.0,
                "taxable": 0.0,
                "igst": 0.0,
                "cgst": 0.0,
                "sgst": 0.0,
                "cess": 0.0,
            })
            row["count"] += 1
            row["total_value"] += sign * v.get("invoice", 0.0) * share
            row["taxable"] += sign * (item["taxable"] or v.get("taxable", 0.0) * share)
            row["igst"] += sign * v.get("igst", 0.0) * share
            row["cgst"] += sign * v.get("cgst", 0.0) * share
            row["sgst"] += sign * v.get("sgst", 0.0) * share
            row["cess"] += sign * v.get("cess", 0.0) * share
            row["quantity"] += sign * _number(str(item.get("qty_text") or "").split()[0])

    return [
        {
            **row,
            "total_value": round(row["total_value"], 2),
            "taxable": round(row["taxable"], 2),
            "igst": round(row["igst"], 2),
            "cgst": round(row["cgst"], 2),
            "sgst": round(row["sgst"], 2),
            "cess": round(row["cess"], 2),
            "tax": round(row["igst"] + row["cgst"] + row["sgst"] + row["cess"], 2),
            "quantity": round(row.get("quantity", 0.0), 2),
            "tax_rate": round((row["igst"] + row["cgst"] + row["sgst"]) * 100 / row["taxable"], 2) if row["taxable"] else 0.0,
        }
        for row in buckets.values()
    ]


def parse_gst_vouchers_from_xml(
    *,
    group_xml: str,
    ledger_xml: str,
    voucher_xml: str,
    company_xml: str = "",
    tax_unit_xml: str = "",
    company: str | None = None,
    start: date,
    end: date,
) -> dict:
    """Pure XML-to-GST-report parser (used by live fetch and unit tests)."""
    groups = [
        {
            "name": _text(node, "NAME") or (node.get("NAME") or "").strip(),
            "parent": _text(node, "PARENT"),
        }
        for node in parse_xml(group_xml).iter("GROUP")
    ] if group_xml else []
    duties_groups = resolve_duties_and_taxes_groups(groups)

    ledgers: dict[str, dict] = {}
    ledgers_ci: dict[str, dict] = {}
    for node in parse_xml(ledger_xml).iter("LEDGER"):
        name = (node.get("NAME") or _text(node, "NAME")).strip()
        if not name:
            continue
        parent = _text(node, "PARENT")
        tax_type = _first_nonempty(node, "TAXTYPE", ".//GSTDETAILS.LIST/TAXTYPE")
        duty_head = _first_nonempty(node, "GSTDUTYHEAD", ".//GSTDETAILS.LIST/GSTDUTYHEAD")
        head, configured = _map_duty_head(
            duty_head, name, parent, tax_type, duties_groups
        )
        info = {
            "name": name,
            "head": head,
            "configured": configured,
            "parent": parent,
            "gstin": _first_nonempty(
                node,
                "PARTYGSTIN",
                "GSTIN",
                ".//LEDGSTREGDETAILS.LIST/GSTIN",
                ".//LEDGSTREGDETAILS.LIST/PARTYGSTIN",
            ),
            "reg_type": _first_nonempty(
                node,
                "GSTREGISTRATIONTYPE",
                ".//LEDGSTREGDETAILS.LIST/GSTREGISTRATIONTYPE",
            ),
            "state": _first_nonempty(
                node,
                "LEDSTATENAME",
                "PRIORSTATENAME",
                ".//LEDGSTREGDETAILS.LIST/STATENAME",
                ".//LEDGSTREGDETAILS.LIST/PLACEOFSUPPLY",
            ),
            "country": _first_nonempty(
                node,
                "COUNTRYOFRESIDENCE",
                ".//LEDGSTREGDETAILS.LIST/COUNTRYOFRESIDENCE",
            ),
        }
        ledgers[name] = info
        ledgers_ci[name.casefold()] = info

    company_info = _extract_company_gst(company_xml, tax_unit_xml, company) if company_xml else {
        "name": company or "",
        "gstin": "",
        "gst_registration_type": "",
        "state": "",
    }

    rows: list[dict] = []
    cancelled_docs: dict[str, int] = {}

    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        raw = _text(node, "DATE")
        if len(raw) != 8 or _text(node, "ISOPTIONAL") == "Yes":
            continue
        day = date(int(raw[:4]), int(raw[4:6]), int(raw[6:]))
        if not start <= day <= end:
            continue

        type_name = _text(node, "VOUCHERTYPENAME")
        base = _text(node, "BASETYPE")
        if base not in (OUTWARD, INWARD, *NOTES):
            base = type_name

        if _text(node, "ISCANCELLED") == "Yes":
            if base in (OUTWARD, *NOTES):
                nature = "Credit Note" if base == "Credit Note" else "Debit Note" if base == "Debit Note" else "Invoices for outward supply"
                cancelled_docs[nature] = cancelled_docs.get(nature, 0) + 1
            continue

        cmp_gstin = _text(node, "CMPGSTIN")
        cmp_reg = _text(node, "CMPGSTREGISTRATIONTYPE")
        cmp_state = _text(node, "CMPGSTSTATE")
        if cmp_gstin and not company_info["gstin"]:
            company_info["gstin"] = cmp_gstin
        if cmp_reg and not company_info["gst_registration_type"]:
            company_info["gst_registration_type"] = cmp_reg
        if cmp_state and not company_info["state"]:
            company_info["state"] = cmp_state

        party = _text(node, "PARTYLEDGERNAME")
        party_info = ledgers.get(party) or ledgers_ci.get(party.casefold()) or {}
        group = party_info.get("parent", "")

        entries = node.findall("ALLLEDGERENTRIES.LIST") or node.findall("LEDGERENTRIES.LIST")
        tax = dict.fromkeys(("igst", "cgst", "sgst", "cess"), 0.0)
        amount = 0.0
        party_signed = 0.0
        tax_signed = 0.0
        round_off_signed = 0.0
        other_signed = 0.0
        unconfigured_ledgers: list[str] = []
        particular_ledgers: list[str] = []
        tax_ledgers: list[str] = []
        bank_cash_paid = 0.0
        gst_credit_offset = 0.0

        for entry in entries:
            name = _text(entry, "LEDGERNAME")
            signed_val = _number(_text(entry, "AMOUNT"))
            abs_val = abs(signed_val)
            l_info = ledgers.get(name) or ledgers_ci.get(name.casefold()) or {}
            head = l_info.get("head")
            l_parent = (l_info.get("parent") or "").casefold()
            if name.casefold() == party.casefold() or _text(entry, "ISPARTYLEDGER") == "Yes":
                amount += abs_val
                party_signed += signed_val
                if "bank" in l_parent or "cash" in l_parent:
                    bank_cash_paid += abs_val
            elif head:
                tax[head] += abs_val
                tax_signed += signed_val
                if name and name not in tax_ledgers:
                    tax_ledgers.append(name)
                if signed_val > 0:
                    gst_credit_offset += abs_val
                if l_info.get("configured") is False and name not in unconfigured_ledgers:
                    unconfigured_ledgers.append(name)
            elif "round" in name.lower():
                round_off_signed += signed_val
            else:
                other_signed += signed_val
                if name and name not in particular_ledgers:
                    particular_ledgers.append(name)
                if "bank" in l_parent or "cash" in l_parent:
                    bank_cash_paid += abs_val

        particulars = ", ".join(particular_ledgers or tax_ledgers) or party or type_name

        relevant = base in (OUTWARD, INWARD, *NOTES)
        outward = base == OUTWARD or (
            base in NOTES
            and ("debtor" in group.lower() or ("creditor" not in group.lower() and base == "Credit Note"))
        )
        gstin = _text(node, "PARTYGSTIN") or party_info.get("gstin", "")
        reg_type = _text(node, "GSTREGISTRATIONTYPE") or party_info.get("reg_type", "")
        place_of_supply = (
            _text(node, "PLACEOFSUPPLY")
            or _text(node, "STATENAME")
            or party_info.get("state", "")
        )
        country = _text(node, "COUNTRYOFRESIDENCE") or party_info.get("country", "")
        nature_of_txn = _text(node, "GSTNATUREOFTRANSACTION")
        taxability = _text(node, "GSTOVRDNTAXABILITY").casefold()
        rcm_flag = _text(node, "ISREVERSECHARGEAPPLICABLE").casefold()
        stat_adjustment = _text(node, "STATADJUSTMENTTYPE")

        total_tax = sum(tax.values())
        taxable = (
            round(abs(party_signed + tax_signed + round_off_signed), 2)
            if relevant and amount > 0
            else round(abs(other_signed), 2)
            if relevant
            else 0.0
        )

        reg_lower = reg_type.casefold()
        nature_lower = nature_of_txn.casefold()
        stat_lower = stat_adjustment.casefold()
        type_lower = type_name.casefold()

        is_non_gst = bool(
            reg_lower == "non-gst"
            or "non-gst" in type_lower
            or "non gst" in type_lower
            or "non-gst" in nature_lower
            or "non gst" in nature_lower
            or taxability == "non-gst"
        )
        is_nil_exempt = bool(
            relevant
            and outward
            and total_tax == 0
            and (
                reg_lower in ("nil rated", "exempt", "non-gst")
                or "exempt" in type_lower
                or "nil" in type_lower
                or is_non_gst
                or taxability in ("exempt", "nil rated")
            )
        )
        is_inward_nil_exempt = bool(
            relevant
            and not outward
            and total_tax == 0
            and (
                reg_lower in ("nil rated", "exempt", "non-gst", "composition")
                or "exempt" in type_lower
                or "nil" in type_lower
                or is_non_gst
                or taxability in ("exempt", "nil rated")
            )
        )

        is_rcm = bool(
            rcm_flag == "yes"
            or "reverse charge" in nature_lower
            or "rcm" in stat_lower
            or "reverse charge" in stat_lower
        )
        is_import_services = bool(
            relevant and not outward and "import" in nature_lower and "service" in nature_lower
        )
        is_import_goods = bool(
            relevant
            and not outward
            and not is_import_services
            and (
                "import" in nature_lower
                or (country not in ("", "India") and not is_rcm)
            )
        )
        is_isd = bool(
            relevant
            and not outward
            and (
                "isd" in nature_lower
                or "input service distributor" in reg_lower
                or "isd" in type_lower
            )
        )
        is_itc_reversal = bool(
            (relevant and not outward and base == "Debit Note" and total_tax > 0)
            or "reversal" in stat_lower
            or "itc reversal" in nature_lower
        )
        is_itc_rule_reversal = bool(
            relevant
            and not outward
            and any(kw in stat_lower or kw in nature_lower for kw in ("rule 38", "rule 42", "rule 43", "rules 38", "rules 42", "17(5)"))
        )
        is_itc_ineligible = bool(
            relevant
            and not outward
            and ("ineligible" in stat_lower or "ineligible" in nature_lower)
        )
        is_itc_reclaimed = bool(
            relevant
            and not outward
            and ("reclaim" in stat_lower or "reclaim" in nature_lower)
        )
        is_itc_prev_fy = bool(
            relevant
            and not outward
            and ("previous" in stat_lower or "prev" in stat_lower or "previous" in nature_lower)
        )
        is_itc_other = bool(
            relevant
            and not outward
            and ("other itc" in stat_lower or "any other" in nature_lower)
        )
        is_late_fee = bool(
            "late fee" in stat_lower
            or any("late fee" in _text(e, "LEDGERNAME").casefold() for e in entries)
        )
        is_interest = bool(
            not is_late_fee
            and (
                "interest" in stat_lower
                or any(
                    kw in _text(e, "LEDGERNAME").casefold()
                    for e in entries
                    for kw in ("gst interest", "cgst interest", "sgst interest", "igst interest")
                )
            )
        )
        is_penalty = bool(
            "penalty" in stat_lower
            or any("gst penalty" in _text(e, "LEDGERNAME").casefold() for e in entries)
        )
        is_interest_fee = bool(
            is_interest
            or is_late_fee
            or is_penalty
            or "penalty" in stat_lower
            or any(
                kw in _text(e, "LEDGERNAME").casefold()
                for e in entries
                for kw in ("gst interest", "gst late fee", "cgst interest", "sgst interest", "igst interest", "late fee")
            )
        )
        is_tax_payment = bool(
            not relevant
            and base in ("Payment", "Journal")
            and total_tax > 0
            and not is_interest_fee
        )
        paid_cash = round(min(total_tax, bank_cash_paid) if base == "Payment" else 0.0, 2)
        paid_itc = round(min(total_tax, gst_credit_offset) if base == "Journal" else 0.0, 2)
        company_state = company_info.get("state", "")
        is_inter_state = bool(
            tax["igst"] > 0
            or (place_of_supply and company_state and place_of_supply.casefold() != company_state.casefold())
        )
        amended = bool(
            _text(node, "ISAMENDED").casefold() == "yes"
            or _text(node, "ORIGINALINVOICENO")
            or "amend" in nature_lower
            or "amend" in stat_lower
        )
        is_advance_receipt = bool(
            _text(node, "ISADVANCERECEIPT").casefold() == "yes"
            or ("advance" in nature_lower and ("receipt" in nature_lower or "received" in nature_lower))
            or ("advance" in stat_lower and ("receipt" in stat_lower or "received" in stat_lower or "liability" in stat_lower))
        )
        is_advance_adjustment = bool(
            ("advance" in nature_lower and "adjust" in nature_lower)
            or ("advance" in stat_lower and "adjust" in stat_lower)
        )
        tally_uncertain = _text(node, "VCHGSTSTATUSISUNCERTAIN").casefold() == "yes"
        tally_included = _text(node, "VCHGSTSTATUSISINCLUDED").casefold() == "yes"
        tally_excluded = _text(node, "VCHGSTSTATUSISEXCLUDED").casefold() == "yes"
        tally_applicable = _text(node, "VCHGSTSTATUSISAPPLICABLE").casefold() == "yes"

        issue = ""
        if relevant:
            if unconfigured_ledgers:
                issue = f"GST duty head not configured in Tally ({', '.join(unconfigured_ledgers)})"
            elif not total_tax and not is_nil_exempt and not is_inward_nil_exempt:
                issue = "No GST ledger in voucher"
            elif reg_type in ("Regular", "Composition") and not gstin:
                issue = "Registered party without GSTIN"
            elif gstin and not _GSTIN_RE.match(gstin.upper()):
                issue = "Invalid party GSTIN format"
            elif total_tax > 0 and ((tax["cgst"] > 0) != (tax["sgst"] > 0)):
                issue = "CGST and SGST must both be present"
            elif total_tax > 0 and tax["cgst"] > 0 and tax["sgst"] > 0 and abs(tax["cgst"] - tax["sgst"]) > 1.0:
                issue = "CGST and SGST amounts mismatch"
            elif total_tax > 0 and tax["igst"] > 0 and (tax["cgst"] > 0 or tax["sgst"] > 0):
                issue = "Both IGST and CGST/SGST in same voucher"
            elif tally_uncertain:
                issue = "Uncertain transaction in Tally (Corrections needed)"

        hsn_items = _extract_hsn_entries(node) if relevant else []
        rows.append({
            "date": day.isoformat(),
            "type": type_name,
            "base": base,
            "number": _text(node, "VOUCHERNUMBER"),
            "party": party,
            "particulars": particulars,
            "gstin": gstin,
            "reg_type": reg_type,
            "place_of_supply": place_of_supply,
            "country": country,
            "nature_of_txn": nature_of_txn,
            "taxability": taxability,
            "relevant": relevant,
            "outward": relevant and outward,
            "gstr1_relevant": relevant and outward,
            "is_nil_exempt": is_nil_exempt,
            "is_inward_nil_exempt": is_inward_nil_exempt,
            "is_non_gst": is_non_gst,
            "is_rcm": is_rcm,
            "is_import_goods": is_import_goods,
            "is_import_services": is_import_services,
            "is_isd": is_isd,
            "is_itc_reversal": is_itc_reversal,
            "is_itc_rule_reversal": is_itc_rule_reversal,
            "is_itc_ineligible": is_itc_ineligible,
            "is_itc_reclaimed": is_itc_reclaimed,
            "is_itc_prev_fy": is_itc_prev_fy,
            "is_itc_other": is_itc_other,
            "is_interest": is_interest,
            "is_late_fee": is_late_fee,
            "is_penalty": is_penalty,
            "is_interest_fee": is_interest_fee,
            "is_tax_payment": is_tax_payment,
            "paid_cash": paid_cash,
            "paid_itc": paid_itc,
            "is_inter_state": is_inter_state,
            "stat_adjustment": stat_adjustment,
            "amended": amended,
            "is_advance_receipt": is_advance_receipt,
            "is_advance_adjustment": is_advance_adjustment,
            "tally_uncertain": tally_uncertain,
            "tally_included": tally_included,
            "tally_excluded": tally_excluded,
            "tally_applicable": tally_applicable,
            "issue": issue,
            "invoice": round(amount, 2),
            # Amounts are positive; the screen subtracts credit notes.
            "taxable": taxable,
            "tax": round(total_tax, 2),
            **{key: round(value, 2) for key, value in tax.items()},
            "hsn_items": hsn_items,
        })

    sorted_rows = sorted(rows, key=lambda row: (row["date"], row["number"]))
    return {
        "company": company_info,
        "vouchers": sorted_rows,
        "document_summary": _build_document_summary(sorted_rows, cancelled_docs),
        "hsn_summary": _build_hsn_summary(sorted_rows, outward=True),
        "hsn_inward_summary": _build_hsn_summary(sorted_rows, outward=False),
    }


async def fetch_gst_vouchers(company: str | None, start: date, end: date) -> dict:
    client = TallyClient()
    group_xml = await client.send_xml(_request("Group", "NAME, PARENT", company, start, end))
    ledger_xml = await client.send_xml(_request(
        "Ledger",
        "NAME, PARENT, GSTDUTYHEAD, TAXTYPE, PARTYGSTIN, GSTREGISTRATIONTYPE, LEDSTATENAME, PRIORSTATENAME, COUNTRYOFRESIDENCE, LEDGSTREGDETAILS.LIST, GSTDETAILS.LIST",
        company, start, end,
    ))
    company_xml = await client.send_xml(_request(
        "Company",
        "NAME, GSTIN, CMPGSTIN, GSTREGISTRATIONTYPE, STATENAME, PRIORSTATENAME, GSTREGISTRATIONDETAILS.LIST",
        company, start, end,
    ))
    tax_unit_xml = ""
    try:
        tax_unit_xml = await client.send_xml(_request(
            "TaxUnit", "NAME, GSTIN, GSTREGNUMBER, GSTREGISTRATIONTYPE, STATENAME", company, start, end,
        ))
    except Exception:
        tax_unit_xml = ""

    voucher_xml = await client.send_xml(
        _request(
            "Voucher",
            "DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, PARTYGSTIN, "
            "GSTREGISTRATIONTYPE, PLACEOFSUPPLY, STATENAME, COUNTRYOFRESIDENCE, "
            "CMPGSTIN, CMPGSTREGISTRATIONTYPE, CMPGSTSTATE, STATADJUSTMENTTYPE, "
            "ISREVERSECHARGEAPPLICABLE, GSTNATUREOFTRANSACTION, GSTOVRDNTAXABILITY, "
            "ISAMENDED, ORIGINALINVOICENO, ISADVANCERECEIPT, "
            "VCHGSTSTATUSISUNCERTAIN, VCHGSTSTATUSISINCLUDED, VCHGSTSTATUSISEXCLUDED, VCHGSTSTATUSISAPPLICABLE, "
            "ISCANCELLED, ISOPTIONAL, "
            "ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST, ALLINVENTORYENTRIES.LIST, INVENTORYENTRIES.LIST",
            company,
            start,
            end,
            "<COMPUTE>BASETYPE : $Parent:VoucherType:$VoucherTypeName</COMPUTE>",
        ),
        timeout=90.0,
    )

    return parse_gst_vouchers_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )


async def fetch_native_gst_report(
    report_name: str,
    company: str | None,
    start: date | None = None,
    end: date | None = None,
) -> dict:
    """Export a built-in Tally GST report and preserve its displayed cells.

    This path deliberately does not aggregate voucher data. Tally owns the
    report calculations; Python only reads the returned native HTML table.
    """
    request = ET.fromstring(build_profit_loss_request(start, end, company))
    request.find("./HEADER/ID").text = report_name
    raw = await TallyClient().send_xml(
        report_request(ET.tostring(request, encoding="unicode"), html=True),
        timeout=90.0,
    )
    return parse_native_table(raw)


def _extract_period_from_raw_report(raw: str) -> tuple[date | None, date | None]:
    """Extract the first 'DD-MMM-YY to DD-MMM-YY' period from a native Tally HTML/XML response."""
    from app.tally.dashboard import report_date

    text = re.sub(r"<[^>]+>", " ", raw or "")
    text = " ".join(text.split())
    match = re.search(
        r"(\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4})\s+to\s+(\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4})",
        text,
        re.IGNORECASE,
    )
    if not match:
        return None, None
    d1 = report_date(re.sub(r"\s+", "-", match.group(1)))
    d2 = report_date(re.sub(r"\s+", "-", match.group(2)))
    if d1 and d2:
        return date.fromisoformat(d1), date.fromisoformat(d2)
    return None, None


async def fetch_tally_gst_default_period(
    company: str | None,
    report_name: str = "GSTR-1",
) -> tuple[date | None, date | None]:
    """Query TallyPrime for a GST report's live default date range (without SVFROMDATE/SVTODATE)."""
    candidates = [report_name] if report_name == "GSTR-1" else [report_name, "GSTR-1"]
    client = TallyClient()
    for candidate in candidates:
        try:
            request = ET.fromstring(build_profit_loss_request(None, None, company))
            request.find("./HEADER/ID").text = candidate
            raw = await client.send_xml(
                report_request(ET.tostring(request, encoding="unicode"), html=True),
                timeout=30.0,
            )
            d1, d2 = _extract_period_from_raw_report(raw)
            if d1 and d2:
                logger.info("Resolved live Tally GST period from %s: %s to %s", candidate, d1, d2)
                return d1, d2
        except Exception as exc:
            logger.debug("Could not read live Tally period from %s: %r", candidate, exc)
    return None, None


async def fetch_einvoice_vouchers(
    company: str | None,
    start: date,
    end: date,
) -> dict:
    """Read e-Invoice fields stored on vouchers directly from TallyPrime."""
    fetch = (
        "GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, AMOUNT, "
        "IRN, IRNAckNo, IRNAckDate, IRNCancelled, IRNCancelReason, IRNCancelDate, "
        "IRNCancelCode, IRNJSONExported, ExchErrorCode, ExchErrorMsg, IRNErrorList.*, "
        "VCHGSTSTATUSISUNCERTAIN, VCHGSTSTATUSISAPPLICABLE, VCHGSTSTATUSISEXCLUDED, "
        "VCHGSTSTATUSISINCLUDED, GSTREGISTRATION, CMPGSTIN, CMPGSTREGISTRATIONTYPE, "
        "CMPGSTSTATE, CMPGSTISOTHTERRITORYASSESSEE, PARTYGSTIN, PLACEOFSUPPLY, "
        "GSTREGISTRATIONTYPE, STATENAME, COUNTRYOFRESIDENCE, ISINVOICE, ISOPTIONAL, "
        "ISCANCELLED, ADDRESS.LIST, BASICBUYERADDRESS.LIST, "
        "LEDGERENTRIES.LIST, ALLLEDGERENTRIES.LIST"
    )
    client = TallyClient()
    group_xml = await client.send_xml(
        _request("Group", "NAME, PARENT", company, start, end), timeout=60.0
    )
    ledger_xml = await client.send_xml(
        _request("Ledger", "NAME, PARENT", company, start, end), timeout=60.0
    )
    voucher_xml = await client.send_xml(
        _request(
            "Voucher",
            fetch + ", BASETYPE",
            company,
            start,
            end,
            "<COMPUTE>BASETYPE : $Parent:VoucherType:$VoucherTypeName</COMPUTE>",
        ),
        timeout=90.0,
    )
    company_xml = await client.send_xml(
        _request(
            "Company",
            "NAME, GSTIN, CMPGSTIN, GSTREGISTRATIONTYPE, STATENAME, "
            "Address, AddressName, Address.List, Address.List.*, PinCode, PhoneNumber, "
            "Email, EmailID, CountryName, "
            "GSTREGISTRATIONDETAILS.LIST, GSTREGISTRATIONDETAILS.LIST.*, "
            "GSTREGISTRATIONDETAILS.LIST.ADDRESS.LIST, "
            "GSTREGISTRATIONDETAILS.LIST.ADDRESS.LIST.*",
            company,
            start,
            end,
        )
    )
    company_object_xml = ""
    if company:
        company_object_xml = await client.send_xml(
            _company_object_request(company), timeout=60.0
        )
    try:
        tax_unit_xml = await client.send_xml(
            _request(
                "TaxUnit",
                "Name, GSTIN, GSTRegNumber, GSTRegistrationType, StateName, "
                "IsGSTeInvApplicable, GSTeInvBillFromPlace, GSTeInvApplicableDate, "
                "Address, AddressName, Address.List, Address.List.*, PinCode, PhoneNumber, "
                "Email, EmailID, IsOthTerritoryAssessee, GSTRegistrationDetails, "
                "GSTREGISTRATIONDETAILS.LIST.*, GSTREGISTRATIONDETAILS.LIST.ADDRESS.LIST, "
                "GSTREGISTRATIONDETAILS.LIST.ADDRESS.LIST.*",
                company,
                start,
                end,
            )
        )
    except Exception:
        tax_unit_xml = ""
    company_info = _extract_company_gst(company_xml, tax_unit_xml, company)
    vouchers = []

    def field_value(node, name: str) -> str:
        target = name.casefold()
        for child in node.iter():
            if child.tag.rsplit(".", 1)[-1].casefold() == target and child.text:
                return child.text.strip()
        return ""

    def address_values(node) -> list[str]:
        return list(dict.fromkeys(
            (child.text or "").strip()
            for child in node.iter()
            if child.tag.upper().split(".")[0] == "ADDRESS"
            and child.text
            and child.text.strip()
        ))

    company_node = next(
        (
            node for node in parse_xml(company_xml).iter("COMPANY")
            if not company
            or not (_text(node, "NAME") or node.get("NAME"))
            or (_text(node, "NAME") or node.get("NAME")).casefold() == company.casefold()
        ),
        None,
    )
    company_object_node = next(
        (
            node for node in parse_xml(company_object_xml).iter("COMPANY")
            if node.get("NAME") or _text(node, "NAME")
        ),
        None,
    ) if company_object_xml else None
    company_address_node = company_object_node or company_node
    company_address = ", ".join(address_values(company_address_node)) if company_address_node is not None else ""
    company_email = (
        field_value(company_address_node, "EMAIL") or field_value(company_address_node, "EMAILID")
        if company_address_node is not None else ""
    )

    group_parents = {}
    for group in parse_xml(group_xml).iter("GROUP"):
        name = (_text(group, "NAME") or group.get("NAME") or "").strip()
        if name:
            group_parents[name.casefold()] = _text(group, "PARENT")

    party_roots = {}
    for ledger in parse_xml(ledger_xml).iter("LEDGER"):
        name = (ledger.get("NAME") or _text(ledger, "NAME")).strip()
        parent = _text(ledger, "PARENT")
        root = ""
        visited = set()
        while parent and parent.casefold() not in visited:
            normalized = parent.strip().casefold()
            if normalized in {"sundry debtors", "sundry creditors"}:
                root = "Sundry Debtors" if normalized == "sundry debtors" else "Sundry Creditors"
                break
            visited.add(normalized)
            parent = group_parents.get(normalized, "")
        if name:
            party_roots[name.casefold()] = root

    registrations = []
    registration_nodes = [
        node
        for node in parse_xml(company_xml).iter()
        if node.tag.upper() == "GSTREGISTRATIONDETAILS.LIST"
    ]
    tax_units = list(parse_xml(tax_unit_xml).iter("TAXUNIT")) if tax_unit_xml else []
    if tax_unit_xml:
        registration_nodes.extend(
            node
            for node in parse_xml(tax_unit_xml).iter()
            if node.tag.upper() == "GSTREGISTRATIONDETAILS.LIST"
        )
    registrations_by_key = {}
    for unit in registration_nodes:
        addresses = address_values(unit)
        record = {
            "name": field_value(unit, "NAME"),
            "address": ", ".join(dict.fromkeys(addresses)),
            "email": field_value(unit, "EMAIL") or field_value(unit, "EMAILID"),
            "state": field_value(unit, "STATENAME"),
            "registration_type": field_value(unit, "GSTREGISTRATIONTYPE"),
            "assessee_other_territory": field_value(unit, "ISASSESSEEOTHERTERITORY"),
            "gstin": field_value(unit, "GSTIN") or field_value(unit, "GSTREGNUMBER"),
        }
        # Tally may return both a Tax Unit wrapper (often named "Default Tax
        # Unit") and its GST registration detail. Merge those records by GSTIN
        # and omit wrappers that contain no registration data.
        if not any(
            record[key]
            for key in (
                "address", "email", "state", "registration_type",
                "assessee_other_territory", "gstin",
            )
        ):
            continue
        identity = (record["gstin"] or record["name"]).casefold()
        if not identity:
            continue
        existing = registrations_by_key.setdefault(identity, {})
        for key, value in record.items():
            is_registration_detail = unit.tag.upper() == "GSTREGISTRATIONDETAILS.LIST"
            prefer_detail_name = (
                key == "name"
                and is_registration_detail
                and existing.get("name", "").casefold() == "default tax unit"
            )
            if value and (not existing.get(key) or prefer_detail_name):
                existing[key] = value
    registrations = list(registrations_by_key.values())
    for record in registrations:
        matching_units = [
            unit for unit in tax_units
            if record.get("gstin")
            and (
                field_value(unit, "GSTIN") or field_value(unit, "GSTREGNUMBER")
            ).casefold() == record["gstin"].casefold()
        ]
        if not matching_units and len(registrations) == 1 and len(tax_units) == 1:
            matching_units = tax_units
        for unit in matching_units:
            fallback = {
                "address": ", ".join(address_values(unit)),
                "email": field_value(unit, "EMAIL") or field_value(unit, "EMAILID"),
                "state": field_value(unit, "STATENAME"),
                "registration_type": field_value(unit, "GSTREGISTRATIONTYPE"),
                "assessee_other_territory": field_value(unit, "ISASSESSEEOTHERTERITORY"),
            }
            for key, value in fallback.items():
                if value and not record.get(key):
                    record[key] = value
        if not record.get("address"):
            record["address"] = company_address
        if not record.get("email"):
            record["email"] = company_email
        if not record.get("state"):
            record["state"] = field_value(company_node, "STATENAME") if company_node is not None else ""
        if not record.get("registration_type"):
            record["registration_type"] = (
                field_value(company_node, "GSTREGISTRATIONTYPE")
                if company_node is not None else ""
            )
    company_info["registrations"] = registrations

    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        row = {
            "guid": field_value(node, "GUID"),
            "date": field_value(node, "DATE"),
            "voucher_type": field_value(node, "VOUCHERTYPENAME"),
            "voucher_number": field_value(node, "VOUCHERNUMBER"),
            "party": field_value(node, "PARTYLEDGERNAME"),
        }
        for field in (
            "AMOUNT", "IRN", "IRNAckNo", "IRNAckDate", "IRNCancelled",
            "IRNCancelReason", "IRNCancelDate", "IRNCancelCode",
            "IRNJSONExported", "ExchErrorCode", "ExchErrorMsg",
            "VCHGSTSTATUSISUNCERTAIN", "VCHGSTSTATUSISAPPLICABLE",
            "VCHGSTSTATUSISEXCLUDED", "VCHGSTSTATUSISINCLUDED",
            "CMPGSTIN", "CMPGSTREGISTRATIONTYPE", "CMPGSTSTATE",
            "CMPGSTISOTHTERRITORYASSESSEE", "PARTYGSTIN", "PLACEOFSUPPLY",
            "GSTREGISTRATIONTYPE", "STATENAME", "COUNTRYOFRESIDENCE",
            "ISINVOICE", "ISOPTIONAL", "ISCANCELLED",
        ):
            row[field] = field_value(node, field)
        registration = next(
            (child for child in node if child.tag.upper() == "GSTREGISTRATION"),
            None,
        )
        row["GSTREGISTRATION"] = (registration.text or "").strip() if registration is not None else ""
        row["GSTREGISTRATION_TAXREGISTRATION"] = (
            registration.get("TAXREGISTRATION", "") if registration is not None else ""
        )
        row["BASETYPE"] = field_value(node, "BASETYPE")
        row["PARTY_GROUP"] = party_roots.get(row["party"].casefold(), "")
        base_type = row["BASETYPE"].casefold()
        row["ISOUTWARDSUPPLY"] = "Yes" if (
            base_type == "sales"
            or (base_type in {"credit note", "debit note"} and row["PARTY_GROUP"] == "Sundry Debtors")
        ) else "No"
        if not row["AMOUNT"]:
            party_entry = next(
                (
                    entry for entry in node.findall("LEDGERENTRIES.LIST")
                    if _text(entry, "ISPARTYLEDGER").casefold() == "yes"
                ),
                None,
            )
            if party_entry is not None:
                row["AMOUNT"] = _text(party_entry, "AMOUNT")
        # Tally's voucher AMOUNT is the signed party-ledger posting. The
        # e-Invoice report presents the invoice-side value, which is the
        # opposite posting sign. Keep the raw Tally value intact and expose a
        # separate report value so the UI never guesses by voucher type.
        raw_amount = row["AMOUNT"].strip().replace(",", "")
        if raw_amount.startswith("(-)"):
            raw_amount = "-" + raw_amount[3:]
        try:
            row["INVOICEAMOUNT"] = format(-Decimal(raw_amount), ".2f") if raw_amount else ""
        except InvalidOperation:
            row["INVOICEAMOUNT"] = ""
        row["exceptions"] = [
            {
                "code": field_value(error, "ExchErrorCode"),
                "message": field_value(error, "ExchErrorMsg"),
            }
            for error in node.iter()
            if error.tag.upper().startswith("IRNERRORLIST")
            and (field_value(error, "ExchErrorCode") or field_value(error, "ExchErrorMsg"))
        ]
        # A Tally Voucher collection can return the full company history even
        # when SVFROMDATE/SVTODATE are supplied. Keep the report period exact
        # using the voucher date that Tally returned; do not derive or alter
        # any financial values here.
        raw_date = str(row["date"] or "").strip()
        voucher_date = None
        if len(raw_date) == 8 and raw_date.isdigit():
            try:
                voucher_date = date(
                    int(raw_date[:4]), int(raw_date[4:6]), int(raw_date[6:8])
                )
            except ValueError:
                pass
        else:
            for date_format in ("%Y-%m-%d", "%d-%b-%y", "%d-%b-%Y", "%d-%m-%Y"):
                try:
                    voucher_date = datetime.strptime(raw_date, date_format).date()
                    break
                except ValueError:
                    continue
        if voucher_date is None:
            continue
        if not start <= voucher_date <= end:
            continue
        if row["ISCANCELLED"].casefold() == "yes" or row["ISOPTIONAL"].casefold() == "yes":
            continue
        vouchers.append(row)
    if vouchers:
        company_info["gstin"] = company_info.get("gstin") or next(
            (row["CMPGSTIN"] for row in vouchers if row.get("CMPGSTIN")), ""
        )
        company_info["gst_registration_type"] = company_info.get("gst_registration_type") or next(
            (row["CMPGSTREGISTRATIONTYPE"] for row in vouchers if row.get("CMPGSTREGISTRATIONTYPE")), ""
        )
        company_info["state"] = company_info.get("state") or next(
            (row["CMPGSTSTATE"] for row in vouchers if row.get("CMPGSTSTATE")), ""
        )
        if not registrations:
            seen_registrations = set()
            for row in vouchers:
                registration_name = row.get("GSTREGISTRATION") or ""
                registration_gstin = row.get("GSTREGISTRATION_TAXREGISTRATION") or row.get("CMPGSTIN") or ""
                identity = (registration_name, registration_gstin)
                if not registration_name or identity in seen_registrations:
                    continue
                seen_registrations.add(identity)
                registrations.append({
                    "name": registration_name,
                    "address": "",
                    "email": "",
                    "state": row.get("CMPGSTSTATE") or "",
                    "registration_type": row.get("CMPGSTREGISTRATIONTYPE") or "",
                    "assessee_other_territory": row.get("CMPGSTISOTHTERRITORYASSESSEE") or "",
                    "gstin": registration_gstin,
                })
        company_info["registrations"] = registrations
    if registrations:
        voucher_metadata = next(iter(vouchers), {})
        for record in registrations:
            matching_voucher = next(
                (
                    row for row in vouchers
                    if record.get("gstin")
                    and (
                        row.get("GSTREGISTRATION_TAXREGISTRATION")
                        or row.get("CMPGSTIN")
                    ).casefold() == record["gstin"].casefold()
                ),
                voucher_metadata,
            )
            if not record.get("name"):
                record["name"] = matching_voucher.get("GSTREGISTRATION", "")
            record["gstin"] = record.get("gstin") or company_info.get("gstin") or ""
            record["state"] = record.get("state") or company_info.get("state") or voucher_metadata.get("CMPGSTSTATE", "")
            record["registration_type"] = (
                record.get("registration_type")
                or company_info.get("gst_registration_type")
                or voucher_metadata.get("CMPGSTREGISTRATIONTYPE", "")
            )
            record["assessee_other_territory"] = (
                record.get("assessee_other_territory")
                or voucher_metadata.get("CMPGSTISOTHTERRITORYASSESSEE", "")
            )
    return {"company": company_info, "vouchers": vouchers}
