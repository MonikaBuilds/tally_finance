import logging
from calendar import monthrange
from datetime import date, datetime, timezone
from time import perf_counter

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from app.api.dashboard_mapper import (
    exact_row,
    map_dashboard_summary,
    purchase_row,
    verified_period,
)
from app.api.dashboard_visibility import (
    MONTHLY_PERMISSION,
    granted_for_request,
    redact_dashboard,
    redact_monthly,
)
from app.financial.comparison import (
    COMPARE_BUDGET,
    VALID_COMPARE_MODES,
    compare_sales_purchases_series,
    format_period_range,
    resolve_comparison_dates,
)
from app.tally.budgets import (
    budget_to_amount_map,
    fetch_tally_budgets,
    select_budget,
)
from app.security.auth import (
    UserContext,
    get_authorized_company,
    get_current_user,
)
from app.tally.client import TallyClient
from app.tally.dashboard import (
    fetch_dashboard_reports,
    parse_native_table,
    parse_profit_loss_rows,
    report_request,
)
from app.tally.service import fetch_companies
from app.tally.xml_builders.financial import build_profit_loss_request
from app.cache.config import cache_settings, is_force_refresh
from app.cache.errors import is_tally_connectivity_error
from app.cache.keys import build_cache_key
from app.cache.manager import cache_manager


logger = logging.getLogger(__name__)

router = APIRouter()


def month_windows(start, end):
    current = start
    while current <= end:
        last = date(current.year, current.month, monthrange(current.year, current.month)[1])
        yield current, min(last, end)
        if last >= end:
            break
        current = date(last.year + (last.month == 12), 1 if last.month == 12 else last.month + 1, 1)


def _series_point(start, end, native_pl, rows, company_name):
    """
    One chart point for this month window.

    native_pl (the HTML P&L) confirms which period Tally used: Tally
    sometimes answers with a different one (see verified_period), and
    such a month is marked unverified and left empty. The amounts come
    from the XML P&L rows, because the HTML report drops the sign of a
    line that has moved to the other side (sales returns, for example).
    """
    point = {
        'month': start.strftime('%b %Y'),
        'from_date': start.isoformat(),
        'to_date': end.isoformat(),
        'income': None,
        'expense': None,
        'status': 'unavailable',
    }

    if native_pl is None:
        return point

    if not verified_period(native_pl, start, end, company_name):
        point['status'] = 'unverified'
        point['tally_from_date'] = native_pl.get('from_date')
        point['tally_to_date'] = native_pl.get('to_date')
        return point

    if rows is None:
        return point

    sales = exact_row(rows, 'Sales Accounts')
    purchases = purchase_row(rows)

    point['income'] = sales['amount'] if sales else None
    point['expense'] = purchases['amount'] if purchases else None

    # Tally omits lines with nothing in them, so a confirmed month
    # without Sales or Purchase lines had no such entries.
    point['status'] = (
        'available'
        if point['income'] is not None or point['expense'] is not None
        else 'no_entries'
    )

    return point


