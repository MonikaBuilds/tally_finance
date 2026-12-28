"""
Financial report parsers for Tally XML responses.

This module contains parsers for financial reports such as:
- Profit & Loss
- Trial Balance
- Group Summary
- Balance Sheet
- Bill Allocations
- Outstanding / Receivable / Payable reports

The common XML handling functions are kept in common.py so that
this file stays focused on financial report parsing.

Important:
This file currently preserves the behaviour of the original parser.py.
Financial calculation logic is not being redesigned during this
modularization.
"""

import re

from app.financial.calculations import normalize_account_name

from app.tally.parsers.common import (
    parse_xml,
    to_float,
    to_optional_float,
    _text,
    _first_text,
    format_tally_date,
)


_debug_logger = __import__("logging").getLogger(__name__)


def _debug_print(*parts, **_ignored) -> None:
    """Former print() diagnostics: DEBUG level only, never stdout."""
    if _debug_logger.isEnabledFor(10):
        _debug_logger.debug(" ".join(str(part) for part in parts))


_TRADING_PREFIX_RE = re.compile(r"^(add:|less:)\s*", re.IGNORECASE)

_PL_CONTAINER_NAMES = {"cost of sales"}

_PL_TRADING_LEFT_NAMES = {
    "opening stock",
    "purchase accounts",
    "direct expenses",
    "direct expense",
}

_PL_TRADING_RIGHT_NAMES = {
    "sales accounts",
    "direct incomes",
    "direct income",
    "closing stock",
}

_PL_SECTION_LEFT_NAMES = {
    "indirect expenses",
    "indirect expense",
}

_PL_SECTION_RIGHT_NAMES = {
    "indirect incomes",
    "indirect income",
}

_PL_KNOWN_TOP_LEVEL_NAMES = (
    _PL_CONTAINER_NAMES
    | {"sales accounts", "direct incomes", "direct income"}
    | _PL_SECTION_LEFT_NAMES
    | _PL_SECTION_RIGHT_NAMES
)

_PL_PRIMARY_HEADS = (
    _PL_TRADING_LEFT_NAMES
    | _PL_TRADING_RIGHT_NAMES
    | _PL_SECTION_LEFT_NAMES
    | _PL_SECTION_RIGHT_NAMES
)


def _strip_trading_prefix(name):
    return _TRADING_PREFIX_RE.sub("", name or "").strip()


def _pl_base_name(name):
    return re.sub(r":+$", "", _strip_trading_prefix(name)).strip().lower()


def _move_closing_stock_last(rows):
    """
    Tally's raw XML feed emits trading-section rows in a different order
    than Tally's own screen: 'Less: Closing Stock' arrives right after
    Purchase Accounts, before Direct Expenses. But Tally always
    *displays* Closing Stock as the last Dr-side line, after Direct
    Expenses. Re-order the left column to match what Tally shows.
    """
    closing = []
    rest = []

    for row in rows:
        if _strip_trading_prefix(row["name"]).lower() == "closing stock":
            closing.append(row)
        else:
            rest.append(row)

    return rest + closing


# ============================================================
# FINANCIAL REPORT HELPERS
# ============================================================

def _nested_amount_text(node, *tags):
    """
    Read an amount from Tally's nested financial report structure.

    Some Tally reports do not place the amount directly inside a tag.

    For example:

        <DSPCLDRAMT>
            <DSPCLDRAMTA>-6305000.00</DSPCLDRAMTA>
        </DSPCLDRAMT>

    So we first check the nested tag and then fall back to the
    direct value when required.
    """
    if node is None:
        return ""

    for tag in tags:

        nested_value = _text(
            node,
            f"{tag}/{tag}A",
            "",
        )

        if nested_value:
            return nested_value

        direct_value = _text(
            node,
            tag,
            "",
        )

        if direct_value:
            return direct_value

    return ""


