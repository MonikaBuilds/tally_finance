"""
Financial reports router: Profit & Loss, Balance Sheet, Trial Balance, Group Summary.
"""

import logging
import re
import sys
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.security.auth import (
    UserContext,
    get_authorized_company,
    get_current_user,
)
from app.export import report_specs as specs
from app.export.invoke import invoke_endpoint
from app.api.reports.common import (
    _cached_report,
    _check_format,
    _safe_name,
    _period_label,
    _as_rows,
    _check_period,
    _export_response,
)
from app.financial.comparison import (
    COMPARE_BUDGET,
    VALID_COMPARE_MODES,
    budget_report_from_balance_sheet,
    budget_report_from_profit_loss,
    compare_balance_sheet_reports,
    compare_profit_loss_reports,
    format_period_range,
    resolve_comparison_dates,
)
from app.tally.budgets import (
    budget_to_amount_map,
    fetch_tally_budgets,
    select_budget,
)

from app.tally.service import (
    fetch_profit_loss as _real_fetch_profit_loss,
    fetch_group_summary as _real_fetch_group_summary,
    fetch_trial_balance as _real_fetch_trial_balance,
    fetch_balance_sheet as _real_fetch_balance_sheet,
    fetch_balance_sheet_report as _real_fetch_balance_sheet_report,
    fetch_stock_movement as _real_fetch_stock_movement,
    fetch_ledger_list as _real_fetch_ledger_list,
)

logger = logging.getLogger(__name__)

router = APIRouter()

_INVALID_PERIOD_ERROR = "from_date cannot be later than to_date"

def _get_fetcher(name, default):
    reports_mod = sys.modules.get("app.api.reports")
    return getattr(reports_mod, name, default) if reports_mod else default

async def fetch_profit_loss(*args, **kwargs):
    return await _get_fetcher("fetch_profit_loss", _real_fetch_profit_loss)(*args, **kwargs)

async def fetch_group_summary(*args, **kwargs):
    return await _get_fetcher("fetch_group_summary", _real_fetch_group_summary)(*args, **kwargs)

async def fetch_trial_balance(*args, **kwargs):
    return await _get_fetcher("fetch_trial_balance", _real_fetch_trial_balance)(*args, **kwargs)

async def fetch_balance_sheet(*args, **kwargs):
    return await _get_fetcher("fetch_balance_sheet", _real_fetch_balance_sheet)(*args, **kwargs)

async def fetch_balance_sheet_report(*args, **kwargs):
    return await _get_fetcher("fetch_balance_sheet_report", _real_fetch_balance_sheet_report)(*args, **kwargs)

async def fetch_stock_movement(*args, **kwargs):
    return await _get_fetcher("fetch_stock_movement", _real_fetch_stock_movement)(*args, **kwargs)

async def fetch_ledger_list(*args, **kwargs):
    return await _get_fetcher("fetch_ledger_list", _real_fetch_ledger_list)(*args, **kwargs)

# ============================================================
# PROFIT & LOSS
# ============================================================

@router.get("/profit-loss")
async def get_profit_loss_report(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail=_INVALID_PERIOD_ERROR,
        )

    async def _fetch():
        return await fetch_profit_loss(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
        )

    try:
        cache_res = await _cached_report(
            report_name="profit_loss_v2",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="profit_loss",
        )
        report = cache_res.data
        formatted_report = (
            {
                "left": report.get("left", []),
                "right": report.get("right", []),
                "total_left": report.get("total_left", 0),
                "total_right": report.get("total_right", 0),
            }
            if isinstance(report, dict)
            else report
        )

        return {
            "success": True,
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "report": formatted_report,
        }

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Profit & Loss error: %r", e)

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Profit & Loss from Tally",
        )


@router.get("/profit-loss/export/{file_format}")
async def export_profit_loss_report(
    file_format: str,
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_period(from_date, to_date)

    async def _fetch():
        return await fetch_profit_loss(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
        )

    try:
        cache_res = await _cached_report(
            report_name="profit_loss_v2",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            ttl_name="profit_loss",
        )
        report = cache_res.data

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Profit & Loss export error: %r", e)

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Profit & Loss from Tally",
        )

    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base="profit_and_loss",
        spec=specs.profit_loss_spec(
            report,
            company_name,
            _period_label(from_date=from_date, to_date=to_date),
        ),
    )


