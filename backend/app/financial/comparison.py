"""
Side-by-Side Period Comparison Engine.

Pure, stateless comparison builders for:
- Profit & Loss
- Balance Sheet
- Sales vs Purchases (monthly trend & summary)

Handles:
- Dynamic date-range resolution (Previous Period, Last Financial Year, Last Month)
- Outer-join row alignment so accounts/groups existing in only one period are never omitted
- Safe variance and percentage change computation (zero previous values never raise)
"""

from __future__ import annotations

import re
from calendar import monthrange
from datetime import date, timedelta
from typing import Any

from app.tally.dashboard import previous_period

COMPARE_PREVIOUS_PERIOD = "previous_period"
COMPARE_LAST_FY = "last_fy"
COMPARE_LAST_MONTH = "last_month"
COMPARE_BUDGET = "budget"

VALID_COMPARE_MODES: frozenset[str] = frozenset(
    {
        COMPARE_PREVIOUS_PERIOD,
        COMPARE_LAST_FY,
        COMPARE_LAST_MONTH,
        COMPARE_BUDGET,
    }
)

COMPARE_MODE_LABELS: dict[str, str] = {
    COMPARE_PREVIOUS_PERIOD: "Previous Period",
    COMPARE_LAST_FY: "Last Financial Year",
    COMPARE_LAST_MONTH: "Last Month",
    COMPARE_BUDGET: "Budget",
}

_PREFIX_RE = re.compile(r"^(add:|less:)\s*", re.IGNORECASE)


def _strip_prefix(name: str | None) -> str:
    return _PREFIX_RE.sub("", name or "").strip()


def _match_key(name: str | None) -> str:
    cleaned = _strip_prefix(name)
    cleaned = re.sub(r":+$", "", cleaned)
    return " ".join(cleaned.split()).casefold()


def _shift_years(value: date, years: int) -> date:
    target_year = value.year + years
    max_day = monthrange(target_year, value.month)[1]
    return date(target_year, value.month, min(value.day, max_day))


def _fmt_short_date(value: date | None) -> str:
    if value is None:
        return ""
    return f"{value.day}-{value.strftime('%b')}-{value.year}"


def format_period_range(from_date: date | None, to_date: date | None) -> str:
    if from_date and to_date:
        return f"{_fmt_short_date(from_date)} to {_fmt_short_date(to_date)}"
    if to_date:
        return f"As on {_fmt_short_date(to_date)}"
    if from_date:
        return f"From {_fmt_short_date(from_date)}"
    return "Current Period"


def resolve_comparison_dates(
    from_date: date,
    to_date: date,
    compare_with: str,
) -> tuple[date, date]:
    """
    Resolve the comparison period dates for ``from_date..to_date``.

    - ``previous_period``: same span / whole-month length immediately prior
    - ``last_fy``: exact same calendar dates shifted back 1 year (full FY -> full prior FY)
    - ``last_month``: full calendar month immediately preceding ``to_date``'s month
    """
    if compare_with == COMPARE_PREVIOUS_PERIOD:
        return previous_period(from_date, to_date)

    if compare_with == COMPARE_LAST_FY:
        return _shift_years(from_date, -1), _shift_years(to_date, -1)

    if compare_with == COMPARE_LAST_MONTH:
        prev_end = date(to_date.year, to_date.month, 1) - timedelta(days=1)
        prev_start = date(prev_end.year, prev_end.month, 1)
        return prev_start, prev_end

    raise ValueError(f"Unsupported date comparison mode: {compare_with!r}")


