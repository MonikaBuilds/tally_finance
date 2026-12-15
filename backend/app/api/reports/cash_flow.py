"""Cash Flow reports: monthly, group summary, and group-ledger drill-down."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.reports.common import _cached_report
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.cash_flow import fetch_cash_flow_report

router = APIRouter()


def _check_optional_period(
    from_date: date | None,
    to_date: date | None,
) -> tuple[date | None, date | None]:
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail="from_date cannot be later than to_date",
        )
    return from_date, to_date


def _check_period(from_date: date | None, to_date: date | None) -> tuple[date, date]:
    if not from_date or not to_date:
        raise HTTPException(
            status_code=400,
            detail="from_date and to_date are required",
        )
    if from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail="from_date cannot be later than to_date",
        )
    return from_date, to_date


async def _report(
    company_name: str | None,
    current_user: UserContext,
    from_date: date | None,
    to_date: date | None,
    force_refresh: bool,
    refresh: str | int | None,
):
    async def _fetch():
        return await fetch_cash_flow_report(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        )

    return await _cached_report(
        report_name="cash_flow",
        company_name=company_name,
        current_user=current_user,
        params={
            "from_date": from_date.isoformat() if from_date else None,
            "to_date": to_date.isoformat() if to_date else None,
        },
        fetcher=_fetch,
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="cash_flow",
    )


@router.get("/cash-flow")
async def get_cash_flow(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Month-by-month cash inflow, outflow and net flow for the period."""
    start, end = _check_optional_period(from_date, to_date)

    try:
        result = await _report(
            company_name,
            current_user,
            start,
            end,
            force_refresh,
            refresh,
        )
        report = result.data
        return {
            "success": True,
            "source": result.source,
            "is_stale": result.is_stale,
            "cached_at": result.cached_at,
            "data": {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "months": report.get("months", []),
                "totals": report.get("totals", {}),
            },
        }
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Cash Flow from Tally",
        ) from exc


@router.get("/cash-flow/summary")
async def get_cash_flow_summary(
    from_date: date | None = None,
    to_date: date | None = None,
    month: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Inflow and outflow groups for one month (or any sub-period)."""
    start, end = _check_period(from_date, to_date)

    try:
        result = await _report(
            company_name,
            current_user,
            start,
            end,
            force_refresh,
            refresh,
        )
        report = result.data
        totals = report.get("totals", {})
        return {
            "success": True,
            "source": result.source,
            "is_stale": result.is_stale,
            "cached_at": result.cached_at,
            "data": {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "month": month,
                "inflow": report.get("inflow_groups", []),
                "outflow": report.get("outflow_groups", []),
                "total_inflow": totals.get("inflow", 0),
                "total_outflow": totals.get("outflow", 0),
                "net": totals.get("net", 0),
            },
        }
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Cash Flow Summary from Tally",
        ) from exc


@router.get("/cash-flow/group")
async def get_cash_flow_group(
    from_date: date | None = None,
    to_date: date | None = None,
    group: str = Query(..., min_length=1),
    side: str = Query(..., pattern="^(inflow|outflow)$"),
    month: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Ledgers making up one group's inflow or outflow."""
    start, end = _check_period(from_date, to_date)

    try:
        result = await _report(
            company_name,
            current_user,
            start,
            end,
            force_refresh,
            refresh,
        )
        report = result.data
        group_key = f"{side}::{group}"
        group_children = report.get("group_children") or {}
        if group_key in group_children:
            rows = group_children[group_key]
        else:
            rows = (report.get("group_ledgers") or {}).get(group_key, [])
        return {
            "success": True,
            "source": result.source,
            "is_stale": result.is_stale,
            "cached_at": result.cached_at,
            "data": {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "month": month,
                "group": group,
                "side": side,
                "rows": rows,
                "total": round(sum(row.get("amount", 0) for row in rows), 2),
            },
        }
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Group Cash Flow from Tally",
        ) from exc


@router.get("/cash-flow/ledger")
async def get_cash_flow_ledger(
    from_date: date | None = None,
    to_date: date | None = None,
    ledger: str = Query(..., min_length=1),
    side: str | None = Query(default=None, pattern="^(inflow|outflow)$"),
    month: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Cash-flow vouchers for one ledger in the period (and optional side)."""
    start, end = _check_period(from_date, to_date)

    try:
        result = await _report(
            company_name,
            current_user,
            start,
            end,
            force_refresh,
            refresh,
        )
        report = result.data
        norm_ledger = " ".join(ledger.split()).strip().casefold()
        all_vouchers = report.get("ledger_vouchers") or {}

        if side:
            rows = list(all_vouchers.get(f"{side}::{norm_ledger}", []))
        else:
            rows = list(all_vouchers.get(f"inflow::{norm_ledger}", [])) + list(
                all_vouchers.get(f"outflow::{norm_ledger}", [])
            )
            rows.sort(key=lambda row: row.get("date") or "")

        return {
            "success": True,
            "source": result.source,
            "is_stale": result.is_stale,
            "cached_at": result.cached_at,
            "data": {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "month": month,
                "ledger": ledger,
                "side": side,
                "rows": rows,
                "total_debit": round(sum(row.get("debit", 0) for row in rows), 2),
                "total_credit": round(sum(row.get("credit", 0) for row in rows), 2),
            },
        }
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Cash Flow Ledger Vouchers from Tally",
        ) from exc
