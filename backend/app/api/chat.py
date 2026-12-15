import logging
import re
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
)

logger = logging.getLogger(__name__)

from app.chatbot.concurrency_limiter import (
    user_concurrency_limiter,
)
from app.chatbot.rate_limiter import chat_rate_limiter
from app.chatbot.schemas import (
    ChatRequest,
    ChatResponse,
)
from app.chatbot.service import process_chat_message
from app.chatbot.exports import load_export, export_excel
from app.security.export_guard import export_guard
from app.security.permissions import can_execute_tool, requires_sensitive_data, user_has_sensitive_data_access
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool
from uuid import UUID
from app.security.user_store import get_user_by_id, get_user_organization_id
from app.security.auth import (
    UserContext,
    authorize_company,
    get_current_user,
)


router = APIRouter()


@router.post(
    "/chat",
    response_model=ChatResponse,
)
async def chat(
    request: ChatRequest,
    current_user: UserContext = Depends(get_current_user),
):
    """
    Handle an authenticated chatbot request.

    The request is protected by:
    - per-user request rate limiting
    - per-user concurrent request limiting
    - company-level authorization
    """

    slot_acquired = False

    try:
        # Limit the total number of chatbot requests a user can make
        # within the configured time window.
        allowed = await chat_rate_limiter.allow(
            current_user.user_id
        )

        if not allowed:
            raise HTTPException(
                status_code=429,
                detail=(
                    "Too many chatbot requests. "
                    "Please wait a moment and try again."
                ),
            )

        # Prevent one user from running too many chatbot requests
        # at the same time and occupying shared Tally/Gemini capacity.
        slot_acquired = await user_concurrency_limiter.acquire(
            current_user.user_id
        )

        if not slot_acquired:
            raise HTTPException(
                status_code=429,
                detail=(
                    "You already have multiple chatbot requests running. "
                    "Please wait for one to finish."
                ),
            )

        is_comparison_query = bool(
            re.search(
                r"\b(compare|comparison|versus|vs\.?)\b",
                request.message or "",
                re.IGNORECASE,
            )
        )
        if request.company_name is None and is_comparison_query and current_user.allowed_companies:
            company_name = None
        else:
            company_name = authorize_company(
                user=current_user,
                requested_company=request.company_name,
            )

        # Resolve the organization from the validated token (or DB fallback).
        resolved_org = str(current_user.organization_id or get_user_organization_id(current_user.user_id) or "default") or "default"
        org_id = str(resolved_org)

        # Process the user's financial question only after
        # authentication, rate limiting and company authorization pass.
        result = await process_chat_message(
            message=request.message,
            company_name=company_name,
            allowed_companies=current_user.allowed_companies,
            user_id=current_user.user_id,
            org_id=org_id,
            force_refresh=getattr(request, "force_refresh", False),
            session_id=request.session_id,
        )

        from app.audit import record_audit_event

        actor_user = await run_in_threadpool(get_user_by_id, current_user.user_id)
        record_audit_event(
            action="CHATBOT_QUERY",
            result="SUCCESS" if result.get("success", False) else "DENIED",
            user_id=current_user.user_id,
            username=actor_user.username if actor_user else None,
            organization_id=org_id,
            company=company_name,
            resource="/api/v1/chat",
            details={
                "question_preview": (request.message or "").strip()[:160],
                "intent": result.get("intent"),
                "source": result.get("source"),
            },
        )

        return ChatResponse(
            success=result.get(
                "success",
                False,
            ),
            answer=result.get(
                "answer",
                "Unable to process the request.",
            ),
            intent=result.get("intent"),
            source=result.get("source"),
            data=result.get("data"),
            cached_at=result.get("cached_at"),
            is_stale=result.get("is_stale", False),
            session_id=result.get("session_id") or request.session_id,
            downloads=result.get("downloads") or [],
            suggestions=result.get("suggestions") or [],
        )
    except HTTPException:
        # Preserve expected API errors such as
        # 401, 403 and 429 responses.
        raise

    except Exception as exc:
        # Do not expose internal Tally, Gemini or server errors
        # directly to the frontend, but record full trace for diagnostics.
        logger.exception("Unexpected error processing chat request: %s", exc)
        raise HTTPException(
            status_code=500,
            detail=(
                "Unable to process the chatbot request."
            ),
        )

    finally:
        # Release the concurrency slot only when it was actually acquired.
        # This also runs when Tally, Gemini or another operation fails.
        if slot_acquired:
            await user_concurrency_limiter.release(
                current_user.user_id
            )

@router.get("/chat/exports/{token}.xlsx")
async def download_chat_excel(
    token: UUID,
    company_name: str | None = None,
    current_user: UserContext = Depends(export_guard),
):
    company = authorize_company(user=current_user, requested_company=company_name) if company_name else None
    org = str(current_user.organization_id or get_user_organization_id(current_user.user_id) or "default")
    record = await load_export(current_user.user_id, org, company, str(token))
    if record is None:
        raise HTTPException(status_code=410, detail="This Excel snapshot has expired or is unavailable in this account/company. Ask for the report again.")
    included_companies = (record.get("arguments") or {}).get("company_names", [])
    if not company and (record.get("tool_name") != "get_company_comparison" or len(included_companies) < 2):
        raise HTTPException(status_code=403, detail="Company selection is required for this report export.")
    for included_company in included_companies:
        authorize_company(user=current_user, requested_company=included_company)
    permitted = await run_in_threadpool(can_execute_tool, current_user.user_id, record["tool_name"])
    if permitted and record["tool_name"] == "get_monthly_summary" and requires_sensitive_data(record["tool_name"], record.get("arguments")):
        permitted = await run_in_threadpool(user_has_sensitive_data_access, current_user.user_id)
    if not permitted:
        raise HTTPException(status_code=403, detail="Your current permissions do not allow this report export.")
    content = await run_in_threadpool(export_excel, record)
    filename = "chat_" + record["tool_name"].removeprefix("get_") + ".xlsx"
    return Response(content=content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})
