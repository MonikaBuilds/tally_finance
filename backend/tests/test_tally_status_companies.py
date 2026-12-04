"""Tests for multi-company availability checks in GET /api/v1/tally/status."""

from unittest.mock import AsyncMock, patch

import jwt
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import tally
from app.cache import CacheResult, TallyCacheManager
from app.security.config import AuthSettings

pytestmark = pytest.mark.usefixtures("token_only_auth")

TEST_SECRET = "test-secret-key-that-is-long-enough-32-chars-min"

TEST_AUTH_SETTINGS = AuthSettings(
    auth_enabled=True,
    jwt_secret=TEST_SECRET,
    jwt_algorithm="HS256",
    jwt_expire_minutes=60,
    access_token_cookie_name="access_token",
    refresh_token_expire_days=7,
    refresh_token_cookie_name="refresh_token",
    refresh_cookie_path="/",
    cookie_secure=False,
    cookie_samesite="lax",
    cookie_path="/",
    cors_allowed_origins=("*",),
    csrf_cookie_name="csrf",
    csrf_header_name="x-csrf-token",
)


def _create_app() -> FastAPI:
    app = FastAPI()
    app.include_router(tally.router, prefix="/api/v1/tally")
    return app


def _make_token(user_id: str, companies: list[str]) -> str:
    return jwt.encode(
        {"sub": user_id, "companies": companies},
        TEST_SECRET,
        algorithm="HS256",
    )


def test_tally_status_basic_without_company_flags():
    """Default /status remains lightweight and does not query companies."""
    TallyCacheManager.mark_tally_online()
    app = _create_app()
    token = _make_token("user-1", ["Alpha Corp", "Beta LLC"])

    with patch("app.security.auth.get_auth_settings", return_value=TEST_AUTH_SETTINGS), \
         patch("app.api.tally.tally_client.check_connection", AsyncMock(return_value={"connected": True, "status_code": 200})), \
         patch("app.api.tally.fetch_companies_result", AsyncMock()) as mock_fetch:
        client = TestClient(app)
        client.cookies.set("access_token", token)
        res = client.get("/api/v1/tally/status")

    assert res.status_code == 200
    data = res.json()
    assert data["connected"] is True
    assert "open_companies" not in data
    mock_fetch.assert_not_awaited()


def test_tally_status_reports_open_and_closed_assigned_company():
    """When include_companies or company_name is passed, /status checks open companies."""
    TallyCacheManager.mark_tally_online()
    app = _create_app()
    token = _make_token("user-1", ["Alpha Corp", "Beta LLC"])

    open_cache = CacheResult(
        data=[{"name": "Alpha Corp"}, {"name": "Unassigned Co"}],
        source="tally",
        is_stale=False,
    )

    with patch("app.security.auth.get_auth_settings", return_value=TEST_AUTH_SETTINGS), \
         patch("app.security.user_store.get_user_organization_id", return_value="org-1"), \
         patch("app.api.tally.tally_client.check_connection", AsyncMock(return_value={"connected": True, "status_code": 200})), \
         patch("app.api.tally.fetch_companies_result", AsyncMock(return_value=open_cache)):
        client = TestClient(app)
        client.cookies.set("access_token", token)

        res_open = client.get(
            "/api/v1/tally/status",
            params={"include_companies": "true", "company_name": "Alpha Corp"},
        )
        assert res_open.status_code == 200
        open_data = res_open.json()
        assert open_data["open_companies"] == ["Alpha Corp"]
        assert open_data["company_open"] is True
        assert open_data["company_name"] == "Alpha Corp"

        res_closed = client.get(
            "/api/v1/tally/status",
            params={"include_companies": "true", "company_name": "Beta LLC"},
        )
        assert res_closed.status_code == 200
        closed_data = res_closed.json()
        assert closed_data["open_companies"] == ["Alpha Corp"]
        assert closed_data["company_open"] is False
        assert "not currently open" in closed_data["message"]


def test_tally_status_rejects_unauthorized_company():
    """Passing a company outside user's allowed_companies must fail with 403."""
    app = _create_app()
    token = _make_token("user-2", ["Alpha Corp"])

    with patch("app.security.auth.get_auth_settings", return_value=TEST_AUTH_SETTINGS):
        client = TestClient(app)
        client.cookies.set("access_token", token)
        res = client.get(
            "/api/v1/tally/status",
            params={"company_name": "Beta LLC"},
        )

    assert res.status_code == 403
