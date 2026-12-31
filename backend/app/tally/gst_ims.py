"""Live Tally XML parser and fetcher for Invoice Management System (IMS).

All inward supply vouchers, supplier GSTINs, invoice amounts, tax heads,
IMS filing/action statuses, and reconciliation metadata are extracted directly
from TallyPrime XML responses for the requested date range.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from app.tally.client import TallyClient
from app.tally.gst_reconciliation import (
    _build_party_rows,
    _fetch_company_context,
    _format_iso_or_raw,
    _sum_vouchers,
)
from app.tally.gst_reports import (
    _first_nonempty,
    _request,
    _text,
    parse_gst_vouchers_from_xml,
)
from app.tally.parsers.common import parse_xml


def _ims_meta_by_voucher(voucher_xml: str, start: date, end: date) -> dict[tuple[str, str, str], dict[str, Any]]:
    """Extract IMS, GSTR-2B, and GST reconciliation attributes per voucher from Tally XML."""
    root = parse_xml(voucher_xml)
    meta: dict[tuple[str, str, str], dict[str, Any]] = {}

    for node in root.findall(".//VOUCHER"):
        raw_date = _text(node, "DATE")
        iso_date = _format_iso_or_raw(raw_date)
        if not iso_date:
            continue
        try:
            v_date = date.fromisoformat(iso_date)
        except ValueError:
            continue
        if v_date < start or v_date > end:
            continue

        v_type = _text(node, "VOUCHERTYPENAME")
        v_num = _text(node, "VOUCHERNUMBER")
        key = (iso_date, v_type, v_num)

        details_raw: dict[str, str] = {}
        for dnode in node:
            tag_upper = dnode.tag.upper()
            if ("RECON" in tag_upper or "IMS" in tag_upper) and tag_upper.endswith(".LIST"):
                for child in dnode.iter():
                    if len(child) == 0 and child.text and child.text.strip():
                        details_raw.setdefault(child.tag.rsplit(".", 1)[-1].upper(), child.text.strip())

        tally_uncertain = _text(node, "VCHGSTSTATUSISUNCERTAIN").casefold() == "yes"
        tally_ims_action = (
            _first_nonempty(node, "IMSACTION", "IMSSTATUS", "GSTIMSSTATUS")
            or details_raw.get("IMSACTION", "")
            or details_raw.get("IMSSTATUS", "")
            or details_raw.get("ACTION", "")
        )
        tally_recon_status = (
            details_raw.get("RECONSTATUS")
            or details_raw.get("STATUS")
            or details_raw.get("MATCHINGSTATUS")
            or _first_nonempty(node, "GSTRECONSTATUS", "PORTALRECONSTATUS")
        )
        portal_status = details_raw.get("PORTALSTATUS", "") or _text(node, "PORTALRECONSTATUS")
        filing_status_raw = (
            details_raw.get("FILINGSTATUS", "")
            or details_raw.get("SUPPLIERFILINGSTATUS", "")
            or _text(node, "GSTACTIVITYSTATUS")
            or portal_status
        )
        rejection_reason = _text(node, "GSTREASONFORREJECTION") or details_raw.get("REASONFORREJECTION", "")
        reconciliation_date = _format_iso_or_raw(
            _text(node, "RECONCILATIONDATE")
            or details_raw.get("RECONDATE")
            or details_raw.get("PORTALDATE")
            or ""
        )
        last_activity = _format_iso_or_raw(
            details_raw.get("RECONDATE")
            or details_raw.get("PORTALDATE")
            or details_raw.get("LASTACTIVITY")
            or details_raw.get("UPDATEDON")
            or _text(node, "RECONCILATIONDATE")
            or ""
        )

        gstr2b_flags = {
            "reconciled": _text(node, "VCHGSTSTATUSISGSTR2BRECONCILED").casefold() == "yes",
            "mismatch": _text(node, "VCHGSTSTATUSISGSTR2BMISMATCH").casefold() == "yes",
            "only_in_books": _text(node, "VCHGSTSTATUSISGSTR2BONLYINBOOKS").casefold() == "yes",
            "only_in_portal": _text(node, "VCHGSTSTATUSISGSTR2BONLYINPORTAL").casefold() == "yes",
            "in_diff_period": _text(node, "VCHGSTSTATUSISGSTR2BINDIFFPERIOD").casefold() == "yes",
        }

        meta[key] = {
            "guid": _text(node, "GUID"),
            "reference": _text(node, "REFERENCE"),
            "doc_no": _text(node, "REFERENCE") or _text(node, "VOUCHERNUMBER"),
            "doc_date": _format_iso_or_raw(_text(node, "REFERENCEDATE")),
            "tally_uncertain": tally_uncertain,
            "tally_ims_action": tally_ims_action,
            "tally_recon_status": tally_recon_status,
            "portal_status": portal_status,
            "filing_status_raw": filing_status_raw,
            "rejection_reason": rejection_reason,
            "itc_document_type": _text(node, "GSTITCDOCUMENTTYPE"),
            "activity_status": _text(node, "GSTACTIVITYSTATUS"),
            "reconciliation_date": reconciliation_date,
            "last_activity": last_activity,
            "gstr2b_flags": gstr2b_flags,
        }
    return meta


def _classify_ims_filing_status(v: dict[str, Any]) -> str:
    """Classify whether the supplier has filed the invoice on the GST portal."""
    raw = (v.get("filing_status_raw") or v.get("portal_status") or "").strip().casefold()
    if raw:
        if "yet to" in raw or "not filed" in raw or "unfiled" in raw:
            return "Yet to Be Filed"
        if "filed" in raw:
            return "Filed"
    flags = v.get("gstr2b_flags") or {}
    if flags.get("only_in_portal") or flags.get("reconciled"):
        return "Filed"
    return "Yet to Be Filed"


def _classify_ims_action_state(v: dict[str, Any]) -> str:
    """Classify TallyPrime IMS action bucket:
    - Action Required
    - Action Taken - Ready for Upload
    - Action Taken - Uploaded
    """
    raw_action = (v.get("tally_ims_action") or "").strip().casefold()
    raw_recon = (v.get("tally_recon_status") or "").strip().casefold()
    portal = (v.get("portal_status") or "").strip().casefold()

    if "uploaded" in raw_action or "uploaded" in raw_recon or "uploaded" in portal:
        return "Action Taken - Uploaded"
    if "ready" in raw_action or any(k in raw_action for k in ("accept", "reject", "pend")):
        return "Action Taken - Ready for Upload"
    if (v.get("rejection_reason") or "").strip():
        return "Action Taken - Ready for Upload"

    flags = v.get("gstr2b_flags") or {}
    if flags.get("reconciled"):
        return "Action Taken - Uploaded"
    if "reconcil" in raw_recon and "unreconcil" not in raw_recon:
        return "Action Taken - Uploaded"
    return "Action Required"


def _classify_ims_action(v: dict[str, Any]) -> str:
    """Resolve the granular IMS action (Accepted / Rejected / Pending / No Action / Uncertain)."""
    if v.get("tally_uncertain") or v.get("issue"):
        return "Uncertain"

    raw_action = (v.get("tally_ims_action") or "").strip().casefold()
    if raw_action:
        if "reject" in raw_action:
            return "Rejected"
        if "pend" in raw_action:
            return "Pending"
        if "accept" in raw_action:
            return "Accepted"
        if "no action" in raw_action or "noaction" in raw_action:
            return "No Action"

    if (v.get("rejection_reason") or "").strip():
        return "Rejected"

    flags = v.get("gstr2b_flags") or {}
    if flags.get("reconciled"):
        return "Accepted"
    if flags.get("mismatch") or flags.get("in_diff_period"):
        return "Pending"

    raw_recon = (v.get("tally_recon_status") or "").strip().casefold()
    if raw_recon:
        if "reject" in raw_recon:
            return "Rejected"
        if "pend" in raw_recon or "mismatch" in raw_recon:
            return "Pending"
        if ("reconcil" in raw_recon or "match" in raw_recon or "accept" in raw_recon) and "unreconcil" not in raw_recon:
            return "Accepted"

    return "No Action"


def _build_ims_summary(vouchers: list[dict[str, Any]]) -> dict[str, Any]:
    def bucket_counts(subset: list[dict[str, Any]]) -> dict[str, int]:
        return {
            "total": len(subset),
            "action_required": sum(1 for v in subset if v.get("ims_action_state") == "Action Required"),
            "ready_for_upload": sum(1 for v in subset if v.get("ims_action_state") == "Action Taken - Ready for Upload"),
            "uploaded": sum(1 for v in subset if v.get("ims_action_state") == "Action Taken - Uploaded"),
        }

    filed = [v for v in vouchers if v.get("ims_filing_status") == "Filed"]
    yet_to_file = [v for v in vouchers if v.get("ims_filing_status") != "Filed"]
    return {
        "total_count": len(vouchers),
        "filed_by_supplier": bucket_counts(filed),
        "yet_to_be_filed_by_supplier": bucket_counts(yet_to_file),
        "accepted": sum(1 for v in vouchers if v.get("ims_action") == "Accepted"),
        "rejected": sum(1 for v in vouchers if v.get("ims_action") == "Rejected"),
        "pending": sum(1 for v in vouchers if v.get("ims_action") == "Pending"),
        "no_action": sum(1 for v in vouchers if v.get("ims_action") == "No Action"),
        "uncertain": sum(1 for v in vouchers if v.get("ims_action") == "Uncertain"),
    }


def _make_ims_section(key: str, label: str, matched: list[dict[str, Any]]) -> dict[str, Any]:
    sums = _sum_vouchers(matched)
    states = {v.get("ims_action_state") for v in matched}
    if not matched:
        sec_status = ""
    elif states == {"Action Taken - Uploaded"}:
        sec_status = "Action Taken - Uploaded"
    elif "Action Required" in states:
        sec_status = "Action Required"
    elif "Action Taken - Ready for Upload" in states:
        sec_status = "Action Taken - Ready for Upload"
    else:
        sec_status = "Action Required"

    return {
        "key": key,
        "label": label,
        **sums,
        "status": sec_status,
        "parties": _build_party_rows(matched),
    }


def _classify_ims_sections(vouchers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Classify inward vouchers into the exact TallyPrime IMS Inward Supplies Return View sections."""
    valid = [v for v in vouchers if v.get("ims_action") != "Uncertain"]

    def is_b2b(v: dict[str, Any]) -> bool:
        return bool(v.get("gstin")) and not v.get("is_import_goods")

    def is_cn(v: dict[str, Any]) -> bool:
        return v.get("base") == "Credit Note"

    def is_dn(v: dict[str, Any]) -> bool:
        return v.get("base") == "Debit Note"

    def is_inv(v: dict[str, Any]) -> bool:
        return not is_cn(v) and not is_dn(v)

    def is_impg_sez(v: dict[str, Any]) -> bool:
        return bool(v.get("is_import_goods")) and (
            "sez" in (v.get("reg_type") or "").casefold()
            or "sez" in (v.get("nature_of_txn") or "").casefold()
        )

    def is_impg_overseas(v: dict[str, Any]) -> bool:
        return bool(v.get("is_import_goods")) and not is_impg_sez(v)

    rules = [
        ("b2b", "B2B Invoices", lambda v: is_b2b(v) and is_inv(v) and not v.get("amended")),
        ("b2ba", "B2B Invoice Amendments", lambda v: is_b2b(v) and is_inv(v) and bool(v.get("amended"))),
        ("b2b-cn", "B2B Credit Notes", lambda v: is_b2b(v) and is_cn(v) and not v.get("amended")),
        ("b2b-cna", "B2B Credit Note Amendments", lambda v: is_b2b(v) and is_cn(v) and bool(v.get("amended"))),
        ("b2b-dn", "B2B Debit Notes", lambda v: is_b2b(v) and is_dn(v) and not v.get("amended")),
        ("b2b-dna", "B2B Debit Note Amendments", lambda v: is_b2b(v) and is_dn(v) and bool(v.get("amended"))),
        ("impg", "IMPG Invoices", lambda v: is_impg_overseas(v) and not v.get("amended")),
        ("impga", "IMPG Invoice Amendments", lambda v: is_impg_overseas(v) and bool(v.get("amended"))),
        ("impgsez", "IMPGSEZ Invoices", lambda v: is_impg_sez(v) and not v.get("amended")),
        ("impgseza", "IMPGSEZ Invoice Amendments", lambda v: is_impg_sez(v) and bool(v.get("amended"))),
    ]

    return [_make_ims_section(key, label, [v for v in valid if match(v)]) for key, label, match in rules]


