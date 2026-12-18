"""
Tax Center aggregation helpers (GST & TDS) from Tally Duties & Taxes ledgers.

All figures are derived directly from Tally's native ledger closing balances
(Tally sign convention: negative = Dr / Input Credit, positive = Cr / Output Payable).
"""

from __future__ import annotations

from datetime import date
from typing import Any

from app.tally.native_reports import dr_cr

GST_KEYWORDS: tuple[str, ...] = ("cgst", "sgst", "igst", "utgst", "gst")
GST_HEAD_RULES: tuple[tuple[str, str], ...] = (
    ("cgst", "CGST"),
    ("sgst", "SGST"),
    ("igst", "IGST"),
    ("utgst", "UTGST"),
)
GST_HEAD_ORDER: tuple[str, ...] = ("CGST", "SGST", "IGST", "UTGST", "Other GST")

TDS_KEYWORD = "tds"
TDS_PARENT_GROUPS: frozenset[str] = frozenset({
    "duties & taxes",
    "current liabilities",
    "provisions",
})
DUTIES_AND_TAXES_GROUP = "duties & taxes"


def classify_gst_head(ledger_name: str) -> str:
    """Map a Tally GST ledger name to its tax head (CGST, SGST, IGST, UTGST, Other GST)."""
    lower = (ledger_name or "").strip().casefold()
    for token, head in GST_HEAD_RULES:
        if token in lower:
            return head
    return "Other GST"


def is_tds_ledger(ledger_name: str, parent_group: str) -> bool:
    """Return True if a ledger represents a TDS account under statutory/liability groups."""
    name_lower = (ledger_name or "").strip().casefold()
    parent_lower = (parent_group or "").strip().casefold()
    return TDS_KEYWORD in name_lower and parent_lower in TDS_PARENT_GROUPS


def is_gst_ledger(ledger_name: str, parent_group: str) -> bool:
    """Return True if a ledger is a GST account (excluding TDS ledgers)."""
    if is_tds_ledger(ledger_name, parent_group):
        return False
    name_lower = (ledger_name or "").strip().casefold()
    return any(keyword in name_lower for keyword in GST_KEYWORDS)


def _signed_amount(ledger: dict[str, Any]) -> float:
    raw = ledger.get("amount")
    if raw is None:
        raw = ledger.get("closing_balance")
    try:
        return float(raw or 0.0)
    except (TypeError, ValueError):
        return 0.0


def build_tax_center_summary(
    ledgers: list[dict[str, Any]],
    as_of: date | None = None,
) -> dict[str, Any]:
    """
    Build a structured GST (Output vs Input ITC vs Net Payable) and TDS
    summary directly from Tally ledger closing balances.
    """
    gst_rows: list[dict[str, Any]] = []
    tds_rows: list[dict[str, Any]] = []
    duties_count = 0
    duties_credit = 0.0
    duties_debit = 0.0

    head_buckets: dict[str, dict[str, float]] = {
        head: {"output": 0.0, "input_itc": 0.0}
        for head in GST_HEAD_ORDER
    }

    for ledger in ledgers or []:
        name = (ledger.get("name") or "").strip()
        if not name:
            continue
        parent = (ledger.get("parent") or "").strip()
        signed = _signed_amount(ledger)
        abs_amt, side = dr_cr(signed)

        if parent.casefold() == DUTIES_AND_TAXES_GROUP:
            duties_count += 1
            if signed > 0:
                duties_credit += signed
            elif signed < 0:
                duties_debit += abs(signed)

        if is_tds_ledger(name, parent):
            payable = round(signed, 2) if signed > 0 else 0.0
            advance = round(abs(signed), 2) if signed < 0 else 0.0
            tds_rows.append({
                "name": name,
                "parent": parent,
                "closing_balance": round(abs_amt or 0.0, 2),
                "balance_type": side,
                "payable": payable,
                "advance": advance,
            })
        elif is_gst_ledger(name, parent):
            head = classify_gst_head(name)
            output_amt = round(signed, 2) if signed > 0 else 0.0
            input_amt = round(abs(signed), 2) if signed < 0 else 0.0
            head_buckets[head]["output"] += output_amt
            head_buckets[head]["input_itc"] += input_amt
            gst_rows.append({
                "name": name,
                "parent": parent,
                "head": head,
                "closing_balance": round(abs_amt or 0.0, 2),
                "balance_type": side,
                "output": output_amt,
                "input_itc": input_amt,
            })

    gst_rows.sort(key=lambda r: (GST_HEAD_ORDER.index(r["head"]), r["name"].casefold()))
    tds_rows.sort(key=lambda r: r["name"].casefold())

    heads_summary = []
    for head in GST_HEAD_ORDER:
        bucket = head_buckets[head]
        out_val = round(bucket["output"], 2)
        in_val = round(bucket["input_itc"], 2)
        if out_val == 0.0 and in_val == 0.0 and not any(r["head"] == head for r in gst_rows):
            continue
        net_val = round(out_val - in_val, 2)
        heads_summary.append({
            "head": head,
            "output": out_val,
            "input_itc": in_val,
            "net_payable": round(max(0.0, net_val), 2),
            "net_itc": round(max(0.0, -net_val), 2),
        })

    gst_output_total = round(sum(r["output"] for r in gst_rows), 2)
    gst_input_total = round(sum(r["input_itc"] for r in gst_rows), 2)
    gst_net_diff = round(gst_output_total - gst_input_total, 2)

    tds_total_payable = round(sum(r["payable"] for r in tds_rows), 2)
    tds_total_advance = round(sum(r["advance"] for r in tds_rows), 2)

    if not tds_rows:
        tds_status_code = "no_ledgers"
        tds_status_message = (
            "No TDS ledgers were found under Duties & Taxes, Current Liabilities, "
            "or Provisions in Tally."
        )
    elif tds_total_payable == 0.0 and tds_total_advance == 0.0:
        tds_status_code = "nil_balance"
        tds_status_message = (
            f"{len(tds_rows)} TDS ledger(s) exist in Tally with a ₹ 0.00 closing balance."
        )
    else:
        tds_status_code = "active"
        tds_status_message = (
            f"{len(tds_rows)} TDS ledger(s) tracked directly from Tally."
        )

    return {
        "as_on": as_of.isoformat() if as_of else None,
        "gst": {
            "output_total": gst_output_total,
            "input_itc_total": gst_input_total,
            "net_payable": round(max(0.0, gst_net_diff), 2),
            "net_itc_credit": round(max(0.0, -gst_net_diff), 2),
            "ledger_count": len(gst_rows),
            "heads": heads_summary,
            "ledgers": gst_rows,
        },
        "tds": {
            "total_payable": tds_total_payable,
            "total_advance": tds_total_advance,
            "ledger_count": len(tds_rows),
            "status_code": tds_status_code,
            "status_message": tds_status_message,
            "ledgers": tds_rows,
        },
        "duties_and_taxes": {
            "ledger_count": duties_count,
            "total_credit": round(duties_credit, 2),
            "total_debit": round(duties_debit, 2),
        },
    }
