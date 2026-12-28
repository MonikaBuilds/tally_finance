"""
Ratio Analysis, built from Tally Prime's own Balance Sheet and Profit & Loss.

Tally's Ratio Analysis screen has two columns:

  Principal Groups                     Principal Ratios
  ------------------                   ----------------
  Working Capital                      Current Ratio
  Cash-in-Hand                         Quick Ratio
  Bank Accounts                        Debt/Equity Ratio
  Bank OD A/c                          Gross Profit %
  Sundry Debtors (due till today)      Nett Profit %
  Sundry Creditors (due till today)    Operating Cost %
  Sales Accounts                       Recv. Turnover in days
  Purchase Accounts                    Return on Investment %
  Stock-in-Hand                        Return on Wkg. Capital %
  Nett Profit / Nett Loss
  Wkg. Capital Turnover
  Inventory Turnover

Every figure is read from reports Tally itself answers for the selected
period; nothing about the company is hardcoded:

  * Working Capital / Current Assets / Current Liabilities come from the
    company's Balance Sheet, using exactly the same routine as the Funds
    Flow report (``working_capital_from_balance_sheet``), so the two
    screens can never disagree.
  * Cash-in-Hand, Bank Accounts, Bank OD A/c, Sundry Debtors, Sundry
    Creditors, Capital Account and Loans (Liability) are those Tally
    groups' own opening / closing balances for the period.
  * Sales Accounts, Purchase Accounts, Opening Stock, Closing Stock,
    Nett Profit / Nett Loss and gross result come from the Profit & Loss.
  * The "(due till today)" sub-lines come from Tally's Bills Receivable /
    Bills Payable, limited to the group's own parties and to bills due on
    or before the report's To Date.

Tally exports debit balances as negative numbers (Dr negative, Cr
positive). The builder works in that convention internally and converts
to the Dr / Cr label Tally prints when it builds the response.
"""

from __future__ import annotations

import logging
import re
from datetime import date

from app.tally.cash_flow import _group_chain, _indian_fy_bounds, _parse_iso_date
from app.tally.funds_flow import (
    fetch_opening_closing_balances,
    working_capital_from_balance_sheet,
)
from app.tally.payment_performance import fetch_group_payment_performance

logger = logging.getLogger(__name__)

DAYS_IN_YEAR = 365.0

DUE_TILL_TODAY = "(due till today)"


# ============================================================
# SMALL HELPERS
# ============================================================

def _norm(value) -> str:
    return " ".join(str(value or "").split()).strip().casefold()


def _number(value) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _strip_prefix(name) -> str:
    """Tally's "Add:" / "Less:" operators and trailing colons are decoration."""
    text = re.sub(r"^(add:|less:)\s*", "", str(name or "").strip(), flags=re.I)
    return re.sub(r":+$", "", text).strip()


def _group_signed(groups: dict, *names: str) -> float | None:
    """A Tally group's closing balance (Dr negative, Cr positive)."""
    for name in names:
        row = groups.get(_norm(name))
        if row and row.get("closing") is not None:
            return float(row["closing"])
    return None


def _group_opening(groups: dict, *names: str) -> float | None:
    for name in names:
        row = groups.get(_norm(name))
        if row and row.get("opening") is not None:
            return float(row["opening"])
    return None


def _pnl_amount(report: dict, *names: str) -> float | None:
    """The amount Tally printed for a P&L line, whatever side it sits on."""
    wanted = {_norm(name) for name in names}
    total = 0.0
    found = False

    for row in (report.get("left") or []) + (report.get("right") or []):
        if row.get("amount") is None:
            continue
        if _norm(_strip_prefix(row.get("name"))) in wanted:
            total += float(row.get("amount") or 0)
            found = True

    return round(total, 2) if found else None


def _ratio(numerator, denominator) -> float | None:
    if numerator is None or denominator is None:
        return None
    if abs(float(denominator)) < 1e-9:
        return None
    return round(float(numerator) / float(denominator), 4)


def _ratio_display(value: float | None, suffix: str = " : 1") -> str | None:
    if value is None:
        return None
    return f"{value:.2f}{suffix}"


def _percent_display(value: float | None) -> str | None:
    if value is None:
        return None
    if value < 0:
        return f"(-){abs(value):.2f} %"
    return f"{value:.2f} %"


