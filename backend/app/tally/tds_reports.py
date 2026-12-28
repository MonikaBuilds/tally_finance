"""TDS statutory reports (ledgers, nature of payment, and period deductions) from TallyPrime."""

from __future__ import annotations

import logging
from datetime import date

from app.tally.client import TallyClient
from app.tally.native_reports import fetch_native_balances
from app.tally.parsers.common import parse_xml
from app.tally.tax_summary import build_tax_center_summary, is_tds_ledger
from app.tally.xml_builders.common import _date_variable, build_company_variable

logger = logging.getLogger(__name__)


def _request(kind: str, fetch: str, company: str | None, start: date, end: date) -> str:
    return (
        "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>"
        f"<TYPE>Collection</TYPE><ID>Tds{kind}</ID></HEADER><BODY><DESC><STATICVARIABLES>"
        f"<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>{build_company_variable(company)}"
        f"{_date_variable('SVFROMDATE', start)}{_date_variable('SVTODATE', end)}</STATICVARIABLES>"
        f"<TDL><TDLMESSAGE><COLLECTION NAME=\"Tds{kind}\" ISMODIFY=\"No\"><TYPE>{kind}</TYPE>"
        f"<FETCH>{fetch}</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"
    )


def _text(node, tag: str) -> str:
    return (node.findtext(tag) or "").strip()


def _number(value: str) -> float:
    try:
        return float((value or "").replace(",", ""))
    except ValueError:
        return 0.0


def _first_nonempty(node, *paths: str) -> str:
    for path in paths:
        found = node.find(path)
        if found is not None and found.text and found.text.strip():
            return found.text.strip()
    return ""


