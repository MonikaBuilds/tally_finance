import logging
from datetime import datetime, timedelta, timezone

logger = logging.getLogger(__name__)
from fastapi import (
    APIRouter,
    Body,
    Depends,
    HTTPException,
    Request,
    Response,
    status,
)
from pydantic import BaseModel, Field

from app.audit import record_audit_event
from app.auth_password import validate_password
from app.security.auth import (
    UserContext,
    create_access_token,
    get_current_user,
    is_secure_cookie,
)
from app.security.config import get_auth_settings
from app.security.csrf import generate_csrf_token
from app.security.login_limiter import login_rate_limiter
from app.security.passwords import verify_password
from app.security.permissions import get_user_access
from app.security.user_store import (
    authenticate_user,
    get_user_by_id,
    get_user_by_username,
    get_user_companies,
    get_user_organization_id,
    update_user_password,
)
from app.security.refresh_store import (
    create_refresh_session,
    generate_refresh_token,
    get_refresh_session,
    revoke_refresh_session,
    rotate_refresh_session,
)

router = APIRouter()


def _resolve_failed_login_audit_scope(
    username: str,
) -> tuple[str | None, str, str | None]:
    """Resolve user_id, organization_id, and primary company for failed login audits."""
    try:
        target = get_user_by_username(username)
        if not target:
            return None, "default", None
        org_id = get_user_organization_id(target.user_id) or "default"
        companies = get_user_companies(target.user_id)
        primary_company = next((c for c in companies if c and c != "*"), None)
        return target.user_id, str(org_id), primary_company
    except Exception:
        return None, "default", None


class LoginRequest(BaseModel):
    username: str = Field(
        min_length=1,
        max_length=100,
    )
    password: str = Field(
        min_length=1,
        max_length=256,
    )


class LoginResponse(BaseModel):
    user_id: str
    username: str
    companies: list[str]
    roles: list[str] = Field(default_factory=list)
    permissions: list[str] = Field(default_factory=list)
    must_change_password: bool = False


class CurrentUserResponse(BaseModel):
    user_id: str
    username: str
    companies: list[str]
    roles: list[str]
    permissions: list[str]
    must_change_password: bool = False


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(
        min_length=1,
        max_length=256,
    )
    new_password: str = Field(
        min_length=1,
        max_length=256,
    )