def _days_display(value: float | None) -> str | None:
    if value is None:
        return None
    if value < 0:
        return f"(-){abs(value):.2f} days"
    return f"{value:.2f} days"


def _turnover_display(value: float | None) -> str | None:
    if value is None:
        return None
    return f"{value:.2f}"


def _dr_side(amount: float | None) -> tuple[float | None, str]:
    """Dr-positive amount -> (magnitude, Dr/Cr label), as Tally prints it."""
    if amount is None or abs(amount) < 0.005:
        return None, ""
    return round(abs(amount), 2), ("Dr" if amount > 0 else "Cr")


def _amount_row(
    key: str,
    label: str,
    amount_dr: float | None,
    *,
    hint: str | None = None,
    drill: dict | None = None,
    children: list[dict] | None = None,
) -> dict:
    amount, side = _dr_side(amount_dr)
    return {
        "key": key,
        "label": label,
        "hint": hint,
        "amount": amount,
        "side": side,
        "drill": drill,
        "children": children or [],
    }


def _ratio_row(
    key: str,
    label: str,
    value: float | None,
    display: str | None,
    hint: str | None = None,
    drill: dict | None = None,
) -> dict:
    return {
        "key": key,
        "label": label,
        "hint": hint,
        "value": value,
        "display": display,
        "drill": drill,
    }


# ============================================================
# BALANCE COLLECTION PARSER (unit tested)
# ============================================================

def parse_balance_collection(xml_text: str, kind: str) -> dict[str, dict]:
    """
    Parse a Tally GROUP / LEDGER collection into
    {casefolded name: {name, parent, opening, closing}}.

    Tally's sign convention is kept: debit balances are negative,
    credit balances positive.
    """
    from app.tally.parsers.common import parse_xml, to_optional_float

    root = parse_xml(xml_text)
    tag = kind.upper()
    rows: dict[str, dict] = {}

    for node in root.findall(f".//{tag}"):
        name = (node.get("NAME") or node.findtext("NAME") or "").strip()
        if not name:
            continue
        rows[_norm(name)] = {
            "name": name,
            "parent": (node.findtext("PARENT") or "").strip(),
            "opening": to_optional_float(node.findtext("OPENINGBALANCE")),
            "closing": to_optional_float(node.findtext("CLOSINGBALANCE")),
        }

    return rows


def ledgers_under_group(
    ledger_parents: dict[str, str],
    group_parents: dict[str, str],
    root_group: str,
) -> set[str]:
    """
    Casefolded ledger names whose Tally parent chain reaches `root_group`.

    Used to keep only the parties that belong to Sundry Debtors / Sundry
    Creditors when the "(due till today)" figures are summed.
    """
    wanted = _norm(root_group)
    members: set[str] = set()

    for ledger_key, parent in ledger_parents.items():
        for group in _group_chain(parent, group_parents):
            if _norm(group) == wanted:
                members.add(ledger_key)
                break

    return members


def due_till_today(
    bills: list[dict],
    member_ledgers: set[str],
    as_on: date,
) -> float | None:
    """
    Sum the outstanding bills of `member_ledgers` that are due on or
    before `as_on` — Tally's "(due till today)" line.

    Bills without a due date are included (their age cannot be checked).
    """
    total = 0.0
    found = False

    for bill in bills or []:
        party = _norm(bill.get("party") or bill.get("name"))
        if party not in member_ledgers:
            continue

        due = bill.get("due_date")
        if due:
            due_date = _parse_iso_date(due)
            if due_date is not None and due_date > as_on:
                continue

        amount = _number(bill.get("outstanding_amount"))
        if amount is None:
            amount = _number(bill.get("pending_amount"))
        if amount is None:
            continue

        total += abs(amount)
        found = True

    return round(total, 2) if found else None


# ============================================================
# PURE BUILDER (no Tally access - unit tested)
# ============================================================

