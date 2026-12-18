"""Ratio Analysis report: principal groups and principal ratios."""

import asyncio
import logging
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.reports.common import _cached_report
from app.cache.errors import is_tally_connectivity_error
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.cash_flow import _indian_fy_bounds
from app.tally.payment_performance import (
    fetch_group_payment_performance,
    fetch_ledger_payment_performance,
)
from app.tally.ratio_analysis import fetch_ratio_analysis

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/ratio-analysis")
async def get_ratio_analysis(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """
    Tally's Ratio Analysis screen: Working Capital and the principal
    groups on the left, the principal ratios on the right.

    Both dates are optional. With no dates the report opens on Tally's
    own active period, so the live Tally date range shows by default.
    """
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail="from_date cannot be later than to_date",
        )

    async def _fetch():
        try:
            return await asyncio.wait_for(
                fetch_ratio_analysis(
                    company_name=company_name,
                    from_date=from_date,
                    to_date=to_date,
                ),
                timeout=45.0,
            )
        except asyncio.TimeoutError as exc:
            # Bound the whole screen, not just one Tally call: a hung Tally
            # XML server must not keep the request (and the Tally queue)
            # tied up indefinitely.
            raise TimeoutError(
                "Tally did not respond while building Ratio Analysis"
            ) from exc

    try:
        result = await _cached_report(
            report_name="ratio_analysis",
            company_name=company_name,
            current_user=current_user,
            params={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="ratio_analysis",
        )

        return {
            "success": True,
            "source": result.source,
            "is_stale": result.is_stale,
            "cached_at": result.cached_at,
            "data": result.data,
        }

    except HTTPException:
        raise

    except Exception as exc:  # pragma: no cover - network/Tally failure
        logger.exception("Ratio Analysis error: %r", exc)
        if is_tally_connectivity_error(exc):
            raise HTTPException(
                status_code=503,
                detail=(
                    "Tally did not respond. Close any open report or dialog "
                    "in Tally Prime (or restart it), keep the company open, "
                    "then retry."
                ),
            ) from exc
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Ratio Analysis from Tally",
        ) from exc


@router.get("/ratio-analysis/payment-performance")
async def get_payment_performance(
    group: str = Query(default="Sundry Debtors"),
    ledger: str | None = Query(default=None),
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """
    Tally's Group / Ledger Payment Performance report.

    With no `ledger`, returns the group's debtor rows (the screen behind
    Recv. Turnover in days). With `ledger`, returns that ledger's printed
    formula and bill-wise ageing.
    """
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail="from_date cannot be later than to_date",
        )

    if from_date is None or to_date is None:
        fy_start, fy_end = _indian_fy_bounds(date.today())
        from_date = from_date or fy_start
        to_date = to_date or fy_end

    async def _fetch():
        if ledger:
            return await fetch_ledger_payment_performance(
                company_name=company_name,
                ledger=ledger,
                from_date=from_date,
                to_date=to_date,
            )
        return await fetch_group_payment_performance(
            company_name=company_name,
            from_date=from_date,
            to_date=to_date,
            group=group,
        )

    try:
        result = await _cached_report(
            report_name="payment_performance",
            company_name=company_name,
            current_user=current_user,
            params={
                "group": group,
                "ledger": ledger,
                "from_date": from_date.isoformat(),
                "to_date": to_date.isoformat(),
            },
            fetcher=_fetch,
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="profit_loss",
        )

        data = dict(result.data or {})
        data.setdefault("group", group)
        data["from_date"] = data.get("tally_from_date") or from_date.isoformat()
        data["to_date"] = data.get("tally_to_date") or to_date.isoformat()

        return {
            "success": True,
            "source": result.source,
            "is_stale": result.is_stale,
            "cached_at": result.cached_at,
            "data": data,
        }

    except HTTPException:
        raise

    except Exception as exc:  # pragma: no cover - network/Tally failure
        logger.exception("Payment Performance error: %r", exc)
        if is_tally_connectivity_error(exc):
            raise HTTPException(
                status_code=503,
                detail=(
                    "Tally did not respond. Close any open report or dialog "
                    "in Tally Prime (or restart it), keep the company open, "
                    "then retry."
                ),
            ) from exc
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch Payment Performance from Tally",
        ) from exc