def _default_fy_dates(ref_date: date | None = None) -> tuple[date, date]:
    today = ref_date or date.today()
    start_year = today.year if today.month >= 4 else today.year - 1
    return date(start_year, 4, 1), today


def _validate_compare_mode(compare_with: str) -> str:
    mode = (compare_with or "").strip().lower()
    if mode not in VALID_COMPARE_MODES:
        raise HTTPException(
            status_code=400,
            detail=(
                "compare_with must be one of: "
                + ", ".join(sorted(VALID_COMPARE_MODES))
            ),
        )
    return mode


async def _load_profit_loss_period(
    *,
    from_date: date | None,
    to_date: date | None,
    company_name: str | None,
    current_user: UserContext,
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    return await _cached_report(
        report_name="profit_loss_v2",
        company_name=company_name,
        current_user=current_user,
        params={
            "from_date": from_date.isoformat() if from_date else None,
            "to_date": to_date.isoformat() if to_date else None,
        },
        fetcher=lambda: fetch_profit_loss(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
        ),
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="profit_loss",
    )


async def _load_balance_sheet_period(
    *,
    from_date: date | None,
    to_date: date | None,
    company_name: str | None,
    current_user: UserContext,
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    return await _cached_report(
        report_name="balance_sheet_v2",
        company_name=company_name,
        current_user=current_user,
        params={
            "from_date": from_date.isoformat() if from_date else None,
            "to_date": to_date.isoformat() if to_date else None,
        },
        fetcher=lambda: fetch_balance_sheet_report(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        ),
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="balance_sheet",
    )


@router.get("/profit-loss/compare")
async def get_profit_loss_comparison(
    compare_with: str = Query(default="previous_period"),
    from_date: date | None = None,
    to_date: date | None = None,
    budget_name: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    mode = _validate_compare_mode(compare_with)
    default_from, default_to = _default_fy_dates()
    cur_from = from_date or default_from
    cur_to = to_date or default_to
    _check_period(cur_from, cur_to)

    try:
        current_cache = await _load_profit_loss_period(
            from_date=cur_from,
            to_date=cur_to,
            company_name=company_name,
            current_user=current_user,
            force_refresh=force_refresh,
            refresh=refresh,
        )
        current_report = current_cache.data

        if mode == COMPARE_BUDGET:
            budget_res = await fetch_tally_budgets(company_name=company_name)
            selected = select_budget(
                budget_res.get("budgets") or [],
                budget_name=budget_name,
                from_date=cur_from,
                to_date=cur_to,
            )
            if not budget_res.get("available") or not selected:
                raise HTTPException(
                    status_code=404,
                    detail="No budget data is configured in Tally for this company.",
                )
            comp_report = budget_report_from_profit_loss(
                current_report,
                budget_to_amount_map(selected),
            )
            comp_from = None
            comp_to = None
            comp_label = f"Budget ({selected['name']})"
            comp_source = "live"
            comp_stale = False
        else:
            comp_from, comp_to = resolve_comparison_dates(cur_from, cur_to, mode)
            comp_cache = await _load_profit_loss_period(
                from_date=comp_from,
                to_date=comp_to,
                company_name=company_name,
                current_user=current_user,
                force_refresh=force_refresh,
                refresh=refresh,
            )
            comp_report = comp_cache.data
            comp_label = format_period_range(comp_from, comp_to)
            comp_source = comp_cache.source
            comp_stale = comp_cache.is_stale

        comparison = compare_profit_loss_reports(
            current_report,
            comp_report,
            compare_with=mode,
            current_label=format_period_range(cur_from, cur_to),
            comparison_label=comp_label,
        )

        return {
            "success": True,
            "source": current_cache.source,
            "comparison_source": comp_source,
            "is_stale": bool(current_cache.is_stale or comp_stale),
            "cached_at": current_cache.cached_at,
            "current_from_date": cur_from.isoformat(),
            "current_to_date": cur_to.isoformat(),
            "previous_from_date": comp_from.isoformat() if comp_from else None,
            "previous_to_date": comp_to.isoformat() if comp_to else None,
            "comparison": comparison,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Profit & Loss comparison error: %r", exc)
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Profit & Loss comparison from Tally",
        )


@router.get("/profit-loss/compare/export/{file_format}")
async def export_profit_loss_comparison(
    file_format: str,
    compare_with: str = Query(default="previous_period"),
    from_date: date | None = None,
    to_date: date | None = None,
    budget_name: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    resp = await invoke_endpoint(
        get_profit_loss_comparison,
        compare_with=compare_with,
        from_date=from_date,
        to_date=to_date,
        budget_name=budget_name,
        company_name=company_name,
        current_user=current_user,
    )
    comparison = resp.get("comparison") or {}
    period = f"{comparison.get('current_period_label')} vs {comparison.get('previous_period_label')}"
    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base=_safe_name("profit_and_loss_comparison", compare_with),
        spec=specs.profit_loss_comparison_spec(comparison, company_name, period),
    )


# ============================================================
# GROUP SUMMARY (Profit & Loss / Balance Sheet drill-down)
# ============================================================

def _is_stock_in_hand_row(name) -> bool:
    """The stock line Tally's Group Summary export labels with the
    opening value ("Opening Stock", or the Stock-in-Hand group)."""
    return (name or "").strip().casefold() in {"opening stock", "stock-in-hand", "stock in hand"}


async def _closing_stock_value(*, company_name, current_user, from_date, to_date):
    """
    The closing stock Tally itself reports for the period: the
    "Closing Stock" line of the Profit & Loss (same period, same cache
    entry as /reports/profit-loss). None when Tally gives no such line,
    in which case the caller leaves the row untouched.
    """
    async def _fetch_pl():
        return await fetch_profit_loss(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
        )

    try:
        cache_res = await _cached_report(
            report_name="profit_loss_v2",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch_pl,
            ttl_name="profit_loss",
        )
    except Exception as exc:
        logger.warning("Closing stock unavailable: %r", exc)
        return None

    report = cache_res.data
    if not isinstance(report, dict):
        return None

    for row in (report.get("left") or []) + (report.get("right") or []):
        name = re.sub(r"^(add:|less:)\s*", "", (row.get("name") or "").strip(), flags=re.I)
        if name.casefold() == "closing stock" and row.get("amount") is not None:
            return round(abs(float(row["amount"])), 2)

    return None


@router.get("/group-summary")
async def get_group_summary_report(
    group: str,
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
    stock: str | None = None,
):
    """
    The screen Tally shows when you double-click a P&L/Balance Sheet
    group line (Direct Expenses, Indirect Expenses, Sales Accounts,
    Purchase Accounts, or any sub-group reached by drilling further,
    e.g. Office Exp). Each row is either another sub-group (drill
    again into /group-summary?group=<row.name>) or a ledger (drill
    into /ledger?ledger_name=<row.name>&view=monthly) - we mark
    which is which by checking the row name against the company's
    ledger list, since Tally's Group Summary XML doesn't flag it
    directly.
    """
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail=_INVALID_PERIOD_ERROR,
        )

    async def _fetch():
        report = await fetch_group_summary(
            group_name=group,
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
        )

        # Tally's Group Summary XML does not say whether a row is a
        # sub-group or a ledger, so each row name is checked against
        # the company's ledger list (the same list, and the same cache
        # entry, as /reports/ledgers).
        #
        # If that list cannot be read we must NOT carry on: every row
        # would be mislabelled as a group, and that wrong answer would
        # then be cached and served. Failing here (-> 502, nothing
        # cached) is the correct behaviour.
        ledger_cache = await _cached_report(
            report_name="ledger_list",
            company_name=company_name,
            current_user=current_user,
            params={},
            fetcher=lambda: fetch_ledger_list(company_name=company_name),
            ttl_name="ledger_list",
        )

        ledger_names = {
            (l.get("name") or "").strip().casefold()
            for l in (ledger_cache.data or [])
            if l.get("name")
        }

        raw_rows = report.get("rows", [])

        rows = []
        for row in raw_rows:
            is_ledger = (row.get("name") or "").strip().casefold() in ledger_names
            rows.append({**row, "is_ledger": is_ledger, "is_group": not is_ledger})

        total_debit = report.get("total_debit", 0)
        total_credit = report.get("total_credit", 0)

        # Tally's Group Summary export carries the stock-in-hand line
        # with the OPENING value. On the Balance Sheet (and its group
        # drill-downs) Tally shows "Closing Stock" - the stock at the
        # end of the period - so a Balance Sheet drill-down asks for
        # stock=closing and that line is swapped for the closing value
        # Tally reports on the Profit & Loss for the same period. The
        # Trial Balance does not ask, and keeps Opening Stock.
        if (stock or "").strip().casefold() == "closing":
            closing_value = await _closing_stock_value(
                company_name=company_name,
                current_user=current_user,
                from_date=from_date,
                to_date=to_date,
            )

            if closing_value is not None:
                swapped = False
                for index, row in enumerate(rows):
                    if _is_stock_in_hand_row(row.get("name")):
                        rows[index] = {
                            **row,
                            "name": "Closing Stock",
                            "debit": closing_value,
                            "credit": 0,
                            "is_ledger": False,
                            "is_group": False,
                            "kind": "stock",
                        }
                        swapped = True

                if swapped:
                    total_debit = round(
                        sum(abs(r.get("debit") or 0) for r in rows), 2
                    )
                    total_credit = round(
                        sum(abs(r.get("credit") or 0) for r in rows), 2
                    )

        # The requested name may itself be a ledger rather than a group
        # (e.g. a Balance Sheet / Trial Balance line such as a loan
        # ledger). Tally has no Group Summary for a ledger - it opens
        # the Ledger Monthly Summary - so say so, and the frontend
        # follows it to that page instead of showing "No records".
        resolved_as = None
        if not raw_rows and group.strip().casefold() in ledger_names:
            resolved_as = "ledger"

        return {
            "group_name": report.get("group_name", group),
            "report": rows,
            "resolved_as": resolved_as,
            "total_debit": total_debit,
            "total_credit": total_credit,
        }

    try:
        cache_res = await _cached_report(
            # v3: rows are classified from the real ledger list, the
            # response carries resolved_as, and the stock line can be
            # the closing value - never serve older cached entries.
            report_name="group_summary_v3",
            company_name=company_name,
            current_user=current_user,
            params={
                "group": group,
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
                "stock": (stock or "").strip().casefold() or None,
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="group_summary",
        )
        data = cache_res.data
        return {
            "success": True,
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "group_name": data.get("group_name", group),
            "report": data.get("report", []),
            "resolved_as": data.get("resolved_as"),
            "total_debit": data.get("total_debit", 0),
            "total_credit": data.get("total_credit", 0),
        }

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Group Summary error: %r", e)

        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch Group Summary for '{group}' from Tally",
        )


# ============================================================
# TRIAL BALANCE
# ============================================================

def _trial_balance_kwargs(
    company_name: str | None,
    from_date: date | None,
    to_date: date | None,
) -> dict:
    """
    Keyword arguments for fetch_trial_balance().

    from_date is only forwarded when the caller actually supplied
    one, so a request without a From Date behaves exactly as it did
    before the From/To filter was added.
    """
    kwargs = {
        "company_name": company_name,
        "to_date": to_date,
    }

    if from_date:
        kwargs["from_date"] = from_date

    return kwargs


@router.get("/trial-balance")
async def get_trial_balance_report(
    company_name: str | None = Depends(get_authorized_company),
    to_date: date | None = None,
    from_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail=_INVALID_PERIOD_ERROR,
        )

    async def _fetch():
        return await fetch_trial_balance(
            **_trial_balance_kwargs(
                company_name, from_date, to_date
            )
        )

    try:
        cache_res = await _cached_report(
            report_name="trial_balance",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="trial_balance",
        )
        report = cache_res.data

        return {
            "success": True,
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "from_date": from_date.isoformat() if from_date else None,
            "to_date": to_date.isoformat() if to_date else None,
            "report": _as_rows(report),
        }

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Trial Balance error: %r", e)

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Trial Balance from Tally",
        )


@router.get("/trial-balance/export/{file_format}")
async def export_trial_balance_report(
    file_format: str,
    company_name: str | None = Depends(get_authorized_company),
    to_date: date | None = None,
    from_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail=_INVALID_PERIOD_ERROR,
        )

    async def _fetch():
        return await fetch_trial_balance(
            **_trial_balance_kwargs(
                company_name, from_date, to_date
            )
        )

    try:
        cache_res = await _cached_report(
            report_name="trial_balance",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            ttl_name="trial_balance",
        )
        report = cache_res.data

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Trial Balance export error: %r", e)

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Trial Balance from Tally",
        )

    rows = _as_rows(report)

    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base="trial_balance",
        spec=specs.trial_balance_spec(
            rows,
            company_name,
            _period_label(from_date=from_date, to_date=to_date),
        ),
    )