@router.post(
    "/login",
    response_model=LoginResponse,
)
def login(
    request: LoginRequest,
    response: Response,
    http_request: Request,
) -> LoginResponse:
    """
    Authenticate a user and issue the JWT access token
    through an HttpOnly cookie.
    """

    # Brute-force protection: refuse once this address+username has used
    # up its failed attempts inside the configured window. This is checked
    # BEFORE the (deliberately slow) password hash, so a blocked attacker
    # cannot keep the server busy hashing guesses.
    client_host = (
        http_request.client.host if http_request.client else ""
    )
    rate_limit_username = request.username.strip().casefold()

    if login_rate_limiter.is_blocked(client_host, rate_limit_username):
        logger.warning(
            "Authentication throttled: too many failed attempts for username '%s'.",
            rate_limit_username,
        )
        audit_uid, audit_org_id, audit_company = _resolve_failed_login_audit_scope(
            request.username
        )
        record_audit_event(
            action="LOGIN_BLOCKED",
            result="DENIED",
            user_id=audit_uid,
            username=rate_limit_username,
            organization_id=audit_org_id,
            company=audit_company,
            resource="/api/v1/auth/login",
            details={"reason": "Rate limit exceeded"},
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Too many failed login attempts. "
                "Please wait and try again."
            ),
        )

    result = authenticate_user(
        request.username,
        request.password,
    )

    if result is None:
        login_rate_limiter.register_failure(
            client_host, rate_limit_username
        )
        logger.warning(
            "Authentication failed: Invalid credentials for username '%s'.",
            rate_limit_username,
        )
        audit_uid, audit_org_id, audit_company = _resolve_failed_login_audit_scope(
            request.username
        )
        record_audit_event(
            action="LOGIN_FAILED",
            result="FAILURE",
            user_id=audit_uid,
            username=rate_limit_username,
            organization_id=audit_org_id,
            company=audit_company,
            resource="/api/v1/auth/login",
            details={"reason": "Invalid credentials"},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )

    # A correct password clears the counters for this key.
    login_rate_limiter.reset(client_host, rate_limit_username)

    user, companies = result

    if not companies:
        logger.warning(
            "Authentication forbidden: User '%s' has no company access.",
            user.username,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user does not have access to any company.",
        )

    org_id = get_user_organization_id(user.user_id) or "default"
    access_token = create_access_token(
        user_id=user.user_id,
        companies=companies,
        organization_id=org_id,
    )

    settings = get_auth_settings()
    refresh_token = generate_refresh_token()
    csrf_token = generate_csrf_token()

    refresh_expires_at = (
        datetime.now(timezone.utc)
        + timedelta(
            days=settings.refresh_token_expire_days
        )
    )

    create_refresh_session(
        user_id=user.user_id,
        token=refresh_token,
        expires_at=refresh_expires_at,
    )

    secure_cookie = is_secure_cookie(
        http_request, settings.cookie_secure
    )

    access_max_age = settings.jwt_expire_minutes * 60
    refresh_max_age = settings.refresh_token_expire_days * 86400

    response.set_cookie(
        key=settings.access_token_cookie_name,
        value=access_token,
        max_age=access_max_age,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.cookie_path,
    )

    response.set_cookie(
        key=settings.refresh_token_cookie_name,
        value=refresh_token,
        max_age=refresh_max_age,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.refresh_cookie_path,
    )

    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        max_age=refresh_max_age,
        httponly=False,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.cookie_path,
    )

    access = get_user_access(user.user_id)
    roles = access.get("roles", [])
    permissions = access.get("permissions", [])

    primary_company = next((c for c in companies if c and c != "*"), None)
    logger.info("User '%s' authenticated successfully.", user.username)
    record_audit_event(
        action="LOGIN_SUCCESS",
        result="SUCCESS",
        user_id=user.user_id,
        username=user.username,
        organization_id=org_id,
        company=primary_company,
        resource="/api/v1/auth/login",
        details={"companies": list(companies), "roles": roles},
    )

    return LoginResponse(
        user_id=user.user_id,
        username=user.username,
        companies=list(companies),
        roles=roles,
        permissions=permissions,
        must_change_password=bool(user.must_change_password),
    )


@router.get(
    "/me",
    response_model=CurrentUserResponse,
)
def get_me(
    current_user: UserContext = Depends(
        get_current_user
    ),
) -> CurrentUserResponse:
    """
    Return the authenticated user's current access information.
    """

    user = get_user_by_id(
        current_user.user_id
    )

    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is unavailable.",
        )

    access = get_user_access(
        current_user.user_id
    )

    return CurrentUserResponse(
        user_id=current_user.user_id,
        username=user.username,
        companies=list(
            current_user.allowed_companies
        ),
        roles=access["roles"],
        permissions=access["permissions"],
        must_change_password=bool(user.must_change_password),
    )

