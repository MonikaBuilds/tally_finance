"""
Ageing classification, party summaries, and Tally credit-limit alerts
for Receivables and Payables reports.

All values are derived directly from Tally's native Bills Receivable /
Bills Payable rows and Ledger master CREDITLIMIT values. Credit limits are
never assumed or fabricated when absent or unset in Tally.
"""

from __future__ import annotations

from typing import Any

AGEING_BUCKETS: tuple[tuple[str, str], ...] = (
    ("not_due", "Not yet due"),
    ("1_30", "1–30 days"),
    ("31_60", "31–60 days"),
    ("61_90", "61–90 days"),
    ("over_90", "Over 90 days"),
)


def classify_ageing_bucket(overdue_days: Any) -> str:
    """Map Tally overdue_days into the canonical 5-bucket ageing key."""
    if overdue_days is None:
        return "not_due"
    try:
        days = int(overdue_days)
    except (TypeError, ValueError):
        return "not_due"

    if days <= 0:
        return "not_due"
    if days <= 30:
        return "1_30"
    if days <= 60:
        return "31_60"
    if days <= 90:
        return "61_90"
    return "over_90"


def _extract_credit_limits(ledgers: list[dict[str, Any]] | None) -> dict[str, float]:
    """Build normalized party-name -> Tally CREDITLIMIT lookup (only when > 0)."""
    limits: dict[str, float] = {}
    if not ledgers:
        return limits

    for ledger in ledgers:
        if not isinstance(ledger, dict):
            continue
        name = str(ledger.get("name") or "").strip()
        if not name:
            continue
        raw_limit = ledger.get("credit_limit")
        if raw_limit is None:
            continue
        try:
            limit_val = float(raw_limit)
        except (TypeError, ValueError):
            continue
        if limit_val > 0:
            limits[name.casefold()] = round(limit_val, 2)
    return limits


def enrich_outstanding_with_insights(
    report_data: dict[str, Any],
    ledgers: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Attach ageing bucket breakdown, per-party totals, and Tally credit-limit
    comparisons onto an existing receivables or payables report payload without
    altering any existing bill fields or total keys.
    """
    bills = list(report_data.get("bills") or [])
    credit_limits = _extract_credit_limits(ledgers)

    bucket_index = {key: idx for idx, (key, _) in enumerate(AGEING_BUCKETS)}
    ageing = [
        {"key": key, "label": label, "amount": 0.0, "count": 0}
        for key, label in AGEING_BUCKETS
    ]

    parties_by_key: dict[str, dict[str, Any]] = {}
    enriched_bills: list[dict[str, Any]] = []

    for bill in bills:
        bucket_key = classify_ageing_bucket(bill.get("overdue_days"))
        amount = float(bill.get("outstanding_amount") or 0.0)
        try:
            overdue_days = int(bill.get("overdue_days") or 0)
        except (TypeError, ValueError):
            overdue_days = 0

        bucket = ageing[bucket_index[bucket_key]]
        bucket["amount"] += amount
        bucket["count"] += 1

        party_name = str(bill.get("party") or "").strip()
        if party_name:
            party_key = party_name.casefold()
            summary = parties_by_key.get(party_key)
            if summary is None:
                summary = {
                    "party": party_name,
                    "bill_count": 0,
                    "current_outstanding": 0.0,
                    "overdue_amount": 0.0,
                    "over_90_amount": 0.0,
                    "over_90_count": 0,
                    "max_overdue_days": 0,
                }
                parties_by_key[party_key] = summary

            summary["bill_count"] += 1
            summary["current_outstanding"] += amount
            if overdue_days > 0:
                summary["overdue_amount"] += amount
            if overdue_days > 90:
                summary["over_90_amount"] += amount
                summary["over_90_count"] += 1
            if overdue_days > summary["max_overdue_days"]:
                summary["max_overdue_days"] = overdue_days

        enriched_bills.append({
            **bill,
            "ageing_bucket": bucket_key,
        })

    for bucket in ageing:
        bucket["amount"] = round(bucket["amount"], 2)

    party_summaries: list[dict[str, Any]] = []
    for party_key, summary in parties_by_key.items():
        current_outstanding = round(summary["current_outstanding"], 2)
        credit_limit = credit_limits.get(party_key)
        if credit_limit is not None:
            exceeded_amount = round(max(0.0, current_outstanding - credit_limit), 2)
            credit_limit_exceeded = current_outstanding > credit_limit
            utilization_pct = round((current_outstanding / credit_limit) * 100.0, 1)
        else:
            exceeded_amount = None
            credit_limit_exceeded = False
            utilization_pct = None

        party_summaries.append({
            "party": summary["party"],
            "bill_count": summary["bill_count"],
            "current_outstanding": current_outstanding,
            "overdue_amount": round(summary["overdue_amount"], 2),
            "over_90_amount": round(summary["over_90_amount"], 2),
            "over_90_count": summary["over_90_count"],
            "max_overdue_days": summary["max_overdue_days"],
            "credit_limit": credit_limit,
            "exceeded_amount": exceeded_amount,
            "credit_limit_exceeded": credit_limit_exceeded,
            "utilization_pct": utilization_pct,
        })

    party_summaries.sort(
        key=lambda item: (
            not item["credit_limit_exceeded"],
            -(item["exceeded_amount"] or 0.0),
            -item["current_outstanding"],
            item["party"].casefold(),
        )
    )

    credit_limit_alerts = [
        item for item in party_summaries if item["credit_limit_exceeded"]
    ]

    return {
        **report_data,
        "bills": enriched_bills,
        "ageing": ageing,
        "party_summaries": party_summaries,
        "credit_limit_alerts": credit_limit_alerts,
        "credit_limits_available": ledgers is not None,
        "credit_limits_configured_count": sum(
            1 for item in party_summaries if item["credit_limit"] is not None
        ),
    }