def _parse_dspacc_rows(root, preserve_sign=False):
    """
    Parse the common DSPACCNAME / DSPACCINFO structure used by
    Tally's Trial Balance and Group Summary reports.

    Tally provides the account name in DSPACCNAME and the financial
    values in the following DSPACCINFO element.

    This function preserves the behaviour of the original parser.

    preserve_sign:
        False (default, unchanged): every debit/credit value is
        returned as a positive magnitude, exactly as before. Used by
        Group Summary (shared with the Profit & Loss drill-down) -
        left untouched.

        True (Trial Balance only): the debit/credit value is returned
        exactly as Tally's own DSPCLDRAMT/DSPCLDRAMT-style tag sent it,
        sign included. Tally itself sometimes reports a group's
        debit or credit as negative (shown on-screen as "(-)") when
        that group's ledgers net to the opposite of what that column
        normally holds - e.g. this company's Purchase Accounts shows
        as (-)1,68,00,000 Debit, and Current Liabilities shows as
        (-)1,43,21,300 Credit, on the live Tally screen. Parsing this
        with abs() (the old behaviour) silently turned those into
        positive numbers instead of matching Tally.
    """
    rows = []
    pending_name = None

    # DEBUG: exact raw text Tally sent for debit/credit per row, so
    # the correct sign mapping can be worked out from real data
    # instead of guessed. Printed unconditionally (matching this
    # project's existing debug-print convention elsewhere, e.g. the
    # Ledger report) - safe to leave in, and remove once the sign
    # rule is confirmed and implemented for good.
    debug_rows = []

    for node in root.iter():

        if node.tag == "DSPACCNAME":

            name = _first_text(
                node,
                "DSPDISPNAME",
                "NAME",
            )

            if name:
                pending_name = name

            continue

        if node.tag != "DSPACCINFO":
            continue

        # An amount should only be attached to a name that was
        # previously found in DSPACCNAME.
        if pending_name is None:
            continue

        debit_text = _nested_amount_text(
            node,
            "DSPCLDRAMT",
            "DSPDRAMT",
        )

        credit_text = _nested_amount_text(
            node,
            "DSPCLCRAMT",
            "DSPCRAMT",
        )

        if debit_text or credit_text:

            # Read the amount exactly as Tally sent it (sign included).
            # preserve_sign decides, per caller, whether that sign is
            # then kept (Trial Balance) or discarded via abs() (Group
            # Summary / Profit & Loss, unchanged from before) - see the
            # preserve_sign note in this function's docstring.
            debit = to_float(debit_text)
            credit = to_float(credit_text)

            if not preserve_sign:
                debit = abs(debit)
                credit = abs(credit)

            debug_rows.append(
                {
                    "name": pending_name,
                    "debit_text": debit_text,
                    "credit_text": credit_text,
                }
            )

        else:
            # Some Tally report formats provide one signed amount
            # instead of separate debit and credit fields.
            signed_text = (
                _nested_amount_text(
                    node,
                    "DSPCLAMT",
                    "DSPAMOUNT",
                )
                or _first_text(
                    node,
                    "AMOUNT",
                )
            )

            signed_amount = to_float(
                signed_text
            )

            # Preserve the existing fallback behaviour.
            if signed_amount >= 0:
                debit = signed_amount
                credit = 0.0
            else:
                debit = 0.0
                credit = abs(signed_amount)

        rows.append(
            {
                "name": pending_name,
                "debit": debit,
                "credit": credit,
            }
        )

        pending_name = None

    _debug_print("\n========== TRIAL BALANCE / GROUP SUMMARY - RAW SIGN DEBUG ==========")
    for row in debug_rows:
        _debug_print(
            f'{row["name"]!r}: debit_text={row["debit_text"]!r}  '
            f'credit_text={row["credit_text"]!r}'
        )
    _debug_print("========== END RAW SIGN DEBUG ==========\n")

    return rows


# ============================================================
# PROFIT & LOSS
# ============================================================

