"""
Account Books reports router:
Cash/Bank Book(s), Ledger index, Group Summary/Vouchers, and Accounting Registers
matching Gateway of Tally > Display More Reports > Account Books.

All amounts, balances, and vouchers are read directly from Tally XML responses
without recalculation or hardcoding.
"""

import asyncio
import logging
from datetime import date
from xml.etree import ElementTree as ET

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.reports.common import (
    _cached_report,
    _check_format,
    _check_period,
    _period_label,
    _safe_name,
    _spec_response,
)
from app.export import report_specs as specs
from app.export.invoke import invoke_endpoint
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.dashboard import (
    checked_xml,
    collection_request,
    parse_native_table,
    report_request,
)
from app.tally.native_reports import (
    BANK_GROUPS,
    CASH_GROUP,
    dr_cr,
    fetch_native_balances,
    ledgers_under_groups,
)
from app.tally.parsers.common import parse_xml
from app.tally.parsers.day_book import parse_day_book
from app.tally.parsers.inventory_registers import build_register_months
from app.tally.parsers.ledger import financial_year_bounds
from app.tally.service import client as tally_client, clip_vouchers, fetch_day_book
from app.tally.xml_builders.common import _date_variable, build_company_variable
from app.tally.xml_builders.financial import build_profit_loss_request
from app.tally.xml_builders.inventory import build_account_register_vouchers_request
from app.tally.xml_builders.ledger import build_voucher_type_order_request

logger = logging.getLogger(__name__)

router = APIRouter()

ACCOUNT_REGISTERS = {
    "contra": {
        "title": "Contra Register",
        "voucher_type": "Contra",
        "filename": "contra_register",
        "show_amounts": False,
        "swap_sides": False,
    },
    "payment": {
        "title": "Payment Register",
        "voucher_type": "Payment",
        "filename": "payment_register",
        "show_amounts": False,
        "swap_sides": False,
    },
    "receipt": {
        "title": "Receipt Register",
        "voucher_type": "Receipt",
        "filename": "receipt_register",
        "show_amounts": False,
        "swap_sides": False,
    },
    "sales": {
        "title": "Sales Register",
        "voucher_type": "Sales",
        "filename": "sales_register",
        "show_amounts": True,
        "swap_sides": True,
    },
    "purchase": {
        "title": "Purchase Register",
        "voucher_type": "Purchase",
        "filename": "purchase_register",
        "show_amounts": True,
        "swap_sides": True,
    },
    "journal": {
        "title": "Journal Register",
        "voucher_type": "Journal",
        "filename": "journal_register",
        "show_amounts": False,
        "swap_sides": False,
    },
    "debit-note": {
        "title": "Debit Note Register",
        "voucher_type": "Debit Note",
        "filename": "debit_note_register",
        "show_amounts": False,
        "swap_sides": True,
    },
    "credit-note": {
        "title": "Credit Note Register",
        "voucher_type": "Credit Note",
        "filename": "credit_note_register",
        "show_amounts": False,
        "swap_sides": True,
    },
}

CASH_BANK_COLUMNS = [
    {"key": "particulars", "label": "Particulars"},
    {"key": "group", "label": "Group"},
    {"key": "debit", "label": "Debit", "align": "right"},
    {"key": "credit", "label": "Credit", "align": "right"},
]

_VOUCHER_TYPE_LABEL = "Voucher Type"
_VOUCHER_NUMBER_LABEL = "Voucher No."

GROUP_VOUCHER_COLUMNS = [
    {"key": "date", "label": "Date"},
    {"key": "particulars", "label": "Particulars"},
    {"key": "voucher_type", "label": _VOUCHER_TYPE_LABEL},
    {"key": "voucher_number", "label": _VOUCHER_NUMBER_LABEL},
    {"key": "debit", "label": "Debit", "align": "right"},
    {"key": "credit", "label": "Credit", "align": "right"},
]

_VOUCHER_EXPORT_COLUMNS = [
    specs.col("date", "Date", "date"),
    specs.col("particulars", "Particulars"),
    specs.col("voucher_type", _VOUCHER_TYPE_LABEL),
    specs.col("voucher_number", _VOUCHER_NUMBER_LABEL),
    specs.col("debit", "Debit", "amount", blank_zero=True),
    specs.col("credit", "Credit", "amount", blank_zero=True),
]

# Derived single source of truth for registers displaying Debit / Credit / Closing Balance.
AMOUNT_REGISTERS = frozenset(
    key for key, cfg in ACCOUNT_REGISTERS.items() if cfg.get("show_amounts")
)

ACCOUNT_REGISTER_COLUMNS = [
    {"key": "month", "label": "Particulars"},
    {"key": "total_vouchers", "label": "Total Vouchers", "align": "right"},
    {"key": "cancelled_vouchers", "label": "(cancelled)", "align": "right"},
]

ACCOUNT_AMOUNT_REGISTER_COLUMNS = [
    {"key": "month", "label": "Particulars"},
    {"key": "debit", "label": "Debit", "align": "right"},
    {"key": "credit", "label": "Credit", "align": "right"},
    {"key": "closing_balance", "label": "Closing Balance", "align": "right"},
]


async def _default_period(
    from_date: date | None,
    to_date: date | None,
    company_name: str | None = None,
    current_user: UserContext | None = None,
) -> tuple[date, date]:
    if from_date and to_date:
        return from_date, to_date
    if current_user is not None:
        from app.api.reports.ledgers import _company_financial_year

        fy_start, fy_end = await _company_financial_year(company_name, current_user)
        if fy_start and fy_end:
            return from_date or fy_start, to_date or fy_end
    fy_start, fy_end = financial_year_bounds(date.today())
    return from_date or fy_start, to_date or fy_end


