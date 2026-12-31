"""Statutory reports: GST vouchers and GSTR-1 export for a period."""

import logging
from datetime import date

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException

from app.api.reports.common import _cached_report, _check_format, _safe_name, _spec_response
from app.export import report_specs as specs
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.gst_reports import (
    fetch_einvoice_vouchers,
    fetch_gst_vouchers,
    fetch_native_gst_report,
    fetch_tally_gst_default_period,
)
from app.tally.gst_reconciliation import (
    fetch_challan_reconciliation_report,
    fetch_eway_bill_report,
    fetch_gst_reconciliation_report,
    fetch_track_gst_activities,
)
from app.tally.gst_ims import fetch_ims_report

logger = logging.getLogger(__name__)
router = APIRouter()

# Built-in TallyPrime report names that are still routed through /gst/native/{report_key}.
# Dedicated live endpoints handle Track GST Return Activities, e-Way Bill, GSTR-1/2A/2B
# Reconciliation, Challan Reconciliation, and Invoice Management System (IMS).
NATIVE_GST_REPORTS = {
    "gst-utilities": "GST Utilities",
    "other-gst-reports": "GST Reports",
}


def _parse_iso_date(value: str | date | None) -> date | None:
    if isinstance(value, date):
        return value
    text = str(value or "").strip()[:10]
    if not text:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def compute_live_gst_period(
    company: dict | None,
    *,
    today: date | None = None,
) -> tuple[date | None, date | None]:
    """Compute the default GST period from the live TallyPrime server's active dates."""
    from app.tally.parsers.ledger import financial_year_bounds

    if not company:
        return None, None

    sv_from = _parse_iso_date(company.get("sv_from_date"))
    sv_to = _parse_iso_date(company.get("sv_to_date"))
    starting_from = _parse_iso_date(company.get("starting_from"))
    books_from = _parse_iso_date(company.get("books_from"))
    ending_at = _parse_iso_date(company.get("ending_at"))
    tally_current = _parse_iso_date(company.get("tally_current_date"))
    last_voucher = _parse_iso_date(company.get("last_voucher_date"))

    if sv_from and sv_to and sv_to >= sv_from:
        return sv_from, sv_to

    anchor = sv_from or starting_from or books_from
    fy_start = sv_from or starting_from or (financial_year_bounds(anchor)[0] if anchor else None)
    fy_end = (
        sv_to
        if sv_to and (not fy_start or sv_to >= fy_start)
        else (
            ending_at
            if ending_at and (not fy_start or ending_at >= fy_start)
            else (financial_year_bounds(anchor)[1] if anchor else None)
        )
    )

    if sv_to is not None and (not fy_start or sv_to >= fy_start):
        to_date = sv_to
    else:
        live_date = tally_current or last_voucher
        if live_date is not None:
            if fy_start and fy_end:
                to_date = min(max(live_date, fy_start), fy_end)
            else:
                to_date = live_date
        else:
            to_date = fy_end or today

    if fy_start is None and to_date is not None:
        fy_start = financial_year_bounds(to_date)[0]

    return fy_start, to_date


async def _resolve_live_gst_period(
    company_name: str | None,
    current_user: UserContext,
) -> tuple[date | None, date | None]:
    from app.api.reports.common import _resolve_org_id
    from app.tally.service import fetch_companies

    try:
        companies = await fetch_companies(
            force_refresh=True,
            org_id=_resolve_org_id(current_user),
        )
        company = next(
            (
                c for c in companies
                if company_name
                and (c.get("name") or "").strip().casefold() == company_name.strip().casefold()
            ),
            companies[0] if companies else None,
        )
        return compute_live_gst_period(company)
    except Exception as exc:
        logger.warning("Live Tally GST period unavailable, falling back to FY: %r", exc)
        from app.api.reports.ledgers import _company_financial_year

        return await _company_financial_year(company_name, current_user)


GST_REPORT_TYPE_TO_NATIVE = {
    "gstr1": "GSTR-1",
    "gstr3b": "GSTR-3B",
    "annual": "GST Annual Computation",
}