# ------------------------------------------------------------
# Trial Balance drill-down: Purchase Bills Pending
#
# Reached from Trial Balance -> Purchase Accounts -> Purchase Bills
# to Come. Tally's "Purchase Bills Pending" screen lists goods that
# have been received (Receipt Notes) but not yet billed, item by
# item. The rows are built from the company's real Receipt Note
# vouchers for the selected period, using the same voucher/stock
# parser the Stock Item Vouchers screen already uses.
# ------------------------------------------------------------

@router.get("/trial-balance/purchase-bills-pending")
async def get_trial_balance_purchase_bills_pending(
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail=_INVALID_PERIOD_ERROR,
        )

    async def _fetch():
        report = await fetch_stock_movement(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        )

        # Tally's "Purchase Bills Pending" screen is built from its
        # Tracking Number (Order/Bill pending) feature: goods received
        # against a tracking number (usually a Receipt Note) minus
        # whatever has since been billed against that same tracking
        # number (a Purchase voucher referencing it). Filtering by
        # voucher type name (e.g. only "Receipt Note") dropped items
        # whose bill has been partially raised, which is exactly the
        # case Tally's own screen is meant to surface - so every
        # voucher type is considered here and the two are netted per
        # (stock item, tracking number) instead.
        groups: dict[tuple[str, str], dict] = {}

        for row in report.get("rows", []):
            tracking_number = row.get("tracking_number")
            stock_item = row.get("stock_item")

            if not tracking_number or not stock_item:
                continue

            # A cancelled or optional voucher does not affect stock in
            # Tally, so it must not count as goods received or billed.
            if row.get("is_cancelled") or row.get("is_optional"):
                continue

            key = (stock_item, tracking_number)

            quantity = row.get("quantity", 0) or 0
            amount = row.get("amount", 0) or 0

            # ACTUALQTY is unsigned in Tally; ISDEEMEDPOSITIVE says
            # whether the entry brought stock in (Yes) or took it out
            # (No). Without this sign, a Purchase voucher against a
            # Receipt Note added to the pending quantity instead of
            # cancelling it, so fully billed orders stayed "pending".
            deemed = row.get("is_deemed_positive")

            if deemed is True:
                quantity = abs(quantity)
                amount = abs(amount)
            elif deemed is False:
                quantity = -abs(quantity)
                amount = -abs(amount)

            if key not in groups:
                groups[key] = {
                    "date": row.get("date"),
                    "tracking_number": tracking_number,
                    "stock_item": stock_item,
                    "party": row.get("party"),
                    "rate": row.get("rate", 0),
                    "initial_quantity": 0,
                    "pending_quantity": 0,
                    "value": 0,
                }

            group = groups[key]

            # The largest single inward movement against a tracking
            # number is the original goods-received quantity; later,
            # smaller movements are partial billings against it.
            if quantity > group["initial_quantity"]:
                group["initial_quantity"] = quantity
                group["date"] = row.get("date")
                group["party"] = row.get("party") or group["party"]
                group["rate"] = row.get("rate", 0) or group["rate"]

            group["pending_quantity"] += quantity
            group["value"] += amount

        # Only tracking numbers that still have an outstanding
        # quantity are "pending" - a fully billed one has netted to
        # zero and Tally would no longer show it on this screen.
        rows = [
            group
            for group in groups.values()
            if round(group["pending_quantity"], 4) != 0
        ]

        rows.sort(key=lambda r: (r["date"] or "", r["tracking_number"] or ""))

        return {
            "report": rows,
            "count": len(rows),
            "total_value": sum(row["value"] or 0 for row in rows),
        }

    try:
        cache_res = await _cached_report(
            report_name="purchase_bills_pending",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="purchase_bills_pending",
        )
        data = cache_res.data

        return {
            "success": True,
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "report": data.get("report", []),
            "count": data.get("count", 0),
            "total_value": data.get("total_value", 0),
        }

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Trial Balance Purchase Bills Pending error: %r", e)

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Purchase Bills Pending from Tally",
        )