def parse_profit_loss(xml_text: str):
    """
    Parse Tally's Profit & Loss report.

    Tally sends the account name in DSPACCNAME and its amount in
    the following PLAMT element.

    The existing application also prepares left/right display rows
    and summary values here. That behaviour is intentionally kept
    unchanged during this refactor.
    """
    root = parse_xml(xml_text)

    children = list(root)

    # First convert Tally's DSPACCNAME / PLAMT pairs into a simpler
    # internal list that can be processed by the existing report logic.
    entries = []
    i = 0

    while i < len(children):

        node = children[i]

        if node.tag.upper() != "DSPACCNAME":
            i += 1
            continue

        name = _first_text(
            node,
            "DSPDISPNAME",
            "NAME",
        )

        amount_node = (
            children[i + 1]
            if i + 1 < len(children)
            else None
        )

        main_text = ""
        sub_text = ""

        if (
            amount_node is not None
            and amount_node.tag.upper() == "PLAMT"
        ):
            main_text = _text(
                amount_node,
                "BSMAINAMT",
            )

            sub_text = _text(
                amount_node,
                "PLSUBAMT",
            )

        is_top_level = bool(main_text.strip())
        base_name = _pl_base_name(name)
        is_cost_of_sales = base_name in _PL_CONTAINER_NAMES

        if is_cost_of_sales:
            entries.append(
                {
                    "name": name,
                    "amount": to_float(main_text) if is_top_level else to_float(sub_text),
                    "is_group": True,
                    "is_container": True,
                }
            )
        elif is_top_level:
            # Look at the next account row to determine whether this
            # row is acting as a container for child entries. A sibling
            # top-level P&L row with an empty amount (such as
            # "Cost of Sales :" when Opening Stock == Closing Stock)
            # is not a child of this row.
            j = i + 2
            while (
                j < len(children)
                and children[j].tag.upper() != "DSPACCNAME"
            ):
                j += 1

            next_name = ""
            next_main = ""
            if j < len(children):
                next_name = _first_text(
                    children[j],
                    "DSPDISPNAME",
                    "NAME",
                )
                next_amount_node = (
                    children[j + 1]
                    if j + 1 < len(children)
                    else None
                )
                if (
                    next_amount_node is not None
                    and next_amount_node.tag.upper() == "PLAMT"
                ):
                    next_main = _text(
                        next_amount_node,
                        "BSMAINAMT",
                    )

            is_container = (
                j < len(children)
                and not bool(next_main.strip())
                and _pl_base_name(next_name) not in _PL_KNOWN_TOP_LEVEL_NAMES
            )

            entries.append(
                {
                    "name": name,
                    "amount": to_float(main_text),
                    "is_group": True,
                    "is_container": is_container,
                }
            )
        else:
            entries.append(
                {
                    "name": name,
                    "amount": to_float(sub_text),
                    "is_group": base_name in _PL_PRIMARY_HEADS,
                    "is_container": False,
                }
            )

        i += 2

    # --------------------------------------------------------
    # Separate trading section and P&L section
    # --------------------------------------------------------

    has_trading_content = any(
        entry["is_container"]
        or _pl_base_name(entry["name"]) in (_PL_TRADING_LEFT_NAMES | _PL_TRADING_RIGHT_NAMES)
        for entry in entries
    )

    trading_entries = []
    pl_entries = []

    in_container_children = False
    exited_trading = not has_trading_content

    for entry in entries:

        if entry["is_container"]:
            in_container_children = True
            continue

        entry_base = _pl_base_name(entry["name"])
        if entry_base in (_PL_SECTION_LEFT_NAMES | _PL_SECTION_RIGHT_NAMES):
            in_container_children = False
            exited_trading = True
        elif (
            entry["is_group"]
            and in_container_children
            and entry_base not in (_PL_TRADING_LEFT_NAMES | _PL_TRADING_RIGHT_NAMES)
        ):
            in_container_children = False
            exited_trading = True

        if exited_trading:
            pl_entries.append(entry)
        else:
            trading_entries.append(entry)

    def _rendered_row(entry):
        """
        Convert an internal entry into the left/right row structure
        expected by the existing frontend.

        'Less:' is a real operator, not decoration - it means "subtract
        from whichever side the raw sign would put it on", which is the
        same as placing it on the *opposite* side. 'Add:' needs no
        special handling; a naturally positive/negative amount already
        lands on the correct side by sign alone. Zero-amount rows use
        the account's natural P&L side (Expenditure vs Income) so empty
        expense heads do not get placed under Income.
        """
        is_less = (entry["name"] or "").strip().lower().startswith("less:")
        entry_base = _pl_base_name(entry["name"])

        if abs(entry["amount"]) < 1e-9:
            if entry_base in (_PL_TRADING_LEFT_NAMES | _PL_SECTION_LEFT_NAMES):
                side = "left"
            elif entry_base in (_PL_TRADING_RIGHT_NAMES | _PL_SECTION_RIGHT_NAMES):
                side = "right"
            else:
                side = "left" if is_less else "right"
        else:
            naive_side = (
                "right"
                if entry["amount"] > 0
                else "left"
            )
            side = (
                ("left" if naive_side == "right" else "right")
                if is_less
                else naive_side
            )

        row = {
            "name": entry["name"],
            "amount": round(
                abs(entry["amount"]),
                2,
            ),
            "is_group": entry["is_group"],
        }

        return side, row

    def _split(entry_list):
        """
        Split report entries into the existing left and right columns.
        """
        left = []
        right = []

        for entry in entry_list:

            side, row = _rendered_row(
                entry
            )

            if side == "right":
                right.append(row)
            else:
                left.append(row)

        return left, right

    left_rows = []
    right_rows = []

    # --------------------------------------------------------
    # Trading section
    # --------------------------------------------------------

    trading_income_total = 0.0
    trading_expense_total = 0.0
    gross_result = None

    if trading_entries:

        trading_left, trading_right = _split(
            trading_entries
        )

        trading_left = _move_closing_stock_last(
            trading_left
        )

        total_left = round(
            sum(
                row["amount"]
                for row in trading_left
            ),
            2,
        )

        total_right = round(
            sum(
                row["amount"]
                for row in trading_right
            ),
            2,
        )

        trading_income_total = total_right
        trading_expense_total = total_left

        gross_result = round(
            total_right - total_left,
            2,
        )

        if gross_result >= 0:

            trading_left.append(
                {
                    "name": "Gross Profit c/o",
                    "amount": gross_result,
                    "is_group": True,
                }
            )

            carry_row = {
                "name": "Gross Profit b/f",
                "amount": gross_result,
                "is_group": True,
            }

            carry_side = "right"

        else:

            trading_right.append(
                {
                    "name": "Gross Loss c/o",
                    "amount": abs(gross_result),
                    "is_group": True,
                }
            )

            carry_row = {
                "name": "Gross Loss b/f",
                "amount": abs(gross_result),
                "is_group": True,
            }

            carry_side = "left"

        # Tally shows an unlabelled subtotal row right after the trading
        # section, on both sides, before the Indirect Expenses / P&L
        # section starts. It's guaranteed to be equal on both sides by
        # construction (that's exactly what Gross Profit c/o balances),
        # so one shared amount serves both columns.
        trading_subtotal = round(
            sum(
                row["amount"]
                for row in trading_left
            ),
            2,
        )

        left_rows.extend(
            trading_left
        )

        left_rows.append(
            {
                "name": "",
                "amount": trading_subtotal,
                "is_group": True,
                "is_subtotal": True,
            }
        )

        right_rows.extend(
            trading_right
        )

        right_rows.append(
            {
                "name": "",
                "amount": trading_subtotal,
                "is_group": True,
                "is_subtotal": True,
            }
        )

    else:
        carry_row = None
        carry_side = None

    # --------------------------------------------------------
    # Profit & Loss section
    # --------------------------------------------------------

    pl_left, pl_right = _split(
        pl_entries
    )

    indirect_expenses_amount = 0.0

    for entry in pl_entries:

        if (
            normalize_account_name(
                entry["name"]
            )
            == "indirect expenses"
        ):
            indirect_expenses_amount = abs(
                entry["amount"]
            )

    # Carry the gross result into the P&L section. Tally prints the
    # "Gross Profit/Loss b/f" line first in this section, above
    # Indirect Expenses / Indirect Incomes - not after them.
    if carry_row is not None:

        if carry_side == "right":
            pl_right.insert(0, carry_row)
        else:
            pl_left.insert(0, carry_row)

    total_pl_left = round(
        sum(
            row["amount"]
            for row in pl_left
        ),
        2,
    )

    total_pl_right = round(
        sum(
            row["amount"]
            for row in pl_right
        ),
        2,
    )

    net_result = round(
        total_pl_right - total_pl_left,
        2,
    )

    if net_result >= 0:

        pl_left.append(
            {
                "name": "Net Profit",
                "amount": net_result,
                "is_group": True,
            }
        )

    else:

        pl_right.append(
            {
                "name": "Nett Loss",
                "amount": abs(net_result),
                "is_group": True,
            }
        )

    left_rows.extend(pl_left)
    right_rows.extend(pl_right)

    final_total_left = round(
        sum(
            row["amount"]
            for row in pl_left
        ),
        2,
    )

    final_total_right = round(
        sum(
            row["amount"]
            for row in pl_right
        ),
        2,
    )

    return {
        "success": True,
        "left": left_rows,
        "right": right_rows,
        "total_left": final_total_left,
        "total_right": final_total_right,
        "summary": {
            "trading_income_total": trading_income_total,
            "trading_expense_total": trading_expense_total,
            "gross_result": gross_result,
            "indirect_expenses_amount": indirect_expenses_amount,
            "net_result": net_result,
        },
    }