async def _resolve_gst_dates(
    from_date: date | None,
    to_date: date | None,
    company_name: str | None,
    current_user: UserContext,
    native_report: str = "GSTR-1",
) -> tuple[date, date]:
    if not (from_date and to_date):
        tally_from, tally_to = await fetch_tally_gst_default_period(
            company_name,
            report_name=native_report,
        )
        if tally_from and tally_to:
            from_date = from_date or tally_from
            to_date = to_date or tally_to
        else:
            live_from, live_to = await _resolve_live_gst_period(company_name, current_user)
            from_date = from_date or live_from
            to_date = to_date or live_to or date.today()
            from_date = from_date or date(to_date.year - (to_date.month < 4), 4, 1)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="From date cannot be later than To date")
    return from_date, to_date


@router.get("/gst/track")
async def get_track_gst_activities(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Return live Tally Track GST Return Activities summary for the requested period."""
    from_date, to_date = await _resolve_gst_dates(
        from_date,
        to_date,
        company_name,
        current_user,
        native_report="Track GST Return Activities",
    )
    try:
        cache = await _cached_report(
            report_name="gst_track_v3",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
            fetcher=lambda: fetch_track_gst_activities(company_name, from_date, to_date),
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="trial_balance",
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Tally Track GST Return Activities fetch failed")
        detail = str(exc).strip() or "Tally returned an unreadable response"
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch Track GST Return Activities from Tally: {detail}",
        ) from exc

    payload = cache.data if isinstance(cache.data, dict) else {}
    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "source": cache.source,
        "is_stale": cache.is_stale,
        "cached_at": cache.cached_at,
        "company": payload.get("company") or {},
        "summary": payload.get("summary") or {},
        "periods": payload.get("periods") or [],
        "activities": payload.get("activities") or [],
    }


@router.get("/gst/eway-bill")
async def get_eway_bill_report(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Return live Tally e-Way Bill summary and voucher fields for the requested date range."""
    from_date, to_date = await _resolve_gst_dates(
        from_date, to_date, company_name, current_user, native_report="e-Way Bill"
    )
    try:
        cache = await _cached_report(
            report_name="gst_eway_bill_v1",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
            fetcher=lambda: fetch_eway_bill_report(company_name, from_date, to_date),
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="trial_balance",
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Tally e-Way Bill fetch failed")
        detail = str(exc).strip() or "Tally returned an unreadable response"
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch e-Way Bill data from Tally: {detail}",
        ) from exc

    payload = cache.data if isinstance(cache.data, dict) else {}
    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "source": cache.source,
        "is_stale": cache.is_stale,
        "cached_at": cache.cached_at,
        "company": payload.get("company") or {},
        "summary_rows": payload.get("summary_rows") or [],
        "vouchers": payload.get("vouchers") or [],
    }