# ============================================================
# BALANCE SHEET
# ============================================================

def _bs_rows_to_two_columns(report: dict) -> list:
    """
    Lay the Balance Sheet out the way Tally prints it: Liabilities on
    the left, Assets on the right, sub-lines (e.g. Profit & Loss A/c ->
    Current Period) directly under their parent, and a Total row.
    """

    def flatten(rows):
        flat = []
        for row in rows:
            flat.append((row["name"], row["amount"]))
            for child in row.get("children", []):
                flat.append((f"    {child['name']}", child["amount"]))
        return flat

    left = flatten(report.get("liabilities", []))
    right = flatten(report.get("assets", []))

    rows = []

    for i in range(max(len(left), len(right))):
        l_name, l_amount = left[i] if i < len(left) else ("", "")
        r_name, r_amount = right[i] if i < len(right) else ("", "")
        rows.append(
            {
                "left_name": l_name,
                "left_amount": l_amount,
                "right_name": r_name,
                "right_amount": r_amount,
            }
        )

    rows.append(
        {
            "left_name": "Total",
            "left_amount": report.get("total_liabilities", 0),
            "right_name": "Total",
            "right_amount": report.get("total_assets", 0),
        }
    )

    return rows


@router.get("/balance-sheet")
async def get_balance_sheet_report(
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail=_INVALID_PERIOD_ERROR,
        )

    async def _fetch():
        return await fetch_balance_sheet_report(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        )

    try:
        cache_res = await _cached_report(
            report_name="balance_sheet_v2",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="balance_sheet",
        )
        report = cache_res.data

        return {
            "success": True,
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "company_name": company_name,
            "from_date": from_date.isoformat() if from_date else None,
            "to_date": to_date.isoformat() if to_date else None,
            "report": {
                "liabilities": report["liabilities"],
                "assets": report["assets"],
                "total_liabilities": report["total_liabilities"],
                "total_assets": report["total_assets"],
                "difference": report["difference"],
            },
        }

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Balance Sheet error: %r", e)

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Balance Sheet from Tally",
        )