# ============================================================
# NEGATIVE LEDGERS
# ============================================================

def parse_negative_ledgers(xml_text: str):
    """Parse Tally's Negative Ledgers exception report."""
    root = parse_xml(xml_text)
    rows = _parse_dspacc_rows(root, preserve_sign=True)

    normalized = []
    for row in rows:
        debit = float(row.get("debit") or 0)
        credit = float(row.get("credit") or 0)
        normalized.append(
            {
                "name": row.get("name") or "",
                "debit": round(abs(debit), 2) if abs(debit) >= 0.005 else 0.0,
                "credit": round(abs(credit), 2) if abs(credit) >= 0.005 else 0.0,
            }
        )

    return {
        "success": True,
        "rows": normalized,
        "count": len(normalized),
    }


# ============================================================
# GROUP LIST
# ============================================================

def parse_group_list(xml_text: str):
    """Return every Tally group with its parent group name."""
    root = parse_xml(xml_text)

    groups = []
    seen = set()

    for node in root.findall(".//GROUP"):
        name = (node.get("NAME") or _text(node, "NAME") or "").strip()
        if not name:
            continue

        key = name.casefold()
        if key in seen:
            continue
        seen.add(key)

        groups.append(
            {
                "name": name,
                "parent": (_text(node, "PARENT") or "").strip(),
            }
        )

    return {
        "success": True,
        "groups": groups,
        "count": len(groups),
    }