@router.post(
    "/refresh",
    status_code=status.HTTP_204_NO_CONTENT,
)
def refresh_access_token(
    request: Request,
    response: Response,
) -> None:
    """
    Rotate the refresh session and issue a new access token.
    """

    settings = get_auth_settings()

    refresh_token = request.cookies.get(
        settings.refresh_token_cookie_name
    )

    if not refresh_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token is required.",
        )

    new_refresh_token = generate_refresh_token()

    new_refresh_expires_at = (
        datetime.now(timezone.utc)
        + timedelta(
            days=settings.refresh_token_expire_days
        )
    )

    rotated_session = rotate_refresh_session(
        old_token=refresh_token,
        new_token=new_refresh_token,
        expires_at=new_refresh_expires_at,
    )

    if rotated_session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh session.",
        )

    user = get_user_by_id(
        rotated_session.user_id
    )

    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is unavailable.",
        )

    companies = get_user_companies(
        user.user_id
    )

    if not companies:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user does not have access to any company.",
        )

    org_id = get_user_organization_id(user.user_id) or "default"
    new_access_token = create_access_token(
        user_id=user.user_id,
        companies=companies,
        organization_id=org_id,
    )

    secure_cookie = is_secure_cookie(
        request, settings.cookie_secure
    )

    access_max_age = settings.jwt_expire_minutes * 60
    refresh_max_age = settings.refresh_token_expire_days * 86400

    response.set_cookie(
        key=settings.access_token_cookie_name,
        value=new_access_token,
        max_age=access_max_age,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.cookie_path,
    )

    response.set_cookie(
        key=settings.refresh_token_cookie_name,
        value=new_refresh_token,
        max_age=refresh_max_age,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.refresh_cookie_path,
    )

    # Renew CSRF token on refresh to prevent CSRF cookie expiration
    new_csrf_token = generate_csrf_token()
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=new_csrf_token,
        max_age=refresh_max_age,
        httponly=False,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.cookie_path,
    )

class LogoutRequest(BaseModel):
    company: str | None = Field(default=None, max_length=255)


class ActiveCompanyRequest(BaseModel):
    company: str = Field(min_length=1, max_length=255)
    previous_company: str | None = Field(default=None, max_length=255)


@router.post(
    "/active-company",
    status_code=status.HTTP_204_NO_CONTENT,
)
def record_active_company_switch(
    payload: ActiveCompanyRequest,
    current_user: UserContext = Depends(get_current_user),
) -> None:
    """Record an authorized active-company switch in the audit trail."""
    target_company = payload.company.strip()
    if not target_company:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Company name is required.",
        )

    allowed = tuple(current_user.allowed_companies or ())
    has_wildcard = "*" in allowed
    allowed_keys = {c.casefold() for c in allowed if c and c != "*"}
    if not has_wildcard and target_company.casefold() not in allowed_keys:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access this company.",
        )

    user = get_user_by_id(current_user.user_id)
    org_id = (
        current_user.organization_id
        or get_user_organization_id(current_user.user_id)
        or "default"
    )
    prev_company = (payload.previous_company or "").strip() or None

    record_audit_event(
        action="COMPANY_SWITCH",
        result="SUCCESS",
        user_id=current_user.user_id,
        username=user.username if user else None,
        organization_id=str(org_id),
        company=target_company,
        resource="/api/v1/auth/active-company",
        details={
            "company": target_company,
            **({"previous_company": prev_company} if prev_company else {}),
        },
    )


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
)
def logout(
    request: Request,
    response: Response,
    payload: LogoutRequest | None = Body(default=None),
) -> None:
    """
    Log out the current browser session.

    Revoke the current refresh session and remove
    both authentication cookies.
    """

    settings = get_auth_settings()

    refresh_token = request.cookies.get(
        settings.refresh_token_cookie_name
    )

    audit_user_id = None
    audit_username = None
    audit_org = "default"
    audit_company = None
    requested_company = (payload.company or "").strip() if payload else ""

    if refresh_token:
        session = get_refresh_session(refresh_token)
        if session is not None:
            audit_user_id = session.user_id
            u = get_user_by_id(session.user_id)
            if u is not None:
                audit_username = u.username
                audit_org = get_user_organization_id(u.user_id) or "default"
                user_companies = get_user_companies(u.user_id)
                has_wildcard = "*" in user_companies
                allowed_keys = {c.casefold() for c in user_companies if c and c != "*"}
                if requested_company and (
                    has_wildcard or requested_company.casefold() in allowed_keys
                ):
                    audit_company = requested_company
                else:
                    audit_company = next(
                        (c for c in user_companies if c and c != "*"),
                        None,
                    )
        revoke_refresh_session(
            refresh_token
        )

    record_audit_event(
        action="LOGOUT",
        result="SUCCESS",
        user_id=audit_user_id,
        username=audit_username,
        organization_id=audit_org,
        company=audit_company,
        resource="/api/v1/auth/logout",
    )

    secure_cookie = is_secure_cookie(
        request, settings.cookie_secure
    )

    response.delete_cookie(
        key=settings.access_token_cookie_name,
        path=settings.cookie_path,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
    )

    response.delete_cookie(
        key=settings.refresh_token_cookie_name,
        path=settings.refresh_cookie_path,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
    )

    # Clean up legacy root-scoped refresh cookie if path is different
    if settings.refresh_cookie_path != "/":
        response.delete_cookie(
            key=settings.refresh_token_cookie_name,
            path="/",
            httponly=True,
            secure=secure_cookie,
            samesite=settings.cookie_samesite,
        )

    response.delete_cookie(
        key=settings.csrf_cookie_name,
        path=settings.cookie_path,
        httponly=False,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
    )