def build_ratio_analysis(
    balance_sheet: dict,
    profit_loss: dict,
    groups: dict[str, dict],
    *,
    ledger_parents: dict[str, str] | None = None,
    group_parents: dict[str, str] | None = None,
    due_receivable: float | None = None,
    due_payable: float | None = None,
    receivable_days: float | None = None,
    from_date: date,
    to_date: date,
) -> dict:
    """
    Turn Tally's Balance Sheet, Profit & Loss and group balances into the
    Ratio Analysis screen.
    """
    ledger_parents = ledger_parents or {}
    group_parents = group_parents or {}

    # ---- Working capital and Current Assets / Liabilities ----
    working_capital = working_capital_from_balance_sheet(balance_sheet)

    current_assets = working_capital.get("current_assets") or 0.0
    current_liabilities = working_capital.get("current_liabilities") or 0.0
    wc_value = working_capital.get("working_capital") or 0.0

    # If the Balance Sheet did not carry those lines, fall back to the
    # groups Tally itself reports, using the same sign convention.
    if abs(current_assets) < 0.005 and abs(current_liabilities) < 0.005:
        ca_signed = _group_signed(groups, "Current Assets")
        cl_signed = _group_signed(groups, "Current Liabilities")
        if ca_signed is not None or cl_signed is not None:
            ca_signed = ca_signed if ca_signed is not None else 0.0
            cl_signed = cl_signed if cl_signed is not None else 0.0
            current_assets = -ca_signed
            current_liabilities = cl_signed
            wc_value = -(ca_signed + cl_signed)

    # ---- Profit & Loss figures ----
    summary = (profit_loss or {}).get("summary") or {}

    sales = _pnl_amount(profit_loss, "Sales Accounts") or 0.0
    purchases = _pnl_amount(profit_loss, "Purchase Accounts") or 0.0
    opening_stock = _pnl_amount(profit_loss, "Opening Stock") or 0.0
    closing_stock = _pnl_amount(profit_loss, "Closing Stock") or 0.0
    direct_expenses = _pnl_amount(profit_loss, "Direct Expenses") or 0.0
    direct_incomes = _pnl_amount(profit_loss, "Direct Incomes") or 0.0
    indirect_expenses = _pnl_amount(profit_loss, "Indirect Expenses") or 0.0
    indirect_incomes = _pnl_amount(profit_loss, "Indirect Incomes") or 0.0

    gross_result = summary.get("gross_result")
    if gross_result is None:
        gross_result = (
            sales
            + closing_stock
            + direct_incomes
            - opening_stock
            - purchases
            - direct_expenses
        )
    gross_result = round(float(gross_result), 2)

    net_result = summary.get("net_result")
    if net_result is None:
        net_result = gross_result - indirect_expenses + indirect_incomes
    net_result = round(float(net_result), 2)

    # ---- Group balances (Tally sign: Dr negative, Cr positive) ----
    cash = _group_signed(groups, "Cash-in-Hand")
    bank = _group_signed(groups, "Bank Accounts")
    bank_od = _group_signed(groups, "Bank OD A/c", "Bank OCC A/c")
    debtors = _group_signed(groups, "Sundry Debtors")
    creditors = _group_signed(groups, "Sundry Creditors")
    capital = _group_signed(groups, "Capital Account") or 0.0
    loans = _group_signed(groups, "Loans (Liability)") or 0.0

    debtors_opening = _group_opening(groups, "Sundry Debtors")

    # ---- Ratios ----
    current_ratio = _ratio(abs(current_assets), abs(current_liabilities))
    quick_ratio = _ratio(
        abs(current_assets - closing_stock),
        abs(current_liabilities),
    )

    equity = round(capital + net_result, 2)
    debt_equity = _ratio(abs(loans), abs(equity))
    return_on_investment = (
        round(net_result / equity * 100, 4) if abs(equity) >= 0.005 else None
    )

    gross_profit_pct = (
        round(gross_result / sales * 100, 4) if abs(sales) >= 0.005 else None
    )
    nett_profit_pct = (
        round(net_result / sales * 100, 4) if abs(sales) >= 0.005 else None
    )
    operating_cost_pct = (
        round((sales - net_result) / sales * 100, 4)
        if abs(sales) >= 0.005
        else None
    )

    if receivable_days is not None:
        # Tally's own Group / Ledger Payment Performance figure. This uses
        # the debtor's total sales for the period, not the company-wide
        # Sales Accounts line, so it is always preferred when available.
        receivable_turnover_days = round(float(receivable_days), 4)
    else:
        # Fallback: the period's average debtors against Sales Accounts.
        receivables = [
            abs(value)
            for value in (debtors_opening, debtors)
            if value is not None
        ]
        average_debtors = sum(receivables) / len(receivables) if receivables else None
        receivable_turnover_days = (
            round(average_debtors / sales * DAYS_IN_YEAR, 4)
            if average_debtors is not None and abs(sales) >= 0.005
            else None
        )

    return_on_working_capital = (
        round(net_result / wc_value * 100, 4) if abs(wc_value) >= 0.005 else None
    )
    working_capital_turnover = (
        round(sales / wc_value, 4) if abs(wc_value) >= 0.005 else None
    )
    inventory_turnover = (
        round(sales / closing_stock, 4) if abs(closing_stock) >= 0.005 else None
    )

    # ---- Principal Groups, in Tally's order ----
    creditor_children = []
    if due_payable is not None:
        creditor_children.append(
            _amount_row("sundry_creditors_due", DUE_TILL_TODAY, -due_payable)
        )

    debtor_children = []
    if due_receivable is not None:
        debtor_children.append(
            _amount_row("sundry_debtors_due", DUE_TILL_TODAY, due_receivable)
        )

    nett_label = "Nett Profit" if net_result >= 0 else "Nett Loss"

    principal_groups = [
        _amount_row(
            "working_capital",
            "Working Capital",
            wc_value,
            hint="(Current Assets-Current Liabilities)",
            drill={"kind": "funds_flow"},
        ),
        _amount_row(
            "cash_in_hand",
            "Cash-in-Hand",
            -cash if cash is not None else None,
            drill={"kind": "group_summary", "group": "Cash-in-Hand"},
        ),
        _amount_row(
            "bank_accounts",
            "Bank Accounts",
            -bank if bank is not None else None,
            drill={"kind": "group_summary", "group": "Bank Accounts"},
        ),
        _amount_row(
            "bank_od",
            "Bank OD A/c",
            -bank_od if bank_od is not None else None,
            drill={"kind": "group_summary", "group": "Bank OD A/c"},
        ),
        _amount_row(
            "sundry_debtors",
            "Sundry Debtors",
            -debtors if debtors is not None else None,
            drill={"kind": "group_summary", "group": "Sundry Debtors"},
            children=debtor_children,
        ),
        _amount_row(
            "sundry_creditors",
            "Sundry Creditors",
            -creditors if creditors is not None else None,
            drill={"kind": "group_summary", "group": "Sundry Creditors"},
            children=creditor_children,
        ),
        _amount_row(
            "sales_accounts",
            "Sales Accounts",
            -sales,
            drill={"kind": "group_summary", "group": "Sales Accounts"},
        ),
        _amount_row(
            "purchase_accounts",
            "Purchase Accounts",
            purchases,
            drill={"kind": "group_summary", "group": "Purchase Accounts"},
        ),
        _amount_row(
            "stock_in_hand",
            "Stock-in-Hand",
            closing_stock,
            drill={"kind": "closing_stock"},
        ),
        _amount_row(
            "nett_result",
            nett_label,
            -net_result,
            drill={"kind": "profit_loss"},
        ),
    ]

    principal_groups.append(
        {
            "key": "working_capital_turnover",
            "label": "Wkg. Capital Turnover",
            "hint": "(Sales Accounts / Working Capital)",
            "kind": "ratio",
            "amount": None,
            "side": "",
            "value": working_capital_turnover,
            "display": _turnover_display(working_capital_turnover),
            "drill": {"kind": "profit_loss"},
            "children": [],
        }
    )
    principal_groups.append(
        {
            "key": "inventory_turnover",
            "label": "Inventory Turnover",
            "hint": "(Sales Accounts / Closing Stock)",
            "kind": "ratio",
            "amount": None,
            "side": "",
            "value": inventory_turnover,
            "display": _turnover_display(inventory_turnover),
            "drill": {"kind": "profit_loss"},
            "children": [],
        }
    )

    # ---- Principal Ratios, in Tally's order ----
    principal_ratios = [
        _ratio_row(
            "current_ratio",
            "Current Ratio",
            current_ratio,
            _ratio_display(current_ratio),
            "(Current Assets : Current Liabilities)",
            drill={"kind": "balance_sheet"},
        ),
        _ratio_row(
            "quick_ratio",
            "Quick Ratio",
            quick_ratio,
            _ratio_display(quick_ratio),
            "(Current Assets-Stock-in-Hand : Current Liabilities)",
            drill={"kind": "balance_sheet"},
        ),
        _ratio_row(
            "debt_equity_ratio",
            "Debt/Equity Ratio",
            debt_equity,
            _ratio_display(debt_equity),
            "(Loans (Liability) : Capital Account + Nett Profit)",
            drill={"kind": "balance_sheet"},
        ),
        _ratio_row(
            "gross_profit_pct",
            "Gross Profit %",
            gross_profit_pct,
            _percent_display(gross_profit_pct),
            None,
            drill={"kind": "profit_loss"},
        ),
        _ratio_row(
            "nett_profit_pct",
            "Nett Profit %",
            nett_profit_pct,
            _percent_display(nett_profit_pct),
            None,
            drill={"kind": "profit_loss"},
        ),
        _ratio_row(
            "operating_cost_pct",
            "Operating Cost %",
            operating_cost_pct,
            _percent_display(operating_cost_pct),
            "(as percentage of Sales Accounts)",
            drill={"kind": "profit_loss"},
        ),
        _ratio_row(
            "receivable_turnover_days",
            "Recv. Turnover in days",
            receivable_turnover_days,
            _days_display(receivable_turnover_days),
            "(payment performance of debtors)",
            drill={
                "kind": "payment_performance",
                "group": "Sundry Debtors",
            },
        ),
        _ratio_row(
            "return_on_investment_pct",
            "Return on Investment %",
            return_on_investment,
            _percent_display(return_on_investment),
            "(Nett Profit / Capital Account + Nett Profit)",
            drill={"kind": "balance_sheet"},
        ),
        _ratio_row(
            "return_on_working_capital_pct",
            "Return on Wkg. Capital %",
            return_on_working_capital,
            _percent_display(return_on_working_capital),
            "(Nett Profit / Working Capital) %",
            drill={"kind": "balance_sheet"},
        ),
    ]

    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "principal_groups": principal_groups,
        "principal_ratios": principal_ratios,
        "basis": {
            "current_assets": round(current_assets, 2),
            "current_liabilities": round(current_liabilities, 2),
            "working_capital": round(wc_value, 2),
            "sales": round(sales, 2),
            "purchases": round(purchases, 2),
            "opening_stock": round(opening_stock, 2),
            "closing_stock": round(closing_stock, 2),
            "gross_result": gross_result,
            "net_result": net_result,
            "capital_account": round(capital, 2),
            "loans_liability": round(loans, 2),
            "sundry_debtors": round(debtors or 0.0, 2),
            "sundry_debtors_opening": (
                round(debtors_opening, 2) if debtors_opening is not None else None
            ),
            "sundry_creditors": round(creditors or 0.0, 2),
            "due_receivable": due_receivable,
            "due_payable": due_payable,
        },
    }