async def _fetch_monthly_income_expense_series(
    company_name,
    from_date,
    to_date,
    today=None,
    is_disconnected=None,
):
    """
    Sales and purchases per calendar month of the selected period.

    Tally handles one request at a time, so each month costs a full
    P&L round trip. Months after today have no vouchers yet and are
    skipped. is_disconnected, when given, is checked before each month
    so a browser that has left the page stops occupying Tally.
    """
    last_day = min(to_date, today or date.today())

    if from_date > last_day:
        return []

    windows = list(month_windows(from_date, last_day))
    client = TallyClient()
    series = []
    started = perf_counter()

    for start, end in windows:
        if is_disconnected is not None and await is_disconnected():
            logger.info('Dashboard monthly series abandoned by the client')
            break

        request_xml = build_profit_loss_request(
            company_name=company_name,
            from_date=start,
            to_date=end,
        )
        native_pl = rows = None

        try:
            native_pl = parse_native_table(
                await client.send_xml(report_request(request_xml, html=True))
            )

            # Values are only worth a second round trip when Tally
            # confirmed it used this month's dates.
            if verified_period(native_pl, start, end, company_name):
                rows = parse_profit_loss_rows(
                    await client.send_xml(request_xml)
                )
        except Exception as exc:
            if is_tally_connectivity_error(exc):
                # A disconnected Tally cannot answer later months either.
                # Propagate immediately so get_or_fetch can return its
                # retained monthly series instead of spending 30s per month.
                logger.warning(
                    'Dashboard monthly P&L %s -> %s failed due to Tally connectivity (%s)',
                    start,
                    end,
                    type(exc).__name__,
                )
                raise

            logger.warning(
                'Dashboard monthly P&L %s -> %s could not be read',
                start,
                end,
                exc_info=True,
            )

        series.append(_series_point(start, end, native_pl, rows, company_name))

    # If all requested months were unverified because Tally reported figures for its
    # active book period instead, load the monthly trend for that active period.
    if series and all(point['status'] == 'unverified' for point in series):
        tally_from = series[0].get('tally_from_date')
        tally_to = series[0].get('tally_to_date')
        if (
            tally_from
            and tally_to
            and (tally_from != from_date.isoformat() or tally_to != last_day.isoformat())
        ):
            try:
                active_start = date.fromisoformat(tally_from)
                active_end = date.fromisoformat(tally_to)
                active_series = await _fetch_monthly_income_expense_series(
                    company_name,
                    active_start,
                    active_end,
                    today=active_end,
                    is_disconnected=is_disconnected,
                )
                if active_series and any(p['status'] in ('available', 'no_entries') for p in active_series):
                    return active_series
            except Exception:
                logger.warning('Failed to load fallback monthly trend for active period', exc_info=True)

    logger.info(
        'Dashboard monthly series: %d months in %.2fs',
        len(windows),
        perf_counter() - started,
    )

    return series


def _resolve_period(from_date, to_date):
    today = date.today()
    start_year = today.year if today.month >= 4 else today.year - 1
    default_start = date(start_year, 4, 1)
    default_end = today

    resolved_from = from_date if isinstance(from_date, date) else default_start
    resolved_to = to_date if isinstance(to_date, date) else default_end

    if resolved_from > resolved_to:
        raise HTTPException(
            422,
            'From date must not be after To date',
        )

    return resolved_from, resolved_to


def _resolve_org_id(current_user: UserContext) -> str:
    """Resolve organization ID only from the authenticated user."""
    from app.security.user_store import get_user_organization_id

    organization_id = get_user_organization_id(
        current_user.user_id
    )

    if not organization_id:
        # Development mode (auth disabled) authenticates as
        # "development-user", which does not exist in MySQL.
        from app.security.config import get_auth_settings

        if (
            not get_auth_settings().auth_enabled
            or current_user.user_id == "development-user"
        ):
            return "default"

        raise HTTPException(
            status_code=500,
            detail="Unable to resolve user organization.",
        )

    return str(organization_id)


async def _resolve_company(company_name: str | None, org_id: str | None = None) -> str:
    # Wildcard users must not silently read a different loaded company.
    if company_name:
        return company_name

    companies = await fetch_companies(org_id=org_id)

    if len(companies) != 1:
        raise HTTPException(
            400,
            'Please select a company for the dashboard',
        )

    return companies[0]['name']


