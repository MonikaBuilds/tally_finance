"""
Day Book review notes, comment threads and saved filters.

These live in TFI's own MySQL tables (Tally stays read-only). Mounted
under /api/v1/day-book and protected by the same `financial` +
`sensitive_data` permissions the Day Book report requires, so nobody
who cannot see the Day Book can read or change its notes.

Every write returns a small result object; the Day Book page merges the
GET payload into its rows. Nothing here touches the Redis Tally cache.
"""

import logging
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.security.auth import (
    UserContext,
    authorize_company,
    get_authorized_company,
    get_current_user,
)
from app.security.daybook_store import (
    REVIEW_STATUSES,
    add_comment,
    create_saved_filter,
    delete_comment,
    delete_saved_filter,
    list_comments,
    list_reviews,
    list_saved_filters,
    set_review_status,
)
from app.security.user_store import get_user_by_id

logger = logging.getLogger(__name__)

router = APIRouter()


def _org_id(current_user: UserContext) -> str:
    """Organization of the caller (authoritative from the token/user row)."""
    return str(current_user.organization_id or "default")


def _username(current_user: UserContext) -> str:
    """Display name for who ticked/commented; falls back to the user id."""
    try:
        user = get_user_by_id(current_user.user_id)
    except Exception:
        logger.debug("Username lookup failed", exc_info=True)
        user = None

    if user and user.username:
        return user.username

    return current_user.user_id


def _resolved_company(company_name: str | None) -> str:
    """
    The company these notes belong to. The report always has one concrete
    company (single-company users are auto-selected), so require it.
    """
    if not company_name:
        raise HTTPException(
            status_code=400,
            detail="A company is required.",
        )

    return company_name


def _authorized_write_company(
    company_name: str | None,
    current_user: UserContext,
) -> str:
    """
    Verify a write targets a company the caller may access, then return
    its canonical name. Request bodies are untrusted, so this runs the
    same authorize_company() check the GET routes use - otherwise a user
    could post notes against another company's name.
    """
    resolved = authorize_company(current_user, company_name)

    if not resolved:
        raise HTTPException(
            status_code=400,
            detail="A company is required.",
        )

    return resolved


class ReviewStatusRequest(BaseModel):
    company_name: str
    voucher_type: str = ""
    voucher_number: str = ""
    voucher_date: date | None = None
    ledger_name: str = ""
    status: str = Field(description="'reviewed' or 'open'")


class AddCommentRequest(BaseModel):
    company_name: str
    voucher_type: str = ""
    voucher_number: str = ""
    voucher_date: date | None = None
    ledger_name: str = ""
    comment: str = Field(min_length=1, max_length=4000)


class SaveFilterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    company_name: str | None = None
    params: dict = Field(default_factory=dict)


@router.get("/notes")
def get_day_book_notes(
    company_name: str | None = Depends(get_authorized_company),
    from_date: date | None = None,
    to_date: date | None = None,
    current_user: UserContext = Depends(get_current_user),
):
    """
    Review ticks and comment threads for a company's vouchers in the
    shown period, keyed by voucher_key so the page can merge them into
    its Day Book rows.
    """
    resolved_company = _resolved_company(company_name)

    org_id = _org_id(current_user)

    reviews = list_reviews(
        organization_id=org_id,
        company_name=resolved_company,
        from_date=from_date,
        to_date=to_date,
    )
    comments = list_comments(
        organization_id=org_id,
        company_name=resolved_company,
        from_date=from_date,
        to_date=to_date,
        viewer_user_id=current_user.user_id,
    )

    return {
        "success": True,
        "reviews": reviews,
        "comments": comments,
    }


@router.post("/reviews")
def set_day_book_review(
    request: ReviewStatusRequest,
    current_user: UserContext = Depends(get_current_user),
):
    """Mark a voucher Reviewed or back to Open."""
    if request.status not in REVIEW_STATUSES:
        raise HTTPException(
            status_code=400,
            detail="status must be 'reviewed' or 'open'.",
        )

    org_id = _org_id(current_user)
    company = _authorized_write_company(request.company_name, current_user)

    try:
        review = set_review_status(
            organization_id=org_id,
            company_name=company,
            voucher_type=request.voucher_type,
            voucher_number=request.voucher_number,
            voucher_date=request.voucher_date.isoformat()
            if request.voucher_date
            else None,
            ledger_name=request.ledger_name,
            status=request.status,
            user_id=current_user.user_id,
            username=_username(current_user),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Unable to save Day Book review")
        raise HTTPException(
            status_code=500,
            detail="Unable to save the review status.",
        )

    return {"success": True, "review": review}


@router.post("/comments")
def add_day_book_comment(
    request: AddCommentRequest,
    current_user: UserContext = Depends(get_current_user),
):
    """Append a comment to a voucher's thread."""
    org_id = _org_id(current_user)
    company = _authorized_write_company(request.company_name, current_user)

    try:
        comment = add_comment(
            organization_id=org_id,
            company_name=company,
            voucher_type=request.voucher_type,
            voucher_number=request.voucher_number,
            voucher_date=request.voucher_date.isoformat()
            if request.voucher_date
            else None,
            ledger_name=request.ledger_name,
            comment=request.comment,
            user_id=current_user.user_id,
            username=_username(current_user),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Unable to save Day Book comment")
        raise HTTPException(
            status_code=500,
            detail="Unable to save the comment.",
        )

    return {"success": True, "comment": comment}


@router.delete("/comments/{comment_id}")
def remove_day_book_comment(
    comment_id: str,
    current_user: UserContext = Depends(get_current_user),
):
    """Delete one of the caller's own comments."""
    deleted = delete_comment(
        organization_id=_org_id(current_user),
        comment_id=comment_id,
        user_id=current_user.user_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Comment not found.",
        )

    return {"success": True, "comment_id": comment_id}


@router.get("/saved-filters")
def get_saved_filters(
    company_name: str | None = Depends(get_authorized_company),
    current_user: UserContext = Depends(get_current_user),
):
    """The caller's saved Day Book filters (for the current company)."""
    filters = list_saved_filters(
        organization_id=_org_id(current_user),
        user_id=current_user.user_id,
        company_name=company_name,
    )

    return {"success": True, "filters": filters}


@router.post("/saved-filters")
def save_day_book_filter(
    request: SaveFilterRequest,
    current_user: UserContext = Depends(get_current_user),
):
    """Save the current Day Book filter set under a name."""
    # A filter may be stored for a specific company (validated) or for any
    # company (no company_name). Never trust an unvalidated company name.
    company = None
    if request.company_name:
        company = _authorized_write_company(request.company_name, current_user)

    try:
        saved = create_saved_filter(
            organization_id=_org_id(current_user),
            user_id=current_user.user_id,
            name=request.name,
            company_name=company,
            params=request.params,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Unable to save Day Book filter")
        raise HTTPException(
            status_code=500,
            detail="Unable to save the filter.",
        )

    return {"success": True, "filter": saved}


@router.delete("/saved-filters/{filter_id}")
def remove_day_book_filter(
    filter_id: str,
    current_user: UserContext = Depends(get_current_user),
):
    """Delete one of the caller's saved filters."""
    deleted = delete_saved_filter(
        organization_id=_org_id(current_user),
        user_id=current_user.user_id,
        filter_id=filter_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Saved filter not found.",
        )

    return {"success": True, "filter_id": filter_id}
