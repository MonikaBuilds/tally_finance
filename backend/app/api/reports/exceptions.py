"""Exception reports router (vouchers, negative ledgers/stock, overdue bills)."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.reports.common import _cached_report
from app.export.invoke import invoke_endpoint
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.service import fetch_negative_ledgers as _real_fetch_negative_ledgers

router = APIRouter()

_EXCEPTION_VOUCHER_VIEWS = frozenset({"optional", "cancelled", "postdated"})
_OVERDUE_BILL_TYPES = frozenset({"receivables", "payables"})


@router.get("/negative-ledgers")
async def get_negative_ledgers(
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Tally's Negative Ledgers exception report (as on the To Date)."""
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail="from_date cannot be later than to_date",
        )

    async def _fetch():
        return await _real_fetch_negative_ledgers(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        )

    try:
        cache_res = await _cached_report(
            report_name="negative_ledgers",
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

        report = cache_res.data or {}
        rows = report.get("rows", [])

        return {
            "success": True,
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "report": rows,
            "count": len(rows),
        }
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Negative Ledgers from Tally",
        ) from exc


@router.get("/exception-reports/vouchers")
async def get_exception_vouchers(
    view: str = Query(default="optional"),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    basis: str = Query(default="all"),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Optional, Cancelled, or Post-Dated vouchers for Exception Reports."""
    clean_view = (view or "").strip().lower()
    if clean_view not in _EXCEPTION_VOUCHER_VIEWS:
        raise HTTPException(
            status_code=400,
            detail="view must be one of: optional, cancelled, postdated",
        )

    from app.api.reports.ledgers import get_day_book_report

    return await invoke_endpoint(
        get_day_book_report,
        company_name=company_name,
        from_date=from_date,
        to_date=to_date,
        view=clean_view,
        basis=basis,
        current_user=current_user,
        force_refresh=force_refresh,
        refresh=refresh,
    )


@router.get("/exception-reports/negative-ledgers")
async def get_exception_negative_ledgers(
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Negative Ledgers endpoint scoped under `exception_reports`."""
    return await invoke_endpoint(
        get_negative_ledgers,
        company_name=company_name,
        from_date=from_date,
        to_date=to_date,
        current_user=current_user,
        force_refresh=force_refresh,
        refresh=refresh,
    )


@router.get("/exception-reports/negative-stock")
async def get_exception_negative_stock(
    company_name: str | None = Depends(get_authorized_company),
    to_date: date | None = Query(default=None),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Negative Stock endpoint scoped under `exception_reports`."""
    from app.api.reports.inventory import get_negative_stock_report

    return await invoke_endpoint(
        get_negative_stock_report,
        company_name=company_name,
        to_date=to_date,
        current_user=current_user,
        force_refresh=force_refresh,
        refresh=refresh,
    )


@router.get("/exception-reports/overdue-bills")
async def get_exception_overdue_bills(
    bill_type: str = Query(default="receivables"),
    as_on: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Overdue Receivables / Payables filtered to bills past due date."""
    clean_type = (bill_type or "").strip().lower()
    if clean_type not in _OVERDUE_BILL_TYPES:
        raise HTTPException(
            status_code=400,
            detail="bill_type must be receivables or payables",
        )

    from app.api.reports.outstandings import (
        get_payables_report,
        get_receivables_report,
    )

    handler = (
        get_receivables_report
        if clean_type == "receivables"
        else get_payables_report
    )
    resp = await invoke_endpoint(
        handler,
        company_name=company_name,
        as_on=as_on,
        current_user=current_user,
        force_refresh=force_refresh,
        refresh=refresh,
    )
    data = dict(resp.get("data") or {})
    bills = [
        bill
        for bill in (data.get("bills") or [])
        if (bill.get("overdue_days") or 0) > 0
    ]
    data["bills"] = bills
    return {
        **resp,
        "data": data,
    }
