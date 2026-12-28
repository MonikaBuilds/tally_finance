import logging
import os

from typing import Any

from app.security.permissions import require_permission

from fastapi import APIRouter, Depends, HTTPException, Query

from app.security.auth import (
    UserContext,
    authorize_company,
    get_authorized_company,
    get_current_user,
)
from app.tally.client import TallyClient
from app.tally.budgets import fetch_tally_budgets
from app.tally.service import (
    fetch_bill_allocations,
    fetch_bills_receivable,
    fetch_companies_result,
)

from app.cache.config import cache_settings, is_force_refresh
from app.cache.keys import build_cache_key
from app.cache.manager import cache_manager

router = APIRouter()
logger = logging.getLogger(__name__)


def _debug_endpoints_enabled() -> None:
    """
    Development-only diagnostics. They return raw Tally data, so they
    are hidden (404) unless TALLY_DEBUG_ENDPOINTS=true is set.
    """
    if os.getenv("TALLY_DEBUG_ENDPOINTS", "").strip().lower() not in {
        "1", "true", "yes", "on",
    }:
        raise HTTPException(status_code=404, detail="Not Found")


tally_client = TallyClient()


def _is_force_refresh(force_refresh: Any, refresh: Any) -> bool:
    return is_force_refresh(force_refresh=force_refresh, refresh=refresh)


def _resolve_org_id(current_user: UserContext) -> str:
    user_id = getattr(current_user, "user_id", None)

    if not user_id:
        raise HTTPException(
            status_code=500,
            detail="Unable to resolve authenticated user organization.",
        )

    try:
        from app.security.user_store import get_user_organization_id

        organization_id = get_user_organization_id(str(user_id))
    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Unable to resolve authenticated user organization.",
        )

    if not organization_id:
        raise HTTPException(
            status_code=500,
            detail="Unable to resolve authenticated user organization.",
        )

    return str(organization_id)


def _filter_allowed_companies(
    companies: list[dict],
    current_user: UserContext,
) -> list[dict]:
    """Filter Tally company records to those assigned to current_user."""
    if "*" in current_user.allowed_companies:
        return companies

    allowed_lookup = {
        company.casefold()
        for company in current_user.allowed_companies
    }

    return [
        company
        for company in companies
        if company.get("name", "").casefold() in allowed_lookup
    ]


@router.get("/status")
async def tally_status(
    current_user: UserContext = Depends(get_current_user),
    include_companies: bool = Query(default=False),
    company_name: str | None = Query(default=None),
):
    """
    Check whether Tally is reachable and optionally whether the
    requested company is currently open in Tally.

    Authentication is required because Tally connection
    information should not be exposed to unauthenticated users.
    """
    authorized_company = (
        authorize_company(
            user=current_user,
            requested_company=company_name,
        )
        if company_name is not None
        else None
    )

    result = await tally_client.check_connection()

    if not result["connected"]:
        return {
            "connected": False,
            "message": "Unable to connect to Tally",
        }

    payload: dict[str, Any] = {
        "connected": True,
        "message": "Tally is reachable",
        "status_code": result.get("status_code"),
    }
    if result.get("busy"):
        payload["busy"] = True

    if include_companies or authorized_company is not None:
        try:
            effective_org_id = _resolve_org_id(current_user)
            cache_result = await fetch_companies_result(
                force_refresh=False,
                org_id=effective_org_id,
            )
            allowed = _filter_allowed_companies(
                cache_result.data,
                current_user,
            )
            open_names = [
                company["name"]
                for company in allowed
                if company.get("name")
            ]
            payload["open_companies"] = open_names

            if authorized_company is not None:
                is_open = any(
                    name.casefold() == authorized_company.casefold()
                    for name in open_names
                )
                payload["company_name"] = authorized_company
                payload["company_open"] = is_open
                if not is_open:
                    payload["message"] = (
                        f"Company '{authorized_company}' is not currently open in Tally"
                    )
        except Exception:
            logger.debug(
                "Unable to check open Tally companies during status check",
                exc_info=True,
            )
            payload["open_companies"] = None
            if authorized_company is not None:
                payload["company_name"] = authorized_company
                payload["company_open"] = None

    return payload


