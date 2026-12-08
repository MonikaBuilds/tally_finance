"""
First-login forced password change enforcement.

While `must_change_password` is True on an account, only authentication
endpoints needed to inspect the session, change the password, refresh tokens,
or sign out remain accessible. All other endpoints are blocked with 403.
"""

from __future__ import annotations

from fastapi import HTTPException, status

PASSWORD_CHANGE_REQUIRED_CODE = "PASSWORD_CHANGE_REQUIRED"
PASSWORD_CHANGE_REQUIRED_DETAIL = (
    "You must change your temporary password before accessing the application."
)

# Exact path suffixes/routes allowed while `must_change_password` is True.
_EXEMPT_PATH_SUFFIXES = (
    "/auth/me",
    "/auth/change-password",
    "/auth/refresh",
    "/auth/logout",
)


def is_path_exempt_from_password_change(path: str) -> bool:
    """Return True if the request path is allowed during forced password change."""
    normalized = (path or "").rstrip("/")
    return any(normalized.endswith(suffix) for suffix in _EXEMPT_PATH_SUFFIXES)


def ensure_password_change_satisfied(
    *,
    must_change_password: bool,
    request_path: str,
) -> None:
    """Block access to application/dashboard/admin APIs until password is changed."""
    if not must_change_password:
        return
    if is_path_exempt_from_password_change(request_path):
        return

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=PASSWORD_CHANGE_REQUIRED_DETAIL,
        headers={"X-Auth-Action": PASSWORD_CHANGE_REQUIRED_CODE},
    )
