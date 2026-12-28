"""
Funds Flow report, built from live Tally data.

Tally's Funds Flow screen answers these questions in turn:
  1. Funds Flow          - Opening / Closing Working Capital and the Funds
                           Flow (the change) for every month
  2. Funds Flow Summary  - the Sources and Applications of that month
  3. Group Funds Flow    - the sub-groups / ledgers behind one source or
                           application (e.g. Loans (Liability))
  4. Ledger Vouchers     - that ledger's vouchers (then Voucher Alteration)
  5. Nett Profit / Loss  - opens the Profit & Loss for the same period

Definitions (Tally's):
  Working Capital = Current Assets - Current Liabilities
  Funds Flow      = Closing Working Capital - Opening Working Capital
                  = Sources - Applications

Nothing is hardcoded about the company. Every figure is read from Tally:
  * Working capital comes from Tally's own Balance Sheet (so closing stock
    and every other native valuation is included exactly as Tally has it).
  * Nett Profit / Nett Loss comes from Tally's own Profit & Loss for the
    period.
  * The movement of every other (non-working-capital) group comes from the
    period's vouchers, the same Day Book data the Cash Flow report and the
    ledger screens already use, so a ledger's figure always ties to the
    vouchers listed behind it.
"""

from __future__ import annotations

import bisect
import logging
from collections import defaultdict
from datetime import date, timedelta

from app.tally.cash_flow import (
    UNCLASSIFIED,
    _group_chain,
    _indian_fy_bounds,
    _norm,
    _parse_iso_date,
    month_windows,
)

logger = logging.getLogger(__name__)

# Tally's primary groups that make up Working Capital.
WORKING_CAPITAL_GROUPS = frozenset({"current assets", "current liabilities"})

# Tally's primary groups whose result is already inside Nett Profit / Loss.
PROFIT_LOSS_GROUPS = frozenset({
    "direct expenses",
    "direct incomes",
    "indirect expenses",
    "indirect incomes",
    "purchase accounts",
    "sales accounts",
})

NETT_PROFIT = "Nett Profit"
NETT_LOSS = "Nett Loss"

# Tally's own wording when a voucher has several particulars.
AS_PER_DETAILS = "(as per details)"

# A difference smaller than this is rounding, not a real mismatch.
RECONCILE_TOLERANCE = 0.5


# ============================================================
# PURE BUILDERS (no Tally access - unit tested)
# ============================================================

def voucher_dates(vouchers: list[dict]) -> list[date]:
    """Every distinct voucher date, oldest first."""
    found = {
        parsed
        for voucher in vouchers or []
        if (parsed := _parse_iso_date(voucher.get("date"))) is not None
    }
    return sorted(found)


def snap_to_voucher_date(target: date, dates: list[date]) -> date:
    """
    The latest voucher date on or before `target` (or `target` itself when
    there is none).

    A balance only changes on a day that has a voucher, so Tally's figures
    as on `target` equal its figures as on this date. Voucher dates are
    always dates Tally accepts, which matters because Tally silently
    answers with a different period when it cannot use a requested date
    (TallyPrime Educational mode, for example, only accepts the 1st, 2nd
    and 31st).
    """
    index = bisect.bisect_right(dates, target)
    return dates[index - 1] if index else target


def snap_period_to_vouchers(
    from_date: date,
    to_date: date,
    dates: list[date],
) -> tuple[date, date] | None:
    """
    The first and last voucher dates inside a period, or None when the
    period has no vouchers. A Profit & Loss over these two dates has the
    same figures as one over the whole period.
    """
    start = bisect.bisect_left(dates, from_date)
    end = bisect.bisect_right(dates, to_date)
    if start >= end:
        return None
    return dates[start], dates[end - 1]


def _amount(line: dict, field: str) -> float:
    try:
        return float(line.get(field) or 0)
    except (TypeError, ValueError):
        return 0.0


def _rollup(group, group_parents):
    return _group_chain(group, group_parents)[-1]


