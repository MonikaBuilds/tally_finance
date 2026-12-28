"""MSME Statutory Reports (MSME Form 1 Annexure and Party MSME Details) from TallyPrime."""

from __future__ import annotations

import logging
from datetime import date, datetime

from app.tally.client import TallyClient
from app.tally.native_reports import fetch_native_outstanding
from app.tally.parsers.common import parse_xml
from app.tally.xml_builders.common import _date_variable, build_company_variable

logger = logging.getLogger(__name__)

# TallyPrime's standard top-level groups shown in Update Party MSME Details -> List of Groups
MSME_ROOT_GROUPS: tuple[str, ...] = (
    "Branch / Divisions",
    "Capital Account",
    "Current Assets",
    "Current Liabilities",
    "Sundry Creditors",
    "Sundry Debtors",
)
_MSME_ROOT_PRIORITY: tuple[str, ...] = (
    "Sundry Creditors",
    "Sundry Debtors",
    "Branch / Divisions",
    "Capital Account",
    "Current Assets",
    "Current Liabilities",
)
_MICRO_SMALL = frozenset({"micro", "small"})
_ALL_MSME_TYPES = frozenset({"micro", "small", "medium"})


def _request(kind: str, fetch: str, company: str | None, start: date, end: date, extra: str = "") -> str:
    return (
        "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>"
        f"<TYPE>Collection</TYPE><ID>Msme{kind}</ID></HEADER><BODY><DESC><STATICVARIABLES>"
        f"<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>{build_company_variable(company)}"
        f"{_date_variable('SVFROMDATE', start)}{_date_variable('SVTODATE', end)}</STATICVARIABLES>"
        f"<TDL><TDLMESSAGE><COLLECTION NAME=\"Msme{kind}\" ISMODIFY=\"No\"><TYPE>{kind}</TYPE>"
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


def _parse_tally_date(raw: str) -> date | None:
    text = (raw or "").strip()
    if len(text) == 8 and text.isdigit():
        try:
            return date(int(text[:4]), int(text[4:6]), int(text[6:]))
        except ValueError:
            return None
    for fmt in ("%Y-%m-%d", "%d-%b-%y", "%d-%b-%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _resolve_root_group(parent: str, group_parents: dict[str, str]) -> str:
    """Walk parent chain up to one of Tally's primary party/balance-sheet groups."""
    root_lookup = {g.casefold(): g for g in _MSME_ROOT_PRIORITY}
    cur = (parent or "").strip()
    seen: set[str] = set()
    matched: str | None = None
    while cur and cur.casefold() not in seen:
        seen.add(cur.casefold())
        if cur.casefold() in root_lookup:
            # Prefer more specific child root (e.g. Sundry Creditors over Current Liabilities)
            if matched is None:
                matched = root_lookup[cur.casefold()]
            break
        cur = group_parents.get(cur.casefold(), "")
    return matched or (parent or "").strip() or "Other"


def _clean(value: str | None) -> str:
    """Drop the control-character prefix Tally puts on reserved values."""
    return "".join(c for c in (value or "") if c.isprintable()).strip()


def _group_path(parent: str, group_parents: dict[str, str]) -> list[str]:
    """Immediate group first, primary group last."""
    path: list[str] = []
    cur = (parent or "").strip()
    while _clean(cur) and _clean(cur) != "Primary" and _clean(cur) not in path:
        path.append(_clean(cur))
        cur = group_parents.get(cur.casefold(), "")
    return path


def _normalize_billwise(raw: str) -> str:
    val = (raw or "").strip().casefold()
    if val in ("yes", "true", "1"):
        return "Yes"
    if val in ("no", "false", "0"):
        return "No"
    return ""


def _missing_msme_fields(party: dict) -> list[str]:
    missing: list[str] = []
    if not party["billwise"]:
        missing.append("Maintain Balance Bill-by-Bill")
    if not party["credit_period"]:
        missing.append("Default Credit Period")
    if not party["state"]:
        missing.append("State")
    if not party["country"]:
        missing.append("Country")
    if not party["enterprise_type"]:
        missing.append("Type of Enterprise")
    elif party["enterprise_type"].casefold() in _ALL_MSME_TYPES:
        if not party["udyam_no"]:
            missing.append("UDYAM Reg No.")
        if not party["activity_type"]:
            missing.append("Activity Type")
    return missing


def parse_msme_report_from_xml(
    *,
    group_xml: str,
    ledger_xml: str,
    voucher_xml: str = "",
    company_xml: str = "",
    payable_bills: list[dict] | None = None,
    native_ledgers: list[dict] | None = None,
    company: str | None = None,
    start: date,
    end: date,
) -> dict:
    """Build MSME Form 1 Annexure and Update Party MSME Details from Tally XML."""
    company_info = {"name": company or "", "gstin": "", "state": ""}
    if company_xml:
        for node in parse_xml(company_xml).iter("COMPANY"):
            name = _text(node, "NAME") or (node.get("NAME") or "").strip()
            if company and name and name.casefold() != company.casefold():
                continue
            company_info["name"] = company_info["name"] or name
            company_info["gstin"] = _first_nonempty(
                node,
                "GSTIN",
                "CMPGSTIN",
                ".//GSTREGISTRATIONDETAILS.LIST/GSTIN",
                ".//GSTREGISTRATIONDETAILS.LIST/GSTREGNUMBER",
            )
            company_info["state"] = _first_nonempty(node, "STATENAME", "PRIORSTATENAME")
            if company_info["gstin"] or company_info["name"]:
                break

    group_parents: dict[str, str] = {}
    all_group_names: list[str] = []
    for node in parse_xml(group_xml).iter("GROUP"):
        name = (_text(node, "NAME") or (node.get("NAME") or "")).strip()
        parent = _text(node, "PARENT")
        if name:
            group_parents[name.casefold()] = parent
            all_group_names.append(name)

    native_balance_by_name: dict[str, float] = {
        (row.get("name") or "").strip().casefold(): float(row.get("closing_balance") or 0.0)
        for row in (native_ledgers or [])
        if (row.get("name") or "").strip()
    }

    parties: list[dict] = []
    party_by_name: dict[str, dict] = {}
    allowed_roots_ci = {g.casefold() for g in MSME_ROOT_GROUPS}

    ledgers: list[dict] = []

    for node in parse_xml(ledger_xml).iter("LEDGER"):
        name = (node.get("NAME") or _text(node, "NAME")).strip()
        if not name:
            continue
        parent = _text(node, "PARENT")
        root_group = _resolve_root_group(parent, group_parents)
        group_path = _group_path(parent, group_parents)
        billwise = _normalize_billwise(_text(node, "ISBILLWISEON"))
        credit_period = _first_nonempty(node, "BILLCREDITPERIOD", "DEFAULTCREDITPERIOD")
        state = _first_nonempty(
            node,
            "LEDSTATENAME",
            "PRIORSTATENAME",
            ".//LEDGSTREGDETAILS.LIST/STATENAME",
            ".//LEDMAILINGDETAILS.LIST/STATENAME",
        )
        country = _first_nonempty(
            node,
            "COUNTRYOFRESIDENCE",
            "COUNTRYNAME",
            ".//LEDMAILINGDETAILS.LIST/COUNTRY",
            ".//LEDGSTREGDETAILS.LIST/COUNTRY",
        )
        msme_entries = [
            m for m in node.findall("MSMEREGDETAILS.LIST")
            if any(_text(m, t) for t in ("ENTERPRISETYPE", "MSMEENTERPRISETYPE", "UDYAMREGNUMBER", "UDYAMREGNO", "ACTIVITYTYPE", "MSMEACTIVITYTYPE"))
        ]
        latest_msme = msme_entries[-1] if msme_entries else None
        enterprise_type = (
            (_first_nonempty(latest_msme, "ENTERPRISETYPE", "MSMEENTERPRISETYPE") if latest_msme is not None else "")
            or _first_nonempty(
                node,
                "MSMEENTERPRISETYPE",
                "TYPEOFENTERPRISE",
                "MSMETYPE",
                ".//MSMEREGDETAILS.LIST/ENTERPRISETYPE",
                ".//MSMEREGDETAILS.LIST/MSMEENTERPRISETYPE",
            )
        )
        udyam_no = (
            (_first_nonempty(latest_msme, "UDYAMREGNUMBER", "UDYAMREGNO") if latest_msme is not None else "")
            or _first_nonempty(
                node,
                "UDYAMREGNO",
                "MSMEUDYAMNUMBER",
                "UDYAMNUMBER",
                ".//MSMEREGDETAILS.LIST/UDYAMREGNUMBER",
                ".//MSMEREGDETAILS.LIST/UDYAMREGNO",
            )
        )
        activity_type = (
            (_first_nonempty(latest_msme, "ACTIVITYTYPE", "MSMEACTIVITYTYPE") if latest_msme is not None else "")
            or _first_nonempty(
                node,
                "MSMEACTIVITYTYPE",
                "ACTIVITYTYPE",
                ".//MSMEREGDETAILS.LIST/ACTIVITYTYPE",
                ".//MSMEREGDETAILS.LIST/MSMEACTIVITYTYPE",
            )
        )
        pan = _first_nonempty(node, "INCOMETAXNUMBER", "PANNO")
        gstin = _first_nonempty(
            node,
            "PARTYGSTIN",
            "GSTIN",
            ".//LEDGSTREGDETAILS.LIST/GSTIN",
            ".//LEDGSTREGDETAILS.LIST/PARTYGSTIN",
        )
        raw_closing = _text(node, "CLOSINGBALANCE")
        closing_balance = round(
            _number(raw_closing) if raw_closing else native_balance_by_name.get(name.casefold(), 0.0),
            2,
        )

        row = {
            "name": name,
            "parent": parent,
            "root_group": root_group,
            "billwise": billwise,
            "credit_period": credit_period,
            "state": state,
            "country": country,
            "enterprise_type": enterprise_type,
            "udyam_no": udyam_no,
            "activity_type": activity_type,
            "pan": pan,
            "gstin": gstin,
            "closing_balance": closing_balance,
            "is_msme": enterprise_type.casefold() in _ALL_MSME_TYPES,
            "is_micro_small": enterprise_type.casefold() in _MICRO_SMALL,
        }
        missing = _missing_msme_fields(row)
        row["missing_fields"] = missing
        row["is_incomplete"] = len(missing) > 0
        names = [_clean(n.text) for n in node.findall(".//LANGUAGENAME.LIST/NAME.LIST/NAME")]
        address = node.findall(".//LEDMAILINGDETAILS.LIST/ADDRESS.LIST/ADDRESS") or node.findall(".//ADDRESS.LIST/ADDRESS")
        row.update({
            "group_path": group_path,
            "alias": ", ".join(n for n in names if n and n.casefold() != name.casefold()),
            "mailing_name": _first_nonempty(node, ".//LEDMAILINGDETAILS.LIST/MAILINGNAME", ".//MAILINGNAME"),
            "address": [_clean(a.text) for a in address if _clean(a.text)],
            "pincode": _first_nonempty(node, ".//LEDMAILINGDETAILS.LIST/PINCODE", "PINCODE"),
            "account_number": _first_nonempty(node, "BANKDETAILS", ".//PAYMENTDETAILS.LIST/ACCOUNTNUMBER"),
            "ifsc": _first_nonempty(node, "IFSCODE", ".//PAYMENTDETAILS.LIST/IFSCODE"),
            "bank_name": _first_nonempty(node, "BANKNAME", ".//PAYMENTDETAILS.LIST/BANKNAME"),
        })
        ledgers.append(row)
        if root_group.casefold() not in allowed_roots_ci:
            continue
        parties.append(row)
        party_by_name[name.casefold()] = row

    parties.sort(key=lambda r: (r["root_group"], r["name"].casefold()))

    # Available groups matching TallyPrime's List of Groups (All Items + standard groups present)
    present_roots = {p["root_group"] for p in parties}
    ordered_groups = [g for g in MSME_ROOT_GROUPS if g in present_roots or g in all_group_names]
    groups = ["All Items", *(ordered_groups or list(MSME_ROOT_GROUPS))]

    # Collect Purchase/New Ref bill dates from vouchers to match against Bills Payable & Payments
    bill_dates: dict[tuple[str, str], dict] = {}
    paid_bills: list[dict] = []
    paid_beyond_45: list[dict] = []

    if voucher_xml:
        voucher_nodes = list(parse_xml(voucher_xml).iter("VOUCHER"))
        # First pass: index bill creation dates (Purchase / New Ref)
        for node in voucher_nodes:
            raw = _text(node, "DATE")
            if len(raw) != 8 or "Yes" in (_text(node, "ISCANCELLED"), _text(node, "ISOPTIONAL")):
                continue
            vdate = _parse_tally_date(raw)
            if not vdate:
                continue
            party_name = _text(node, "PARTYLEDGERNAME")
            vtype = _text(node, "VOUCHERTYPENAME")
            vno = _text(node, "VOUCHERNUMBER")
            entries = node.findall("ALLLEDGERENTRIES.LIST") or node.findall("LEDGERENTRIES.LIST")
            for entry in entries:
                for bill in entry.findall("BILLALLOCATIONS.LIST"):
                    btype = _text(bill, "BILLTYPE").casefold()
                    bname = _text(bill, "NAME")
                    if bname and btype in ("new ref", ""):
                        key = (party_name.casefold(), bname.casefold())
                        if key not in bill_dates:
                            bill_dates[key] = {
                                "bill_date": vdate,
                                "voucher_type": vtype,
                                "voucher_number": vno,
                            }

        # Second pass: find Payment vouchers in [start, end] settling bills beyond 45 days
        for node in voucher_nodes:
            raw = _text(node, "DATE")
            if len(raw) != 8 or "Yes" in (_text(node, "ISCANCELLED"), _text(node, "ISOPTIONAL")):
                continue
            vdate = _parse_tally_date(raw)
            if not vdate or not (start <= vdate <= end):
                continue
            vtype = _text(node, "VOUCHERTYPENAME")
            base = _text(node, "BASETYPE") or vtype
            if base != "Payment":
                continue
            vno = _text(node, "VOUCHERNUMBER")
            party_name = _text(node, "PARTYLEDGERNAME")
            pinfo = party_by_name.get(party_name.casefold()) or {}
            entries = node.findall("ALLLEDGERENTRIES.LIST") or node.findall("LEDGERENTRIES.LIST")
            for entry in entries:
                lname = _text(entry, "LEDGERNAME") or party_name
                linfo = party_by_name.get(lname.casefold()) or pinfo
                for bill in entry.findall("BILLALLOCATIONS.LIST"):
                    if _text(bill, "BILLTYPE").casefold() != "agst ref":
                        continue
                    bname = _text(bill, "NAME")
                    amt = round(abs(_number(_text(bill, "AMOUNT"))), 2)
                    if not bname or amt <= 0:
                        continue
                    ref_meta = bill_dates.get((lname.casefold(), bname.casefold()))
                    if not ref_meta:
                        continue
                    bdate = ref_meta["bill_date"]
                    days = (vdate - bdate).days
                    paid_row = {
                        "party": lname,
                        "pan": linfo.get("pan", ""),
                        "enterprise_type": linfo.get("enterprise_type", ""),
                        "udyam_no": linfo.get("udyam_no", ""),
                        "activity_type": linfo.get("activity_type", ""),
                        "state": linfo.get("state", ""),
                        "country": linfo.get("country", ""),
                        "credit_period": linfo.get("credit_period", ""),
                        "bill_reference": bname,
                        "bill_date": bdate.isoformat(),
                        "due_date": None,
                        "payment_date": vdate.isoformat(),
                        "voucher_type": vtype,
                        "voucher_number": vno,
                        "days_outstanding": days,
                        "days_beyond_45": max(days - 45, 0),
                        "is_overdue_45": days > 45,
                        "amount": amt,
                        "status": "Paid > 45 Days" if days > 45 else "Paid (<= 45 Days)",
                        "is_micro_small": bool(linfo.get("is_micro_small")),
                        "is_msme": bool(linfo.get("is_msme")),
                    }
                    paid_bills.append(paid_row)
                    if days > 45:
                        paid_beyond_45.append(paid_row)

    # Combine with Pending Bills Payable from Tally
    pending_rows: list[dict] = []
    for bill in payable_bills or []:
        party_name = (bill.get("party") or "").strip()
        pinfo = party_by_name.get(party_name.casefold()) or {}
        bref = (bill.get("bill_reference") or "").strip()
        bdate = _parse_tally_date(str(bill.get("bill_date") or ""))
        due_date = _parse_tally_date(str(bill.get("due_date") or ""))
        amt = round(float(bill.get("outstanding_amount") or 0.0), 2)
        if amt <= 0:
            continue
        days_outstanding = (end - bdate).days if bdate else int(bill.get("overdue_days") or 0)
        ref_meta = bill_dates.get((party_name.casefold(), bref.casefold())) or {}
        pending_rows.append({
            "party": party_name,
            "pan": pinfo.get("pan", ""),
            "enterprise_type": pinfo.get("enterprise_type", ""),
            "udyam_no": pinfo.get("udyam_no", ""),
            "activity_type": pinfo.get("activity_type", ""),
            "state": pinfo.get("state", ""),
            "country": pinfo.get("country", ""),
            "credit_period": pinfo.get("credit_period", ""),
            "bill_reference": bref or "—",
            "bill_date": bdate.isoformat() if bdate else None,
            "due_date": due_date.isoformat() if due_date else None,
            "payment_date": None,
            "voucher_type": ref_meta.get("voucher_type") or "Purchase",
            "voucher_number": ref_meta.get("voucher_number") or bref,
            "days_outstanding": days_outstanding,
            "days_beyond_45": max(days_outstanding - 45, 0),
            "is_overdue_45": days_outstanding > 45,
            "amount": amt,
            "status": "Pending > 45 Days" if days_outstanding > 45 else "Pending (<= 45 Days)",
            "is_micro_small": bool(pinfo.get("is_micro_small")),
            "is_msme": bool(pinfo.get("is_msme")),
        })

    all_bills = sorted(
        [*pending_rows, *paid_beyond_45],
        key=lambda r: (r["bill_date"] or "", r["party"].casefold(), r["bill_reference"]),
    )
    all_overdue_bills = [r for r in all_bills if r["is_overdue_45"]]
    annexure_rows = [r for r in all_overdue_bills if r["is_micro_small"]]

    # Supplier-wise summary for MSME Form 1 Annexure
    sup_buckets: dict[str, dict] = {}
    for r in annexure_rows:
        cur = sup_buckets.setdefault(r["party"], {
            "party": r["party"],
            "pan": r["pan"],
            "enterprise_type": r["enterprise_type"],
            "udyam_no": r["udyam_no"],
            "activity_type": r["activity_type"],
            "bills": 0,
            "pending_amount": 0.0,
            "paid_delayed_amount": 0.0,
            "total_amount": 0.0,
        })
        cur["bills"] += 1
        if r["payment_date"]:
            cur["paid_delayed_amount"] = round(cur["paid_delayed_amount"] + r["amount"], 2)
        else:
            cur["pending_amount"] = round(cur["pending_amount"] + r["amount"], 2)
        cur["total_amount"] = round(cur["total_amount"] + r["amount"], 2)

    supplier_summary = sorted(sup_buckets.values(), key=lambda s: s["total_amount"], reverse=True)

    # PAN-wise / Party-wise summary for MSME Form 1 Annexure (Paid & Outstanding Within/After 45 Days)
    pan_buckets: dict[str, dict] = {}
    for r in [*pending_rows, *paid_bills]:
        if not r["is_micro_small"]:
            continue
        cur = pan_buckets.setdefault(r["party"], {
            "party": r["party"],
            "pan": r["pan"],
            "enterprise_type": r["enterprise_type"],
            "udyam_no": r["udyam_no"],
            "activity_type": r["activity_type"],
            "paid_within_count": 0,
            "paid_within_amount": 0.0,
            "paid_after_count": 0,
            "paid_after_amount": 0.0,
            "outstanding_within_count": 0,
            "outstanding_within_amount": 0.0,
            "outstanding_after_count": 0,
            "outstanding_after_amount": 0.0,
        })
        if r["payment_date"]:
            if r["is_overdue_45"]:
                cur["paid_after_count"] += 1
                cur["paid_after_amount"] = round(cur["paid_after_amount"] + r["amount"], 2)
            else:
                cur["paid_within_count"] += 1
                cur["paid_within_amount"] = round(cur["paid_within_amount"] + r["amount"], 2)
        else:
            if r["is_overdue_45"]:
                cur["outstanding_after_count"] += 1
                cur["outstanding_after_amount"] = round(cur["outstanding_after_amount"] + r["amount"], 2)
            else:
                cur["outstanding_within_count"] += 1
                cur["outstanding_within_amount"] = round(cur["outstanding_within_amount"] + r["amount"], 2)

    pan_wise_summary = sorted(pan_buckets.values(), key=lambda s: s["party"].casefold())

    overdue_pending = [r for r in annexure_rows if not r["payment_date"]]
    overdue_paid = [r for r in annexure_rows if r["payment_date"]]

    summary = {
        "total_parties": len(parties),
        "incomplete_parties": sum(1 for p in parties if p["is_incomplete"]),
        "complete_parties": sum(1 for p in parties if not p["is_incomplete"]),
        "msme_suppliers": sum(1 for p in parties if p["is_msme"]),
        "micro_small_suppliers": sum(1 for p in parties if p["is_micro_small"]),
        "overdue_pending_count": len(overdue_pending),
        "overdue_pending_amount": round(sum(r["amount"] for r in overdue_pending), 2),
        "overdue_paid_count": len(overdue_paid),
        "overdue_paid_amount": round(sum(r["amount"] for r in overdue_paid), 2),
        "annexure_count": len(annexure_rows),
        "annexure_amount": round(sum(r["amount"] for r in annexure_rows), 2),
        "all_overdue_45_count": len(all_overdue_bills),
        "all_overdue_45_amount": round(sum(r["amount"] for r in all_overdue_bills), 2),
    }

    return {
        "company": company_info,
        "summary": summary,
        "groups": groups,
        "parties": parties,
        "ledgers": sorted(ledgers, key=lambda r: r["name"].casefold()),
        "ledger_groups": sorted({_clean(g) for g in all_group_names}, key=str.casefold),
        "annexure_rows": annexure_rows,
        "all_overdue_bills": all_overdue_bills,
        "all_msme_bills": [r for r in all_bills if r["is_micro_small"]],
        "supplier_summary": supplier_summary,
        "pan_wise_summary": pan_wise_summary,
    }


async def fetch_msme_report(
    company: str | None,
    start: date,
    end: date,
    *,
    include_bills: bool = True,
) -> dict:
    client = TallyClient()
    group_xml = await client.send_xml(
        _request("Group", "NAME, PARENT", company, start, end),
        timeout=60.0,
    )
    ledger_xml = await client.send_xml(
        _request(
            "Ledger",
            "NAME, PARENT, ISBILLWISEON, BILLCREDITPERIOD, "
            "LEDSTATENAME, PRIORSTATENAME, COUNTRYOFRESIDENCE, "
            "INCOMETAXNUMBER, PARTYGSTIN, GSTREGISTRATIONTYPE, "
            "MSMEREGDETAILS.LIST, LEDGSTREGDETAILS.LIST, LANGUAGENAME.LIST, "
            "LEDMAILINGDETAILS.LIST, MAILINGNAME, ADDRESS, PINCODE, "
            "BANKDETAILS, IFSCODE, BANKNAME, PAYMENTDETAILS.LIST",
            company,
            start,
            end,
        ),
        timeout=60.0,
    )

    native_ledgers: list[dict] = []
    company_xml = ""
    voucher_xml = ""
    payable_bills: list[dict] = []

    if include_bills:
        try:
            company_xml = await client.send_xml(
                _request(
                    "Company",
                    "NAME, GSTIN, CMPGSTIN, STATENAME, PRIORSTATENAME, GSTREGISTRATIONDETAILS.LIST",
                    company,
                    start,
                    end,
                ),
                timeout=30.0,
            )
        except Exception:
            logger.warning("MSME company metadata fetch failed; continuing without company GSTIN", exc_info=True)

        try:
            voucher_xml = await client.send_xml(
                _request(
                    "Voucher",
                    "DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, "
                    "ISCANCELLED, ISOPTIONAL, ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST",
                    company,
                    start,
                    end,
                    "<COMPUTE>BASETYPE : $Parent:VoucherType:$VoucherTypeName</COMPUTE>",
                ),
                timeout=90.0,
            )
        except Exception:
            logger.warning("MSME voucher fetch failed; falling back to Bills Payable only", exc_info=True)

        try:
            native = await fetch_native_outstanding("payable", company, as_of=end)
            payable_bills = native.get("bills") or []
        except Exception:
            logger.warning("MSME Bills Payable fetch failed; continuing with ledger/voucher data", exc_info=True)
    else:
        try:
            from app.tally.native_reports import fetch_native_balances
            native_ledgers = await fetch_native_balances("ledger", company, end)
        except Exception:
            logger.warning("MSME native ledger balance fetch failed; continuing without closing balances", exc_info=True)

    return parse_msme_report_from_xml(
        group_xml=group_xml,
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        payable_bills=payable_bills,
        native_ledgers=native_ledgers,
        company=company,
        start=start,
        end=end,
    )