# ============================================================
# TRIAL BALANCE
# ============================================================

def parse_trial_balance(xml_text: str):
    """
    Parse Tally's Trial Balance report.

    Trial Balance uses separate debit and credit fields.
    """
    root = parse_xml(xml_text)

    rows = _parse_dspacc_rows(
        root,
        # preserve_sign is temporarily False again: an initial attempt
        # to pass Tally's raw DSPCLDRAMT/DSPCLCRAMT sign straight
        # through (preserve_sign=True) was tested against the live
        # server and got MORE rows wrong than it fixed (Current
        # Liabilities Debit, Current Assets Debit+Credit, Purchase
        # Accounts Debit, Direct/Indirect Expenses Debit all came out
        # with the wrong sign - only Loans, Sales and Current
        # Liabilities Credit were right). So Tally's raw tag sign does
        # NOT map 1:1 onto the "(-)" shown on screen, confirming the
        # concern already raised above. Flip this back to True only
        # once the correct mapping has been worked out from the
        # debug_rows console output above (see chat/README) - guessing
        # a third time is not worth the risk of a wrong TB going live.
        preserve_sign=False,
    )

    return {
        "success": True,
        "rows": rows,
        "count": len(rows),
    }


def parse_trial_balance_opening_difference(html_text: str) -> dict | None:
    """
    Extract Tally's 'Difference in opening balances' row from Trial Balance HTML
    when Tally's XML export omits that synthetic balancing row.
    """
    import re
    from html import unescape as html_unescape

    if not html_text or "difference in opening balances" not in html_text.casefold():
        return None

    for tr in re.findall(r"<TR[^>]*>(?:(?!</TR>)(?!<TR[^>]*>).)*?</TR>", html_text, re.S | re.I):
        if "difference in opening balances" not in tr.casefold():
            continue
        right_cells = re.findall(
            r'<TD[^>]*Align=["\']?Right["\']?[^>]*>(.*?)</TD>',
            tr,
            re.S | re.I,
        )
        if len(right_cells) < 2:
            continue

        def _parse_cell(cell_html: str) -> float:
            cleaned = html_unescape(re.sub(r"<[^>]+>", "", cell_html))
            cleaned = cleaned.replace("\xa0", "").replace(",", "").strip()
            if not cleaned:
                return 0.0
            if cleaned.startswith("(-)"):
                cleaned = "-" + cleaned[3:].strip()
            return round(abs(to_float(cleaned)), 2)

        debit = _parse_cell(right_cells[0])
        credit = _parse_cell(right_cells[1])
        if debit > 0 or credit > 0:
            return {
                "name": "Difference in opening balances",
                "debit": debit,
                "credit": credit,
            }
    return None


# ============================================================
# GROUP SUMMARY
# ============================================================

def parse_group_summary(
    xml_text: str,
    group_name: str | None = None,
):
    """
    Parse a Tally Group Summary report.

    This report is commonly used when drilling down into a financial
    group such as Indirect Expenses.
    """
    root = parse_xml(xml_text)

    rows = _parse_dspacc_rows(
        root
    )

    # Tally's own Group Summary footer sums the magnitude of each
    # row's debit/credit, even though a row itself can show a
    # negative ("(-)") amount when that account's true balance runs
    # the other way (e.g. Sundry Creditors showing a negative credit
    # because it actually carries a debit balance) - verified against
    # a live Tally screen: Duties & Taxes 13,33,800 + Provisions
    # 2,05,000 + Sundry Creditors (-)1,58,60,100 still totals
    # 1,73,98,900, not a netted 0. Summing abs() here matches that;
    # summing the signed values would not.
    total_debit = round(
        sum(
            abs(row["debit"])
            for row in rows
        ),
        2,
    )

    total_credit = round(
        sum(
            abs(row["credit"])
            for row in rows
        ),
        2,
    )

    return {
        "success": True,
        "group_name": group_name,
        "rows": rows,
        "count": len(rows),
        "total_debit": total_debit,
        "total_credit": total_credit,
    }


# ============================================================
# BALANCE SHEET
# ============================================================

