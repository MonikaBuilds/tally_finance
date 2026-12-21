"""
GST & TDS Tax Center API router.

Reads Duties & Taxes / statutory ledgers directly from TallyPrime and
returns Output vs Input ITC vs Net Payable breakups without hardcoding.
"""

import logging
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.reports.common import (
    _cached_report,
    _check_format,
    _safe_name,
    _spec_response,
)
from app.export import report_specs as specs
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.native_reports import fetch_native_balances
from app.tally.tax_summary import build_tax_center_summary

logger = logging.getLogger(__name__)

router = APIRouter()


async def _load_tax_center(
    *,
    as_on: date | None,
    company_name: str | None,
    current_user: UserContext,
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    target_date = as_on
    if target_date is None:
        from app.api.reports.ledgers import _company_financial_year

        _, fy_end = await _company_financial_year(company_name, current_user)
        target_date = fy_end or date.today()

    async def _fetch():
        ledgers = await fetch_native_balances("ledger", company_name, target_date)
        groups = await fetch_native_balances("group", company_name, target_date)
        return build_tax_center_summary(ledgers=ledgers, as_of=target_date, groups=groups)

    cache_res = await _cached_report(
        report_name="tax_center",
        company_name=company_name,
        current_user=current_user,
        params={"as_on": target_date.isoformat()},
        fetcher=_fetch,
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="trial_balance",
    )
    return target_date, cache_res


@router.get("/tax-center")
async def get_tax_center(
    as_on: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """
    GST & TDS Tax Center summary (Output GST vs Input ITC vs Net Payable,
    and TDS ledger balances) directly from TallyPrime.
    """
    try:
        target_date, cache_res = await _load_tax_center(
            as_on=as_on,
            company_name=company_name,
            current_user=current_user,
            force_refresh=force_refresh,
            refresh=refresh,
        )
        data = cache_res.data or {}
        return {
            "success": True,
            "report_name": "GST & TDS Tax Center",
            "as_on": data.get("as_on", target_date.isoformat()),
            "source": cache_res.source,
            "is_stale": cache_res.is_stale,
            "cached_at": cache_res.cached_at,
            "gst": data.get("gst", {}),
            "tds": data.get("tds", {}),
            "duties_and_taxes": data.get("duties_and_taxes", {}),
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Tax Center error: %r", exc)
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch GST & TDS summary from Tally",
        )


_TAX_EXPORT_CONFIGS = {
    "tds": {
        "title": "TDS Summary",
        "filename": "tds_summary",
        "columns": [
            specs.col("name", "TDS Ledger"),
            specs.col("parent", "Group"),
            specs.col("payable", "Payable (Cr)", "amount", True),
            specs.col("advance", "Advance / Dr", "amount", True),
        ],
    },
    "gst": {
        "title": "GST Summary (Output vs Input ITC)",
        "filename": "gst_summary",
        "columns": [
            specs.col("name", "GST Ledger"),
            specs.col("head", "Tax Head"),
            specs.col("output", "Output GST (Cr)", "amount", True),
            specs.col("input_itc", "Input ITC (Dr)", "amount", True),
        ],
    },
}


@router.get("/tax-center/export/{file_format}")
async def export_tax_center(
    file_format: str,
    tab: str = Query(default="gst", pattern="^(gst|tds)$"),
    as_on: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    target_date, cache_res = await _load_tax_center(
        as_on=as_on,
        company_name=company_name,
        current_user=current_user,
    )
    data = cache_res.data or {}
    cfg = _TAX_EXPORT_CONFIGS[tab]
    section = data.get(tab) or {}
    spec = specs.spec(
        cfg["title"],
        company_name or "",
        [{
            "columns": cfg["columns"],
            "rows": section.get("ledgers") or [],
        }],
        period=specs.period_label(as_on=target_date),
    )
    return _spec_response(file_format, spec, _safe_name(cfg["filename"]))