def _split_dr_cr(amount: float | None) -> tuple[float | None, float | None]:
    abs_amt, side = dr_cr(amount)
    if abs_amt is None or abs_amt == 0:
        return None, None
    return (abs_amt, None) if side == "Dr" else (None, abs_amt)


def _get_account_register(register_key: str) -> dict:
    register = ACCOUNT_REGISTERS.get(register_key)
    if not register:
        raise HTTPException(status_code=404, detail="Unknown Account Books register")
    return register


def _paginate(items: list[dict], page: int | None, page_size: int) -> tuple[list[dict], dict]:
    total = len(items)
    # Guard against FastAPI Query(...) defaults when endpoint functions are awaited directly (e.g. export routes).
    clean_size = page_size if isinstance(page_size, int) and not isinstance(page_size, bool) else 50
    clean_page = page if isinstance(page, int) and not isinstance(page, bool) else None
    if clean_page is None:
        return items, {"total": total, "page": 1, "page_size": total or clean_size, "total_pages": 1}
    safe_size = max(1, min(clean_size, 500))
    total_pages = max(1, (total + safe_size - 1) // safe_size)
    safe_page = max(1, min(clean_page, total_pages))
    start_idx = (safe_page - 1) * safe_size
    return items[start_idx : start_idx + safe_size], {
        "total": total,
        "page": safe_page,
        "page_size": safe_size,
        "total_pages": total_pages,
    }


async def _get_shared_day_book(
    company_name: str | None,
    current_user: UserContext,
    start: date,
    end: date,
    force_refresh: bool = False,
    refresh: str | int | None = None,
) -> dict:
    """
    Shared cached Day Book for (company, start, end) so switching between
    Registers, Group Vouchers, and Voucher Clarification reuses one Tally fetch.
    """
    cache_res = await _cached_report(
        report_name="account_books_day_book_v3",
        company_name=company_name,
        current_user=current_user,
        params={"from_date": start.isoformat(), "to_date": end.isoformat()},
        fetcher=lambda: fetch_day_book(
            company_name=company_name,
            from_date=start,
            to_date=end,
        ),
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="day_book",
    )
    return cache_res.data or {}


# ============================================================
# TALLY CURRENT PERIOD AND GROUP ALIASES
# ============================================================

async def _tally_current_period(
    company_name: str | None,
    current_user: UserContext,
    force_refresh: bool = False,
    refresh: str | int | None = None,
) -> tuple[date, date]:
    """
    The period Tally itself is working in. No dates are sent, so Tally's
    Profit & Loss uses its own period and prints it in the HTML header.
    Falls back to the company's financial year if it cannot be read.
    """
    async def _fetch():
        raw = await tally_client.send_xml(
            report_request(
                build_profit_loss_request(company_name=company_name),
                html=True,
            )
        )
        table = parse_native_table(raw)
        if not (table.get("from_date") and table.get("to_date")):
            raise ValueError("Tally did not print its current period")
        return {"from": table["from_date"], "to": table["to_date"]}

    try:
        cache_res = await _cached_report(
            report_name="account_books_current_period",
            company_name=company_name,
            current_user=current_user,
            params={},
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="ledger_list",
        )
        period = cache_res.data
        return date.fromisoformat(period["from"]), date.fromisoformat(period["to"])
    except Exception as exc:
        logger.warning("Tally current period unavailable, using financial year: %r", exc)
        return await _default_period(None, None, company_name, current_user)


async def _resolve_period(
    from_date: date | None,
    to_date: date | None,
    company_name: str | None,
    current_user: UserContext,
    force_refresh: bool = False,
    refresh: str | int | None = None,
) -> tuple[date, date]:
    """Dates chosen by the user win; missing ones come from Tally."""
    if from_date and to_date:
        return from_date, to_date
    start, end = await _tally_current_period(
        company_name, current_user, force_refresh, refresh
    )
    return from_date or start, to_date or end


async def _fetch_group_aliases(
    company_name: str | None,
    as_of: date,
) -> dict[str, list[str]]:
    """
    Alias names of each group (e.g. "Bank OCC A/c" for "Bank OD A/c"),
    which Tally's "List of Groups" shows as separate entries. An empty
    result on failure leaves the group list itself unaffected.
    """
    try:
        root = ET.fromstring(collection_request(company_name, as_of, "group"))
        root.find(".//COLLECTION/FETCH").text = "NAME,LANGUAGENAME"
        raw = await tally_client.send_xml(ET.tostring(root, encoding="unicode"))

        aliases: dict[str, list[str]] = {}
        for node in checked_xml(raw).findall(".//GROUP"):
            name = (node.get("NAME") or node.findtext("NAME") or "").strip()
            seen = {name.casefold()}
            for item in node.findall(".//LANGUAGENAME.LIST/NAME.LIST/NAME"):
                alias = (item.text or "").strip()
                if name and alias and alias.casefold() not in seen:
                    seen.add(alias.casefold())
                    aliases.setdefault(name.casefold(), []).append(alias)
        return aliases
    except Exception as exc:
        logger.warning("Group aliases unavailable: %r", exc)
        return {}


# ============================================================
# 1. CASH / BANK BOOK(S)
# ============================================================

@router.get("/account-books/cash-bank")
async def get_cash_bank_books(
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """
    Cash/Bank Summary directly from Tally Group & Ledger collections.
    Returns Cash-in-Hand, Bank Accounts, and Bank OD A/c ledgers with
    Tally's own closing balances (Dr/Cr).
    """
    as_of = to_date or date.today()

    async def _fetch():
        groups, ledgers = await asyncio.gather(
            fetch_native_balances("group", company_name, as_of),
            fetch_native_balances("ledger", company_name, as_of),
        )
        target_roots = {CASH_GROUP, *BANK_GROUPS}
        matched = ledgers_under_groups(groups, ledgers, target_roots)

        group_by_name = {
            (g.get("reserved_name") or g.get("name") or "").casefold(): g
            for g in groups
        }

        grouped_sections: dict[str, dict] = {}
        rows: list[dict] = []

        for ledger, root_group in matched:
            section_key = root_group
            if section_key not in grouped_sections:
                tally_group = group_by_name.get(root_group.casefold()) or {}
                g_amt = tally_group.get("amount")
                if g_amt is None:
                    g_amt = tally_group.get("closing_balance")
                g_dr, g_cr = _split_dr_cr(g_amt)
                grouped_sections[section_key] = {
                    "group": root_group,
                    "debit": g_dr,
                    "credit": g_cr,
                    "ledgers": [],
                }
                rows.append({
                    "particulars": root_group,
                    "group": root_group,
                    "debit": g_dr,
                    "credit": g_cr,
                    "is_group": True,
                })

            amt = ledger.get("amount")
            if amt is None:
                amt = ledger.get("closing_balance")
            l_dr, l_cr = _split_dr_cr(amt)
            abs_amt, side = dr_cr(amt)
            ledger_row = {
                "particulars": ledger.get("name"),
                "name": ledger.get("name"),
                "group": ledger.get("parent") or root_group,
                "root_group": root_group,
                "debit": l_dr,
                "credit": l_cr,
                "closing_balance": abs_amt,
                "balance_type": side,
                "is_group": False,
            }
            grouped_sections[section_key]["ledgers"].append(ledger_row)
            rows.append(ledger_row)

        for section in grouped_sections.values():
            if section["debit"] is None and section["credit"] is None and section["ledgers"]:
                net_signed = 0.0
                has_any = False
                for lr in section["ledgers"]:
                    if lr.get("debit"):
                        net_signed -= lr["debit"]
                        has_any = True
                    if lr.get("credit"):
                        net_signed += lr["credit"]
                        has_any = True
                if has_any:
                    g_dr, g_cr = _split_dr_cr(net_signed)
                    section["debit"] = g_dr
                    section["credit"] = g_cr
                    for r in rows:
                        if r.get("is_group") and r.get("group") == section["group"]:
                            r["debit"] = g_dr
                            r["credit"] = g_cr
                            break

        grand_total_debit = sum((s.get("debit") or 0.0) for s in grouped_sections.values())
        grand_total_credit = sum((s.get("credit") or 0.0) for s in grouped_sections.values())

        return {
            "as_of": as_of.isoformat(),
            "sections": list(grouped_sections.values()),
            "rows": rows,
            "grand_total_debit": grand_total_debit or None,
            "grand_total_credit": grand_total_credit or None,
        }

    try:
        cache_res = await _cached_report(
            report_name="account_books_cash_bank",
            company_name=company_name,
            current_user=current_user,
            params={"to_date": as_of.isoformat()},
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="trial_balance",
        )
        payload = cache_res.data or {}
        return {
            "success": True,
            "report_name": "Cash/Bank Summary",
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "as_of": payload.get("as_of", as_of.isoformat()),
            "sections": payload.get("sections", []),
            "rows": payload.get("rows", []),
            "grand_total_debit": payload.get("grand_total_debit"),
            "grand_total_credit": payload.get("grand_total_credit"),
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Cash/Bank Summary error: %r", exc)
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Cash/Bank Summary from Tally",
        )


@router.get("/account-books/cash-bank/export/{file_format}")
async def export_cash_bank_books(
    file_format: str,
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    res = await get_cash_bank_books(
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    rows = res.get("rows") or []
    return _spec_response(
        file_format,
        specs.spec(
            "Cash/Bank Summary",
            company_name or "",
            [{
                "columns": [
                    specs.col("particulars", "Particulars"),
                    specs.col("group", "Group"),
                    specs.col("debit", "Debit", "amount", blank_zero=True),
                    specs.col("credit", "Credit", "amount", blank_zero=True),
                ],
                "rows": rows,
            }],
            period=specs.period_label(as_on=res.get("as_of")),
        ),
        "cash_bank_summary",
    )


# ============================================================
# 2. LIVE TALLY GROUPS LIST (for Group Summary & Group Vouchers)
# ============================================================

@router.get("/account-books/groups")
async def get_account_groups(
    to_date: date | None = Query(default=None),
    q: str | None = Query(default=None),
    page: int | None = Query(default=None, ge=1),
    page_size: int = Query(default=50, ge=1, le=500),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    start, end = await _resolve_period(
        None, to_date, company_name, current_user, force_refresh, refresh
    )
    as_of = end

    async def _fetch():
        groups, aliases = await asyncio.gather(
            fetch_native_balances("group", company_name, as_of),
            _fetch_group_aliases(company_name, as_of),
        )
        items = []
        for g in groups:
            name = (g.get("name") or "").strip()
            if not name:
                continue
            raw_amt = g.get("amount")
            if raw_amt is None:
                raw_amt = g.get("closing_balance")
            abs_amt, side = dr_cr(raw_amt)
            items.append({
                "name": name,
                "parent": g.get("parent") or "",
                "closing_balance": abs_amt,
                "balance_type": side,
                "aliases": aliases.get(name.casefold(), []),
            })
        items.sort(key=lambda item: item["name"].casefold())
        return items

    try:
        cache_res = await _cached_report(
            report_name="account_books_groups_v2",
            company_name=company_name,
            current_user=current_user,
            params={"to_date": as_of.isoformat()},
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="ledger_list",
        )
        items = cache_res.data or []
        if q and q.strip():
            needle = q.strip().casefold()
            items = [
                g for g in items
                if needle in g["name"].casefold() or needle in (g.get("parent") or "").casefold()
                or any(needle in a.casefold() for a in g.get("aliases", []))
            ]
        paged, meta = _paginate(items, page, page_size)
        return {
            "success": True,
            "from_date": start.isoformat(),
            "to_date": end.isoformat(),
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "count": meta["total"],
            "total": meta["total"],
            "page": meta["page"],
            "page_size": meta["page_size"],
            "total_pages": meta["total_pages"],
            "groups": paged,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Account groups error: %r", exc)
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Tally groups",
        )


# ============================================================
# 3. GROUP VOUCHERS
# ============================================================

NON_ACCOUNTING_VOUCHER_TYPES = {
    "purchase order",
    "sales order",
    "material in",
    "material out",
    "delivery note",
    "receipt note",
    "rejections in",
    "rejections out",
    "stock journal",
    "physical stock",
    "memorandum",
}


def _group_voucher_category(v: dict) -> str:
    """
    Classify a Tally voucher as 'accounting' (impacts ledger balances / Current Total)
    or 'inventory_order' (orders, delivery/receipt notes, material movement, optional).
    """
    vtype = (v.get("voucher_type") or "").strip().casefold()
    if (
        v.get("is_optional")
        or v.get("drill") == "inventory"
        or v.get("has_ledger") is False
        or vtype in NON_ACCOUNTING_VOUCHER_TYPES
    ):
        return "inventory_order"
    return "accounting"


@router.get("/account-books/group-vouchers")
async def get_group_vouchers(
    group: str = Query(..., min_length=1),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    entry_type: str = Query(default="accounting", pattern="^(accounting|inventory_order|all)$"),
    page: int | None = Query(default=None, ge=1),
    page_size: int = Query(default=50, ge=1, le=500),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """
    All Tally vouchers whose party or ledger entries belong to `group`
    (or any sub-group under `group`) within the selected period.
    """
    start, end = await _resolve_period(
        from_date, to_date, company_name, current_user, force_refresh, refresh
    )
    _check_period(start, end)

    async def _fetch():
        groups, ledgers, day_book = await asyncio.gather(
            fetch_native_balances("group", company_name, end),
            fetch_native_balances("ledger", company_name, end),
            fetch_day_book(
                company_name=company_name,
                from_date=start,
                to_date=end,
            ),
        )
        matched_ledgers = ledgers_under_groups(groups, ledgers, {group})
        ledger_names = {
            (l.get("name") or "").strip().casefold()
            for l, _ in matched_ledgers
            if l.get("name")
        }

        vouchers = day_book.get("rows") or day_book.get("vouchers") or []
        rows = []
        for v in vouchers:
            party = (v.get("party") or v.get("particulars") or "").strip()
            drill_ledger = (v.get("ledger_name") or "").strip()
            lines = v.get("lines") or v.get("ledger_entries") or []
            matched_lines = [
                line for line in lines
                if (line.get("kind", "ledger") == "ledger")
                and ((line.get("name") or line.get("ledger_name") or "").strip().casefold() in ledger_names)
            ]
            if not (
                party.casefold() in ledger_names
                or drill_ledger.casefold() in ledger_names
                or matched_lines
            ):
                continue

            row_debit = v.get("debit")
            row_credit = v.get("credit")
            if matched_lines and len(matched_lines) == 1 and (matched_lines[0].get("debit") or matched_lines[0].get("credit")):
                row_debit = matched_lines[0].get("debit")
                row_credit = matched_lines[0].get("credit")

            category = _group_voucher_category(v)
            rows.append({
                "date": v.get("date"),
                "particulars": party or (matched_lines[0].get("name") if matched_lines else "") or "",
                "voucher_type": v.get("voucher_type"),
                "voucher_number": v.get("voucher_number"),
                "debit": row_debit,
                "credit": row_credit,
                "amount": v.get("amount"),
                "guid": v.get("guid"),
                "master_id": v.get("master_id"),
                "ledger_name": drill_ledger or party,
                "entry_category": category,
                "is_cancelled": bool(v.get("is_cancelled")),
                "is_optional": bool(v.get("is_optional")),
                "is_postdated": bool(v.get("is_postdated")),
                "narration": v.get("narration"),
            })

        group_row = next(
            (
                g for g in groups
                if (g.get("name") or "").strip().casefold() == group.strip().casefold()
                or (g.get("reserved_name") or "").strip().casefold() == group.strip().casefold()
            ),
            None,
        )
        raw_closing = None
        if group_row is not None:
            raw_closing = group_row.get("amount")
            if raw_closing is None:
                raw_closing = group_row.get("closing_balance")
        closing_abs, closing_side = dr_cr(raw_closing)
        accounting_rows = [r for r in rows if r.get("entry_category") == "accounting"]
        inventory_order_rows = [r for r in rows if r.get("entry_category") == "inventory_order"]
        total_debit = sum(
            float(r.get("debit") or 0)
            for r in accounting_rows
            if not r.get("is_cancelled")
        )
        total_credit = sum(
            float(r.get("credit") or 0)
            for r in accounting_rows
            if not r.get("is_cancelled")
        )

        return {
            "group": group,
            "ledger_count": len(ledger_names),
            "total_debit": total_debit,
            "total_credit": total_credit,
            "closing_balance": closing_abs,
            "balance_type": closing_side,
            "counts": {
                "accounting": len(accounting_rows),
                "inventory_order": len(inventory_order_rows),
                "all": len(rows),
            },
            "rows": rows,
        }

    try:
        cache_res = await _cached_report(
            report_name="account_books_group_vouchers_v4",
            company_name=company_name,
            current_user=current_user,
            params={
                "group": group,
                "from_date": start.isoformat(),
                "to_date": end.isoformat(),
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="day_book",
        )
        payload = cache_res.data or {}
        all_rows = payload.get("rows", [])
        if entry_type == "accounting":
            filtered_rows = [r for r in all_rows if r.get("entry_category") == "accounting"]
        elif entry_type == "inventory_order":
            filtered_rows = [r for r in all_rows if r.get("entry_category") == "inventory_order"]
        else:
            filtered_rows = all_rows
        paged, meta = _paginate(filtered_rows, page, page_size)
        return {
            "success": True,
            "report_name": f"Group Vouchers — {group}",
            "group": group,
            "entry_type": entry_type,
            "from_date": start.isoformat(),
            "to_date": end.isoformat(),
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "ledger_count": payload.get("ledger_count", 0),
            "total_debit": payload.get("total_debit", 0),
            "total_credit": payload.get("total_credit", 0),
            "closing_balance": payload.get("closing_balance"),
            "balance_type": payload.get("balance_type"),
            "counts": payload.get("counts") or {
                "accounting": len(all_rows),
                "inventory_order": 0,
                "all": len(all_rows),
            },
            "total": meta["total"],
            "page": meta["page"],
            "page_size": meta["page_size"],
            "total_pages": meta["total_pages"],
            "rows": paged,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Group Vouchers error (%s): %r", group, exc)
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch Group Vouchers for {group} from Tally",
        )


@router.get("/account-books/group-vouchers/export/{file_format}")
async def export_group_vouchers(
    file_format: str,
    group: str = Query(..., min_length=1),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    entry_type: str = Query(default="accounting", pattern="^(accounting|inventory_order|all)$"),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    # Called directly, so every Query() parameter needs a real value.
    res = await get_group_vouchers(
        group=group,
        from_date=from_date,
        to_date=to_date,
        entry_type=entry_type if isinstance(entry_type, str) else "accounting",
        page=None,
        page_size=500,
        company_name=company_name,
        current_user=current_user,
    )
    return _spec_response(
        file_format,
        specs.spec(
            f"Group Vouchers — {group}",
            company_name or "",
            [{
                "columns": _VOUCHER_EXPORT_COLUMNS,
                "rows": res.get("rows") or [],
            }],
            period=_period_label(res.get("from_date"), res.get("to_date")),
        ),
        _safe_name("group_vouchers", group),
    )


# ============================================================
# 4. ACCOUNTING REGISTERS (Contra, Payment, Receipt, Sales, Purchase, Journal, Debit/Credit Note)
# ============================================================

async def _voucher_type_names(voucher_type: str, company_name: str | None) -> set[str]:
    """
    The register's voucher type and every type created under it, from
    Tally's voucher type list. Names alone are not enough: "Sales Order"
    is not a Sales voucher and "Stock Journal" is not a Journal.
    """
    target = voucher_type.casefold()
    names = {target}
    try:
        raw = await tally_client.send_xml(
            build_voucher_type_order_request(company_name=company_name)
        )
        parents = {
            (node.get("NAME") or node.findtext("NAME") or "").strip().casefold():
                (node.findtext("PARENT") or "").strip().casefold()
            for node in parse_xml(raw).findall(".//VOUCHERTYPE")
        }
        for name in parents:
            current, seen = name, set()
            while current and current not in seen:
                if current == target:
                    names.add(name)
                    break
                seen.add(current)
                current = parents.get(current, "")
    except Exception as exc:
        logger.warning("Voucher types unavailable: %r", exc)
    return names


async def _fetch_register_vouchers(
    register: dict,
    company_name: str | None,
    current_user: UserContext,
    start: date,
    end: date,
    force_refresh: bool = False,
    refresh: str | int | None = None,
) -> list[dict]:
    """
    Fetch vouchers for one accounting register directly from Tally via TDL filter,
    falling back to the shared Day Book if the filtered collection returns empty.
    """
    try:
        xml_text = await tally_client.send_xml(
            build_account_register_vouchers_request(
                voucher_type=register["voucher_type"],
                company_name=company_name,
                from_date=start,
                to_date=end,
            )
        )
        matched = clip_vouchers(parse_day_book(xml_text), start, end)
        if matched:
            # Optional vouchers are not part of Tally's registers.
            return [v for v in matched if not v.get("is_optional")]
    except Exception as exc:
        logger.warning("Register collection failed, using Day Book: %r", exc)

    day_book = await _get_shared_day_book(
        company_name=company_name,
        current_user=current_user,
        start=start,
        end=end,
        force_refresh=force_refresh,
        refresh=refresh,
    )
    names = await _voucher_type_names(register["voucher_type"], company_name)
    return [
        v
        for v in day_book.get("rows") or day_book.get("vouchers") or []
        if (v.get("voucher_type") or "").strip().casefold() in names
        and not v.get("is_optional")
    ]


@router.get("/account-books/registers/{register_key}")
async def get_account_register(
    register_key: str,
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    register = _get_account_register(register_key)
    start, end = await _resolve_period(
        from_date, to_date, company_name, current_user, force_refresh, refresh
    )
    _check_period(start, end)

    async def _fetch():
        matched = await _fetch_register_vouchers(
            register=register,
            company_name=company_name,
            current_user=current_user,
            start=start,
            end=end,
            force_refresh=force_refresh,
            refresh=refresh,
        )
        swap_sides = bool(register.get("swap_sides"))
        normalized = [
            {
                "date": v.get("date"),
                "is_cancelled": bool(v.get("is_cancelled")),
                "is_optional": bool(v.get("is_optional")),
                "debit": float((v.get("credit") if swap_sides else v.get("debit")) or 0),
                "credit": float((v.get("debit") if swap_sides else v.get("credit")) or 0),
            }
            for v in matched
        ]
        summary = build_register_months(normalized, start, end)
        running_net = 0.0
        total_debit = 0.0
        total_credit = 0.0
        for r in summary["rows"]:
            prefix = r["month_key"]
            in_month = [
                v for v in normalized
                if (v["date"] or "").startswith(prefix) and not v["is_cancelled"]
            ]
            m_debit = sum(v["debit"] for v in in_month)
            m_credit = sum(v["credit"] for v in in_month)
            total_debit += m_debit
            total_credit += m_credit
            running_net += (m_debit - m_credit)
            r["debit"] = m_debit if m_debit else None
            r["credit"] = m_credit if m_credit else None
            if abs(running_net) > 0:
                r["closing_balance"] = abs(running_net)
                r["balance_type"] = "Dr" if running_net > 0 else "Cr"
            else:
                r["closing_balance"] = None
                r["balance_type"] = None

        return {
            "from": start.isoformat(),
            "to": end.isoformat(),
            **summary,
            "grand_total_debit": total_debit,
            "grand_total_credit": total_credit,
            "grand_closing_balance": abs(running_net) if abs(running_net) > 0 else 0.0,
            "grand_balance_type": "Dr" if running_net > 0 else ("Cr" if running_net < 0 else None),
        }

    try:
        cache_res = await _cached_report(
            report_name=f"account_register_v5_{register_key}",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": start.isoformat(), "to_date": end.isoformat()},
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="day_book",
        )
        data = cache_res.data or {}
        show_amounts = bool(register.get("show_amounts"))
        columns = (
            ACCOUNT_AMOUNT_REGISTER_COLUMNS
            if show_amounts
            else ACCOUNT_REGISTER_COLUMNS
        )
        return {
            "success": True,
            "report_name": register["title"],
            "register_key": register_key,
            "voucher_type": register["voucher_type"],
            "show_amounts": show_amounts,
            "columns": columns,
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "from": data.get("from", start.isoformat()),
            "to": data.get("to", end.isoformat()),
            "rows": data.get("rows", []),
            "grand_total": data.get("grand_total", 0),
            "grand_total_cancelled": data.get("grand_total_cancelled", 0),
            "grand_total_debit": data.get("grand_total_debit", 0),
            "grand_total_credit": data.get("grand_total_credit", 0),
            "grand_closing_balance": data.get("grand_closing_balance", 0),
            "grand_balance_type": data.get("grand_balance_type"),
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("%s error: %r", register["title"], exc)
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch {register['title']} from Tally",
        )


@router.get("/account-books/registers/{register_key}/vouchers")
async def get_account_register_vouchers(
    register_key: str,
    from_date: date = Query(...),
    to_date: date = Query(...),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    register = _get_account_register(register_key)
    _check_period(from_date, to_date)

    async def _fetch():
        matched = await _fetch_register_vouchers(
            register=register,
            company_name=company_name,
            current_user=current_user,
            start=from_date,
            end=to_date,
            force_refresh=force_refresh,
            refresh=refresh,
        )
        rows = [
            {
                "date": v.get("date"),
                "particulars": v.get("party") or v.get("particulars") or "",
                "voucher_type": v.get("voucher_type"),
                "voucher_number": v.get("voucher_number"),
                "debit": v.get("debit"),
                "credit": v.get("credit"),
                "amount": v.get("amount"),
                "guid": v.get("guid"),
                "master_id": v.get("master_id"),
                "ledger_name": v.get("ledger_name") or v.get("party") or v.get("particulars"),
            }
            for v in matched
        ]
        return {"rows": rows}

    try:
        cache_res = await _cached_report(
            report_name=f"account_register_vouchers_v5_{register_key}",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="day_book",
        )
        data = cache_res.data or {}
        return {
            "success": True,
            "report_name": register["title"],
            "register_key": register_key,
            "voucher_type": register["voucher_type"],
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "rows": data.get("rows", []),
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("%s vouchers error: %r", register["title"], exc)
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch {register['title']} vouchers from Tally",
        )


@router.get("/account-books/registers/{register_key}/export/{file_format}")
async def export_account_register(
    register_key: str,
    file_format: str,
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    register = _get_account_register(register_key)
    res = await get_account_register(
        register_key=register_key,
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    return _spec_response(
        file_format,
        specs.register_months_spec(
            register["title"],
            res,
            company_name or "",
            specs.period_label(res.get("from"), res.get("to")),
        ),
        register["filename"],
    )


@router.get("/account-books/registers/{register_key}/vouchers/export/{file_format}")
async def export_account_register_vouchers(
    register_key: str,
    file_format: str,
    from_date: date = Query(...),
    to_date: date = Query(...),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    register = _get_account_register(register_key)
    res = await get_account_register_vouchers(
        register_key=register_key,
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    return _spec_response(
        file_format,
        specs.spec(
            f"{register['title']} — Vouchers",
            company_name or "",
            [{
                "columns": _VOUCHER_EXPORT_COLUMNS,
                "rows": res.get("rows") or [],
            }],
            period=_period_label(from_date.isoformat(), to_date.isoformat()),
        ),
        _safe_name(register["filename"], "vouchers"),
    )


# ============================================================
# 5. VOUCHER CLARIFICATION (Tally's own report)
# ============================================================

# Vouchers marked "External Clarification" during Tally's verification.
# TallyPrime does not expose "Voucher Clarification" as a named XML Data report,
# so we query live Voucher, Ledger, and Company collections from Tally and
# produce the exact three rows shown on Tally's Voucher Clarification screen.
_CLARIFICATION_PARTICULARS = (
    "Verification of Vouchers",
    "Related Party Transactions",
    "Forex Transactions",
)


def _clarification_company_request(company_name: str | None) -> str:
    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>ClarificationCompany</ID>
    </HEADER>
    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {build_company_variable(company_name)}
            </STATICVARIABLES>
            <TDL>
                <TDLMESSAGE>
                    <COLLECTION NAME="ClarificationCompany" ISMODIFY="No">
                        <TYPE>Company</TYPE>
                        <FETCH>Name, CurrencyName</FETCH>
                    </COLLECTION>
                </TDLMESSAGE>
            </TDL>
        </DESC>
    </BODY>
</ENVELOPE>
"""


def _clarification_ledgers_request(company_name: str | None) -> str:
    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>ClarificationLedgers</ID>
    </HEADER>
    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {build_company_variable(company_name)}
            </STATICVARIABLES>
            <TDL>
                <TDLMESSAGE>
                    <COLLECTION NAME="ClarificationLedgers" ISMODIFY="No">
                        <TYPE>Ledger</TYPE>
                        <FETCH>Name, IsRelatedParty, CurrencyName</FETCH>
                    </COLLECTION>
                </TDLMESSAGE>
            </TDL>
        </DESC>
    </BODY>
</ENVELOPE>
"""


def _clarification_vouchers_request(
    company_name: str | None, start: date, end: date
) -> str:
    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>ClarificationVouchers</ID>
    </HEADER>
    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {build_company_variable(company_name)}
                {_date_variable("SVFROMDATE", start)}
                {_date_variable("SVTODATE", end)}
            </STATICVARIABLES>
            <TDL>
                <TDLMESSAGE>
                    <COLLECTION NAME="ClarificationVouchers" ISMODIFY="No">
                        <TYPE>Voucher</TYPE>
                        <FETCH>Date, VoucherTypeName, VoucherNumber, PartyLedgerName, IsCancelled, IsOptional, Audited, AuditStatus, VerificationStatus, AuditEntries.*, AccountAuditEntries.*, OldAuditEntries.*, LedgerEntries.LedgerName, LedgerEntries.CurrencyName, AllLedgerEntries.LedgerName, AllLedgerEntries.CurrencyName</FETCH>
                    </COLLECTION>
                </TDLMESSAGE>
            </TDL>
        </DESC>
    </BODY>
</ENVELOPE>
"""


def _is_yes(value: str | None) -> bool:
    return (value or "").strip().casefold() == "yes"


def _status_needs_clarification(status: str | None) -> bool:
    text = (status or "").strip().casefold()
    if not text or "clarified" in text:
        return False
    return "external clarification" in text or "need clarification" in text


def _voucher_needs_clarification(voucher_el: ET.Element) -> bool:
    for tag in ("AUDITSTATUS", "VERIFICATIONSTATUS"):
        if _status_needs_clarification(voucher_el.findtext(tag)):
            return True
    for list_tag in ("AUDITENTRIES.LIST", "ACCOUNTAUDITENTRIES.LIST", "OLDAUDITENTRIES.LIST"):
        for entry in voucher_el.findall(f".//{list_tag}"):
            for tag in ("AUDITSTATUS", "VERIFICATIONSTATUS", "STATUS", "AUDITTYPE"):
                if _status_needs_clarification(entry.findtext(tag)):
                    return True
    return False


def _parse_clarification_collections(
    company_xml: str,
    ledgers_xml: str,
    vouchers_xml: str,
) -> dict:
    """
    Build the three Voucher Clarification rows from live Tally Company, Ledger,
    and Voucher collections. A zero count stays blank, matching Tally's screen.
    """
    cmp_root = parse_xml(company_xml)
    led_root = parse_xml(ledgers_xml)
    vch_root = parse_xml(vouchers_xml)

    base_currency = ""
    for cmp_el in cmp_root.findall(".//DATA//COMPANY"):
        curr = (cmp_el.findtext("CURRENCYNAME") or "").strip()
        if curr:
            base_currency = curr.casefold()
            break

    related_party_ledgers: set[str] = set()
    forex_ledgers: set[str] = set()
    for led_el in led_root.findall(".//DATA//LEDGER"):
        name = (led_el.findtext("NAME") or led_el.attrib.get("NAME") or "").strip().casefold()
        if not name:
            continue
        if _is_yes(led_el.findtext("ISRELATEDPARTY")):
            related_party_ledgers.add(name)
        curr = (led_el.findtext("CURRENCYNAME") or "").strip().casefold()
        if curr and base_currency and curr != base_currency:
            forex_ledgers.add(name)

    verification_count = 0
    related_party_count = 0
    forex_count = 0

    for vch_el in vch_root.findall(".//DATA//VOUCHER"):
        if _is_yes(vch_el.findtext("ISCANCELLED")) or _is_yes(vch_el.findtext("VCHSTATUSISCANCELLED")):
            continue
        if _is_yes(vch_el.findtext("ISOPTIONAL")) or _is_yes(vch_el.findtext("VCHSTATUSISOPTIONAL")):
            continue
        if not _voucher_needs_clarification(vch_el):
            continue

        verification_count += 1

        ledger_names: set[str] = set()
        party = (vch_el.findtext("PARTYLEDGERNAME") or "").strip().casefold()
        if party:
            ledger_names.add(party)
        is_forex = False
        for entry_tag in ("LEDGERENTRIES.LIST", "ALLLEDGERENTRIES.LIST"):
            for entry in vch_el.findall(f".//{entry_tag}"):
                lname = (entry.findtext("LEDGERNAME") or "").strip().casefold()
                if lname:
                    ledger_names.add(lname)
                ecurr = (entry.findtext("CURRENCYNAME") or "").strip().casefold()
                if ecurr and base_currency and ecurr != base_currency:
                    is_forex = True

        if ledger_names & related_party_ledgers:
            related_party_count += 1
        if is_forex or (ledger_names & forex_ledgers):
            forex_count += 1

    counts = (verification_count, related_party_count, forex_count)
    rows = [
        {
            "particulars": title,
            "need_clarification": str(count) if count > 0 else "",
        }
        for title, count in zip(_CLARIFICATION_PARTICULARS, counts)
    ]
    return {"rows": rows}


@router.get("/account-books/voucher-clarification")
async def get_voucher_clarification(
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    start, end = await _resolve_period(
        from_date, to_date, company_name, current_user, force_refresh, refresh
    )
    _check_period(start, end)

    async def _fetch():
        company_xml, ledgers_xml, vouchers_xml = await asyncio.gather(
            tally_client.send_xml(_clarification_company_request(company_name)),
            tally_client.send_xml(_clarification_ledgers_request(company_name)),
            tally_client.send_xml(_clarification_vouchers_request(company_name, start, end)),
        )
        return _parse_clarification_collections(company_xml, ledgers_xml, vouchers_xml)

    try:
        cache_res = await _cached_report(
            report_name="account_books_voucher_clarification_v4",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": start.isoformat(), "to_date": end.isoformat()},
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="day_book",
        )
        data = cache_res.data or {}
        return {
            "success": True,
            "report_name": "Voucher Clarification",
            "from_date": start.isoformat(),
            "to_date": end.isoformat(),
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "rows": data.get("rows", []),
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Voucher Clarification error: %r", exc)
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Voucher Clarification from Tally",
        )


@router.get("/account-books/voucher-clarification/export/{file_format}")
async def export_voucher_clarification(
    file_format: str,
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    res = await get_voucher_clarification(
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    return _spec_response(
        file_format,
        specs.spec(
            "Voucher Clarification",
            company_name or "",
            [{
                "columns": [
                    specs.col("particulars", "Particulars"),
                    specs.col("need_clarification", "Need Clarification"),
                ],
                "rows": res.get("rows") or [],
            }],
            period=specs.period_label(res.get("from_date"), res.get("to_date")),
        ),
        "voucher_clarification",
    )


@router.get("/account-books/ledgers")
async def get_account_books_ledger_list(
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Account Books > Ledger index, scoped to the `account_books` permission."""
    from app.api.reports.ledgers import get_ledger_list

    return await invoke_endpoint(
        get_ledger_list,
        company_name=company_name,
        current_user=current_user,
        force_refresh=force_refresh,
        refresh=refresh,
    )


@router.get("/account-books/ledger")
async def get_account_books_ledger_report(
    ledger_name: str,
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Account Books > Ledger Vouchers, scoped to the `account_books` permission."""
    from app.api.reports.ledgers import get_ledger_report

    return await invoke_endpoint(
        get_ledger_report,
        ledger_name=ledger_name,
        company_name=company_name,
        from_date=from_date,
        to_date=to_date,
        current_user=current_user,
        force_refresh=force_refresh,
        refresh=refresh,
    )


@router.get("/account-books/ledger/export/{file_format}")
async def export_account_books_ledger_report(
    file_format: str,
    ledger_name: str = Query(...),
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    view: str = Query(default="monthly"),
    current_user: UserContext = Depends(get_current_user),
):
    """Account Books > Ledger export, scoped to the `account_books` permission."""
    from app.api.reports.ledgers import export_ledger_report

    return await invoke_endpoint(
        export_ledger_report,
        file_format=file_format,
        ledger_name=ledger_name,
        company_name=company_name,
        from_date=from_date,
        to_date=to_date,
        view=view,
        current_user=current_user,
    )