# ============================================================
# LIVE TALLY FETCHERS
# ============================================================

async def _load_balances(
    company_name: str | None,
    to_date: date,
) -> tuple[dict, dict]:
    """
    Tally's own opening / closing balances for every group and ledger.

    This is the exact fetcher the Funds Flow report already uses, so the
    Ratio Analysis screen sends Tally the same request shape that is known
    to work on the live server. If Tally cannot answer it, the report
    still renders from the Balance Sheet and Profit & Loss alone.
    """
    try:
        balances = await fetch_opening_closing_balances(company_name, to_date)
    except Exception:
        logger.warning(
            "Ratio Analysis: group/ledger balances unavailable",
            exc_info=True,
        )
        return {}, {}

    return balances.get("group") or {}, balances.get("ledger") or {}


async def _due_till_today_for(
    kind: str,
    company_name: str | None,
    as_on: date,
    members: set[str],
) -> float | None:
    """Tally's Bills Receivable / Bills Payable, reduced to one line."""
    from app.tally.service import fetch_bills_payable, fetch_bills_receivable

    try:
        if kind == "receivable":
            bills = await fetch_bills_receivable(
                company_name=company_name,
                as_on=as_on,
            )
        else:
            bills = await fetch_bills_payable(
                company_name=company_name,
                as_on=as_on,
            )
    except Exception:
        logger.warning(
            "Ratio Analysis: %s bills unavailable", kind, exc_info=True
        )
        return None

    return due_till_today(bills or [], members, as_on)


