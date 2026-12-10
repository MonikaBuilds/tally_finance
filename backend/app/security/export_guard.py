"""
Export controls (S8): the `export` permission gate, a per-user daily
download limit, and audit logging of every download.

Design notes
------------
* One dependency, `export_guard`, is attached to the report / dashboard /
  chat routers at include time. It only acts on export paths
  ("/export/<fmt>" and "/chat/exports/..."), so ordinary page requests are
  untouched. That means every one of the ~30 export routes is covered
  without editing any of them.
* The daily counter lives in Redis. When Redis is unavailable the limit
  fails OPEN (downloads are allowed) - the same philosophy as the cache,
  so a Redis outage never blocks a legitimate export. The audit row still
  records the event.
"""

import logging
import os
from datetime import datetime, timezone, timedelta

from fastapi import Depends, HTTPException, Request, status
from starlette.concurrency import run_in_threadpool

from app.cache.client import get_redis_client
from app.security.auth import UserContext, get_current_user
from app.security.config import get_auth_settings
from app.security.permissions import user_has_permission

logger = logging.getLogger(__name__)

EXPORT_PERMISSION = "export"

EXPORT_COUNT_KEY_PREFIX = "export:count:v1"

# IST (UTC+05:30) is the working day finance teams care about; the counter
# and the reset window follow it rather than raw UTC.
_IST = timezone(timedelta(hours=5, minutes=30))


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    try:
        return int(str(raw).strip())
    except ValueError:
        return default


def daily_limit() -> int:
    """Maximum exports per user per day. 0 or negative disables the cap."""
    return _env_int("EXPORT_DAILY_LIMIT", 50)


def is_export_path(path: str) -> bool:
    """True for any download endpoint (report PDF/Excel and chat snapshots)."""
    if not path:
        return False
    lowered = path.rstrip("/").lower()
    return "/export/" in lowered or "/chat/exports/" in lowered


def build_export_marker(user_id: str, username: str | None) -> dict:
    """
    Metadata recorded against a download for the audit trail.

    This is logged only - it is not stamped onto the generated file.
    """
    now = datetime.now(_IST)
    name = (username or user_id or "User").strip()
    at = now.strftime("%d-%b-%Y %H:%M IST")
    return {
        "user_id": user_id,
        "username": name,
        "at": at,
        "iso": now.isoformat(),
        "text": f"Exported by {name} on {at}",
    }


def _seconds_until_ist_midnight() -> int:
    now = datetime.now(_IST)
    tomorrow = (now + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return max(60, int((tomorrow - now).total_seconds()))


def _count_key(org_id: str, user_id: str) -> str:
    day = datetime.now(_IST).strftime("%Y-%m-%d")
    safe_org = str(org_id or "default").replace(":", "_")
    safe_user = str(user_id or "unknown").replace(":", "_")
    return f"{EXPORT_COUNT_KEY_PREFIX}:{safe_org}:{safe_user}:{day}"


async def _register_export(org_id: str, user_id: str, limit: int) -> int | None:
    """
    Increment today's export count for the user and return the new count.

    Returns None when Redis is unavailable (fail-open: no limiting).
    """
    if limit <= 0:
        return None

    redis = await get_redis_client()
    if redis is None:
        return None

    key = _count_key(org_id, user_id)

    try:
        count = await redis.incr(key)
        if count == 1:
            # First export of the day: expire the counter at IST midnight.
            await redis.expire(key, _seconds_until_ist_midnight())
        return int(count)
    except Exception:
        # A Redis hiccup must not block the download; fall back to fail-open.
        logger.warning("Export counter unavailable; allowing export", exc_info=True)
        return None


async def _remaining_exports(org_id: str, user_id: str, limit: int) -> int | None:
    """How many exports the user has left today (read-only, for the limit check)."""
    if limit <= 0:
        return None

    redis = await get_redis_client()
    if redis is None:
        return None

    key = _count_key(org_id, user_id)

    try:
        raw = await redis.get(key)
        used = int(raw) if raw is not None else 0
        return max(0, limit - used)
    except Exception:
        logger.warning("Export counter read failed", exc_info=True)
        return None


def _display_name(user_id: str) -> str:
    """Best-effort username for the audit row."""
    try:
        from app.security.user_store import get_user_by_id

        record = get_user_by_id(user_id)
        if record and record.username:
            return record.username
    except Exception:
        logger.debug("Username lookup failed for export", exc_info=True)
    return user_id


def _company_from_query(request: Request) -> str | None:
    value = request.query_params.get("company_name")
    return value.strip() if value and value.strip() else None


def _report_from_path(path: str) -> str:
    """A readable report name from an export URL (best-effort)."""
    clean = path.split("?", 1)[0].strip("/")
    # /api/v1/reports/profit-loss/export/pdf -> profit-loss
    parts = [p for p in clean.split("/") if p]
    if "export" in parts:
        idx = parts.index("export")
        if idx > 0:
            return parts[idx - 1]
    if "exports" in parts:
        return "chat"
    return parts[-2] if len(parts) >= 2 else "export"


async def export_guard(
    request: Request,
    current_user: UserContext = Depends(get_current_user),
) -> UserContext:
    """
    Router-include dependency for S8.

    On a non-export request it is a no-op. On an export request it:
      1. requires the `export` permission (default off),
      2. enforces the per-user daily limit (Redis, fail-open),
      3. records who/when for the audit trail.
    """
    if not is_export_path(request.url.path):
        return current_user

    settings = get_auth_settings()

    org_id = str(current_user.organization_id or "default")
    username = await run_in_threadpool(_display_name, current_user.user_id)

    # Publish the audit context BEFORE any gate runs, so a denied or
    # rate-limited download is still recorded against the real user.
    request.state.export_audit = {
        "user_id": current_user.user_id,
        "username": username,
        "organization_id": org_id,
        "company_name": _company_from_query(request),
        "report": _report_from_path(request.url.path),
        "format": request.url.path.rsplit("/", 1)[-1],
        "exported_as": None,
        "daily_count": None,
        "daily_limit": daily_limit(),
    }

    # Development mode (auth disabled) still gets audited but skips RBAC.
    if settings.auth_enabled:
        allowed = await run_in_threadpool(
            user_has_permission,
            current_user.user_id,
            EXPORT_PERMISSION,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "You do not have the 'export' permission required to "
                    "download reports. Ask your administrator to enable "
                    "exports for your account."
                ),
            )

    limit = daily_limit()

    remaining = await _remaining_exports(org_id, current_user.user_id, limit)
    if remaining is not None and remaining <= 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Daily export limit reached ({limit} downloads per day). "
                "Try again after midnight (IST)."
            ),
        )

    count = await _register_export(org_id, current_user.user_id, limit)
    if count is not None and limit > 0 and count > limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Daily export limit reached ({limit} downloads per day). "
                "Try again after midnight (IST)."
            ),
        )

    # Record who/when for the audit trail and enrich it with the daily count.
    marker = build_export_marker(current_user.user_id, username)

    request.state.export_audit.update(
        {
            "exported_as": marker["text"],
            "daily_count": count,
            "daily_limit": limit,
        }
    )

    return current_user