@router.get("/companies")
async def get_companies(
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = Query(default=False),
    refresh: str | int | None = Query(default=None),
):
    """
    Return only the Tally companies that the authenticated user
    is allowed to access.

    Company data is cached per organization. Authorization filtering
    is always applied after retrieving the cached Tally company list.
    """
    try:
        effective_org_id = _resolve_org_id(current_user)

        is_force = _is_force_refresh(
            force_refresh=force_refresh,
            refresh=refresh,
        )

        cache_result = await fetch_companies_result(
            force_refresh=is_force,
            org_id=effective_org_id,
        )

        # Apply authorization AFTER retrieving company data.
        # Redis never decides what the user is allowed to access.
        allowed_companies = _filter_allowed_companies(
            cache_result.data,
            current_user,
        )

        return {
            "success": True,
            "source": cache_result.source,
            "companies": allowed_companies,
            "cached_at": cache_result.cached_at,
            "is_stale": cache_result.is_stale,
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=502,
            detail="Unable to fetch companies from Tally",
        )


@router.get(
    "/debug/receivables",
    dependencies=[
        Depends(_debug_endpoints_enabled),
        Depends(require_permission("financial")),
    ],
)
async def debug_receivables(
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    """
    Temporary endpoint used during development to check
    how long the Bills Receivable report takes in Tally.

    This bypasses the chatbot tool timeout so we can confirm
    whether the delay is coming directly from Tally.
    """
    try:
        # company_name has already been checked against the user's
        # companies (and is required when the user has several).

        effective_org_id = _resolve_org_id(current_user)

        data = await fetch_bills_receivable(
            company_name=company_name,
            org_id=effective_org_id,
        )

        return {
            "success": True,
            "data": data,
        }

    except HTTPException:
        raise

    except Exception as exc:
        # Keep the actual error in the backend terminal
        # while we diagnose the Tally response-time issue.
        logger.warning(
            "Receivables debug endpoint failed: %s: %s",
            type(exc).__name__,
            exc,
        )

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch receivables from Tally",
        )
        
@router.get(
    "/debug/bill-allocations",
    dependencies=[
        Depends(_debug_endpoints_enabled),
        Depends(require_permission("financial")),
    ],
)
async def debug_bill_allocations(
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    """
    Temporary endpoint used to check whether Tally's
    bill allocation data can be loaded quickly.
    """
    try:
        # company_name has already been checked against the user's
        # companies (and is required when the user has several).

        data = await fetch_bill_allocations(
            company_name=company_name,
        )

        return {
            "success": True,
            "count": len(data),
            "data": data,
        }

    except HTTPException:
        raise

    except Exception as exc:
        logger.warning(
            "Bill allocations debug endpoint failed: %s: %s",
            type(exc).__name__,
            exc,
        )

        raise HTTPException(
            status_code=502,
            detail="Unable to fetch bill allocations from Tally",
        )


@router.get("/budgets")
async def get_tally_budgets(
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
    force_refresh: bool = Query(default=False),
    refresh: str | int | None = Query(default=None),
):
    """
    Check whether Tally has Budget masters configured for ``company_name``.

    Used by comparison selectors so the ``Budget`` option only appears when
    real Tally budget data exists.
    """
    effective_org_id = _resolve_org_id(current_user)
    cache_key = build_cache_key(
        report_name="tally_budgets",
        company_name=company_name,
        org_id=effective_org_id,
        params={},
    )
    is_force = _is_force_refresh(force_refresh, refresh)

    async def _fetch():
        return await fetch_tally_budgets(company_name=company_name)

    try:
        cache_res = await cache_manager.get_or_fetch(
            cache_key=cache_key,
            fetcher=_fetch,
            fresh_ttl=cache_settings.get_fresh_ttl("companies"),
            stale_retention_ttl=cache_settings.REDIS_CACHE_STALE_RETENTION_TTL,
            force_refresh=is_force,
            metadata={
                "report": "tally_budgets",
                "company": company_name,
                "org_id": effective_org_id,
            },
        )
        payload = cache_res.data or {}
        budgets = [
            {
                "name": b.get("name"),
                "parent": b.get("parent"),
                "period_from": b.get("period_from"),
                "period_to": b.get("period_to"),
                "entry_count": b.get("entry_count", 0),
            }
            for b in (payload.get("budgets") or [])
        ]
        return {
            "success": True,
            "available": bool(payload.get("available")) and len(budgets) > 0,
            "budgets": budgets,
        }
    except Exception as exc:
        logger.info("Budget endpoint fallback for %r: %r", company_name, exc)
        return {"success": True, "available": False, "budgets": []}