def _resolve_period(
    from_date: date | None,
    to_date: date | None,
    pl_report: dict,
) -> tuple[date, date]:
    if from_date is None or to_date is None:
        from_date = from_date or _parse_iso_date(
            pl_report.get("tally_from_date") or pl_report.get("from_date")
        )
        to_date = to_date or _parse_iso_date(
            pl_report.get("tally_to_date") or pl_report.get("to_date")
        )

    if from_date is None or to_date is None:
        fy_start, fy_end = _indian_fy_bounds(date.today())
        from_date = from_date or fy_start
        to_date = to_date or fy_end

    return from_date, to_date


def _parse_tally_ratio_number(raw: str) -> float | None:
    """Parse Tally numeric strings like '(-)3.36 %', '3.65 : 1', '23.82 days', '1,04,80,946.53 Dr'."""
    text = (raw or "").strip()
    if not text:
        return None
    negative = False
    if text.startswith("(-)"):
        negative = True
        text = text[3:].strip()
    for suffix in ("Dr", "Cr", "%", ": 1", ":1", "days", "day"):
        if text.endswith(suffix):
            text = text[: -len(suffix)].strip()
    text = text.replace(",", "").strip()
    if not text:
        return None
    try:
        num = float(text)
    except ValueError:
        return None
    return -num if negative else num


