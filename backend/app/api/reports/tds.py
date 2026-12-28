"""Statutory reports: TDS summary, sections, and vouchers for a period."""

import logging
from datetime import date

from fastapi import APIRouter, Depends, HTTPException

from app.api.reports.common import _cached_report, _check_format, _safe_name, _spec_response
from app.export import report_specs as specs
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.tds_reports import fetch_tds_report

logger = logging.getLogger(__name__)
router = APIRouter()


async def _load_tds_payload(
    *,
    from_date: date | None,
    to_date: date | None,
    company_name: str | None,
    current_user: UserContext,
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    if not (from_date and to_date):
        from app.api.reports.ledgers import _company_financial_year

        fy_start, fy_end = await _company_financial_year(company_name, current_user)
        from_date = from_date or fy_start
        to_date = to_date or fy_end or date.today()
        from_date = from_date or date(to_date.year - (to_date.month < 4), 4, 1)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="From date cannot be later than To date")

    cache = await _cached_report(
        report_name="tds_report",
        company_name=company_name,
        current_user=current_user,
        params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
        fetcher=lambda: fetch_tds_report(company_name, from_date, to_date),
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="trial_balance",
    )
    return from_date, to_date, cache


@router.get("/tds")
async def get_tds_report(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    try:
        from_date, to_date, cache = await _load_tds_payload(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
            current_user=current_user,
            force_refresh=force_refresh,
            refresh=refresh,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("TDS report fetch failed")
        raise HTTPException(status_code=502, detail="Unable to fetch TDS data from Tally") from exc

    payload = cache.data or {}
    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "source": cache.source,
        "is_stale": cache.is_stale,
        "cached_at": cache.cached_at,
        "company": payload.get("company") or {},
        "summary": payload.get("summary") or {},
        "period_totals": payload.get("period_totals") or {},
        "sections": payload.get("sections") or [],
        "vouchers": payload.get("vouchers") or [],
    }


@router.get("/tds/export/{file_format}")
async def export_tds_report(
    file_format: str,
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    from_date, to_date, cache = await _load_tds_payload(
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    payload = cache.data or {}
    company_info = payload.get("company") or {}
    tan = company_info.get("tan") or "Not available"
    sections = payload.get("sections") or []
    columns = [
        specs.col("tds_ledger", "TDS Ledger"),
        specs.col("nature_of_payment", "Nature of Payment"),
        specs.col("parent", "Group"),
        specs.col("vouchers", "Vouchers", "number", True),
        specs.col("gross_amount", "Gross Amount", "amount", True),
        specs.col("tds_deducted", "TDS Deducted (Cr)", "amount", True),
        specs.col("tds_paid", "TDS Paid (Dr)", "amount", True),
        specs.col("balance_payable", "Closing Payable", "amount", True),
    ]
    spec = specs.spec(
        "TDS Statutory Report",
        company_name or company_info.get("name") or "",
        [{"columns": columns, "rows": sections}],
        period=specs.period_label(from_date=from_date, to_date=to_date),
        meta=[("TAN", tan)],
    )
    return _spec_response(file_format, spec, _safe_name("tds_statutory_report"))
