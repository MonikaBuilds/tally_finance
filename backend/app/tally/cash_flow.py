"""
Cash Flow report, derived from the vouchers Tally already gives the app.

Tally's Cash Flow screen answers three questions in turn:
  1. Cash Flow          - inflow / outflow / net, month by month
  2. Cash Flow Summary  - which groups made up that month's inflow / outflow
  3. Group Cash Flow    - which ledgers make up one group's figure
  4. Ledger             - that ledger's vouchers (the existing Ledger page)

Instead of guessing a new Tally XML report ID, the movement is computed
from the Day Book vouchers for the period: every voucher that touches a
cash or bank ledger moves cash. The non-cash side of that voucher is the
"particular", and its Tally parent group is the Cash Flow Summary group.
This keeps every figure tied to the same vouchers the rest of the app
already shows.
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date

CASH_BANK_GROUPS = frozenset({
    "bank accounts",
    "bank od a/c",
    "bank occ a/c",
    "cash-in-hand",
})

UNCLASSIFIED = "Unclassified"

# Tally's primary groups. Cash Flow Summary reports at this level, so a
# ledger under "Sundry Creditors" rolls up to "Current Liabilities".
PRIMARY_GROUPS = frozenset({
    "branch/divisions",
    "capital account",
    "current assets",
    "current liabilities",
    "direct expenses",
    "direct incomes",
    "fixed assets",
    "indirect expenses",
    "indirect incomes",
    "investments",
    "loans (liability)",
    "misc. expenses (asset)",
    "profit & loss a/c",
    "purchase accounts",
    "sales accounts",
    "suspense a/c",
})


def _norm(value) -> str:
    return " ".join(str(value or "").split()).strip().casefold()


def _group_chain(group, group_parents: dict[str, str] | None) -> list[str]:
    """Return [group, ..., primary_group] from immediate parent up to primary."""
    current = str(group or "").strip()
    if not current:
        return [UNCLASSIFIED]
    if not group_parents:
        return [current]

    chain = []
    seen = set()

    while True:
        key = _norm(current)
        if key in seen:
            break
        seen.add(key)
        chain.append(current)
        if key in PRIMARY_GROUPS:
            break
        parent = group_parents.get(key)
        if not parent or _norm(parent) == key:
            break
        current = parent

    return chain or [UNCLASSIFIED]


def _rollup_group(group, group_parents: dict[str, str] | None) -> str:
    """Walk a group up to Tally's primary group (e.g. Sundry Creditors ->
    Current Liabilities), which is the level Cash Flow Summary shows."""
    return _group_chain(group, group_parents)[-1]


def is_cash_bank_ledger(
    ledger_name,
    parent_group,
    group_parents: dict[str, str] | None = None,
) -> bool:
    """
    True when a ledger sits under Tally's Bank or Cash group.

    When `group_parents` is provided, the parent chain is walked up to
    Tally's primary groups so custom sub-groups under Bank/Cash match
    accurately and non-cash groups whose name happens to contain "bank"
    (e.g. "Bank Loans" under Loans (Liability)) are not misclassified.
    """
    parent = _norm(parent_group)
    if parent in CASH_BANK_GROUPS:
        return True

    if group_parents and parent:
        current = parent_group
        seen = set()
        while current:
            key = _norm(current)
            if key in CASH_BANK_GROUPS:
                return True
            if key in seen or key in PRIMARY_GROUPS:
                break
            seen.add(key)
            current = group_parents.get(key)
        if _norm(current) in PRIMARY_GROUPS:
            return False

    if "bank" in parent or "cash" in parent:
        return True

    if not parent:
        name = _norm(ledger_name)
        return "bank" in name or "cash" in name

    return False


def month_windows(from_date: date, to_date: date) -> list[dict]:
    """Every calendar month in the period, clipped to the period edges."""
    if from_date > to_date:
        return []

    windows = []
    year, month = from_date.year, from_date.month

    while (year, month) <= (to_date.year, to_date.month):
        first = date(year, month, 1)
        last = date(year, month, calendar.monthrange(year, month)[1])
        start = max(first, from_date)
        end = min(last, to_date)
        month_name = calendar.month_name[month]
        windows.append(
            {
                "month": month_name,
                "label": f"{month_name} {year}",
                "month_key": f"{year:04d}-{month:02d}",
                "year": year,
                "from_date": start.isoformat(),
                "to_date": end.isoformat(),
            }
        )

        month += 1
        if month > 12:
            month = 1
            year += 1

    return windows


def _split_amount(amount: float, weights: list[float]) -> list[float]:
    """Split `amount` in proportion to `weights`, with no rounding loss."""
    total = sum(weights)
    if total <= 0:
        return [amount] + [0.0] * (len(weights) - 1)

    shares = []
    used = 0.0

    for index, weight in enumerate(weights):
        if index == len(weights) - 1:
            share = round(amount - used, 2)
        else:
            share = round(amount * (weight / total), 2)
            used += share
        shares.append(share)

    return shares


def _line_amount(line: dict, field: str) -> float:
    try:
        return float(line.get(field) or 0)
    except (TypeError, ValueError):
        return 0.0


def build_cash_flow(
    vouchers: list[dict],
    ledger_parents: dict[str, str],
    from_date: date,
    to_date: date,
    group_parents: dict[str, str] | None = None,
) -> dict:
    """
    Build the three cash-flow views from Day Book vouchers.

    `ledger_parents` maps a casefolded ledger name to its Tally parent group;
    `group_parents` maps a casefolded group name to its own parent, used to
    roll sub-groups up to the primary group Tally's summary displays.
    """
    windows = month_windows(from_date, to_date)
    monthly = {
        window["month_key"]: {"inflow": 0.0, "outflow": 0.0}
        for window in windows
    }

    group_amounts: dict[tuple[str, str], float] = defaultdict(float)
    group_ledgers: dict[tuple[str, str], dict[str, dict]] = defaultdict(dict)
    ledger_vouchers: dict[str, list[dict]] = defaultdict(list)
    # One row per ledger per side, carrying its immediate Tally group so the
    # Group Cash Flow screen can show sub-groups (Sundry Creditors) before
    # the ledgers themselves, exactly as Tally does.
    allocations: dict[tuple[str, str], dict] = {}

    def immediate_parent(name: str) -> str:
        return ledger_parents.get(_norm(name)) or UNCLASSIFIED

    def parent_of(name: str) -> str:
        return _rollup_group(immediate_parent(name), group_parents)

    def add_detail(
        side: str,
        group: str,
        ledger: str,
        amount: float,
        parent: str,
    ) -> None:
        bucket = group_ledgers[(side, group)].setdefault(
            ledger,
            {"ledger": ledger, "amount": 0.0, "count": 0},
        )
        bucket["amount"] = round(bucket["amount"] + amount, 2)
        bucket["count"] += 1

        key = (side, _norm(ledger))
        allocation = allocations.setdefault(
            key,
            {
                "side": side,
                "ledger": ledger,
                "parent": parent,
                "group": group,
                "amount": 0.0,
                "count": 0,
            },
        )
        allocation["amount"] = round(allocation["amount"] + amount, 2)
        allocation["count"] += 1

    for voucher in vouchers or []:
        if (
            voucher.get("is_cancelled")
            or voucher.get("is_optional")
            or voucher.get("is_postdated")
        ):
            continue

        try:
            voucher_date = date.fromisoformat(str(voucher.get("date") or ""))
        except ValueError:
            continue

        if voucher_date < from_date or voucher_date > to_date:
            continue

        month_key = f"{voucher_date.year:04d}-{voucher_date.month:02d}"
        if month_key not in monthly:
            continue

        lines = [
            line
            for line in (voucher.get("lines") or [])
            if line.get("kind") == "ledger" and line.get("name")
        ]

        cash_lines = [
            line
            for line in lines
            if is_cash_bank_ledger(
                line.get("name"),
                ledger_parents.get(_norm(line.get("name"))),
                group_parents=group_parents,
            )
        ]

        if not cash_lines:
            continue

        cash_debit = round(sum(_line_amount(line, "debit") for line in cash_lines), 2)
        cash_credit = round(sum(_line_amount(line, "credit") for line in cash_lines), 2)
        net = round(cash_debit - cash_credit, 2)

        # A transfer between two cash/bank ledgers nets to zero and is not a
        # cash inflow or outflow, exactly as Tally treats contra entries.
        if abs(net) < 0.005:
            continue

        side = "inflow" if net > 0 else "outflow"
        amount = abs(net)

        cash_ids = {id(line) for line in cash_lines}

        if side == "inflow":
            contra = [
                line
                for line in lines
                if id(line) not in cash_ids and _line_amount(line, "credit") > 0
            ]
            weights = [_line_amount(line, "credit") for line in contra]
        else:
            contra = [
                line
                for line in lines
                if id(line) not in cash_ids and _line_amount(line, "debit") > 0
            ]
            weights = [_line_amount(line, "debit") for line in contra]

        cash_particulars = ", ".join(
            dict.fromkeys(str(c.get("name") or "") for c in cash_lines if c.get("name"))
        )

        if not contra:
            group = UNCLASSIFIED
            group_amounts[(side, group)] = round(
                group_amounts[(side, group)] + amount, 2
            )
            add_detail(side, group, UNCLASSIFIED, amount, UNCLASSIFIED)
        else:
            shares = _split_amount(amount, weights)
            for line, share in zip(contra, shares):
                if abs(share) < 0.005:
                    continue
                ledger = str(line.get("name") or UNCLASSIFIED)
                parent = immediate_parent(ledger)
                group = _rollup_group(parent, group_parents)
                group_amounts[(side, group)] = round(
                    group_amounts[(side, group)] + share, 2
                )
                add_detail(side, group, ledger, share, parent)
                ledger_vouchers[f"{side}::{_norm(ledger)}"].append(
                    {
                        "date": voucher_date.isoformat(),
                        "particulars": cash_particulars or ledger,
                        "voucher_type": str(voucher.get("voucher_type") or ""),
                        "voucher_number": str(voucher.get("voucher_number") or ""),
                        "debit": round(share, 2) if side == "outflow" else 0.0,
                        "credit": round(share, 2) if side == "inflow" else 0.0,
                        "narration": str(voucher.get("narration") or ""),
                    }
                )

        monthly[month_key][side] = round(
            monthly[month_key][side] + amount, 2
        )

    months = []
    for window in windows:
        values = monthly[window["month_key"]]
        inflow = round(values["inflow"], 2)
        outflow = round(values["outflow"], 2)
        months.append(
            {
                **window,
                "inflow": inflow,
                "outflow": outflow,
                "net": round(inflow - outflow, 2),
            }
        )

    total_inflow = round(sum(row["inflow"] for row in months), 2)
    total_outflow = round(sum(row["outflow"] for row in months), 2)

    def group_rows(side: str) -> list[dict]:
        return sorted(
            (
                {"group": group, "amount": round(amount, 2)}
                for (row_side, group), amount in group_amounts.items()
                if row_side == side and abs(amount) >= 0.005
            ),
            key=lambda row: row["amount"],
            reverse=True,
        )

    details = {}
    for (side, group), ledgers in group_ledgers.items():
        details[f"{side}::{group}"] = sorted(
            ledgers.values(),
            key=lambda row: row["amount"],
            reverse=True,
        )

    group_children_map: dict[tuple[str, str], dict[tuple[str, str], dict]] = defaultdict(dict)
    for alloc in allocations.values():
        side = alloc["side"]
        ledger = alloc["ledger"]
        parent = alloc["parent"]
        amount = alloc["amount"]
        count = alloc["count"]
        chain = _group_chain(parent, group_parents)

        direct_bucket = group_children_map[(side, chain[0])].setdefault(
            ("ledger", ledger),
            {
                "kind": "ledger",
                "name": ledger,
                "ledger": ledger,
                "amount": 0.0,
                "count": 0,
            },
        )
        direct_bucket["amount"] = round(direct_bucket["amount"] + amount, 2)
        direct_bucket["count"] += count

        for idx in range(1, len(chain)):
            ancestor = chain[idx]
            child_group = chain[idx - 1]
            sub_bucket = group_children_map[(side, ancestor)].setdefault(
                ("group", child_group),
                {
                    "kind": "group",
                    "name": child_group,
                    "group": child_group,
                    "amount": 0.0,
                    "count": 0,
                },
            )
            sub_bucket["amount"] = round(sub_bucket["amount"] + amount, 2)
            sub_bucket["count"] += count

    group_children = {}
    for (side, group), entries in group_children_map.items():
        group_children[f"{side}::{group}"] = sorted(
            entries.values(),
            key=lambda row: (0 if row["kind"] == "group" else 1, -row["amount"]),
        )

    for rows in ledger_vouchers.values():
        rows.sort(key=lambda row: row["date"])

    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "months": months,
        "totals": {
            "inflow": total_inflow,
            "outflow": total_outflow,
            "net": round(total_inflow - total_outflow, 2),
        },
        "inflow_groups": group_rows("inflow"),
        "outflow_groups": group_rows("outflow"),
        "group_ledgers": details,
        "group_children": group_children,
        "ledger_vouchers": dict(ledger_vouchers),
    }


def parse_native_period_series(
    xml_text: str,
    from_date: date,
    to_date: date,
) -> list[tuple[dict, float, float, float, bool]]:
    """
    Parse Tally <DSPPERIOD> + <DSPACCINFO> monthly series from native reports
    (Cash Flow, Funds Flow) and align each row to `month_windows(from_date, to_date)`.
    Returns [(window_dict, dr_raw, cr_raw, cl_raw, has_cl), ...].
    """
    from app.tally.parsers.common import _first_text, parse_xml, to_float

    windows = month_windows(from_date, to_date)
    if not windows or not xml_text:
        return []

    root = parse_xml(xml_text)
    children = list(root)
    raw_pairs: list[tuple[str, float, float, float, bool]] = []
    idx = 0
    while idx < len(children):
        elem = children[idx]
        if elem.tag == "DSPPERIOD":
            period_label = (elem.text or "").strip()
            acc = children[idx + 1] if idx + 1 < len(children) and children[idx + 1].tag == "DSPACCINFO" else None
            if period_label and acc is not None:
                dr_txt = _first_text(acc, "DSPDRAMT/DSPDRAMTA", "DSPDRAMTA")
                cr_txt = _first_text(acc, "DSPCRAMT/DSPCRAMTA", "DSPCRAMTA")
                cl_txt = _first_text(acc, "DSPCLAMT/DSPCLAMTA", "DSPCLAMTA")
                raw_pairs.append((
                    period_label,
                    to_float(dr_txt),
                    to_float(cr_txt),
                    to_float(cl_txt),
                    bool((cl_txt or "").strip()),
                ))
                idx += 2
                continue
        idx += 1

    if not raw_pairs:
        return []

    # Map Tally's monthly periods (e.g. "April", "May") onto exact windows.
    by_month_full = {}
    by_month_short = {}
    for label, dr_raw, cr_raw, cl_raw, has_cl in raw_pairs:
        key = label.strip().casefold()
        by_month_full.setdefault(key, (dr_raw, cr_raw, cl_raw, has_cl))
        short = key[:3]
        if len(short) == 3:
            by_month_short.setdefault(short, (dr_raw, cr_raw, cl_raw, has_cl))

    aligned: list[tuple[dict, float, float, float, bool]] = []
    for pos, window in enumerate(windows):
        full_key = window["month"].casefold()
        short_key = full_key[:3]
        matched = (
            by_month_full.get(full_key)
            or by_month_full.get(window["label"].casefold())
            or (raw_pairs[pos][1:] if pos < len(raw_pairs) and len(raw_pairs) == len(windows) else None)
            or by_month_short.get(short_key)
        )
        if matched is None:
            aligned.append((window, 0.0, 0.0, 0.0, False))
        else:
            aligned.append((window, *matched))

    return aligned


def parse_native_cash_flow(
    xml_text: str,
    from_date: date,
    to_date: date,
) -> list[dict]:
    """
    Parse Tally's native <ID>Cash Flow</ID> XML monthly Inflow / Outflow / Nett Flow.
    Verified Tally convention: Inflow = -DSPDRAMTA, Outflow = DSPCRAMTA, Net = -DSPCLAMTA.
    """
    series = parse_native_period_series(xml_text, from_date, to_date)
    if not series:
        return []

    months = []
    for window, dr_raw, cr_raw, cl_raw, has_cl in series:
        inflow = round(-dr_raw + 0.0, 2)
        outflow = round(cr_raw + 0.0, 2)
        net = round(-cl_raw + 0.0, 2) if has_cl else round(inflow - outflow, 2)
        months.append({
            **window,
            "inflow": inflow,
            "outflow": outflow,
            "net": net,
        })
    return months


def _parse_iso_date(value) -> date | None:
    if isinstance(value, date):
        return value
    if not value:
        return None
    try:
        return date.fromisoformat(str(value).strip()[:10])
    except ValueError:
        return None


def _indian_fy_bounds(anchor: date) -> tuple[date, date]:
    start_year = anchor.year if anchor.month >= 4 else anchor.year - 1
    return date(start_year, 4, 1), date(start_year + 1, 3, 31)


async def fetch_cash_flow_report(
    company_name: str | None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict:
    """Read Tally's native Cash Flow report, plus Day Book for group/ledger drill-down."""
    from app.tally.client import TallyClient
    from app.tally.service import (
        fetch_day_book,
        fetch_group_list,
        fetch_ledger_list,
        fetch_profit_loss,
    )
    from app.tally.xml_builders.financial import build_native_data_report_request

    if from_date is None or to_date is None:
        try:
            pl = await fetch_profit_loss(company_name=company_name)
            pl_from = _parse_iso_date(pl.get("tally_from_date") or pl.get("from_date"))
            pl_to = _parse_iso_date(pl.get("tally_to_date") or pl.get("to_date"))
            from_date = from_date or pl_from
            to_date = to_date or pl_to
        except Exception:
            pass

    ledgers = await fetch_ledger_list(company_name=company_name)
    ledger_parents = {
        _norm(ledger.get("name")): str(ledger.get("parent") or "").strip()
        for ledger in (ledgers or [])
        if ledger.get("name")
    }

    groups = await fetch_group_list(company_name=company_name)
    group_parents = {
        _norm(group.get("name")): str(group.get("parent") or "").strip()
        for group in (groups or [])
        if group.get("name")
    }

    day_book = await fetch_day_book(
        company_name=company_name,
        from_date=from_date,
        to_date=to_date,
    )
    rows = day_book.get("rows", [])

    if from_date is None or to_date is None:
        voucher_dates = [
            parsed
            for row in rows
            if (parsed := _parse_iso_date(row.get("date"))) is not None
        ]
        if voucher_dates:
            fy_start, _ = _indian_fy_bounds(min(voucher_dates))
            _, fy_end = _indian_fy_bounds(max(voucher_dates))
            from_date = from_date or fy_start
            to_date = to_date or fy_end
        else:
            fy_start, fy_end = _indian_fy_bounds(date.today())
            from_date = from_date or fy_start
            to_date = to_date or fy_end

    report = build_cash_flow(
        rows,
        ledger_parents,
        from_date,
        to_date,
        group_parents=group_parents,
    )

    try:
        native_xml = await TallyClient().send_xml(
            build_native_data_report_request(
                "Cash Flow",
                company_name=company_name,
                from_date=from_date,
                to_date=to_date,
            )
        )
        native_months = parse_native_cash_flow(native_xml, from_date, to_date)
        if native_months:
            report["months"] = native_months
            total_inflow = round(sum(m["inflow"] for m in native_months), 2)
            total_outflow = round(sum(m["outflow"] for m in native_months), 2)
            report["totals"] = {
                "inflow": total_inflow,
                "outflow": total_outflow,
                "net": round(sum(m["net"] for m in native_months), 2),
            }
            report["source"] = "tally_native"
    except Exception:
        pass

    return report