def _to_float_or_none(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def compute_variance(
    current: Any,
    previous: Any,
    *,
    missing_as_zero: bool = True,
) -> dict[str, Any]:
    """
    Compute ``variance`` and ``change_pct`` between ``current`` and ``previous``.

    Zero ``previous`` never raises a division error:
    - ``previous == 0`` and ``current == 0`` -> ``change_pct = 0.0``
    - ``previous == 0`` and ``current != 0`` -> ``change_pct = None`` (N/A / New)
    """
    cur_num = _to_float_or_none(current)
    prev_num = _to_float_or_none(previous)

    if missing_as_zero:
        cur_num = 0.0 if cur_num is None else round(cur_num, 2)
        prev_num = 0.0 if prev_num is None else round(prev_num, 2)
    elif cur_num is None or prev_num is None:
        return {
            "current": round(cur_num, 2) if cur_num is not None else None,
            "previous": round(prev_num, 2) if prev_num is not None else None,
            "variance": None,
            "change_pct": None,
            "direction": "flat",
        }
    else:
        cur_num = round(cur_num, 2)
        prev_num = round(prev_num, 2)

    variance = round(cur_num - prev_num, 2)

    if prev_num == 0:
        change_pct = 0.0 if cur_num == 0 else None
    else:
        change_pct = round(((cur_num - prev_num) / abs(prev_num)) * 100.0, 2)

    if variance > 0:
        direction = "up"
    elif variance < 0:
        direction = "down"
    else:
        direction = "flat"

    return {
        "current": cur_num,
        "previous": prev_num,
        "variance": variance,
        "change_pct": change_pct,
        "direction": direction,
    }


def _align_flat_rows(
    current_rows: list[dict[str, Any]],
    previous_rows: list[dict[str, Any]],
    *,
    polarity: str,
) -> list[dict[str, Any]]:
    """
    Outer-join two flat lists of financial rows (e.g. Profit & Loss sides).

    Preserves Current Period display order and appends any Comparison-only rows
    at the end so zero accounts from either period are ever omitted.
    """
    cur_filtered = [
        r for r in (current_rows or [])
        if not r.get("is_subtotal") and _strip_prefix(r.get("name"))
    ]
    prev_filtered = [
        r for r in (previous_rows or [])
        if not r.get("is_subtotal") and _strip_prefix(r.get("name"))
    ]

    prev_by_key: dict[str, dict[str, Any]] = {}
    prev_order: list[str] = []
    for row in prev_filtered:
        key = _match_key(row.get("name"))
        if not key:
            continue
        amt = float(row.get("amount") or 0.0)
        if key not in prev_by_key:
            prev_by_key[key] = {**row, "amount": amt}
            prev_order.append(key)
        else:
            prev_by_key[key]["amount"] = round(prev_by_key[key]["amount"] + amt, 2)

    matched_prev_keys: set[str] = set()
    cur_by_key: dict[str, dict[str, Any]] = {}
    cur_order: list[str] = []
    for row in cur_filtered:
        key = _match_key(row.get("name"))
        if not key:
            continue
        amt = float(row.get("amount") or 0.0)
        if key not in cur_by_key:
            cur_by_key[key] = {**row, "amount": amt}
            cur_order.append(key)
        else:
            cur_by_key[key]["amount"] = round(cur_by_key[key]["amount"] + amt, 2)

    aligned: list[dict[str, Any]] = []

    for key in cur_order:
        cur_row = cur_by_key[key]
        prev_row = prev_by_key.get(key)
        if prev_row is not None:
            matched_prev_keys.add(key)
        prev_amt = prev_row["amount"] if prev_row is not None else 0.0
        metrics = compute_variance(cur_row["amount"], prev_amt, missing_as_zero=True)
        aligned.append(
            {
                "name": cur_row.get("name"),
                "display_name": _strip_prefix(cur_row.get("name")),
                "is_group": bool(cur_row.get("is_group")),
                "current_amount": metrics["current"],
                "previous_amount": metrics["previous"],
                "variance": metrics["variance"],
                "change_pct": metrics["change_pct"],
                "direction": metrics["direction"],
                "polarity": polarity,
                "presence": "both" if prev_row is not None else "current_only",
            }
        )

    for key in prev_order:
        if key in matched_prev_keys:
            continue
        prev_row = prev_by_key[key]
        metrics = compute_variance(0.0, prev_row["amount"], missing_as_zero=True)
        aligned.append(
            {
                "name": prev_row.get("name"),
                "display_name": _strip_prefix(prev_row.get("name")),
                "is_group": bool(prev_row.get("is_group")),
                "current_amount": metrics["current"],
                "previous_amount": metrics["previous"],
                "variance": metrics["variance"],
                "change_pct": metrics["change_pct"],
                "direction": metrics["direction"],
                "polarity": polarity,
                "presence": "previous_only",
            }
        )

    return aligned


def budget_report_from_profit_loss(
    current_report: dict[str, Any],
    budget_map: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Project Tally Budget allocations onto the Profit & Loss structure."""
    def _project(rows):
        projected = []
        matched = set()
        for row in rows or []:
            if row.get("is_subtotal") or not _strip_prefix(row.get("name")):
                continue
            key = _match_key(row.get("name"))
            b_entry = budget_map.get(key)
            if b_entry:
                matched.add(key)
            projected.append(
                {
                    "name": row.get("name"),
                    "amount": float(b_entry["amount"]) if b_entry else 0.0,
                    "is_group": bool(row.get("is_group")),
                }
            )
        return projected, matched

    left, matched_l = _project(current_report.get("left"))
    right, matched_r = _project(current_report.get("right"))
    total_left = round(sum(float(r["amount"]) for r in left), 2)
    total_right = round(sum(float(r["amount"]) for r in right), 2)
    return {
        "left": left,
        "right": right,
        "total_left": total_left,
        "total_right": total_right,
        "matched_count": len(matched_l | matched_r),
    }


def budget_report_from_balance_sheet(
    current_report: dict[str, Any],
    budget_map: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Project Tally Budget allocations onto the Balance Sheet structure."""
    def _project(lines):
        projected = []
        for line in lines or []:
            key = _match_key(line.get("name"))
            b_entry = budget_map.get(key)
            children = []
            for child in line.get("children") or []:
                c_key = _match_key(child.get("name"))
                c_entry = budget_map.get(c_key)
                children.append(
                    {
                        "name": child.get("name"),
                        "amount": float(c_entry["amount"]) if c_entry else 0.0,
                        "is_group": False,
                    }
                )
            projected.append(
                {
                    "name": line.get("name"),
                    "amount": float(b_entry["amount"]) if b_entry else 0.0,
                    "is_group": True,
                    "children": children,
                }
            )
        return projected

    liabilities = _project(current_report.get("liabilities"))
    assets = _project(current_report.get("assets"))
    total_liabilities = round(sum(float(r["amount"]) for r in liabilities), 2)
    total_assets = round(sum(float(r["amount"]) for r in assets), 2)
    return {
        "liabilities": liabilities,
        "assets": assets,
        "total_liabilities": total_liabilities,
        "total_assets": total_assets,
        "difference": round(total_liabilities - total_assets, 2),
    }


def compare_profit_loss_reports(
    current_report: dict[str, Any],
    comparison_report: dict[str, Any],
    *,
    compare_with: str,
    current_label: str,
    comparison_label: str,
) -> dict[str, Any]:
    """Produce side-by-side comparison payload for Profit & Loss."""
    cur = current_report if isinstance(current_report, dict) else {}
    comp = comparison_report if isinstance(comparison_report, dict) else {}

    left = _align_flat_rows(cur.get("left", []), comp.get("left", []), polarity="expense")
    right = _align_flat_rows(cur.get("right", []), comp.get("right", []), polarity="income")

    cur_total_left = cur.get("total_left")
    if cur_total_left is None:
        cur_total_left = sum(r["current_amount"] for r in left)
    comp_total_left = comp.get("total_left")
    if comp_total_left is None:
        comp_total_left = sum(r["previous_amount"] for r in left)

    cur_total_right = cur.get("total_right")
    if cur_total_right is None:
        cur_total_right = sum(r["current_amount"] for r in right)
    comp_total_right = comp.get("total_right")
    if comp_total_right is None:
        comp_total_right = sum(r["previous_amount"] for r in right)

    return {
        "compare_with": compare_with,
        "compare_label": COMPARE_MODE_LABELS.get(compare_with, compare_with),
        "current_period_label": current_label,
        "previous_period_label": comparison_label,
        "left": left,
        "right": right,
        "totals": {
            "left": {
                **compute_variance(cur_total_left, comp_total_left, missing_as_zero=True),
                "polarity": "expense",
            },
            "right": {
                **compute_variance(cur_total_right, comp_total_right, missing_as_zero=True),
                "polarity": "income",
            },
        },
    }


def _align_bs_side(
    current_lines: list[dict[str, Any]],
    previous_lines: list[dict[str, Any]],
    *,
    polarity: str,
) -> list[dict[str, Any]]:
    """Outer-join Balance Sheet parent lines and their nested child lines."""
    prev_map: dict[str, dict[str, Any]] = {}
    prev_order: list[str] = []
    for line in previous_lines or []:
        key = _match_key(line.get("name"))
        if not key:
            continue
        if key not in prev_map:
            prev_map[key] = line
            prev_order.append(key)

    matched_prev: set[str] = set()
    aligned: list[dict[str, Any]] = []

    def _align_children(cur_children, prev_children):
        p_child_map = {}
        p_child_order = []
        for c in prev_children or []:
            ck = _match_key(c.get("name"))
            if ck and ck not in p_child_map:
                p_child_map[ck] = c
                p_child_order.append(ck)

        matched_c = set()
        out = []
        for c in cur_children or []:
            ck = _match_key(c.get("name"))
            p_c = p_child_map.get(ck) if ck else None
            if p_c and ck:
                matched_c.add(ck)
            m = compute_variance(
                c.get("amount"),
                p_c.get("amount") if p_c else 0.0,
                missing_as_zero=True,
            )
            out.append(
                {
                    "name": c.get("name"),
                    "is_group": False,
                    "current_amount": m["current"],
                    "previous_amount": m["previous"],
                    "variance": m["variance"],
                    "change_pct": m["change_pct"],
                    "direction": m["direction"],
                    "polarity": polarity,
                    "presence": "both" if p_c is not None else "current_only",
                }
            )
        for ck in p_child_order:
            if ck in matched_c:
                continue
            p_c = p_child_map[ck]
            m = compute_variance(0.0, p_c.get("amount"), missing_as_zero=True)
            out.append(
                {
                    "name": p_c.get("name"),
                    "is_group": False,
                    "current_amount": m["current"],
                    "previous_amount": m["previous"],
                    "variance": m["variance"],
                    "change_pct": m["change_pct"],
                    "direction": m["direction"],
                    "polarity": polarity,
                    "presence": "previous_only",
                }
            )
        return out

    for line in current_lines or []:
        key = _match_key(line.get("name"))
        prev_line = prev_map.get(key) if key else None
        if prev_line and key:
            matched_prev.add(key)

        metrics = compute_variance(
            line.get("amount"),
            prev_line.get("amount") if prev_line else 0.0,
            missing_as_zero=True,
        )
        aligned.append(
            {
                "name": line.get("name"),
                "is_group": True,
                "current_amount": metrics["current"],
                "previous_amount": metrics["previous"],
                "variance": metrics["variance"],
                "change_pct": metrics["change_pct"],
                "direction": metrics["direction"],
                "polarity": polarity,
                "presence": "both" if prev_line is not None else "current_only",
                "children": _align_children(
                    line.get("children"),
                    prev_line.get("children") if prev_line else [],
                ),
            }
        )

    for key in prev_order:
        if key in matched_prev:
            continue
        prev_line = prev_map[key]
        metrics = compute_variance(0.0, prev_line.get("amount"), missing_as_zero=True)
        aligned.append(
            {
                "name": prev_line.get("name"),
                "is_group": True,
                "current_amount": metrics["current"],
                "previous_amount": metrics["previous"],
                "variance": metrics["variance"],
                "change_pct": metrics["change_pct"],
                "direction": metrics["direction"],
                "polarity": polarity,
                "presence": "previous_only",
                "children": _align_children([], prev_line.get("children")),
            }
        )

    return aligned


def compare_balance_sheet_reports(
    current_report: dict[str, Any],
    comparison_report: dict[str, Any],
    *,
    compare_with: str,
    current_label: str,
    comparison_label: str,
) -> dict[str, Any]:
    """Produce side-by-side comparison payload for Balance Sheet."""
    cur = current_report if isinstance(current_report, dict) else {}
    comp = comparison_report if isinstance(comparison_report, dict) else {}

    liabilities = _align_bs_side(
        cur.get("liabilities", []), comp.get("liabilities", []), polarity="liability"
    )
    assets = _align_bs_side(
        cur.get("assets", []), comp.get("assets", []), polarity="asset"
    )

    cur_liab = cur.get("total_liabilities")
    if cur_liab is None:
        cur_liab = sum(r["current_amount"] for r in liabilities)
    comp_liab = comp.get("total_liabilities")
    if comp_liab is None:
        comp_liab = sum(r["previous_amount"] for r in liabilities)

    cur_assets = cur.get("total_assets")
    if cur_assets is None:
        cur_assets = sum(r["current_amount"] for r in assets)
    comp_assets = comp.get("total_assets")
    if comp_assets is None:
        comp_assets = sum(r["previous_amount"] for r in assets)

    return {
        "compare_with": compare_with,
        "compare_label": COMPARE_MODE_LABELS.get(compare_with, compare_with),
        "current_period_label": current_label,
        "previous_period_label": comparison_label,
        "liabilities": liabilities,
        "assets": assets,
        "totals": {
            "liabilities": {
                **compute_variance(cur_liab, comp_liab, missing_as_zero=True),
                "polarity": "liability",
            },
            "assets": {
                **compute_variance(cur_assets, comp_assets, missing_as_zero=True),
                "polarity": "asset",
            },
        },
    }


def _series_point_value(point: dict[str, Any] | None, field: str) -> float | None:
    if not point:
        return None
    if point.get("status") == "no_entries":
        return 0.0
    if point.get("status") == "available":
        val = point.get(field)
        return float(val) if val is not None else 0.0
    return None


def compare_sales_purchases_series(
    current_series: list[dict[str, Any]],
    comparison_series: list[dict[str, Any]],
    *,
    compare_with: str,
    current_label: str,
    comparison_label: str,
    current_totals: dict[str, float | None] | None = None,
    comparison_totals: dict[str, float | None] | None = None,
    budget_map: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Build side-by-side comparison rows and overall totals for Sales vs Purchases.

    - For ``previous_period`` and ``last_fy``, aligns month slots chronologically.
    - For ``last_month``, compares the current focus month (last month in current
      series) alongside the comparison month AND reports full period summary metrics.
    - For ``budget``, maps Tally Sales Accounts / Purchase Accounts budgets.
    """
    cur_list = list(current_series or [])
    comp_list = list(comparison_series or [])

    if compare_with == COMPARE_BUDGET and budget_map is not None:
        sales_budget = (
            budget_map.get("sales accounts", {}).get("amount")
            or budget_map.get("sales", {}).get("amount")
            or 0.0
        )
        purchase_budget = (
            budget_map.get("purchase accounts", {}).get("amount")
            or budget_map.get("purchases", {}).get("amount")
            or 0.0
        )
        cur_sales_sum = (current_totals or {}).get("sales")
        cur_purch_sum = (current_totals or {}).get("purchases")
        if cur_sales_sum is None:
            cur_sales_vals = [_series_point_value(p, "income") for p in cur_list]
            avail = [v for v in cur_sales_vals if v is not None]
            cur_sales_sum = round(sum(avail), 2) if avail else 0.0
        if cur_purch_sum is None:
            cur_purch_vals = [_series_point_value(p, "expense") for p in cur_list]
            avail = [v for v in cur_purch_vals if v is not None]
            cur_purch_sum = round(sum(avail), 2) if avail else 0.0

        summary_rows = [
            {
                "key": "sales",
                "particulars": "Sales Accounts",
                "polarity": "income",
                **compute_variance(cur_sales_sum, sales_budget, missing_as_zero=True),
            },
            {
                "key": "purchases",
                "particulars": "Purchase Accounts",
                "polarity": "expense",
                **compute_variance(cur_purch_sum, purchase_budget, missing_as_zero=True),
            },
        ]
        return {
            "compare_with": compare_with,
            "compare_label": COMPARE_MODE_LABELS[compare_with],
            "current_period_label": current_label,
            "previous_period_label": comparison_label,
            "summary_rows": summary_rows,
            "monthly_rows": [],
        }

    # Summary-level totals (authoritative when Tally P&L totals are passed)
    def _sum_series(items, field):
        vals = [_series_point_value(p, field) for p in items]
        avail = [v for v in vals if v is not None]
        return round(sum(avail), 2) if avail else None

    cur_sales_total = (
        current_totals.get("sales")
        if current_totals and current_totals.get("sales") is not None
        else _sum_series(cur_list, "income")
    )
    comp_sales_total = (
        comparison_totals.get("sales")
        if comparison_totals and comparison_totals.get("sales") is not None
        else _sum_series(comp_list, "income")
    )
    cur_purch_total = (
        current_totals.get("purchases")
        if current_totals and current_totals.get("purchases") is not None
        else _sum_series(cur_list, "expense")
    )
    comp_purch_total = (
        comparison_totals.get("purchases")
        if comparison_totals and comparison_totals.get("purchases") is not None
        else _sum_series(comp_list, "expense")
    )

    summary_rows = [
        {
            "key": "sales",
            "particulars": "Sales Accounts",
            "polarity": "income",
            **compute_variance(
                cur_sales_total,
                comp_sales_total,
                missing_as_zero=(cur_sales_total is not None and comp_sales_total is not None),
            ),
        },
        {
            "key": "purchases",
            "particulars": "Purchase Accounts",
            "polarity": "expense",
            **compute_variance(
                cur_purch_total,
                comp_purch_total,
                missing_as_zero=(cur_purch_total is not None and comp_purch_total is not None),
            ),
        },
    ]

    monthly_rows: list[dict[str, Any]] = []
    if compare_with == COMPARE_LAST_MONTH:
        pairs = (
            [(cur_list[-1] if cur_list else None, comp_list[0] if comp_list else None)]
            if (cur_list or comp_list)
            else []
        )
    else:
        length = max(len(cur_list), len(comp_list))
        pairs = [
            (
                cur_list[i] if i < len(cur_list) else None,
                comp_list[i] if i < len(comp_list) else None,
            )
            for i in range(length)
        ]

    for cur_pt, comp_pt in pairs:
        cur_sales = _series_point_value(cur_pt, "income")
        comp_sales = _series_point_value(comp_pt, "income")
        cur_purch = _series_point_value(cur_pt, "expense")
        comp_purch = _series_point_value(comp_pt, "expense")

        label_parts = []
        if cur_pt and cur_pt.get("month"):
            label_parts.append(cur_pt["month"])
        if comp_pt and comp_pt.get("month"):
            if not label_parts:
                label_parts.append(f"— vs {comp_pt['month']}")
            else:
                label_parts.append(f"vs {comp_pt['month']}")

        monthly_rows.append(
            {
                "label": " ".join(label_parts) or "Period",
                "current_month": cur_pt.get("month") if cur_pt else None,
                "previous_month": comp_pt.get("month") if comp_pt else None,
                "current_status": cur_pt.get("status") if cur_pt else "missing",
                "previous_status": comp_pt.get("status") if comp_pt else "missing",
                "sales": compute_variance(
                    cur_sales,
                    comp_sales,
                    missing_as_zero=False,
                ),
                "purchases": compute_variance(
                    cur_purch,
                    comp_purch,
                    missing_as_zero=False,
                ),
            }
        )

    return {
        "compare_with": compare_with,
        "compare_label": COMPARE_MODE_LABELS.get(compare_with, compare_with),
        "current_period_label": current_label,
        "previous_period_label": comparison_label,
        "summary_rows": summary_rows,
        "monthly_rows": monthly_rows,
    }