def parse_ims_from_xml(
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
    """Build Invoice Management System (IMS) inward supplies report from live Tally XML."""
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
    meta_map = _ims_meta_by_voucher(voucher_xml, start, end)

    scoped: list[dict[str, Any]] = []
    for v in parsed["vouchers"]:
        if not v.get("relevant") or v.get("outward"):
            continue
        m = meta_map.get((v["date"], v["type"], v["number"]), {})
        enriched = {
            **v,
            "guid": m.get("guid", ""),
            "reference": m.get("reference", ""),
            "doc_no": m.get("doc_no", ""),
            "doc_date": m.get("doc_date", ""),
            "tally_uncertain": m.get("tally_uncertain", False),
            "tally_ims_action": m.get("tally_ims_action", ""),
            "tally_recon_status": m.get("tally_recon_status", ""),
            "portal_status": m.get("portal_status", ""),
            "filing_status_raw": m.get("filing_status_raw", ""),
            "rejection_reason": m.get("rejection_reason", ""),
            "itc_document_type": m.get("itc_document_type", ""),
            "activity_status": m.get("activity_status", ""),
            "reconciliation_date": m.get("reconciliation_date", ""),
            "gstr2b_flags": m.get("gstr2b_flags") or {},
        }
        enriched["ims_action"] = _classify_ims_action(enriched)
        enriched["ims_filing_status"] = _classify_ims_filing_status(enriched)
        enriched["ims_action_state"] = _classify_ims_action_state(enriched)
        enriched["recon_status"] = enriched["ims_action_state"]
        scoped.append(enriched)

    sections = _classify_ims_sections(scoped)
    non_uncertain = [v for v in scoped if v["ims_action"] != "Uncertain"]
    summary = _build_ims_summary(scoped)

    activities = sorted(
        {m.get("last_activity", "") for m in meta_map.values() if m.get("last_activity")}
    )
    company_info = {
        **(parsed.get("company") or {}),
        "current_view": "Default IMS View",
        "status": (
            "No Inward Supplies"
            if not scoped
            else "Action Taken - Uploaded"
            if summary["filed_by_supplier"]["uploaded"] + summary["yet_to_be_filed_by_supplier"]["uploaded"] == len(scoped)
            else "Action Required"
        ),
        "last_online_activity": activities[-1] if activities else "",
    }

    return {
        "report_title": "Invoice Management System (IMS)",
        "company": company_info,
        "action_summary": summary,
        "sections": sections,
        "totals": _sum_vouchers(non_uncertain),
        "vouchers": scoped,
    }


async def fetch_ims_report(
    company: str | None,
    start: date,
    end: date,
) -> dict[str, Any]:
    """Fetch live TallyPrime XML data for IMS Inward Supplies for the given date range."""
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
            "GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, REFERENCE, REFERENCEDATE, PARTYLEDGERNAME, PARTYGSTIN, "
            "GSTREGISTRATIONTYPE, PLACEOFSUPPLY, STATENAME, COUNTRYOFRESIDENCE, "
            "CMPGSTIN, CMPGSTREGISTRATIONTYPE, CMPGSTSTATE, STATADJUSTMENTTYPE, "
            "ISREVERSECHARGEAPPLICABLE, GSTNATUREOFTRANSACTION, GSTOVRDNTAXABILITY, "
            "ISAMENDED, ORIGINALINVOICENO, ISADVANCERECEIPT, "
            "VCHGSTSTATUSISUNCERTAIN, VCHGSTSTATUSISINCLUDED, VCHGSTSTATUSISEXCLUDED, VCHGSTSTATUSISAPPLICABLE, "
            "VCHGSTSTATUSISGSTR2BRECONCILED, VCHGSTSTATUSISGSTR2BMISMATCH, "
            "VCHGSTSTATUSISGSTR2BONLYINBOOKS, VCHGSTSTATUSISGSTR2BONLYINPORTAL, VCHGSTSTATUSISGSTR2BINDIFFPERIOD, "
            "GSTRECONSTATUS, PORTALRECONSTATUS, GSTACTIVITYSTATUS, RECONCILATIONDATE, "
            "GSTREASONFORREJECTION, GSTITCDOCUMENTTYPE, IMSACTION, IMSSTATUS, GSTIMSSTATUS, "
            "ISCANCELLED, ISOPTIONAL, GSTRECONDETAILS.LIST.*, IMSDETAILS.LIST.*, "
            "ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST, ALLINVENTORYENTRIES.LIST, INVENTORYENTRIES.LIST",
            company,
            start,
            end,
            "<COMPUTE>BASETYPE : $Parent:VoucherType:$VoucherTypeName</COMPUTE>",
        ),
        timeout=90.0,
    )
    return parse_ims_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        tax_unit_xml=tax_unit_xml,
        company=company,
        start=start,
        end=end,
    )
