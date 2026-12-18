"""Exception reports that need their own Tally read (Negative Ledgers)."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException

from app.api.reports.common import _cached_report
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.service import fetch_negative_ledgers as _real_fetch_negative_ledgers

router = APIRouter()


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