@router.post(
    "/change-password",
    status_code=status.HTTP_200_OK,
)
def change_password(
    request: ChangePasswordRequest,
    response: Response,
    http_request: Request,
    current_user: UserContext = Depends(get_current_user),
):
    """
    Allow an authenticated user to change their own password.

    Verifies the current password, updates the password hash, revokes
    all prior refresh sessions across all devices, and issues a fresh
    access token and refresh session for the current client.
    """
    user = get_user_by_id(current_user.user_id)
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is unavailable.",
        )

    if not request.current_password or not verify_password(
        request.current_password, user.password_hash
    ):
        logger.warning(
            "Password change rejected: incorrect current password for user '%s'.",
            user.username,
        )
        record_audit_event(
            action="PASSWORD_CHANGE",
            result="FAILURE",
            user_id=user.user_id,
            username=user.username,
            organization_id=current_user.organization_id or "default",
            resource="/api/v1/auth/change-password",
            details={"reason": "Current password incorrect"},
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    try:
        validate_password(
            request.new_password,
            username=user.username,
            current_password=request.current_password,
        )
        update_user_password(
            user_id=current_user.user_id,
            new_password=request.new_password,
            must_change_password=False,
        )
    except ValueError as exc:
        record_audit_event(
            action="PASSWORD_CHANGE",
            result="FAILURE",
            user_id=user.user_id,
            username=user.username,
            organization_id=current_user.organization_id or "default",
            resource="/api/v1/auth/change-password",
            details={"reason": str(exc)},
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    record_audit_event(
        action="PASSWORD_CHANGE",
        result="SUCCESS",
        user_id=user.user_id,
        username=user.username,
        organization_id=current_user.organization_id or "default",
        resource="/api/v1/auth/change-password",
        details={"forced_first_login_cleared": bool(user.must_change_password)},
    )

    # Issue fresh tokens for the current session
    companies = get_user_companies(user.user_id)
    settings = get_auth_settings()
    org_id = current_user.organization_id or get_user_organization_id(user.user_id) or "default"
    new_access_token = create_access_token(
        user_id=user.user_id,
        companies=companies,
        organization_id=org_id,
    )
    new_refresh_token = generate_refresh_token()
    csrf_token = generate_csrf_token()

    refresh_expires_at = (
        datetime.now(timezone.utc)
        + timedelta(days=settings.refresh_token_expire_days)
    )

    create_refresh_session(
        user_id=user.user_id,
        token=new_refresh_token,
        expires_at=refresh_expires_at,
    )

    secure_cookie = is_secure_cookie(
        http_request, settings.cookie_secure
    )

    access_max_age = settings.jwt_expire_minutes * 60
    refresh_max_age = settings.refresh_token_expire_days * 86400

    response.set_cookie(
        key=settings.access_token_cookie_name,
        value=new_access_token,
        max_age=access_max_age,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.cookie_path,
    )

    response.set_cookie(
        key=settings.refresh_token_cookie_name,
        value=new_refresh_token,
        max_age=refresh_max_age,
        httponly=True,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.refresh_cookie_path,
    )

    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        max_age=refresh_max_age,
        httponly=False,
        secure=secure_cookie,
        samesite=settings.cookie_samesite,
        path=settings.cookie_path,
    )

    return {
        "success": True,
        "message": "Password changed successfully.",
        "must_change_password": False,
    }