def parse_balance_sheet(xml_text: str):
    """
    Parse rows returned by Tally's Balance Sheet report.
    """
    root = parse_xml(xml_text)

    # Native Balance Sheet names and amounts are adjacent siblings.
    # Keep blank/missing amounts attached to their own account, not the next one.
    native_amounts = {}
    for parent in root.iter():
        children = list(parent)
        for index, child in enumerate(children):
            if child.tag != "BSNAME":
                continue
            account = child.find("DSPACCNAME")
            if account is None:
                continue
            sibling = children[index + 1] if index + 1 < len(children) else None
            native_amounts[account] = (
                sibling.findtext("BSMAINAMT")
                if sibling is not None and sibling.tag == "BSAMT"
                else None
            )

    rows = []

    for node in root.findall(
        ".//DSPACCNAME"
    ):

        name = _first_text(
            node,
            "DSPDISPNAME",
            "NAME",
        )

        if not name:
            continue

        amount = native_amounts[node] if node in native_amounts else _first_text(
            node,
            "DSPCLAMT",
            "DSPAMOUNT",
            "AMOUNT",
        )

        rows.append(
            {
                "name": name,
                "amount": to_optional_float(amount),
            }
        )

    return {
        "success": True,
        "rows": rows,
        "count": len(rows),
    }


# ============================================================
# BALANCE SHEET - structured (two-sided) report
#
# parse_balance_sheet() above is kept exactly as it was because the
# chatbot tool still calls it. It looks for the amount *inside* the
# DSPACCNAME element, but Tally sends the amount in the sibling
# BSAMT element that follows it (BSMAINAMT / BSSUBAMT) - which is why
# the Balance Sheet page showed 0 for every line. This function reads
# the real structure and returns the Liabilities | Assets layout Tally
# itself shows.
# ============================================================

# Tally reports credit balances as positive and debit balances as
# negative (the same convention parse_profit_loss() relies on: a
# positive amount lands on the credit/right side, a negative amount on
# the debit/left side). On the Balance Sheet a credit balance sits on
# the Liabilities side and a debit balance on the Assets side.
# If the raw dump printed by parse_balance_sheet_report() ever shows
# the opposite sign convention on a given Tally build, flip this one
# flag - nothing else needs to change.
BS_CREDIT_IS_POSITIVE = True

# Sub-lines Tally prints under a Balance Sheet line (e.g. under
# "Profit & Loss A/c"). They have no amount of their own when the
# amount is blank, so they cannot be told apart from a top-level line
# by the amount alone.
_BS_CHILD_NAMES = {"opening balance", "current period"}

# Reserved Tally primary groups whose nature is Assets. Used ONLY to
# choose a side for a line whose amount is zero/blank (a non-zero
# amount is always placed by its sign). Everything else defaults to
# Liabilities, e.g. "Capital Account" with no balance.
_BS_ASSET_GROUPS = {
    "fixed assets",
    "investments",
    "current assets",
    "misc. expenses (asset)",
    "misc expenses (asset)",
}

_BS_DIFFERENCE_NAME = "difference in opening balances"


def _bs_display_rank(name):
    """
    Where Tally prints a line on its side of the Balance Sheet: the
    primary groups first (in the order Tally sends them), then
    "Profit & Loss A/c", then "Difference in opening balances" last.
    Tally's raw XML feed does not always keep that order (it can send
    Profit & Loss A/c ahead of Current Assets), so the lines are
    re-ordered to what Tally shows on screen. sorted() is stable, so
    every other line keeps the order Tally sent.
    """
    key = _bs_key(name)

    if key == _BS_DIFFERENCE_NAME:
        return 2

    if key.startswith("profit & loss") or key.startswith("profit and loss"):
        return 1

    return 0


def _bs_key(name):
    return re.sub(r"\s+", " ", (name or "").strip()).lower()