@router.get('/summary')
async def get_dashboard_summary(
    request: Request = None,
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = Query(default=False),
    refresh: str | int | None = Query(default=None),
):
    """
    Headline figures, tables and breakdowns. The month-by-month series
    is served separately by /monthly so these appear without waiting
    for one Tally round trip per month.
    """
    start, end = _resolve_period(from_date, to_date)

    try:
        effective_org_id = _resolve_org_id(current_user)
        company_name = await _resolve_company(company_name, org_id=effective_org_id)

        started = perf_counter()

        # Cache key is organization, company, date-range, and report aware
        cache_key = build_cache_key(
            report_name="dashboard_summary",
            company_name=company_name,
            org_id=effective_org_id,
            params={
                "from_date": start.isoformat(),
                "to_date": end.isoformat(),
            },
        )

        is_force = is_force_refresh(force_refresh=force_refresh, refresh=refresh)

        # Let the background refresher keep exactly this dashboard warm
        # (it previously warmed an organization no user belonged to).
        from app.cache.refresher import note_dashboard_access

        note_dashboard_access(effective_org_id, company_name, start, end)

        async def _fetch_from_tally():
            reports, errors = await fetch_dashboard_reports(
                company_name,
                start,
                end,
            )

            if not reports:
                raise HTTPException(
                    502,
                    'Unable to read dashboard reports from Tally',
                )

            summary = map_dashboard_summary(
                reports,
                start,
                end,
                company_name,
            )

            summary['report_errors'] = errors
            summary['fetched_at'] = datetime.now(
                timezone.utc
            ).isoformat()

            return summary

        cache_res = await cache_manager.get_or_fetch(
            cache_key=cache_key,
            fetcher=_fetch_from_tally,
            fresh_ttl=cache_settings.TTL_DASHBOARD_SUMMARY,
            stale_retention_ttl=cache_settings.REDIS_CACHE_STALE_RETENTION_TTL,
            force_refresh=is_force,
            metadata={
                "report": "dashboard_summary",
                "company": company_name,
                "org_id": effective_org_id,
                "from_date": start.isoformat(),
                "to_date": end.isoformat(),
            },
        )

        logger.info(
            'Dashboard summary for %s (%s -> %s) [source=%s] in %.2fs',
            company_name,
            start,
            end,
            cache_res.source,
            perf_counter() - started,
        )

        granted = await granted_for_request(request, current_user)

        return {
            'success': True,
            'source': cache_res.source,
            'data': redact_dashboard(cache_res.data, granted),
            'cached_at': cache_res.cached_at,
            'is_stale': cache_res.is_stale,
        }

    except HTTPException:
        raise

    except Exception as exc:
        raise HTTPException(
            502,
            'Unable to read dashboard reports from Tally',
        ) from exc


@router.get('/monthly')
async def get_dashboard_monthly(
    request: Request = None,
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = Query(default=False),
    refresh: str | int | None = Query(default=None),
):
    """Sales and purchases per month of the selected period."""
    start, end = _resolve_period(from_date, to_date)

    try:
        effective_org_id = _resolve_org_id(current_user)
        company_name = await _resolve_company(company_name, org_id=effective_org_id)

        started = perf_counter()

        cache_key = build_cache_key(
            report_name="dashboard_monthly",
            company_name=company_name,
            org_id=effective_org_id,
            params={
                "from_date": start.isoformat(),
                "to_date": end.isoformat(),
            },
        )

        is_force = is_force_refresh(force_refresh=force_refresh, refresh=refresh)

        async def _fetch_from_tally():
            series = await _fetch_monthly_income_expense_series(
                company_name,
                start,
                end,
                is_disconnected=request.is_disconnected if request else None,
            )

            resp_from = (series[0].get('from_date') if series else None) or start.isoformat()
            resp_to = (series[-1].get('to_date') if series else None) or end.isoformat()

            return {
                'company_name': company_name,
                'from_date': resp_from,
                'to_date': resp_to,
                'income_vs_expense': series,
                'fetched_at': datetime.now(timezone.utc).isoformat(),
            }

        cache_res = await cache_manager.get_or_fetch(
            cache_key=cache_key,
            fetcher=_fetch_from_tally,
            fresh_ttl=cache_settings.get_fresh_ttl("dashboard_monthly"),
            stale_retention_ttl=cache_settings.REDIS_CACHE_STALE_RETENTION_TTL,
            force_refresh=is_force,
            metadata={
                "report": "dashboard_monthly",
                "company": company_name,
                "org_id": effective_org_id,
                "from_date": start.isoformat(),
                "to_date": end.isoformat(),
            },
        )

        logger.info(
            'Dashboard monthly for %s (%s -> %s) [source=%s] in %.2fs',
            company_name,
            start,
            end,
            cache_res.source,
            perf_counter() - started,
        )

        granted = await granted_for_request(request, current_user)

        return {
            'success': True,
            'source': cache_res.source,
            'data': redact_monthly(cache_res.data, granted),
            'cached_at': cache_res.cached_at,
            'is_stale': cache_res.is_stale,
        }

    except HTTPException:
        raise

    except Exception as exc:
        raise HTTPException(
            502,
            'Unable to read monthly figures from Tally',
        ) from exc