@router.get("/balance-sheet/export/{file_format}")
async def export_balance_sheet_report(
    file_format: str,
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail=_INVALID_PERIOD_ERROR,
        )

    async def _fetch():
        return await fetch_balance_sheet_report(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        )

    try:
        cache_res = await _cached_report(
            report_name="balance_sheet_v2",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            ttl_name="balance_sheet",
        )
        report = cache_res.data

    except HTTPException:
        raise

    except Exception as e:
        logger.error("Balance Sheet export error: %r", e)

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Balance Sheet from Tally",
        )

    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base="balance_sheet",
        spec=specs.balance_sheet_spec(
            report,
            company_name,
            _period_label(from_date=from_date, to_date=to_date),
        ),
    )


@router.get("/balance-sheet/compare")
async def get_balance_sheet_comparison(
    compare_with: str = Query(default="previous_period"),
    from_date: date | None = None,
    to_date: date | None = None,
    budget_name: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    mode = _validate_compare_mode(compare_with)
    default_from, default_to = _default_fy_dates()
    cur_from = from_date or default_from
    cur_to = to_date or default_to
    _check_period(cur_from, cur_to)

    try:
        current_cache = await _load_balance_sheet_period(
            from_date=cur_from,
            to_date=cur_to,
            company_name=company_name,
            current_user=current_user,
            force_refresh=force_refresh,
            refresh=refresh,
        )
        current_report = current_cache.data

        if mode == COMPARE_BUDGET:
            budget_res = await fetch_tally_budgets(company_name=company_name)
            selected = select_budget(
                budget_res.get("budgets") or [],
                budget_name=budget_name,
                from_date=cur_from,
                to_date=cur_to,
            )
            if not budget_res.get("available") or not selected:
                raise HTTPException(
                    status_code=404,
                    detail="No budget data is configured in Tally for this company.",
                )
            comp_report = budget_report_from_balance_sheet(
                current_report,
                budget_to_amount_map(selected),
            )
            comp_from = None
            comp_to = None
            comp_label = f"Budget ({selected['name']})"
            comp_source = "live"
            comp_stale = False
        else:
            comp_from, comp_to = resolve_comparison_dates(cur_from, cur_to, mode)
            comp_cache = await _load_balance_sheet_period(
                from_date=comp_from,
                to_date=comp_to,
                company_name=company_name,
                current_user=current_user,
                force_refresh=force_refresh,
                refresh=refresh,
            )
            comp_report = comp_cache.data
            comp_label = f"As on {format_period_range(None, comp_to).replace('As on ', '')}"
            comp_source = comp_cache.source
            comp_stale = comp_cache.is_stale

        comparison = compare_balance_sheet_reports(
            current_report,
            comp_report,
            compare_with=mode,
            current_label=f"As on {format_period_range(None, cur_to).replace('As on ', '')}",
            comparison_label=comp_label,
        )

        return {
            "success": True,
            "source": current_cache.source,
            "comparison_source": comp_source,
            "is_stale": bool(current_cache.is_stale or comp_stale),
            "cached_at": current_cache.cached_at,
            "company_name": company_name,
            "current_from_date": cur_from.isoformat(),
            "current_to_date": cur_to.isoformat(),
            "previous_from_date": comp_from.isoformat() if comp_from else None,
            "previous_to_date": comp_to.isoformat() if comp_to else None,
            "comparison": comparison,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Balance Sheet comparison error: %r", exc)
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Balance Sheet comparison from Tally",
        )


@router.get("/balance-sheet/compare/export/{file_format}")
async def export_balance_sheet_comparison(
    file_format: str,
    compare_with: str = Query(default="previous_period"),
    from_date: date | None = None,
    to_date: date | None = None,
    budget_name: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    resp = await invoke_endpoint(
        get_balance_sheet_comparison,
        compare_with=compare_with,
        from_date=from_date,
        to_date=to_date,
        budget_name=budget_name,
        company_name=company_name,
        current_user=current_user,
    )
    comparison = resp.get("comparison") or {}
    period = f"{comparison.get('current_period_label')} vs {comparison.get('previous_period_label')}"
    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base=_safe_name("balance_sheet_comparison", compare_with),
        spec=specs.balance_sheet_comparison_spec(comparison, company_name, period),
    )



@router.get("/group-summary/export/{file_format}")
async def export_group_summary_report(
    file_format: str,
    group: str = Query(...),
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    stock: str | None = Query(default=None),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    resp = await invoke_endpoint(
        get_group_summary_report,
        group=group,
        company_name=company_name,
        from_date=from_date,
        to_date=to_date,
        stock=stock,
        current_user=current_user,
    )
    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base=_safe_name("group", group),
        spec=specs.group_summary_spec(
            resp, group, company_name,
            _period_label(from_date=from_date, to_date=to_date),
        ),
    )



@router.get("/trial-balance/purchase-bills-pending/export/{file_format}")
async def export_trial_balance_purchase_bills_pending(
    file_format: str,
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    resp = await invoke_endpoint(
        get_trial_balance_purchase_bills_pending,
        company_name=company_name,
        from_date=from_date,
        to_date=to_date,
        current_user=current_user,
    )
    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base="purchase_bills_pending",
        spec=specs.purchase_bills_pending_spec(
            resp, company_name,
            _period_label(from_date=from_date, to_date=to_date),
        ),
    )



@router.get("/trial-balance/opening-stock/export/{file_format}")
async def export_trial_balance_opening_stock(
    file_format: str,
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    current_user: UserContext = Depends(get_current_user),
):
    """Same data as the Trial Balance > Opening Stock page: each item's
    opening quantity, rate and value from Tally's stock item master.

    The Stock Item collection ignores SVTODATE for CLOSINGBALANCE, so the
    closing fields cannot be used to derive an older period's opening.
    OPENINGBALANCE is exactly what Tally's Opening Stock Summary prints.
    """
    _check_format(file_format)
    from app.api.reports.inventory import get_stock_summary_report
    resp = await invoke_endpoint(
        get_stock_summary_report,
        company_name=company_name,
        current_user=current_user,
    )

    def number(value):
        try:
            return float(value or 0)
        except (TypeError, ValueError):
            return 0.0

    rows = []
    for item in resp.get("report", []):
        quantity = number(item.get("opening_quantity"))
        value = number(item.get("opening_value"))
        rate = number(item.get("opening_rate"))
        if not rate and quantity:
            rate = abs(value / quantity)
        if quantity != 0 or value != 0:
            rows.append({
                "stock_item": item.get("stock_item"), "unit": item.get("unit"),
                "quantity": quantity, "rate": rate, "value": value,
            })

    return _export_response(
        file_format=file_format,
        company_name=company_name,
        filename_base="opening_stock_summary",
        spec=specs.trial_balance_opening_stock_spec(
            rows, company_name,
            _period_label(from_date=from_date, to_date=to_date),
        ),
    )