def working_capital_from_balance_sheet(report: dict) -> dict:
    """
    Working capital from Tally's Balance Sheet lines.

    The parsed Balance Sheet carries positive magnitudes and the side a
    line sits on tells its nature: Assets side = debit balance, Liabilities
    side = credit balance. A group Tally moved to the opposite side (e.g.
    Current Assets with a credit balance) therefore still counts correctly.
    """
    debit_balance = 0.0
    found = {"current assets": None, "current liabilities": None}

    for side_key, sign in (("assets", 1.0), ("liabilities", -1.0)):
        for row in report.get(side_key) or []:
            key = _norm(row.get("name"))
            if key not in WORKING_CAPITAL_GROUPS:
                continue
            try:
                value = float(row.get("amount") or 0)
            except (TypeError, ValueError):
                value = 0.0
            debit_balance += sign * value
            found[key] = (found[key] or 0.0) + sign * value

    return {
        "working_capital": round(debit_balance, 2),
        "current_assets": round(found["current assets"] or 0.0, 2),
        # Shown as a positive liability figure when it is a credit balance.
        "current_liabilities": round(-(found["current liabilities"] or 0.0), 2),
    }


def net_result_from_profit_loss(report: dict) -> float:
    """Signed net result of Tally's P&L for the period (loss is negative)."""
    summary = (report or {}).get("summary") or {}
    if summary.get("net_result") is not None:
        return round(float(summary["net_result"]), 2)

    for row in (report.get("left") or []) + (report.get("right") or []):
        name = _norm(row.get("name"))
        if name in ("net profit", "nett profit"):
            return round(abs(float(row.get("amount") or 0)), 2)
        if name in ("net loss", "nett loss"):
            return round(-abs(float(row.get("amount") or 0)), 2)

    return 0.0


def _direction(total: float, group_balance: dict | None) -> float:
    """+1 for a group that grows on the credit side (a source), -1 for one
    that grows on the debit side. A group that did not move takes the side
    of its closing balance (Tally: Dr = negative)."""
    if total < -0.005:
        return -1.0
    if total > 0.005:
        return 1.0
    closing = (group_balance or {}).get("closing")
    return -1.0 if closing is not None and closing < -0.005 else 1.0


def _shown(balance: dict | None, field: str, direction: float):
    """A balance as Funds Flow shows it: positive when it lies on the
    group's own side. None when Tally gave no figure."""
    if not balance or balance.get(field) is None:
        return None
    return round(balance[field] * direction + 0.0, 2)