def parse_tds_report_from_xml(
    *,
    ledger_xml: str,
    voucher_xml: str,
    company_xml: str = "",
    native_ledgers: list[dict] | None = None,
    native_groups: list[dict] | None = None,
    company: str | None = None,
    start: date,
    end: date,
) -> dict:
    """Build a complete TDS Statutory Report from Tally XML + native closing balances."""
    company_info = {"name": company or "", "tan": "", "tan_deductor_type": ""}
    if company_xml:
        for node in parse_xml(company_xml).iter("COMPANY"):
            name = _text(node, "NAME") or (node.get("NAME") or "").strip()
            if company and name and name.casefold() != company.casefold():
                continue
            company_info["name"] = company_info["name"] or name
            company_info["tan"] = _first_nonempty(node, "TANNUMBER", "TAN")
            company_info["tan_deductor_type"] = _first_nonempty(node, "TANDEDUCTORTYPE")
            if company_info["tan"]:
                break

    ledger_meta: dict[str, dict] = {}
    ledger_meta_ci: dict[str, dict] = {}
    for node in parse_xml(ledger_xml).iter("LEDGER"):
        name = (node.get("NAME") or _text(node, "NAME")).strip()
        if not name:
            continue
        parent = _text(node, "PARENT")
        nature = _text(node, "TDSNATUREOFPAYMENT")
        pan = _first_nonempty(node, "INCOMETAXNUMBER", "PANNO")
        info = {
            "name": name,
            "parent": parent,
            "nature_of_payment": nature,
            "deductee_type": _text(node, "DEDUCTEETYPE"),
            "pan": pan,
            "is_tds": is_tds_ledger(name, parent) or bool(nature),
        }
        ledger_meta[name] = info
        ledger_meta_ci[name.casefold()] = info

    tax_summary = build_tax_center_summary(
        ledgers=native_ledgers or [],
        as_of=end,
        groups=native_groups or [],
    )
    tds_summary = tax_summary["tds"]
    for row in tds_summary.get("ledgers", []):
        meta = ledger_meta.get(row["name"]) or ledger_meta_ci.get(row["name"].casefold()) or {}
        row["nature_of_payment"] = meta.get("nature_of_payment") or ""

    vouchers: list[dict] = []
    sections: dict[str, dict] = {}

    for row in tds_summary.get("ledgers", []):
        sections[row["name"]] = {
            "tds_ledger": row["name"],
            "parent": row.get("parent", ""),
            "nature_of_payment": row.get("nature_of_payment", ""),
            "vouchers": 0,
            "gross_amount": 0.0,
            "tds_deducted": 0.0,
            "tds_paid": 0.0,
            "balance_payable": round(row.get("payable", 0.0) - row.get("advance", 0.0), 2),
            "uncertain_count": 0,
        }

    for node in parse_xml(voucher_xml).iter("VOUCHER"):
        raw = _text(node, "DATE")
        if len(raw) != 8 or "Yes" in (_text(node, "ISCANCELLED"), _text(node, "ISOPTIONAL")):
            continue
        day = date(int(raw[:4]), int(raw[4:6]), int(raw[6:]))
        if not start <= day <= end:
            continue

        entries = node.findall("ALLLEDGERENTRIES.LIST") or node.findall("LEDGERENTRIES.LIST")
        tds_entries: list[tuple[dict, float]] = []
        party = _text(node, "PARTYLEDGERNAME")
        party_amt = 0.0
        expense_amt = 0.0

        for entry in entries:
            name = _text(entry, "LEDGERNAME")
            amt = _number(_text(entry, "AMOUNT"))
            meta = ledger_meta.get(name) or ledger_meta_ci.get(name.casefold()) or {}
            if meta.get("is_tds"):
                tds_entries.append((meta, amt))
            elif name.casefold() == party.casefold() or _text(entry, "ISPARTYLEDGER") == "Yes":
                party_amt += abs(amt)
            else:
                expense_amt += abs(amt)

        if not tds_entries:
            continue

        party_meta = ledger_meta.get(party) or ledger_meta_ci.get(party.casefold()) or {}
        party_pan = party_meta.get("pan", "")
        v_type = _text(node, "VOUCHERTYPENAME")
        v_num = _text(node, "VOUCHERNUMBER")

        for meta, amt in tds_entries:
            # Tally sign: Cr (positive) = TDS deducted/payable; Dr (negative) = TDS paid/challan
            deducted = round(amt, 2) if amt > 0 else 0.0
            paid = round(abs(amt), 2) if amt < 0 else 0.0
            gross = round(expense_amt or (party_amt + deducted), 2) if deducted > 0 else round(paid, 2)
            issue = ""
            if deducted > 0 and not party_pan:
                issue = "Party PAN missing"

            vouchers.append({
                "date": day.isoformat(),
                "type": v_type,
                "number": v_num,
                "party": party,
                "party_pan": party_pan,
                "tds_ledger": meta["name"],
                "nature_of_payment": meta.get("nature_of_payment") or "",
                "gross_amount": gross,
                "tds_deducted": deducted,
                "tds_paid": paid,
                "issue": issue,
            })

            sec = sections.setdefault(meta["name"], {
                "tds_ledger": meta["name"],
                "parent": meta.get("parent", ""),
                "nature_of_payment": meta.get("nature_of_payment") or "",
                "vouchers": 0,
                "gross_amount": 0.0,
                "tds_deducted": 0.0,
                "tds_paid": 0.0,
                "balance_payable": 0.0,
                "uncertain_count": 0,
            })
            sec["vouchers"] += 1
            sec["gross_amount"] = round(sec["gross_amount"] + gross, 2)
            sec["tds_deducted"] = round(sec["tds_deducted"] + deducted, 2)
            sec["tds_paid"] = round(sec["tds_paid"] + paid, 2)
            if issue:
                sec["uncertain_count"] += 1

    vouchers.sort(key=lambda r: (r["date"], r["number"]))
    section_rows = sorted(sections.values(), key=lambda r: r["tds_ledger"].casefold())

    total_deducted = round(sum(v["tds_deducted"] for v in vouchers), 2)
    total_paid = round(sum(v["tds_paid"] for v in vouchers), 2)
    total_gross = round(sum(v["gross_amount"] for v in vouchers), 2)

    return {
        "company": company_info,
        "summary": tds_summary,
        "period_totals": {
            "voucher_count": len(vouchers),
            "deduction_count": sum(1 for v in vouchers if v["tds_deducted"] > 0),
            "payment_count": sum(1 for v in vouchers if v["tds_paid"] > 0),
            "gross_amount": total_gross,
            "tds_deducted": total_deducted,
            "tds_paid": total_paid,
            "balance_payable": round(tds_summary.get("total_payable", 0.0) - tds_summary.get("total_advance", 0.0), 2),
            "uncertain_count": sum(1 for v in vouchers if v["issue"]),
        },
        "sections": section_rows,
        "vouchers": vouchers,
    }


async def fetch_tds_report(company: str | None, start: date, end: date) -> dict:
    client = TallyClient()
    native_ledgers = await fetch_native_balances("ledger", company, end)
    native_groups = await fetch_native_balances("group", company, end)
    ledger_xml = await client.send_xml(
        _request(
            "Ledger",
            "NAME, PARENT, TDSNATUREOFPAYMENT, DEDUCTEETYPE, INCOMETAXNUMBER, PANNO",
            company, start, end,
        )
    )
    company_xml = await client.send_xml(
        _request("Company", "NAME, TANNUMBER, TANDEDUCTORTYPE", company, start, end)
    )
    voucher_xml = await client.send_xml(
        _request(
            "Voucher",
            "DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, ISCANCELLED, ISOPTIONAL, "
            "ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST",
            company, start, end,
        ),
        timeout=90.0,
    )

    return parse_tds_report_from_xml(
        ledger_xml=ledger_xml,
        voucher_xml=voucher_xml,
        company_xml=company_xml,
        native_ledgers=native_ledgers,
        native_groups=native_groups,
        company=company,
        start=start,
        end=end,
    )