@router.get("/gst/reconciliation/{recon_type}")
async def get_gst_reconciliation_report(
    recon_type: Literal["gstr1", "gstr2a", "gstr2b"],
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Return live Tally GSTR-1 / GSTR-2A / GSTR-2B Reconciliation data for the requested period."""
    recon_native_map = {
        "gstr1": "GSTR-1 Reconciliation",
        "gstr2a": "GSTR-2A Reconciliation",
        "gstr2b": "GSTR-2B Reconciliation",
    }
    from_date, to_date = await _resolve_gst_dates(
        from_date,
        to_date,
        company_name,
        current_user,
        native_report=recon_native_map.get(recon_type, "GSTR-1"),
    )
    try:
        cache = await _cached_report(
            report_name=f"gst_recon_{recon_type}_v2",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
            fetcher=lambda: fetch_gst_reconciliation_report(recon_type, company_name, from_date, to_date),
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="trial_balance",
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Tally %s reconciliation fetch failed", recon_type)
        detail = str(exc).strip() or "Tally returned an unreadable response"
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch {recon_type.upper()} Reconciliation from Tally: {detail}",
        ) from exc

    payload = cache.data if isinstance(cache.data, dict) else {}
    return {
        "success": True,
        "recon_type": recon_type,
        "report_title": payload.get("report_title") or f"{recon_type.upper()} Reconciliation",
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "source": cache.source,
        "is_stale": cache.is_stale,
        "cached_at": cache.cached_at,
        "company": payload.get("company") or {},
        "status_summary": payload.get("status_summary") or {},
        "sections": payload.get("sections") or [],
        "totals": payload.get("totals") or {},
        "vouchers": payload.get("vouchers") or [],
    }


@router.get("/gst/ims")
async def get_ims_report(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Return live Tally Invoice Management System (IMS) inward supplies data for the requested period."""
    from_date, to_date = await _resolve_gst_dates(
        from_date,
        to_date,
        company_name,
        current_user,
        native_report="IMS Inward Supplies",
    )
    try:
        cache = await _cached_report(
            report_name="gst_ims_v2",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
            fetcher=lambda: fetch_ims_report(company_name, from_date, to_date),
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="trial_balance",
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Tally IMS report fetch failed")
        detail = str(exc).strip() or "Tally returned an unreadable response"
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch IMS Inward Supplies from Tally: {detail}",
        ) from exc

    payload = cache.data if isinstance(cache.data, dict) else {}
    return {
        "success": True,
        "report_title": payload.get("report_title") or "Invoice Management System (IMS)",
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "source": cache.source,
        "is_stale": cache.is_stale,
        "cached_at": cache.cached_at,
        "company": payload.get("company") or {},
        "action_summary": payload.get("action_summary") or {},
        "sections": payload.get("sections") or [],
        "totals": payload.get("totals") or {},
        "vouchers": payload.get("vouchers") or [],
    }


@router.get("/gst/challan-reconciliation")
async def get_challan_reconciliation_report(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    """Return live Tally GST Challan Reconciliation records for the requested date range."""
    from_date, to_date = await _resolve_gst_dates(
        from_date, to_date, company_name, current_user, native_report="GST Challan Reconciliation"
    )
    try:
        cache = await _cached_report(
            report_name="gst_challan_recon_v1",
            company_name=company_name,
            current_user=current_user,
            params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
            fetcher=lambda: fetch_challan_reconciliation_report(company_name, from_date, to_date),
            force_refresh=force_refresh,
            refresh=refresh,
            ttl_name="trial_balance",
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Tally Challan Reconciliation fetch failed")
        detail = str(exc).strip() or "Tally returned an unreadable response"
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch Challan Reconciliation from Tally: {detail}",
        ) from exc

    payload = cache.data if isinstance(cache.data, dict) else {}
    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "source": cache.source,
        "is_stale": cache.is_stale,
        "cached_at": cache.cached_at,
        "company": payload.get("company") or {},
        "records": payload.get("records") or [],
    }


@router.get("/gst/einvoice")
async def get_einvoice_report(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    """Return e-Invoice metadata as stored on Tally vouchers."""
    from_date, to_date = await _resolve_gst_dates(
        from_date, to_date, company_name, current_user, native_report="e-Invoice"
    )
    try:
        payload = await fetch_einvoice_vouchers(company_name, from_date, to_date)
    except Exception as exc:
        logger.exception("Tally e-Invoice voucher fetch failed")
        detail = str(exc).strip() or "Tally returned an unreadable voucher response"
        raise HTTPException(
            status_code=502,
            detail=f"Unable to fetch e-Invoice fields from Tally: {detail}",
        ) from exc
    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "company": payload.get("company") or {},
        "vouchers": payload.get("vouchers") or [],
    }


@router.get("/gst/native/{report_key}")
async def get_native_gst_report(
    report_key: str,
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    """Return the requested built-in Tally GST report without recalculation."""
    report_name = NATIVE_GST_REPORTS.get(report_key)
    if not report_name:
        raise HTTPException(status_code=404, detail="GST report not found")
    if from_date and to_date and from_date > to_date:
        raise HTTPException(status_code=400, detail="From date cannot be later than To date")
    try:
        table = await fetch_native_gst_report(report_name, company_name, from_date, to_date)
    except Exception as exc:
        logger.exception("Native Tally GST report fetch failed: %s", report_key)
        detail = str(exc).strip() or "Tally returned an empty or unreadable report response"
        raise HTTPException(
            status_code=502,
            detail=f"Tally could not export '{report_name}': {detail}",
        ) from exc
    resolved_from = from_date or _parse_iso_date(table.get("from_date"))
    resolved_to = to_date or _parse_iso_date(table.get("to_date"))
    if not (resolved_from and resolved_to):
        resolved_from, resolved_to = await _resolve_gst_dates(
            resolved_from,
            resolved_to,
            company_name,
            current_user,
            native_report=report_name,
        )
    return {
        "success": True,
        "report": report_name,
        "from_date": resolved_from.isoformat(),
        "to_date": resolved_to.isoformat(),
        "rows": table.get("rows", []),
        "tally_from_date": table.get("from_date"),
        "tally_to_date": table.get("to_date"),
    }


def _gstr1_sections_for_export(vouchers: list[dict]) -> list[dict]:
    def note(v):
        return v.get("base") in ("Credit Note", "Debit Note")

    def exp(v):
        return v.get("outward") and v.get("country", "") not in ("", "India")

    def b2b(v):
        return v.get("outward") and bool(v.get("gstin")) and not exp(v)

    def b2c(v):
        return v.get("outward") and not v.get("gstin") and not exp(v)

    def large(v):
        return b2c(v) and not note(v) and v.get("igst", 0) > 0 and v.get("invoice", 0) > 100000

    valid = [v for v in vouchers if v.get("outward") and not v.get("issue")]
    rules = [
        ("B2B Invoices - 4A, 4B, 4C, 6B, 6C", lambda v: b2b(v) and not note(v) and not v.get("is_nil_exempt")),
        ("B2C (Large) Invoices - 5A, 5B", large),
        ("Exports Invoices - 6A", lambda v: exp(v) and not note(v)),
        ("Credit or Debit Notes (Registered) - 9B", lambda v: b2b(v) and note(v)),
        ("Credit or Debit Notes (Unregistered) - 9B", lambda v: b2c(v) and note(v)),
        ("Amended B2B Invoices - 9A", lambda v: bool(v.get("amended")) and b2b(v) and not note(v)),
        ("Amended B2C (Large) Invoices - 9A", lambda v: bool(v.get("amended")) and large(v)),
        ("Amended Exports Invoices - 9A", lambda v: bool(v.get("amended")) and exp(v) and not note(v)),
        ("Amended Credit or Debit Notes (Registered) - 9C", lambda v: bool(v.get("amended")) and b2b(v) and note(v)),
        ("Amended Credit or Debit Notes (Unregistered) - 9C", lambda v: bool(v.get("amended")) and b2c(v) and note(v)),
        ("B2C (Small) Invoices - 7", lambda v: b2c(v) and not note(v) and not large(v) and not v.get("is_nil_exempt")),
        ("Nil Rated Invoices - 8A, 8B, 8C, 8D", lambda v: bool(v.get("is_nil_exempt"))),
        ("Advance Received - 11A(1), 11A(2)", lambda _v: False),
        ("Adjustment of Advance - 11B(1), 11B(2)", lambda _v: False),
    ]

    rows = []
    totals = dict.fromkeys(("count", "taxable", "igst", "cgst", "sgst", "cess", "tax", "invoice"), 0.0)
    for label, match in rules:
        matched = [v for v in valid if match(v)]
        sign = lambda x: -1 if x.get("base") == "Credit Note" else 1
        row = {
            "particulars": label,
            "count": len(matched),
            "taxable": round(sum(sign(v) * v.get("taxable", 0.0) for v in matched), 2),
            "igst": round(sum(sign(v) * v.get("igst", 0.0) for v in matched), 2),
            "cgst": round(sum(sign(v) * v.get("cgst", 0.0) for v in matched), 2),
            "sgst": round(sum(sign(v) * v.get("sgst", 0.0) for v in matched), 2),
            "cess": round(sum(sign(v) * v.get("cess", 0.0) for v in matched), 2),
            "tax": round(sum(sign(v) * v.get("tax", 0.0) for v in matched), 2),
            "invoice": round(sum(sign(v) * v.get("invoice", 0.0) for v in matched), 2),
        }
        for key in totals:
            totals[key] += row[key]
        rows.append(row)

    rows.append({
        "particulars": "Total",
        **{k: round(v, 2) if k != "count" else int(v) for k, v in totals.items()},
        "_cell_styles": {"particulars": "bold", "invoice": "bold"},
    })
    return rows


async def _load_gst_payload(
    *,
    from_date: date | None,
    to_date: date | None,
    company_name: str | None,
    current_user: UserContext,
    force_refresh: bool = False,
    refresh: str | int | None = None,
    report_type: str | None = None,
):
    native_report = GST_REPORT_TYPE_TO_NATIVE.get((report_type or "").strip().lower(), "GSTR-1")
    from_date, to_date = await _resolve_gst_dates(
        from_date,
        to_date,
        company_name,
        current_user,
        native_report=native_report,
    )

    cache = await _cached_report(
        report_name="gst_vouchers_v6",
        company_name=company_name,
        current_user=current_user,
        params={"from_date": from_date.isoformat(), "to_date": to_date.isoformat()},
        fetcher=lambda: fetch_gst_vouchers(company_name, from_date, to_date),
        force_refresh=force_refresh,
        refresh=refresh,
        ttl_name="trial_balance",
    )
    return from_date, to_date, cache


@router.get("/gst/vouchers")
async def get_gst_vouchers(
    from_date: date | None = None,
    to_date: date | None = None,
    report_type: str | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = False,
    refresh: str | int | None = None,
):
    try:
        from_date, to_date, cache = await _load_gst_payload(
            from_date=from_date,
            to_date=to_date,
            company_name=company_name,
            current_user=current_user,
            force_refresh=force_refresh,
            refresh=refresh,
            report_type=report_type,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("GST vouchers fetch failed")
        raise HTTPException(status_code=502, detail="Unable to fetch GST data from Tally") from exc

    payload = cache.data if isinstance(cache.data, dict) else {"vouchers": cache.data or []}
    return {
        "success": True,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "source": cache.source,
        "is_stale": cache.is_stale,
        "cached_at": cache.cached_at,
        "company": payload.get("company") or {},
        "vouchers": payload.get("vouchers") or [],
        "document_summary": payload.get("document_summary") or [],
        "hsn_summary": payload.get("hsn_summary") or [],
        "hsn_inward_summary": payload.get("hsn_inward_summary") or [],
    }


def _annual_rows_for_export(vouchers: list[dict]) -> list[dict]:
    included = [v for v in vouchers if v.get("relevant") and not v.get("issue")]

    def agg(label: str, matched: list[dict], *, style: str | None = None, sign_fn=None) -> dict:
        if sign_fn is None:
            sign_fn = lambda v: -1 if v.get("base") == ("Credit Note" if v.get("outward") else "Debit Note") else 1
        row = {
            "particulars": label,
            "count": len(matched),
            "taxable": round(sum(sign_fn(v) * v.get("taxable", 0.0) for v in matched), 2),
            "igst": round(sum(sign_fn(v) * v.get("igst", 0.0) for v in matched), 2),
            "cgst": round(sum(sign_fn(v) * v.get("cgst", 0.0) for v in matched), 2),
            "sgst": round(sum(sign_fn(v) * v.get("sgst", 0.0) for v in matched), 2),
            "cess": round(sum(sign_fn(v) * v.get("cess", 0.0) for v in matched), 2),
            "tax": round(sum(sign_fn(v) * v.get("tax", 0.0) for v in matched), 2),
            "invoice": round(sum(sign_fn(v) * v.get("invoice", 0.0) for v in matched), 2),
        }
        if style:
            row["_cell_styles"] = {"particulars": style, "tax": style, "invoice": style}
        return row

    payable = [v for v in included if v.get("outward") and v.get("tax", 0.0) > 0]
    nil_exempt = [v for v in included if v.get("outward") and v.get("tax", 0.0) == 0]
    itc_gross = [v for v in included if not v.get("outward") and v.get("base") != "Debit Note" and v.get("tax", 0.0) > 0]
    itc_rev = [v for v in included if not v.get("outward") and v.get("base") == "Debit Note" and v.get("tax", 0.0) > 0]
    itc_net = [v for v in included if not v.get("outward") and v.get("tax", 0.0) > 0]
    interest = [v for v in included if v.get("is_interest_fee")]

    return [
        {"particulars": "Liability", "_cell_styles": {"particulars": "bold"}},
        agg("Outward and Inward Supplies on Which Tax is Payable (Including Advances)", payable),
        agg("Outward Supplies on Which Tax Is Not Payable", nil_exempt),
        agg("Missing Invoice Reported in Current Period", []),
        agg("Total Liability", payable + nil_exempt, style="bold"),
        {"particulars": "Input Tax Credit", "_cell_styles": {"particulars": "bold"}},
        agg("Input Tax Credit", itc_gross),
        agg("Reversal of Input Tax Credit, Adjusted and Ineligible Input Tax Credit Declared", itc_rev, sign_fn=lambda _v: 1),
        agg("Total Input Tax Credit After Reversal & Ineligible Input Tax Credit", itc_net, style="bold"),
        agg("Interest, Late Fee, Penalty and Others", interest),
    ]


@router.get("/gst/annual/export/{file_format}")
async def export_annual_computation(
    file_format: str,
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    from_date, to_date, cache = await _load_gst_payload(
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    payload = cache.data if isinstance(cache.data, dict) else {"vouchers": cache.data or []}
    vouchers = payload.get("vouchers") or []
    company_info = payload.get("company") or {}
    gstin = company_info.get("gstin") or "Not available"
    rows = _annual_rows_for_export(vouchers)
    columns = [
        specs.col("particulars", "Particulars"),
        specs.col("count", "Vouchers", "number", True),
        specs.col("taxable", "Taxable amount", "amount", True),
        specs.col("igst", "IGST", "amount", True),
        specs.col("cgst", "CGST", "amount", True),
        specs.col("sgst", "SGST/UTGST", "amount", True),
        specs.col("cess", "Cess", "amount", True),
        specs.col("tax", "Tax amount", "amount", True),
        specs.col("invoice", "Invoice amount", "amount", True),
    ]
    spec = specs.spec(
        "GST Annual Computation",
        company_name or company_info.get("name") or "",
        [{"columns": columns, "rows": rows}],
        period=specs.period_label(from_date=from_date, to_date=to_date),
        meta=[("GST Registration", gstin)],
    )
    return _spec_response(file_format, spec, _safe_name("gst_annual_computation"))


@router.get("/gst/gstr1/export/{file_format}")
async def export_gstr1(
    file_format: str,
    from_date: date | None = None,
    to_date: date | None = None,
    month: str | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    _check_format(file_format)
    from_date, to_date, cache = await _load_gst_payload(
        from_date=from_date,
        to_date=to_date,
        company_name=company_name,
        current_user=current_user,
    )
    payload = cache.data if isinstance(cache.data, dict) else {"vouchers": cache.data or []}
    vouchers = payload.get("vouchers") or []
    if month:
        vouchers = [v for v in vouchers if str(v.get("date", "")).startswith(month)]
    company_info = payload.get("company") or {}
    gstin = company_info.get("gstin") or "Not available"
    rows = _gstr1_sections_for_export(vouchers)
    columns = [
        specs.col("particulars", "Particulars"),
        specs.col("count", "Vch Count", "number", True),
        specs.col("taxable", "Taxable amount", "amount", True),
        specs.col("igst", "IGST", "amount", True),
        specs.col("cgst", "CGST", "amount", True),
        specs.col("sgst", "SGST/UTGST", "amount", True),
        specs.col("cess", "Cess", "amount", True),
        specs.col("tax", "Tax amount", "amount", True),
        specs.col("invoice", "Invoice amount", "amount", True),
    ]
    spec = specs.spec(
        "GSTR-1 Return View",
        company_name or company_info.get("name") or "",
        [{"columns": columns, "rows": rows}],
        period=specs.period_label(from_date=from_date, to_date=to_date),
        meta=[("GST Registration", gstin), ("Status", "Not Filed")],
    )
    return _spec_response(file_format, spec, _safe_name("gstr1_return"))