def build_funds_flow_detail(
    vouchers: list[dict],
    ledger_parents: dict[str, str],
    group_parents: dict[str, str] | None,
    from_date: date,
    to_date: date,
    net_result: float = 0.0,
    balances: dict | None = None,
) -> dict:
    """
    Sources, Applications and their drill-downs for one period.

    A group's movement is the credit minus the debit of every voucher line
    posted to its ledgers inside the period. A credit movement (liability
    up / asset down) is a Source; a debit movement is an Application.

    `balances` carries Tally's own opening and closing balance of every
    ledger and group, as {"ledger": {key: {"name", "opening", "closing"}},
    "group": {...}} with Tally's sign (Dr negative). It adds the Opening /
    Closing Balance columns, and lists ledgers that hold a balance in a
    group even if they had no voucher in the period.
    """
    balances = balances or {}
    ledger_bal = balances.get("ledger") or {}
    group_bal = balances.get("group") or {}

    group_totals: dict[str, float] = defaultdict(float)
    group_names: dict[str, str] = {}
    children: dict[str, dict[tuple[str, str], dict]] = defaultdict(dict)
    ledger_vouchers: dict[str, list[dict]] = defaultdict(list)
    ledger_movement: dict[str, dict] = {}

    def immediate_parent(name: str) -> str:
        return ledger_parents.get(_norm(name)) or UNCLASSIFIED

    for voucher in vouchers or []:
        if (
            voucher.get("is_cancelled")
            or voucher.get("is_optional")
            or voucher.get("is_postdated")
        ):
            continue

        voucher_date = _parse_iso_date(voucher.get("date"))
        if voucher_date is None or voucher_date < from_date or voucher_date > to_date:
            continue

        lines = [
            line
            for line in (voucher.get("lines") or [])
            if line.get("kind") == "ledger" and line.get("name")
        ]

        # One entry per ledger per voucher (a ledger can appear twice).
        per_ledger: dict[str, dict] = {}
        for line in lines:
            name = str(line.get("name"))
            entry = per_ledger.setdefault(
                _norm(name), {"name": name, "debit": 0.0, "credit": 0.0}
            )
            entry["debit"] += _amount(line, "debit")
            entry["credit"] += _amount(line, "credit")

        for key, entry in per_ledger.items():
            parent = immediate_parent(entry["name"])
            chain = _group_chain(parent, group_parents)
            primary_key = _norm(chain[-1])

            if primary_key in WORKING_CAPITAL_GROUPS or primary_key in PROFIT_LOSS_GROUPS:
                continue

            debit = round(entry["debit"], 2)
            credit = round(entry["credit"], 2)

            others = [
                other["name"]
                for other_key, other in per_ledger.items()
                if other_key != key
            ]
            if len(others) == 1:
                particulars = others[0]
            elif others:
                particulars = AS_PER_DETAILS
            else:
                particulars = entry["name"]

            ledger_vouchers[key].append(
                {
                    "date": voucher_date.isoformat(),
                    "particulars": particulars,
                    "voucher_type": str(voucher.get("voucher_type") or ""),
                    "voucher_number": str(voucher.get("voucher_number") or ""),
                    "debit": debit,
                    "credit": credit,
                    "narration": str(voucher.get("narration") or ""),
                }
            )

            info = ledger_movement.setdefault(
                key,
                {
                    "ledger": entry["name"],
                    "movement": 0.0,
                    "debit": 0.0,
                    "credit": 0.0,
                    "count": 0,
                    "chain": chain,
                },
            )
            info["movement"] = round(info["movement"] + credit - debit, 2)
            info["debit"] = round(info["debit"] + debit, 2)
            info["credit"] = round(info["credit"] + credit, 2)
            info["count"] += 1

    # Ledgers that hold a balance but had no voucher in the period still
    # belong in their group, exactly as Tally lists them.
    for key, balance in ledger_bal.items():
        if key in ledger_movement:
            continue
        if (
            abs(balance.get("opening") or 0) < 0.005
            and abs(balance.get("closing") or 0) < 0.005
        ):
            continue
        name = balance.get("name") or key
        chain = _group_chain(immediate_parent(name), group_parents)
        primary_key = _norm(chain[-1])
        if (
            primary_key in WORKING_CAPITAL_GROUPS
            or primary_key in PROFIT_LOSS_GROUPS
            or primary_key == _norm(UNCLASSIFIED)
        ):
            continue
        ledger_movement[key] = {
            "ledger": name,
            "movement": 0.0,
            "debit": 0.0,
            "credit": 0.0,
            "count": 0,
            "chain": chain,
        }

    for key, info in ledger_movement.items():
        chain = info["chain"]

        bucket = children[_norm(chain[0])].setdefault(
            ("ledger", key),
            {
                "kind": "ledger",
                "name": info["ledger"],
                "ledger": info["ledger"],
                "movement": 0.0,
                "debit": 0.0,
                "credit": 0.0,
                "count": 0,
            },
        )
        for field in ("movement", "debit", "credit"):
            bucket[field] = round(bucket[field] + info[field], 2)
        bucket["count"] += info["count"]

        for index, group in enumerate(chain):
            group_key = _norm(group)
            group_names.setdefault(group_key, group)
            group_totals[group_key] = round(
                group_totals[group_key] + info["movement"], 2
            )

            if index == 0:
                continue
            sub = children[group_key].setdefault(
                ("group", _norm(chain[index - 1])),
                {
                    "kind": "group",
                    "name": chain[index - 1],
                    "group": chain[index - 1],
                    "movement": 0.0,
                    "debit": 0.0,
                    "credit": 0.0,
                    "count": 0,
                },
            )
            for field in ("movement", "debit", "credit"):
                sub[field] = round(sub[field] + info[field], 2)
            sub["count"] += info["count"]

    sources: list[dict] = []
    applications: list[dict] = []

    for group_key, total in group_totals.items():
        group = group_names[group_key]
        if group_key != _norm(_rollup(group, group_parents)):
            continue  # only primary groups appear on the summary
        if abs(total) < 0.005:
            continue
        row = {"kind": "group", "group": group, "amount": round(abs(total), 2)}
        (sources if total > 0 else applications).append(row)

    if abs(net_result) >= 0.005:
        row = {
            "kind": "profit_loss",
            "group": NETT_PROFIT if net_result > 0 else NETT_LOSS,
            "amount": round(abs(net_result), 2),
        }
        (sources if net_result > 0 else applications).append(row)

    sources.sort(key=lambda r: r["amount"], reverse=True)
    applications.sort(key=lambda r: r["amount"], reverse=True)

    total_sources = round(sum(r["amount"] for r in sources), 2)
    total_applications = round(sum(r["amount"] for r in applications), 2)

    group_children = {}
    for group_key, entries in children.items():
        total = group_totals.get(group_key, 0.0)
        direction = _direction(total, group_bal.get(group_key))
        rows = []
        for entry in entries.values():
            if entry["kind"] == "ledger":
                balance = ledger_bal.get(_norm(entry["ledger"]))
            else:
                balance = group_bal.get(_norm(entry["group"]))

            rows.append(
                {
                    "kind": entry["kind"],
                    "name": entry["name"],
                    **(
                        {"ledger": entry["ledger"]}
                        if entry["kind"] == "ledger"
                        else {"group": entry["group"]}
                    ),
                    "count": entry["count"],
                    "debit": entry["debit"],
                    "credit": entry["credit"],
                    "amount": round(entry["movement"] * direction + 0.0, 2),
                    "opening": _shown(balance, "opening", direction),
                    "closing": _shown(balance, "closing", direction),
                }
            )
        rows = [
            row
            for row in rows
            if any(
                abs(row[field] or 0) >= 0.005
                for field in ("amount", "debit", "credit", "opening", "closing")
            )
        ]
        rows.sort(
            key=lambda r: (
                0 if r["kind"] == "group" else 1,
                -abs(r["amount"]),
                r["name"].casefold(),
            )
        )
        group_children[group_key] = {
            "group": group_names.get(group_key, group_key),
            "side": "application" if direction < 0 else "source",
            "rows": rows,
        }

    for rows in ledger_vouchers.values():
        rows.sort(key=lambda r: (r["date"], r["voucher_number"]))

    ledger_balances = {
        key: {
            "name": info["ledger"],
            "opening": (ledger_bal.get(key) or {}).get("opening"),
            "closing": (ledger_bal.get(key) or {}).get("closing"),
        }
        for key, info in ledger_movement.items()
    }

    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "sources": sources,
        "applications": applications,
        "total_sources": total_sources,
        "total_applications": total_applications,
        "funds_flow": round(total_sources - total_applications, 2),
        "net_result": round(net_result, 2),
        "group_children": group_children,
        "ledger_vouchers": dict(ledger_vouchers),
        "ledger_balances": ledger_balances,
    }


