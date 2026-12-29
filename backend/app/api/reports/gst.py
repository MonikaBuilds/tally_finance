"""Statutory reports: GST vouchers and GSTR-1 export for a period."""

import logging
from datetime import date

from fastapi import APIRouter, Depends, HTTPException

from app.api.reports.common import _cached_report, _check_format, _safe_name, _spec_response
from app.export import report_specs as specs
from app.security.auth import UserContext, get_authorized_company, get_current_user
from app.tally.gst_reports import (
    fetch_einvoice_vouchers,
    fetch_gst_vouchers,
    fetch_company_gstin, fetch_native_gst_report,
)

logger = logging.getLogger(__name__)
router = APIRouter()

# These are TallyPrime report definition names. Keeping them in one allowlist
# prevents callers from using this endpoint to request arbitrary TDL reports.
NATIVE_GST_REPORTS = {
    "track": "Track GST Return Activities",
    "eway-bill": "e-Way Bill",
    "gstr1-reconciliation": "GSTR-1 Reconciliation",
    "gstr2a-reconciliation": "GSTR-2A Reconciliation",
    "gstr2b-reconciliation": "GSTR-2B Reconciliation",
    "challan-reconciliation": "Challan Reconciliation",
    "ims": "IMS Inward Supplies",
    "gst-utilities": "GST Utilities",
    "other-gst-reports": "GST Reports",
}


@router.get("/gst/einvoice")
async def get_einvoice_report(
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    """Return e-Invoice metadata as stored on Tally vouchers."""
    if not (from_date and to_date):
        from app.api.reports.ledgers import _company_financial_year

        fy_start, fy_end = await _company_financial_year(company_name, current_user)
        from_date = from_date or fy_start
        to_date = to_date or fy_end or date.today()
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="From date cannot be later than To date")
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
    explode: bool = False,
):
    """Return the requested built-in Tally GST report without recalculation."""
    report_name = NATIVE_GST_REPORTS.get(report_key)
    if not report_name:
        raise HTTPException(status_code=404, detail="GST report not found")
    if not (from_date and to_date):
        from app.api.reports.ledgers import _company_financial_year

        fy_start, fy_end = await _company_financial_year(company_name, current_user)
        from_date = from_date or fy_start
        to_date = to_date or fy_end or date.today()
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="From date cannot be later than To date")
    try:
        table = await fetch_native_gst_report(report_name, company_name, from_date, to_date, explode)
    except Exception as exc:
        logger.exception("Native Tally GST report fetch failed: %s", report_key)
        detail = str(exc).strip() or "Tally returned an empty or unreadable report response"
        raise HTTPException(
            status_code=502,
            detail=f"Tally could not export '{report_name}': {detail}",
        ) from exc
    try:
        gstin = await fetch_company_gstin(company_name, from_date, to_date)
    except Exception:
        logger.warning("Company GSTIN could not be read from Tally", exc_info=True)
        gstin = ""
    return {
        "success": True,
        "gstin": gstin,
        "report": report_name,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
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
        report_name="gst_vouchers_v5",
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