async def _cached_monthly_series(
    *,
    company_name: str,
    effective_org_id: str,
    start: date,
    end: date,
    is_force: bool,
    request: Request | None,
):
    cache_key = build_cache_key(
        report_name="dashboard_monthly",
        company_name=company_name,
        org_id=effective_org_id,
        params={
            "from_date": start.isoformat(),
            "to_date": end.isoformat(),
        },
    )

    async def _fetch():
        series = await _fetch_monthly_income_expense_series(
            company_name,
            start,
            end,
            is_disconnected=request.is_disconnected if request else None,
        )
        resp_from = (series[0].get('from_date') if series else None) or start.isoformat()
        resp_to = (series[-1].get('to_date') if series else None) or end.isoformat()
        return {
            'company_name': company_name,
            'from_date': resp_from,
            'to_date': resp_to,
            'income_vs_expense': series,
            'fetched_at': datetime.now(timezone.utc).isoformat(),
        }

    return await cache_manager.get_or_fetch(
        cache_key=cache_key,
        fetcher=_fetch,
        fresh_ttl=cache_settings.get_fresh_ttl("dashboard_monthly"),
        stale_retention_ttl=cache_settings.REDIS_CACHE_STALE_RETENTION_TTL,
        force_refresh=is_force,
        metadata={
            "report": "dashboard_monthly",
            "company": company_name,
            "org_id": effective_org_id,
            "from_date": start.isoformat(),
            "to_date": end.isoformat(),
        },
    )


async def _fetch_sales_purchase_totals(
    *,
    company_name: str,
    effective_org_id: str,
    start: date,
    end: date,
    is_force: bool,
) -> dict[str, float | None]:
    """Fetch confirmed Sales & Purchases P&L totals from Tally (or dashboard summary cache)."""
    summary_key = build_cache_key(
        report_name="dashboard_summary",
        company_name=company_name,
        org_id=effective_org_id,
        params={"from_date": start.isoformat(), "to_date": end.isoformat()},
    )
    cached_summary = await cache_manager.get(summary_key)
    if cached_summary and isinstance(cached_summary.data, dict):
        data = cached_summary.data
        if data.get("total_sales") is not None or data.get("total_purchases") is not None:
            return {
                "sales": data.get("total_sales"),
                "purchases": data.get("total_purchases"),
            }

    pl_key = build_cache_key(
        report_name="sales_purchases_totals",
        company_name=company_name,
        org_id=effective_org_id,
        params={"from_date": start.isoformat(), "to_date": end.isoformat()},
    )

    async def _fetch():
        client = TallyClient()
        req_xml = build_profit_loss_request(
            company_name=company_name,
            from_date=start,
            to_date=end,
        )
        native_pl = parse_native_table(
            await client.send_xml(report_request(req_xml, html=True))
        )
        if not verified_period(native_pl, start, end, company_name):
            return {"sales": None, "purchases": None}
        rows = parse_profit_loss_rows(await client.send_xml(req_xml))
        sales = exact_row(rows, "Sales Accounts")
        purchases = purchase_row(rows)
        return {
            "sales": sales["amount"] if sales else 0.0,
            "purchases": purchases["amount"] if purchases else 0.0,
        }

    try:
        res = await cache_manager.get_or_fetch(
            cache_key=pl_key,
            fetcher=_fetch,
            fresh_ttl=cache_settings.get_fresh_ttl("profit_loss"),
            stale_retention_ttl=cache_settings.REDIS_CACHE_STALE_RETENTION_TTL,
            force_refresh=is_force,
            metadata={
                "report": "sales_purchases_totals",
                "company": company_name,
                "org_id": effective_org_id,
                "from_date": start.isoformat(),
                "to_date": end.isoformat(),
            },
        )
        return res.data or {"sales": None, "purchases": None}
    except Exception:
        return {"sales": None, "purchases": None}