# ============================================================
# LIVE TALLY FETCHERS
# ============================================================

async def _books_from(company_name: str | None) -> date | None:
    from app.tally.service import _company_books_from

    try:
        return await _company_books_from(company_name)
    except Exception:  # pragma: no cover - network/Tally failure
        return None


async def fetch_working_capital(
    company_name: str | None,
    as_on: date,
) -> dict:
    """Tally's Balance Sheet as on a date, reduced to working capital."""
    from app.tally.client import TallyClient
    from app.tally.parsers.financial import parse_balance_sheet_report
    from app.tally.xml_builders.financial import build_balance_sheet_request

    fy_start, _ = _indian_fy_bounds(as_on)
    response = await TallyClient().send_xml(
        build_balance_sheet_request(
            company_name=company_name,
            from_date=fy_start,
            to_date=as_on,
        )
    )
    report = parse_balance_sheet_report(response)

    if not (report.get("assets") or report.get("liabilities")):
        raise ValueError("Tally returned an empty Balance Sheet")

    return working_capital_from_balance_sheet(report)


async def _masters(company_name: str | None) -> tuple[dict, dict]:
    from app.tally.service import fetch_group_list, fetch_ledger_list

    ledgers = await fetch_ledger_list(company_name=company_name)
    groups = await fetch_group_list(company_name=company_name)

    ledger_parents = {
        _norm(ledger.get("name")): str(ledger.get("parent") or "").strip()
        for ledger in (ledgers or [])
        if ledger.get("name")
    }
    group_parents = {
        _norm(group.get("name")): str(group.get("parent") or "").strip()
        for group in (groups or [])
        if group.get("name")
    }
    return ledger_parents, group_parents