def parse_balance_sheet_report(xml_text: str):
    """
    Parse Tally's Balance Sheet report into Liabilities and Assets.

    Tally sends, for every line, a DSPACCNAME element (the name)
    followed by a BSAMT element holding BSMAINAMT (the line's amount)
    and/or BSSUBAMT (the amount of a sub-line). Every value comes from
    that response; nothing is hardcoded.

    Returns:
        {
          "success": True,
          "liabilities": [ {name, amount, is_group, children:[...] } ],
          "assets":      [ ... ],
          "total_liabilities": float,
          "total_assets": float,
          "difference": float,     # total_liabilities - total_assets
        }

    Amounts are positive magnitudes; the side a line sits on already
    says whether it is a credit or a debit balance. A sub-line's
    amount is signed relative to its parent (negative = opposite
    direction, shown by Tally as "(-)").
    """
    root = parse_xml(xml_text)

    # ---- 1. Pair every name with the amount element that follows ----
    raw = []
    pending_name = None

    for node in root.iter():
        tag = (node.tag or "").upper()

        if tag == "DSPACCNAME":
            name = _first_text(node, "DSPDISPNAME", "NAME")
            pending_name = name or None
            continue

        if tag != "BSAMT" or pending_name is None:
            continue

        raw.append(
            {
                "name": pending_name,
                "main_text": _text(node, "BSMAINAMT"),
                "sub_text": _text(node, "BSSUBAMT"),
            }
        )
        pending_name = None

    # Same convention as the other financial fetchers: leave the raw
    # values in the console so signs can be checked against Tally.
    _debug_print("\n========== BALANCE SHEET - RAW LINES ==========")
    for item in raw:
        _debug_print(
            f'{item["name"]!r}: BSMAINAMT={item["main_text"]!r}  '
            f'BSSUBAMT={item["sub_text"]!r}'
        )
    _debug_print("========== END BALANCE SHEET - RAW LINES ==========\n")

    # ---- 2. Group sub-lines under their parent line ----
    lines = []

    for item in raw:
        has_main = bool(item["main_text"].strip())
        has_sub = bool(item["sub_text"].strip())

        is_child = bool(lines) and (
            (has_sub and not has_main)
            or (not has_main and _bs_key(item["name"]) in _BS_CHILD_NAMES)
        )

        if is_child:
            lines[-1]["children"].append(
                {
                    "name": item["name"],
                    "raw": to_float(item["sub_text"]),
                    "has_amount": has_sub,
                }
            )
            continue

        lines.append(
            {
                "name": item["name"],
                "raw": to_float(item["main_text"]),
                "has_amount": has_main,
                "children": [],
            }
        )

    # ---- 3. Put each line on its side ----
    liabilities = []
    assets = []

    for line in lines:
        signed = line["raw"] if BS_CREDIT_IS_POSITIVE else -line["raw"]
        # signed > 0 : credit balance  -> Liabilities side
        # signed < 0 : debit balance   -> Assets side

        if signed > 0:
            side = "liabilities"
        elif signed < 0:
            side = "assets"
        else:
            side = (
                "assets"
                if _bs_key(line["name"]) in _BS_ASSET_GROUPS
                else "liabilities"
            )

        direction = 1 if signed >= 0 else -1

        row = {
            "name": line["name"],
            "amount": round(abs(signed), 2),
            "is_group": True,
            "children": [
                {
                    "name": child["name"],
                    # Relative to the parent: same direction = positive.
                    # None when Tally left the sub-line blank.
                    "amount": (
                        round(
                            (child["raw"] if BS_CREDIT_IS_POSITIVE else -child["raw"])
                            * direction,
                            2,
                        )
                        if child["has_amount"]
                        else None
                    ),
                    "is_group": False,
                }
                for child in line["children"]
            ],
        }

        (liabilities if side == "liabilities" else assets).append(row)

    total_liabilities = round(sum(r["amount"] for r in liabilities), 2)
    total_assets = round(sum(r["amount"] for r in assets), 2)

    # ---- 4. Difference in opening balances ----
    # Tally shows this line itself when the opening balances do not
    # tally, as the figure that makes the two sides equal. If the
    # export already carried it, it was placed above like any other
    # line and the sides already balance. If it did not, derive it
    # from the two totals in exactly the way Tally defines it.
    has_difference_line = any(
        _bs_key(r["name"]) == _BS_DIFFERENCE_NAME
        for r in liabilities + assets
    )

    gap = round(total_liabilities - total_assets, 2)

    if not has_difference_line and abs(gap) >= 0.01:
        derived = {
            "name": "Difference in opening balances",
            "amount": abs(gap),
            "is_group": True,
            "children": [],
            "derived": True,
        }

        if gap < 0:
            liabilities.append(derived)
            total_liabilities = round(total_liabilities + abs(gap), 2)
        else:
            assets.append(derived)
            total_assets = round(total_assets + abs(gap), 2)

    liabilities = sorted(liabilities, key=lambda r: _bs_display_rank(r["name"]))
    assets = sorted(assets, key=lambda r: _bs_display_rank(r["name"]))

    return {
        "success": True,
        "liabilities": liabilities,
        "assets": assets,
        "total_liabilities": total_liabilities,
        "total_assets": total_assets,
        "difference": round(total_liabilities - total_assets, 2),
        "count": len(liabilities) + len(assets),
    }


# ============================================================
# BILL ALLOCATIONS
# ============================================================

