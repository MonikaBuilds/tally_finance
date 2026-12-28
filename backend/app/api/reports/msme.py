"""Statutory reports: MSME Form 1 Annexure and Update Party MSME Details."""

import logging
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.reports.common import _cached_report, _check_format, _safe_name, _spec_response
from app.export import report_specs as specs
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.msme_reports import fetch_msme_report

logger = logging.getLogger(__name__)
router = APIRouter()


async def _load_msme_payload(
    *,
    from_date: date | None,
    to_date: date | None,
    company_name: str | None,
    current_user: UserContext,
    include_bills: bool = True,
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
        report_name="msme_report_v2" if include_bills else "msme_party_details_v2",
        company_name=company_name,
        current_user=current_user,
        params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
        fetcher=lambda: fetch_msme_report(company_name, from_date, to_date, include_bills=include_bills),
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="trial_balance",
    )
    return from_date, to_date, cache


@router.get("/msme")
async def get_msme_report(
    from_date: date | None = None,
    to_date: date | None = None,
    include_bills: bool = True,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    try:
        from_date, to_date, cache = await _load_msme_payload(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
            current_user=current_user,
            include_bills=include_bills,
            force_refresh=force_refresh,
            refresh=refresh,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("MSME report fetch failed")
        raise HTTPException(status_code=502, detail="Unable to fetch MSME data from Tally") from exc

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
        "groups": payload.get("groups") or [],
        "parties": payload.get("parties") or [],
        "annexure_rows": payload.get("annexure_rows") or [],
        "all_overdue_bills": payload.get("all_overdue_bills") or [],
        "all_msme_bills": payload.get("all_msme_bills") or [],
        "supplier_summary": payload.get("supplier_summary") or [],
        "pan_wise_summary": payload.get("pan_wise_summary") or [],
    }


@router.get("/msme/export/{file_format}")
async def export_msme_report(
    request: Request,
    file_format: str,
    from_date: date | None = None,
    to_date: date | None = None,
    scope: str = "form1",
    group: str = "All Items",
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    from_date, to_date, cache = await _load_msme_payload(
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
        include_bills=(scope != "party_details"),
    )
    payload = cache.data or {}
    company_info = payload.get("company") or {}
    co_name = company_name or company_info.get("name") or ""

    if scope == "party_details":
        parties = payload.get("ledgers") or []
        if group and group != "All Items":
            parties = [p for p in parties if group in p.get("group_path", [])]
        query = request.query_params
        ledger = query.get("ledger")
        if ledger and ledger != "All Items":
            parties = [p for p in parties if p.get("name") == ledger]
        elif query.get("mode") != "all":
            parties = [p for p in parties if p.get("is_incomplete")]
        rows = [
            {
                "sl_no": idx,
                "name": p.get("name", ""),
                "billwise": p.get("billwise") or "—",
                "credit_period": p.get("credit_period") or "—",
                "state": p.get("state") or "—",
                "country": p.get("country") or "—",
                "enterprise_type": p.get("enterprise_type") or "—",
                "udyam_no": p.get("udyam_no") or "—",
                "activity_type": p.get("activity_type") or "—",
            }
            for idx, p in enumerate(parties, start=1)
        ]
        columns = [
            specs.col("sl_no", "Sl. No.", "number"),
            specs.col("name", "Particulars"),
            specs.col("billwise", "Maintain Balance Bill-by-Bill"),
            specs.col("credit_period", "Default Credit Period"),
            specs.col("state", "State"),
            specs.col("country", "Country"),
            specs.col("enterprise_type", "Type of Enterprise"),
            specs.col("udyam_no", "UDYAM Reg No."),
            specs.col("activity_type", "Activity Type"),
        ]
        spec = specs.spec(
            "Update Party MSME Registration Details",
            co_name,
            [{"columns": columns, "rows": rows}],
            period=specs.period_label(from_date=from_date, to_date=to_date),
            meta=[("Group", group or "All Items")],
        )
        return _spec_response(file_format, spec, _safe_name("msme_party_details"))

    annexure = payload.get("annexure_rows") or []
    rows = [
        {
            "sl_no": idx,
            "party": r.get("party", ""),
            "pan": r.get("pan") or "—",
            "enterprise_type": r.get("enterprise_type") or "—",
            "udyam_no": r.get("udyam_no") or "—",
            "activity_type": r.get("activity_type") or "—",
            "bill_reference": r.get("bill_reference") or "—",
            "bill_date": r.get("bill_date") or "—",
            "days_outstanding": r.get("days_outstanding") or 0,
            "amount": r.get("amount") or 0.0,
            "status": r.get("status") or "",
        }
        for idx, r in enumerate(annexure, start=1)
    ]
    columns = [
        specs.col("sl_no", "Sl. No.", "number"),
        specs.col("party", "Name of Supplier"),
        specs.col("pan", "PAN"),
        specs.col("enterprise_type", "Type of Enterprise"),
        specs.col("udyam_no", "UDYAM Reg No."),
        specs.col("activity_type", "Activity Type"),
        specs.col("bill_reference", "Bill / Invoice No."),
        specs.col("bill_date", "Bill Date"),
        specs.col("days_outstanding", "Days Pending", "number", True),
        specs.col("amount", "Amount", "amount", True),
        specs.col("status", "Status"),
    ]
    spec = specs.spec(
        "MSME Form 1 Annexure",
        co_name,
        [{"columns": columns, "rows": rows}],
        period=specs.period_label(from_date=from_date, to_date=to_date),
        meta=[("GSTIN", company_info.get("gstin") or "Not available")],
    )
    return _spec_response(file_format, spec, _safe_name("msme_form_1_annexure"))