class _Books:
    """
    The vouchers and Tally lookups shared by one report build.

    Vouchers are read once, from the start of the company's books, so every
    date the report needs can be snapped to a day that really has vouchers.
    """

    def __init__(self, company_name, rows, dates, books_from):
        self.company_name = company_name
        self.rows = rows
        self.dates = dates
        self.books_from = books_from
        self._working_capital: dict[date, dict] = {}
        self._balances: dict[date, dict] = {}

    @classmethod
    async def load(cls, company_name, from_date: date, to_date: date) -> "_Books":
        from app.tally.service import fetch_day_book

        books_from = await _books_from(company_name)
        history_start = (
            min(books_from, from_date)
            if books_from
            else _indian_fy_bounds(from_date)[0]
        )

        # Ask for the whole financial year, whose last day (31st) Tally
        # always accepts, rather than for a mid-month end date it may
        # silently replace. The report picks the period it needs from
        # these vouchers itself.
        day_book = await fetch_day_book(
            company_name=company_name,
            from_date=history_start,
            to_date=max(to_date, _indian_fy_bounds(to_date)[1]),
        )
        rows = day_book.get("rows", [])
        return cls(company_name, rows, voucher_dates(rows), books_from)

    async def working_capital(self, as_on: date) -> dict:
        """Working capital as on a date, asked for on a day Tally accepts."""
        asked = snap_to_voucher_date(as_on, self.dates)
        if asked not in self._working_capital:
            self._working_capital[asked] = await fetch_working_capital(
                self.company_name, asked
            )
        return self._working_capital[asked]

    async def opening_working_capital(self, period_start: date) -> dict | None:
        """Working capital the day before the period, or None when the
        period starts with the company's books (nothing earlier exists)."""
        if not (self.books_from and period_start > self.books_from):
            return None
        try:
            return await self.working_capital(period_start - timedelta(days=1))
        except Exception:
            logger.warning("Opening working capital unavailable", exc_info=True)
            return None


async def fetch_opening_closing_balances(
    company_name: str | None,
    as_on: date,
) -> dict:
    """
    Tally's own opening and closing balance of every ledger and group as
    on a date (Tally's sign: Dr is negative).
    """
    from xml.etree import ElementTree as ET

    from app.tally.client import TallyClient
    from app.tally.dashboard import checked_xml, collection_request
    from app.tally.parsers.common import to_optional_float

    result: dict[str, dict] = {}

    for kind in ("ledger", "group"):
        request = ET.fromstring(collection_request(company_name, as_on, kind))
        request.find(".//COLLECTION/FETCH").text = (
            "NAME,PARENT,OPENINGBALANCE,CLOSINGBALANCE"
        )
        raw = await TallyClient().send_xml(ET.tostring(request, encoding="unicode"))
        root = checked_xml(raw)

        rows: dict[str, dict] = {}
        for node in root.findall(f".//{kind.upper()}"):
            name = (node.get("NAME") or node.findtext("NAME") or "").strip()
            if not name:
                continue
            rows[_norm(name)] = {
                "name": name,
                "parent": (node.findtext("PARENT") or "").strip(),
                "opening": to_optional_float(node.findtext("OPENINGBALANCE")),
                "closing": to_optional_float(node.findtext("CLOSINGBALANCE")),
            }
        result[kind] = rows

    return result