def _parse_tally_amount_dr(raw: str) -> float | None:
    """
    Convert a Tally Ratio Analysis formatted amount (e.g. '1,04,80,946.53 Dr'
    or '6,16,200.00 Cr') into Dr-positive float expected by _amount_row().
    """
    text = (raw or "").strip()
    if not text:
        return None
    num = _parse_tally_ratio_number(text)
    if num is None:
        return None
    if text.endswith("Cr"):
        return -num
    return num


def parse_native_ratio_analysis(
    xml_text: str,
    from_date: date,
    to_date: date,
) -> dict | None:
    """
    Parse Tally's native <ID>Ratio Analysis</ID> XML response into the
    exact principal_groups, principal_ratios, and basis schema.
    """
    from app.tally.parsers.common import parse_xml

    if not xml_text:
        return None

    root = parse_xml(xml_text)
    pairs: list[tuple[str, str]] = []
    pending_name: str | None = None
    for elem in root.iter():
        if elem.tag == "RATIONAME":
            pending_name = (elem.text or "").strip()
        elif elem.tag == "RATIOVALUE" and pending_name is not None:
            pairs.append((pending_name, (elem.text or "").strip()))
            pending_name = None

    if not pairs:
        return None

    values: dict[str, str] = {}
    due_by_group: dict[str, str] = {}
    last_group: str | None = None
    for name, val in pairs:
        key = name.casefold()
        if key == DUE_TILL_TODAY.casefold() and last_group:
            due_by_group[last_group] = val
            continue
        values[key] = val
        if key in ("sundry debtors", "sundry creditors"):
            last_group = key

    def raw(label: str) -> str:
        return values.get(label.casefold(), "")

    def amt_dr(label: str) -> float | None:
        return _parse_tally_amount_dr(raw(label))

    debtor_children = []
    if "sundry debtors" in due_by_group and (due_d := _parse_tally_amount_dr(due_by_group["sundry debtors"])) is not None:
        debtor_children.append(_amount_row("sundry_debtors_due", DUE_TILL_TODAY, due_d))

    creditor_children = []
    if "sundry creditors" in due_by_group and (due_c := _parse_tally_amount_dr(due_by_group["sundry creditors"])) is not None:
        creditor_children.append(_amount_row("sundry_creditors_due", DUE_TILL_TODAY, due_c))

    nett_profit_raw = raw("Nett Profit") or raw("Net Profit")
    nett_loss_raw = raw("Nett Loss") or raw("Net Loss")
    if nett_loss_raw:
        nett_label = "Nett Loss"
        nett_dr = _parse_tally_amount_dr(nett_loss_raw)
        nett_signed = -abs(_parse_tally_ratio_number(nett_loss_raw) or 0.0)
    elif nett_profit_raw:
        nett_label = "Nett Profit"
        nett_dr = _parse_tally_amount_dr(nett_profit_raw)
        nett_signed = abs(_parse_tally_ratio_number(nett_profit_raw) or 0.0)
    else:
        nett_label = "Nett Profit"
        nett_dr = None
        nett_signed = 0.0

    wc_raw = raw("Working Capital")
    wc_dr = _parse_tally_amount_dr(wc_raw)

    wc_turn_raw = raw("Wkg. Capital Turnover")
    wc_turn_val = _parse_tally_ratio_number(wc_turn_raw)
    inv_turn_raw = raw("Inventory Turnover")
    inv_turn_val = _parse_tally_ratio_number(inv_turn_raw)

    principal_groups = [
        _amount_row(
            "working_capital",
            "Working Capital",
            wc_dr,
            hint="(Current Assets-Current Liabilities)",
            drill={"kind": "funds_flow"},
        ),
        _amount_row(
            "cash_in_hand",
            "Cash-in-Hand",
            amt_dr("Cash-in-Hand"),
            drill={"kind": "group_summary", "group": "Cash-in-Hand"},
        ),
        _amount_row(
            "bank_accounts",
            "Bank Accounts",
            amt_dr("Bank Accounts"),
            drill={"kind": "group_summary", "group": "Bank Accounts"},
        ),
        _amount_row(
            "bank_od",
            "Bank OD A/c",
            amt_dr("Bank OD A/c") or amt_dr("Bank OCC A/c"),
            drill={"kind": "group_summary", "group": "Bank OD A/c"},
        ),
        _amount_row(
            "sundry_debtors",
            "Sundry Debtors",
            amt_dr("Sundry Debtors"),
            drill={"kind": "group_summary", "group": "Sundry Debtors"},
            children=debtor_children,
        ),
        _amount_row(
            "sundry_creditors",
            "Sundry Creditors",
            amt_dr("Sundry Creditors"),
            drill={"kind": "group_summary", "group": "Sundry Creditors"},
            children=creditor_children,
        ),
        _amount_row(
            "sales_accounts",
            "Sales Accounts",
            amt_dr("Sales Accounts"),
            drill={"kind": "group_summary", "group": "Sales Accounts"},
        ),
        _amount_row(
            "purchase_accounts",
            "Purchase Accounts",
            amt_dr("Purchase Accounts"),
            drill={"kind": "group_summary", "group": "Purchase Accounts"},
        ),
        _amount_row(
            "stock_in_hand",
            "Stock-in-Hand",
            amt_dr("Stock-in-Hand"),
            drill={"kind": "closing_stock"},
        ),
        _amount_row(
            "nett_result",
            nett_label,
            nett_dr,
            drill={"kind": "profit_loss"},
        ),
        {
            "key": "working_capital_turnover",
            "label": "Wkg. Capital Turnover",
            "hint": "(Sales Accounts / Working Capital)",
            "kind": "ratio",
            "amount": None,
            "side": "",
            "value": wc_turn_val,
            "display": wc_turn_raw or None,
            "drill": {"kind": "profit_loss"},
            "children": [],
        },
        {
            "key": "inventory_turnover",
            "label": "Inventory Turnover",
            "hint": "(Sales Accounts / Closing Stock)",
            "kind": "ratio",
            "amount": None,
            "side": "",
            "value": inv_turn_val,
            "display": inv_turn_raw or None,
            "drill": {"kind": "profit_loss"},
            "children": [],
        },
    ]

    def ratio_spec(key: str, label: str, hint: str | None, drill: dict):
        disp = raw(label)
        return _ratio_row(
            key,
            label,
            _parse_tally_ratio_number(disp),
            disp or None,
            hint,
            drill=drill,
        )

    principal_ratios = [
        ratio_spec("current_ratio", "Current Ratio", "(Current Assets : Current Liabilities)", {"kind": "balance_sheet"}),
        ratio_spec("quick_ratio", "Quick Ratio", "(Current Assets-Stock-in-Hand : Current Liabilities)", {"kind": "balance_sheet"}),
        ratio_spec("debt_equity_ratio", "Debt/Equity Ratio", "(Loans (Liability) : Capital Account + Nett Profit)", {"kind": "balance_sheet"}),
        ratio_spec("gross_profit_pct", "Gross Profit %", None, {"kind": "profit_loss"}),
        ratio_spec("nett_profit_pct", "Nett Profit %", None, {"kind": "profit_loss"}),
        ratio_spec("operating_cost_pct", "Operating Cost %", "(as percentage of Sales Accounts)", {"kind": "profit_loss"}),
        ratio_spec("receivable_turnover_days", "Recv. Turnover in days", "(payment performance of debtors)", {"kind": "payment_performance", "group": "Sundry Debtors"}),
        ratio_spec("return_on_investment_pct", "Return on Investment %", "(Nett Profit / Capital Account + Nett Profit)", {"kind": "balance_sheet"}),
        ratio_spec("return_on_working_capital_pct", "Return on Wkg. Capital %", "(Nett Profit / Working Capital) %", {"kind": "balance_sheet"}),
    ]

    sales_val = abs(_parse_tally_ratio_number(raw("Sales Accounts")) or 0.0)
    purch_val = abs(_parse_tally_ratio_number(raw("Purchase Accounts")) or 0.0)
    stock_val = abs(_parse_tally_ratio_number(raw("Stock-in-Hand")) or 0.0)

    return {
        "success": True,
        "source": "tally_native",
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "principal_groups": principal_groups,
        "principal_ratios": principal_ratios,
        "basis": {
            "working_capital": round(wc_dr or 0.0, 2),
            "sales": round(sales_val, 2),
            "purchases": round(purch_val, 2),
            "closing_stock": round(stock_val, 2),
            "net_result": round(nett_signed, 2),
            "due_receivable": _parse_tally_ratio_number(due_by_group.get("sundry debtors", "")),
            "due_payable": _parse_tally_ratio_number(due_by_group.get("sundry creditors", "")),
        },
    }


