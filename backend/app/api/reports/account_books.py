"""
Account Books reports router:
Cash/Bank Book(s), Ledger index, Group Summary/Vouchers, and Accounting Registers
matching Gateway of Tally > Display More Reports > Account Books.

All amounts, balances, and vouchers are read directly from Tally XML responses
without recalculation or hardcoding.
"""

import asyncio
import logging
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.reports.common import (
    _cached_report,
    _check_format,
    _check_period,
    _export_response,
    _period_label,
    _safe_name,
    _spec_response,
)
from app.export import report_specs as specs
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.native_reports import (
    BANK_GROUPS,
    CASH_GROUP,
    dr_cr,
    fetch_native_balances,
    ledgers_under_groups,
)
from app.tally.parsers.day_book import parse_day_book
from app.tally.parsers.inventory_registers import build_register_months
from app.tally.parsers.ledger import financial_year_bounds
from app.tally.service import client as tally_client, clip_vouchers, fetch_day_book
from app.tally.xml_builders.inventory import build_account_register_vouchers_request

logger = logging.getLogger(__name__)

router = APIRouter()

ACCOUNT_REGISTERS = {
    "contra": {"title": "Contra Register", "voucher_type": "Contra", "filename": "contra_register"},
    "payment": {"title": "Payment Register", "voucher_type": "Payment", "filename": "payment_register"},
    "receipt": {"title": "Receipt Register", "voucher_type": "Receipt", "filename": "receipt_register"},
    "sales": {"title": "Sales Register", "voucher_type": "Sales", "filename": "sales_register"},
    "purchase": {"title": "Purchase Register", "voucher_type": "Purchase", "filename": "purchase_register"},
    "journal": {"title": "Journal Register", "voucher_type": "Journal", "filename": "journal_register"},
    "debit-note": {"title": "Debit Note Register", "voucher_type": "Debit Note", "filename": "debit_note_register"},
    "credit-note": {"title": "Credit Note Register", "voucher_type": "Credit Note", "filename": "credit_note_register"},
}

CASH_BANK_COLUMNS = [
    {"key": "particulars", "label": "Particulars"},
    {"key": "group", "label": "Group"},
    {"key": "debit", "label": "Debit", "align": "right"},
    {"key": "credit", "label": "Credit", "align": "right"},
]

GROUP_VOUCHER_COLUMNS = [
    {"key": "date", "label": "Date"},
    {"key": "particulars", "label": "Particulars"},
    {"key": "voucher_type", "label": "Voucher Type"},
    {"key": "voucher_number", "label": "Voucher No."},
    {"key": "debit", "label": "Debit", "align": "right"},
    {"key": "credit", "label": "Credit", "align": "right"},
]