async def _net_result(
    books: _Books,
    from_date: date,
    to_date: date,
) -> tuple[float, tuple[date, date], bool]:
    """
    Nett Profit (positive) or Nett Loss (negative) for the period, read from
    the Nett Profit / Nett Loss row Tally itself prints on its Profit &
    Loss, together with the dates that report was answered for.

    The requested dates are used when Tally honours them (its HTML report
    names the period it used). Otherwise the first and last voucher dates
    of the period give identical figures. The third value says whether
    Tally confirmed the period.
    """
    from app.tally.native_reports import fetch_native_profit_loss_summary

    snapped = snap_period_to_vouchers(from_date, to_date, books.dates)
    if snapped is None:
        # No voucher in the period, so nothing was earned or spent.
        return 0.0, (from_date, to_date), True

    candidates = [(from_date, to_date)]
    if snapped != (from_date, to_date):
        candidates.append(snapped)

    last = None
    for start, end in candidates:
        summary = await fetch_native_profit_loss_summary(
            books.company_name, start, end
        )
        profit = (summary.get("nett_profit") or {}).get("amount")
        loss = (summary.get("nett_loss") or {}).get("amount")

        if profit is not None:
            value = abs(profit)
        elif loss is not None:
            value = -abs(loss)
        else:
            value = 0.0

        last = (value, (start, end), bool(summary.get("period_verified")))
        if last[2]:
            return last

    return last


async def _build_detail(
    books: _Books,
    ledger_parents: dict,
    group_parents: dict,
    from_date: date,
    to_date: date,
) -> dict:
    net_result, pl_period, pl_verified = await _net_result(
        books, from_date, to_date
    )

    # Tally's own opening / closing balance of every ledger and group.
    closing_balances = await _closing_balances(books, to_date)
    if books.books_from and from_date > books.books_from:
        opening_source_balances = await _closing_balances(
            books, from_date - timedelta(days=1)
        )
        opening_field = "closing"
    else:
        opening_source_balances = closing_balances
        opening_field = "opening"

    balances = {}
    for kind in ("ledger", "group"):
        merged = {}
        for key, row in closing_balances.get(kind, {}).items():
            before = opening_source_balances.get(kind, {}).get(key) or {}
            merged[key] = {
                "name": row["name"],
                "opening": before.get(opening_field),
                "closing": row["closing"],
            }
        balances[kind] = merged

    detail = build_funds_flow_detail(
        books.rows,
        ledger_parents,
        group_parents,
        from_date,
        to_date,
        net_result=net_result,
        balances=balances,
    )

    # The dates the Profit & Loss page must be opened with to show this
    # same Nett Profit / Nett Loss.
    detail["profit_loss_from_date"] = pl_period[0].isoformat()
    detail["profit_loss_to_date"] = pl_period[1].isoformat()
    detail["profit_loss_verified"] = pl_verified

    closing = await books.working_capital(to_date)
    opening = await books.opening_working_capital(from_date)

    if opening is None:
        # The period starts with the books: there is no earlier Balance
        # Sheet, so the opening is what makes the flow reconcile.
        opening_wc = round(closing["working_capital"] - detail["funds_flow"], 2)
        opening_source = "derived"
    else:
        opening_wc = opening["working_capital"]
        opening_source = "tally"

    detail["opening_working_capital"] = opening_wc
    detail["closing_working_capital"] = closing["working_capital"]
    detail["opening_source"] = opening_source
    detail["working_capital_change"] = round(
        closing["working_capital"] - opening_wc, 2
    )
    detail["difference"] = round(
        detail["working_capital_change"] - detail["funds_flow"], 2
    )
    detail["reconciled"] = abs(detail["difference"]) < RECONCILE_TOLERANCE

    return detail


async def _closing_balances(books: _Books, as_on: date) -> dict:
    """Balances as on a date, asked for on a day Tally accepts."""
    asked = snap_to_voucher_date(as_on, books.dates)
    if asked not in books._balances:
        books._balances[asked] = await fetch_opening_closing_balances(
            books.company_name, asked
        )
    return books._balances[asked]


async def fetch_funds_flow_detail(
    company_name: str | None,
    from_date: date,
    to_date: date,
) -> dict:
    """Sources / Applications and drill-downs for one period, live."""
    ledger_parents, group_parents = await _masters(company_name)
    books = await _Books.load(company_name, from_date, to_date)

    return await _build_detail(
        books, ledger_parents, group_parents, from_date, to_date
    )


