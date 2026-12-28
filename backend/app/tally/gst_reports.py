"""Vouchers and GSTR-1/GSTR-3B metadata of a period, read from TallyPrime."""

from __future__ import annotations

import logging
import re
from datetime import date

from app.tally.client import TallyClient
from app.tally.parsers.common import parse_xml
from app.tally.tax_summary import (
    classify_gst_head,
    is_gst_ledger,
    resolve_duties_and_taxes_groups,
)
from app.tally.xml_builders.common import _date_variable, build_company_variable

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
                "uqc": "",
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
        is_itc_ineligible = bool(
            relevant
            and not outward
            and ("ineligible" in stat_lower or "ineligible" in nature_lower)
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
        is_interest_fee = bool(
            is_interest
            or is_late_fee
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
            "is_itc_ineligible": is_itc_ineligible,
            "is_interest": is_interest,
            "is_late_fee": is_late_fee,
            "is_interest_fee": is_interest_fee,
            "is_tax_payment": is_tax_payment,
            "paid_cash": paid_cash,
            "paid_itc": paid_itc,
            "is_inter_state": is_inter_state,
            "stat_adjustment": stat_adjustment,
            "amended": False,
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
