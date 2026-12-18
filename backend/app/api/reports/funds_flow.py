"""Funds Flow reports: monthly, summary, group and ledger-voucher drill-down."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.reports.common import _cached_report
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.funds_flow import fetch_funds_flow_detail, fetch_funds_flow_months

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


def _norm(value: str) -> str:
    return " ".join(str(value or "").split()).strip().casefold()


def _sum(rows: list[dict], field: str):
    """Total of a column, None when Tally gave no figure for any row."""
    values = [row.get(field) for row in rows if row.get(field) is not None]
    return round(sum(values), 2) if values else None


def _balance(amount):
    """A ledger balance as Tally prints it: a magnitude and Dr / Cr
    (Tally exports a debit balance as a negative number)."""
    if amount is None:
        return None
    return {
        "amount": round(abs(amount), 2),
        "side": "Dr" if amount < 0 else ("Cr" if amount > 0 else ""),
    }


async def _months_report(company_name, current_user, from_date, to_date, force_refresh, refresh):
    async def _fetch():
        return await fetch_funds_flow_months(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        )

    return await _cached_report(
        report_name="funds_flow_months_v2",
        company_name=company_name,
        current_user=current_user,
        params={
            "from_date": from_date.isoformat() if from_date else None,
            "to_date": to_date.isoformat() if to_date else None,
        },
        fetcher=_fetch,
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="funds_flow",
    )


async def _detail_report(company_name, current_user, from_date, to_date, force_refresh, refresh):
    async def _fetch():
        return await fetch_funds_flow_detail(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
        )

    return await _cached_report(
        report_name="funds_flow_detail_v2",
        company_name=company_name,
        current_user=current_user,
        params={
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
        },
        fetcher=_fetch,
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="funds_flow",
    )


def _envelope(result, data: dict) -> dict:
    return {
        "success": True,
        "source": result.source,
        "is_stale": result.is_stale,
        "cached_at": result.cached_at,
        "data": data,
    }


@router.get("/funds-flow")
async def get_funds_flow(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Opening / Closing Working Capital and Funds Flow for every month."""
    start, end = _check_optional_period(from_date, to_date)

    try:
        result = await _months_report(
            company_name, current_user, start, end, force_refresh, refresh
        )
        report = result.data
        return _envelope(
            result,
            {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "opening_source": report.get("opening_source"),
                "months": report.get("months", []),
                "totals": report.get("totals", {}),
            },
        )
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Funds Flow from Tally",
        ) from exc


@router.get("/funds-flow/summary")
async def get_funds_flow_summary(
    from_date: date | None = None,
    to_date: date | None = None,
    month: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Sources and Applications for one month (or any sub-period)."""
    start, end = _check_period(from_date, to_date)

    try:
        result = await _detail_report(
            company_name, current_user, start, end, force_refresh, refresh
        )
        report = result.data
        return _envelope(
            result,
            {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "month": month,
                "sources": report.get("sources", []),
                "applications": report.get("applications", []),
                "total_sources": report.get("total_sources", 0),
                "total_applications": report.get("total_applications", 0),
                "funds_flow": report.get("funds_flow", 0),
                "opening_working_capital": report.get("opening_working_capital"),
                "closing_working_capital": report.get("closing_working_capital"),
                "working_capital_change": report.get("working_capital_change"),
                "difference": report.get("difference", 0),
                "reconciled": report.get("reconciled", True),
                "opening_source": report.get("opening_source"),
                "profit_loss_from_date": report.get("profit_loss_from_date"),
                "profit_loss_to_date": report.get("profit_loss_to_date"),
                "profit_loss_verified": report.get("profit_loss_verified", True),
            },
        )
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Funds Flow Summary from Tally",
        ) from exc


@router.get("/funds-flow/group")
async def get_funds_flow_group(
    from_date: date | None = None,
    to_date: date | None = None,
    group: str = Query(..., min_length=1),
    side: str | None = Query(default=None, pattern="^(source|application)$"),
    month: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Sub-groups and ledgers behind one source or application."""
    start, end = _check_period(from_date, to_date)

    try:
        result = await _detail_report(
            company_name, current_user, start, end, force_refresh, refresh
        )
        report = result.data
        entry = (report.get("group_children") or {}).get(_norm(group)) or {}
        rows = entry.get("rows", [])
        return _envelope(
            result,
            {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "month": month,
                "group": entry.get("group") or group,
                "side": entry.get("side") or side,
                "rows": rows,
                "total": round(sum(row.get("amount", 0) for row in rows), 2),
                "totals": {
                    "opening": _sum(rows, "opening"),
                    "debit": _sum(rows, "debit"),
                    "credit": _sum(rows, "credit"),
                    "closing": _sum(rows, "closing"),
                },
            },
        )
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Group Funds Flow from Tally",
        ) from exc


@router.get("/funds-flow/ledger")
async def get_funds_flow_ledger(
    from_date: date | None = None,
    to_date: date | None = None,
    ledger: str = Query(..., min_length=1),
    month: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Vouchers of one ledger inside the period."""
    start, end = _check_period(from_date, to_date)

    try:
        result = await _detail_report(
            company_name, current_user, start, end, force_refresh, refresh
        )
        report = result.data
        rows = list((report.get("ledger_vouchers") or {}).get(_norm(ledger), []))
        balances = (report.get("ledger_balances") or {}).get(_norm(ledger)) or {}
        return _envelope(
            result,
            {
                "from_date": report.get("from_date"),
                "to_date": report.get("to_date"),
                "month": month,
                "ledger": ledger,
                "rows": rows,
                "total_debit": round(sum(row.get("debit", 0) for row in rows), 2),
                "total_credit": round(sum(row.get("credit", 0) for row in rows), 2),
                "opening_balance": _balance(balances.get("opening")),
                "closing_balance": _balance(balances.get("closing")),
            },
        )
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - network/Tally failure
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Funds Flow Ledger Vouchers from Tally",
        ) from exc