def parse_native_funds_flow(
    xml_text: str,
    from_date: date,
    to_date: date,
) -> list[dict]:
    """
    Parse Tally's native <ID>Funds Flow</ID> XML response into monthly
    Opening Working Capital, Closing Working Capital, and Funds Flow.
    Verified Tally convention:
      Opening WC = -DSPDRAMTA, Closing WC = -DSPCRAMTA, Funds Flow = -DSPCLAMTA.
    """
    from app.tally.cash_flow import parse_native_period_series

    series = parse_native_period_series(xml_text, from_date, to_date)
    if not series:
        return []

    months = []
    for window, dr_raw, cr_raw, cl_raw, has_cl in series:
        opening = round(-dr_raw + 0.0, 2)
        closing = round(-cr_raw + 0.0, 2)
        funds_flow = round(-cl_raw + 0.0, 2) if has_cl else round(closing - opening, 2)
        months.append({
            **window,
            "opening": opening,
            "closing": closing,
            "funds_flow": funds_flow,
        })
    return months


async def fetch_funds_flow_months(
    company_name: str | None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict:
    """Month-by-month Opening / Closing Working Capital and Funds Flow directly from Tally."""
    from app.tally.client import TallyClient
    from app.tally.xml_builders.financial import build_native_data_report_request

    if from_date is None or to_date is None:
        try:
            from app.tally.service import fetch_profit_loss

            pl = await fetch_profit_loss(company_name=company_name)
            from_date = from_date or _parse_iso_date(
                pl.get("tally_from_date") or pl.get("from_date")
            )
            to_date = to_date or _parse_iso_date(
                pl.get("tally_to_date") or pl.get("to_date")
            )
        except Exception:
            pass

    if from_date is None or to_date is None:
        fy_start, fy_end = _indian_fy_bounds(date.today())
        from_date = from_date or fy_start
        to_date = to_date or fy_end

    windows = month_windows(from_date, to_date)
    if not windows:
        return {
            "success": True,
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "months": [],
            "totals": {"opening": 0.0, "closing": 0.0, "funds_flow": 0.0},
        }

    try:
        native_xml = await TallyClient().send_xml(
            build_native_data_report_request(
                "Funds Flow",
                company_name=company_name,
                from_date=from_date,
                to_date=to_date,
            )
        )
        native_months = parse_native_funds_flow(native_xml, from_date, to_date)
        if native_months:
            return {
                "success": True,
                "from_date": from_date.isoformat(),
                "to_date": to_date.isoformat(),
                "opening_source": "tally_native",
                "months": native_months,
                "totals": {
                    "opening": native_months[0]["opening"],
                    "closing": native_months[-1]["closing"],
                    "funds_flow": round(
                        native_months[-1]["closing"] - native_months[0]["opening"],
                        2,
                    ),
                },
            }
    except Exception:
        logger.warning(
            "Native Funds Flow unavailable, falling back to Balance Sheet snapshots",
            exc_info=True,
        )

    books = await _Books.load(company_name, from_date, to_date)

    # Tally answers one request at a time, so these run in turn. Months
    # with no vouchers share the same date and are asked for only once.
    closings = []
    for window in windows:
        end = date.fromisoformat(window["to_date"])
        closings.append(await books.working_capital(end))

    first_start = date.fromisoformat(windows[0]["from_date"])
    opening = await books.opening_working_capital(first_start)
    opening_source = "tally"

    if opening is not None:
        opening_first = opening["working_capital"]
    else:
        # The first month starts with the books. Rebuild its opening from
        # that month's own sources and applications.
        ledger_parents, group_parents = await _masters(company_name)
        first_end = date.fromisoformat(windows[0]["to_date"])
        detail = await _build_detail(
            books, ledger_parents, group_parents, first_start, first_end
        )
        opening_first = detail["opening_working_capital"]
        opening_source = detail["opening_source"]

    months = []
    previous_close = opening_first
    for window, closing in zip(windows, closings):
        close_wc = closing["working_capital"]
        months.append(
            {
                **window,
                "opening": round(previous_close, 2),
                "closing": round(close_wc, 2),
                "funds_flow": round(close_wc - previous_close, 2),
                "current_assets": closing["current_assets"],
                "current_liabilities": closing["current_liabilities"],
            }
        )
        previous_close = close_wc

    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "opening_source": opening_source,
        "months": months,
        "totals": {
            "opening": months[0]["opening"],
            "closing": months[-1]["closing"],
            "funds_flow": round(months[-1]["closing"] - months[0]["opening"], 2),
        },
    }