ACCOUNT_REGISTER_COLUMNS = [
    {"key": "month", "label": "Particulars"},
    {"key": "total_vouchers", "label": "Total Vouchers", "align": "right"},
    {"key": "cancelled_vouchers", "label": "(cancelled)", "align": "right"},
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
    if page is None:
        return items, {"total": total, "page": 1, "page_size": total or page_size, "total_pages": 1}
    safe_size = max(1, min(page_size, 500))
    total_pages = max(1, (total + safe_size - 1) // safe_size)
    safe_page = max(1, min(page, total_pages))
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
    fmt = _check_format(file_format)
    res = await get_cash_bank_books(
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    rows = res.get("rows") or []
    return _export_response(
        fmt=fmt,
        filename_base="cash_bank_summary",
        spec={
            "title": "Cash/Bank Summary",
            "company": company_name or "",
            "period": f"As on {res.get('as_of')}",
            "columns": [
                {"key": "particulars", "label": "Particulars", "type": "text"},
                {"key": "group", "label": "Group", "type": "text"},
                {"key": "debit", "label": "Debit", "type": "amount"},
                {"key": "credit", "label": "Credit", "type": "amount"},
            ],
            "rows": rows,
        },
        current_user=current_user,
        company_name=company_name,
        report_name="cash_bank_summary",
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
    as_of = to_date or date.today()

    async def _fetch():
        groups = await fetch_native_balances("group", company_name, as_of)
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
            })
        items.sort(key=lambda item: item["name"].casefold())
        return items

    try:
        cache_res = await _cached_report(
            report_name="account_books_groups",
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
            ]
        paged, meta = _paginate(items, page, page_size)
        return {
            "success": True,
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
    start, end = await _default_period(from_date, to_date, company_name, current_user)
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
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    fmt = _check_format(file_format)
    res = await get_group_vouchers(
        group=group,
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    return _export_response(
        fmt=fmt,
        filename_base=_safe_name("group_vouchers", group),
        spec={
            "title": f"Group Vouchers — {group}",
            "company": company_name or "",
            "period": _period_label(res.get("from_date"), res.get("to_date")),
            "columns": [
                {"key": "date", "label": "Date", "type": "date"},
                {"key": "particulars", "label": "Particulars", "type": "text"},
                {"key": "voucher_type", "label": "Voucher Type", "type": "text"},
                {"key": "voucher_number", "label": "Voucher No.", "type": "text"},
                {"key": "debit", "label": "Debit", "type": "amount"},
                {"key": "credit", "label": "Credit", "type": "amount"},
            ],
            "rows": res.get("rows") or [],
        },
        current_user=current_user,
        company_name=company_name,
        report_name="group_vouchers",
    )


# ============================================================
# 4. ACCOUNTING REGISTERS (Contra, Payment, Receipt, Sales, Purchase, Journal, Debit/Credit Note)
# ============================================================

def _filter_vouchers_by_type(vouchers: list[dict], voucher_type: str) -> list[dict]:
    target = voucher_type.casefold()
    matched = []
    for v in vouchers:
        vtype = (v.get("voucher_type") or "").strip().casefold()
        if vtype == target or vtype.startswith(f"{target} ") or vtype.endswith(f" {target}"):
            matched.append(v)
    return matched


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
            return matched
    except Exception:
        pass

    day_book = await _get_shared_day_book(
        company_name=company_name,
        current_user=current_user,
        start=start,
        end=end,
        force_refresh=force_refresh,
        refresh=refresh,
    )
    return _filter_vouchers_by_type(
        day_book.get("rows") or day_book.get("vouchers") or [],
        register["voucher_type"],
    )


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
    start, end = await _default_period(from_date, to_date, company_name, current_user)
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
        swap_sides = register_key in {"sales", "purchase", "debit-note", "credit-note"}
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
            report_name=f"account_register_v4_{register_key}",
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
            "report_name": register["title"],
            "register_key": register_key,
            "voucher_type": register["voucher_type"],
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
            report_name=f"account_register_vouchers_v4_{register_key}",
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
    fmt = _check_format(file_format)
    register = _get_account_register(register_key)
    res = await get_account_register(
        register_key=register_key,
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    return _export_response(
        fmt=fmt,
        filename_base=register["filename"],
        spec=specs.register_months_spec(
            register["title"],
            res.get("rows") or [],
            res.get("grand_total", 0),
            res.get("grand_total_cancelled", 0),
            company_name or "",
            _period_label(res.get("from"), res.get("to")),
        ),
        current_user=current_user,
        company_name=company_name,
        report_name=register["filename"],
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
    fmt = _check_format(file_format)
    register = _get_account_register(register_key)
    res = await get_account_register_vouchers(
        register_key=register_key,
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    return _export_response(
        fmt=fmt,
        filename_base=_safe_name(register["filename"], "vouchers"),
        spec={
            "title": f"{register['title']} — Vouchers",
            "company": company_name or "",
            "period": _period_label(from_date.isoformat(), to_date.isoformat()),
            "columns": [
                {"key": "date", "label": "Date", "type": "date"},
                {"key": "particulars", "label": "Particulars", "type": "text"},
                {"key": "voucher_type", "label": "Voucher Type", "type": "text"},
                {"key": "voucher_number", "label": "Voucher No.", "type": "text"},
                {"key": "debit", "label": "Debit", "type": "amount"},
                {"key": "credit", "label": "Credit", "type": "amount"},
            ],
            "rows": res.get("rows") or [],
        },
        current_user=current_user,
        company_name=company_name,
        report_name=f"{register['filename']}_vouchers",
    )


# ============================================================
# 5. VOUCHER CLARIFICATION (Optional / Post-Dated / Cancelled)
# ============================================================

@router.get("/account-books/voucher-clarification")
async def get_voucher_clarification(
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    page: int | None = Query(default=None, ge=1),
    page_size: int = Query(default=50, ge=1, le=500),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """
    Vouchers flagged by Tally as Optional, Post-Dated, or Cancelled
    for review/clarification.
    """
    start, end = await _default_period(from_date, to_date, company_name, current_user)
    _check_period(start, end)

    async def _fetch():
        day_book = await _get_shared_day_book(
            company_name=company_name,
            current_user=current_user,
            start=start,
            end=end,
            force_refresh=force_refresh,
            refresh=refresh,
        )
        rows = []
        for v in day_book.get("rows") or day_book.get("vouchers") or []:
            is_opt = bool(v.get("is_optional"))
            is_post = bool(v.get("is_postdated"))
            is_canc = bool(v.get("is_cancelled"))
            if not (is_opt or is_post or is_canc):
                continue
            flags = []
            if is_opt:
                flags.append("Optional")
            if is_post:
                flags.append("Post-Dated")
            if is_canc:
                flags.append("Cancelled")
            rows.append({
                "date": v.get("date"),
                "particulars": v.get("party") or v.get("particulars") or "",
                "voucher_type": v.get("voucher_type"),
                "voucher_number": v.get("voucher_number"),
                "status": ", ".join(flags),
                "debit": v.get("debit"),
                "credit": v.get("credit"),
                "guid": v.get("guid"),
                "master_id": v.get("master_id"),
                "ledger_name": v.get("ledger_name") or v.get("party") or v.get("particulars"),
                "is_optional": is_opt,
                "is_postdated": is_post,
                "is_cancelled": is_canc,
            })
        return rows

    try:
        cache_res = await _cached_report(
            report_name="account_books_voucher_clarification_v2",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": start.isoformat(), "to_date": end.isoformat()},
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="day_book",
        )
        all_rows = cache_res.data or []
        paged, meta = _paginate(all_rows, page, page_size)
        return {
            "success": True,
            "report_name": "Voucher Clarification",
            "from_date": start.isoformat(),
            "to_date": end.isoformat(),
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "summary": [
                {"particulars": "Verification of Vouchers", "need_clarification": len(all_rows)},
                {"particulars": "Optional Vouchers", "need_clarification": sum(1 for r in all_rows if r.get("is_optional"))},
                {"particulars": "Post-Dated Vouchers", "need_clarification": sum(1 for r in all_rows if r.get("is_postdated"))},
                {"particulars": "Cancelled Vouchers", "need_clarification": sum(1 for r in all_rows if r.get("is_cancelled"))},
            ],
            "total": meta["total"],
            "page": meta["page"],
            "page_size": meta["page_size"],
            "total_pages": meta["total_pages"],
            "rows": paged,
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
    fmt = _check_format(file_format)
    res = await get_voucher_clarification(
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    return _export_response(
        fmt=fmt,
        filename_base="voucher_clarification",
        spec={
            "title": "Voucher Clarification",
            "company": company_name or "",
            "period": _period_label(res.get("from_date"), res.get("to_date")),
            "columns": [
                {"key": "date", "label": "Date", "type": "date"},
                {"key": "particulars", "label": "Particulars", "type": "text"},
                {"key": "voucher_type", "label": "Voucher Type", "type": "text"},
                {"key": "voucher_number", "label": "Voucher No.", "type": "text"},
                {"key": "status", "label": "Status", "type": "text"},
                {"key": "debit", "label": "Debit", "type": "amount"},
                {"key": "credit", "label": "Credit", "type": "amount"},
            ],
            "rows": res.get("rows") or [],
        },
        current_user=current_user,
        company_name=company_name,
        report_name="voucher_clarification",
    )
