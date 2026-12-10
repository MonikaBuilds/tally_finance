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
    Metadata describing who downloaded a file and when.

    Exposed for callers/tests; the audit row itself is written by the
    app.audit request middleware. This is never stamped onto the file.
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


async def export_guard(
    request: Request,
    current_user: UserContext = Depends(get_current_user),
) -> UserContext:
    """
    Router-include dependency for S8.

    On a non-export request it is a no-op. On an export request it:
      1. requires the `export` permission (default off),
      2. enforces the per-user daily limit (Redis, fail-open).

    The audit trail row for the download is written by app.audit's request
    middleware, so this guard does not duplicate that recording.
    """
    if not is_export_path(request.url.path):
        return current_user

    settings = get_auth_settings()

    # Development mode (auth disabled) skips RBAC but keeps the daily limit.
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

    org_id = str(current_user.organization_id or "default")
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

    return current_user