async def fetch_ratio_analysis(
    company_name: str | None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict:
    """
    Live Ratio Analysis for the company and period.

    Reads Tally's native Ratio Analysis report directly first, falling back
    to component report computation only if the native XML is unavailable.
    """
    from app.tally.client import TallyClient
    from app.tally.service import (
        fetch_balance_sheet_report,
        fetch_profit_loss,
    )
    from app.tally.xml_builders.financial import build_native_data_report_request

    # Discover the live period when the caller did not supply one.
    if from_date is None or to_date is None:
        probe = await fetch_profit_loss(company_name=company_name)
        from_date, to_date = _resolve_period(from_date, to_date, probe)

    if from_date > to_date:
        raise ValueError("from_date cannot be later than to_date")

    try:
        native_xml = await TallyClient().send_xml(
            build_native_data_report_request(
                "Ratio Analysis",
                company_name=company_name,
                from_date=from_date,
                to_date=to_date,
            )
        )
        native_report = parse_native_ratio_analysis(native_xml, from_date, to_date)
        if native_report:
            return native_report
    except Exception:
        logger.warning(
            "Ratio Analysis: native report unavailable, falling back to component ratios",
            exc_info=True,
        )

    profit_loss = await fetch_profit_loss(
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
    )
    # The Balance Sheet and group balances are supporting data: if Tally
    # declines either one, still return the Profit & Loss ratios rather
    # than failing the whole screen.
    balance_sheet = {}
    try:
        balance_sheet = await fetch_balance_sheet_report(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
        )
    except Exception:
        logger.warning(
            "Ratio Analysis: Balance Sheet unavailable", exc_info=True
        )

    groups, ledgers = await _load_balances(company_name, to_date)

    group_parents = {
        key: (row.get("parent") or "").strip()
        for key, row in groups.items()
        if row.get("name")
    }
    ledger_parents = {
        key: (row.get("parent") or "").strip()
        for key, row in ledgers.items()
        if row.get("name")
    }

    due_receivable = None
    due_payable = None
    if ledgers:
        debtors = ledgers_under_group(
            ledger_parents, group_parents, "Sundry Debtors"
        )
        creditors = ledgers_under_group(
            ledger_parents, group_parents, "Sundry Creditors"
        )
        if debtors:
            due_receivable = await _due_till_today_for(
                "receivable", company_name, to_date, debtors
            )
        if creditors:
            due_payable = await _due_till_today_for(
                "payable", company_name, to_date, creditors
            )

    # Tally's own receivables days (Group Payment Performance). If the
    # native report is unavailable, build_ratio_analysis falls back to its
    # average-debtors calculation.
    receivable_days = None
    try:
        performance = await fetch_group_payment_performance(
            company_name, from_date, to_date, "Sundry Debtors"
        )
        receivable_days = performance.get("total_days")
    except Exception:
        logger.warning(
            "Ratio Analysis: Payment Performance unavailable", exc_info=True
        )

    return build_ratio_analysis(
        balance_sheet,
        profit_loss,
        groups,
        ledger_parents=ledger_parents,
        group_parents=group_parents,
        due_receivable=due_receivable,
        due_payable=due_payable,
        receivable_days=receivable_days,
        from_date=from_date,
        to_date=to_date,
    )