def parse_bill_allocations(xml_text: str):
    """
    Parse bill/voucher information returned by Tally.

    Values are read from the voucher XML and returned in the same
    structure expected by the existing application.
    """
    root = parse_xml(xml_text)

    rows = []

    for voucher in root.findall(".//VOUCHER"):
        voucher_date = format_tally_date(_text(voucher, "DATE"))
        voucher_type = _text(voucher, "VOUCHERTYPENAME")
        voucher_number = _text(voucher, "VOUCHERNUMBER")
        guid = _text(voucher, "GUID")
        party = _first_text(voucher, "PARTYLEDGERNAME", "PARTYNAME")
        is_cancelled = _text(voucher, "ISCANCELLED").strip().casefold() == "yes"
        is_deleted = _text(voucher, "ISDELETED").strip().casefold() == "yes"

        ledger_nodes = []
        seen_ledgers = set()
        for path in ("./ALLLEDGERENTRIES.LIST", "./LEDGERENTRIES.LIST"):
            for ledger in voucher.findall(path):
                if id(ledger) not in seen_ledgers:
                    seen_ledgers.add(id(ledger))
                    ledger_nodes.append(ledger)

        for ledger in ledger_nodes:
            ledger_party = _first_text(ledger, "LEDGERNAME", "LEDGER") or party
            for allocation in ledger.findall(".//BILLALLOCATIONS.LIST"):
                reference = _first_text(allocation, "NAME", "BILLREF").strip()
                if not reference:
                    continue

                rows.append({
                    "party": ledger_party,
                    "bill_reference": reference,
                    "bill_date": format_tally_date(
                        _first_text(allocation, "BILLDATE")
                    ) or voucher_date,
                    "voucher_date": voucher_date,
                    "voucher_type": voucher_type,
                    "voucher_number": voucher_number,
                    "bill_type": _first_text(allocation, "BILLTYPE"),
                    "amount": to_float(_first_text(allocation, "AMOUNT")),
                    "guid": guid,
                    "is_cancelled": is_cancelled,
                    "is_deleted": is_deleted,
                })

    return {
        "success": True,
        "rows": rows,
        "count": len(rows),
    }


# ============================================================
# OUTSTANDING / RECEIVABLE / PAYABLE
# ============================================================

class OutstandingResult(list):
    def __init__(self, items, report_type="receivable"):
        super().__init__(items)
        self.report_type = report_type
        self.success = True
        self.rows = items
        self.count = len(items)

    def get(self, key, default=None):
        if key == "rows":
            return self
        if key == "count":
            return len(self)
        if key == "success":
            return True
        if key == "report_type":
            return self.report_type
        return default


def parse_outstanding_report(
    xml_text: str,
    report_type: str = "receivable",
):
    """
    Parse Tally's outstanding report.

    Supports native BILLFIXED bill collections and DSPACCNAME rows.
    Returns an OutstandingResult list compatible with both dict and list consumers.
    """
    root = parse_xml(xml_text)
    children = list(root)
    bills = []

    # 1. Native Tally Bills Receivable / Bills Payable (BILLFIXED)
    for i, child in enumerate(children):
        if child.tag.upper() == "BILLFIXED":
            party = _first_text(child, "BILLPARTY", "PARTY", "NAME") or ""
            ref = _first_text(child, "BILLREF", "REF") or ""
            bdate = format_tally_date(_first_text(child, "BILLDATE", "DATE"))
            amount = 0.0
            due_date = None
            overdue_days = 0

            for j in range(i + 1, min(i + 6, len(children))):
                sib = children[j]
                stag = sib.tag.upper()
                if stag == "BILLFIXED":
                    break
                if stag in ("BILLCL", "DSPCLAMT", "AMOUNT"):
                    amount = abs(to_float(sib.text or "0"))
                elif stag in ("BILLDUE", "DUEDATE"):
                    due_date = format_tally_date(sib.text)
                elif stag in ("BILLOVERDUE", "OVERDUEDAYS"):
                    overdue_days = int(to_float(sib.text or "0"))

            bills.append({
                "party": party,
                "bill_reference": ref,
                "bill_date": bdate,
                "outstanding_amount": amount,
                "due_date": due_date,
                "overdue_days": overdue_days,
                "type": report_type,
            })

    if bills:
        return OutstandingResult(bills, report_type=report_type)

    # 2. Legacy / alternative DSPACCNAME report structure
    rows = []
    for node in root.findall(".//DSPACCNAME"):
        name = _first_text(node, "DSPDISPNAME", "NAME")
        if not name:
            continue
        amount = _first_text(node, "DSPCLAMT", "DSPAMOUNT", "AMOUNT")
        rows.append({
            "party": name,
            "name": name,
            "bill_reference": "",
            "bill_date": None,
            "due_date": None,
            "overdue_days": 0,
            "outstanding_amount": to_float(amount),
            "amount": to_float(amount),
            "type": report_type,
        })

    return OutstandingResult(rows, report_type=report_type)