@router.get('/sales-purchases/compare')
async def get_sales_purchases_comparison(
    request: Request = None,
    compare_with: str = Query(default='previous_period'),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    budget_name: str | None = Query(default=None),
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = Query(default=False),
    refresh: str | int | None = Query(default=None),
):
    """Side-by-side comparison of Sales vs Purchases across two periods (or Tally Budget)."""
    mode = (compare_with or '').strip().lower()
    if mode not in VALID_COMPARE_MODES:
        raise HTTPException(
            400,
            f"compare_with must be one of: {', '.join(sorted(VALID_COMPARE_MODES))}",
        )

    start, end = _resolve_period(from_date, to_date)
    granted = await granted_for_request(request, current_user)
    if MONTHLY_PERMISSION not in granted:
        return {
            'success': True,
            'restricted': True,
            'company_name': company_name,
            'comparison': None,
        }

    try:
        effective_org_id = _resolve_org_id(current_user)
        resolved_company = await _resolve_company(company_name, org_id=effective_org_id)
        is_force = is_force_refresh(force_refresh=force_refresh, refresh=refresh)

        cur_monthly = await _cached_monthly_series(
            company_name=resolved_company,
            effective_org_id=effective_org_id,
            start=start,
            end=end,
            is_force=is_force,
            request=request,
        )
        cur_totals = await _fetch_sales_purchase_totals(
            company_name=resolved_company,
            effective_org_id=effective_org_id,
            start=start,
            end=end,
            is_force=is_force,
        )
        cur_series = (cur_monthly.data or {}).get('income_vs_expense') or []

        if mode == COMPARE_BUDGET:
            budget_res = await fetch_tally_budgets(company_name=resolved_company)
            selected = select_budget(
                budget_res.get('budgets') or [],
                budget_name=budget_name,
                from_date=start,
                to_date=end,
            )
            if not budget_res.get('available') or not selected:
                raise HTTPException(
                    404,
                    'No budget data is configured in Tally for this company.',
                )
            comparison = compare_sales_purchases_series(
                cur_series,
                [],
                compare_with=mode,
                current_label=format_period_range(start, end),
                comparison_label=f"Budget ({selected['name']})",
                current_totals=cur_totals,
                budget_map=budget_to_amount_map(selected),
            )
            comp_from = comp_to = None
            comp_stale = False
            comp_source = 'live'
        else:
            comp_from, comp_to = resolve_comparison_dates(start, end, mode)
            comp_monthly = await _cached_monthly_series(
                company_name=resolved_company,
                effective_org_id=effective_org_id,
                start=comp_from,
                end=comp_to,
                is_force=is_force,
                request=request,
            )
            comp_totals = await _fetch_sales_purchase_totals(
                company_name=resolved_company,
                effective_org_id=effective_org_id,
                start=comp_from,
                end=comp_to,
                is_force=is_force,
            )
            comp_series = (comp_monthly.data or {}).get('income_vs_expense') or []
            comparison = compare_sales_purchases_series(
                cur_series,
                comp_series,
                compare_with=mode,
                current_label=format_period_range(start, end),
                comparison_label=format_period_range(comp_from, comp_to),
                current_totals=cur_totals,
                comparison_totals=comp_totals,
            )
            comp_stale = bool(comp_monthly.is_stale)
            comp_source = comp_monthly.source

        return {
            'success': True,
            'restricted': False,
            'source': cur_monthly.source,
            'comparison_source': comp_source,
            'is_stale': bool(cur_monthly.is_stale or comp_stale),
            'cached_at': cur_monthly.cached_at,
            'company_name': resolved_company,
            'current_from_date': start.isoformat(),
            'current_to_date': end.isoformat(),
            'previous_from_date': comp_from.isoformat() if comp_from else None,
            'previous_to_date': comp_to.isoformat() if comp_to else None,
            'comparison': comparison,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            502,
            'Unable to read Sales vs Purchases comparison from Tally',
        ) from exc