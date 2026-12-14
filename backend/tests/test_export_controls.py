"""
Export controls (S8): the `export` permission gate, the per-user daily
limit, and the audit trail.

Downloads are logged, not stamped: the generated PDF/Excel files carry no
watermark or provenance sheet. The permission/limit tests mock the Redis
counter so they need neither MySQL nor Redis. The render tests generate
real files in memory and inspect them (pypdf text, openpyxl sheets).
"""

import io

import pytest
from fastapi.testclient import TestClient

import app.security.permissions as permissions
from app.main import app
from app.security.auth import UserContext, get_current_user
from app.security import export_guard


# ------------------------------------------------------------------
# helpers / fixtures
# ------------------------------------------------------------------

@pytest.fixture
def as_user(monkeypatch):
    """Sign in as a synthetic user holding only the given permissions."""

    def _sign_in(*granted: str, roles: tuple[str, ...] = ()):
        user = UserContext(
            user_id="qa-export-user",
            allowed_companies=("ABC Pvt Ltd",),
            organization_id="qa-org",
        )
        app.dependency_overrides[get_current_user] = lambda: user
        monkeypatch.setattr(
            permissions,
            "user_has_permission",
            lambda user_id, code: "superadmin" in roles or code in granted,
        )
        monkeypatch.setattr(
            permissions,
            "user_has_explicit_permission",
            lambda user_id, code: "superadmin" in roles or code in granted,
        )
        # The guard imports user_has_permission by name; patch its reference too.
        monkeypatch.setattr(
            export_guard,
            "user_has_permission",
            lambda user_id, code: "superadmin" in roles or code in granted,
        )
        return user

    yield _sign_in
    app.dependency_overrides.pop(get_current_user, None)


@pytest.fixture
def no_limit(monkeypatch):
    """Disable the Redis counter so only the permission gate is exercised."""
    monkeypatch.setattr(export_guard, "daily_limit", lambda: 0)


# ------------------------------------------------------------------
# pure helpers
# ------------------------------------------------------------------

def test_is_export_path_matches_download_routes_only():
    assert export_guard.is_export_path("/api/v1/reports/profit-loss/export/pdf")
    assert export_guard.is_export_path("/api/v1/reports/day-book/export/xlsx")
    assert export_guard.is_export_path("/api/v1/dashboard/export/pdf")
    assert export_guard.is_export_path("/api/v1/chat/exports/abc.xlsx")

    assert not export_guard.is_export_path("/api/v1/reports/profit-loss")
    assert not export_guard.is_export_path("/api/v1/reports/day-book")
    assert not export_guard.is_export_path("/api/v1/dashboard/summary")


def test_build_export_marker_contains_user_and_time():
    payload = export_guard.build_export_marker("u1", "monika")

    assert payload["username"] == "monika"
    assert payload["user_id"] == "u1"
    assert payload["text"].startswith("Exported by monika on ")
    assert "IST" in payload["text"]


def test_build_export_marker_falls_back_to_user_id():
    payload = export_guard.build_export_marker("u1", None)
    assert payload["username"] == "u1"
    assert "Exported by u1" in payload["text"]


def test_daily_limit_defaults_and_env(monkeypatch):
    monkeypatch.delenv("EXPORT_DAILY_LIMIT", raising=False)
    assert export_guard.daily_limit() == 50

    monkeypatch.setenv("EXPORT_DAILY_LIMIT", "5")
    assert export_guard.daily_limit() == 5

    # Invalid value falls back to the default rather than crashing.
    monkeypatch.setenv("EXPORT_DAILY_LIMIT", "not-a-number")
    assert export_guard.daily_limit() == 50


# ------------------------------------------------------------------
# permission gate
# ------------------------------------------------------------------

def test_export_without_export_permission_is_refused(as_user, no_limit):
    # Has the category permissions to see the report, but NOT 'export'.
    as_user("profit_loss", "sensitive_data")

    response = TestClient(app).get(
        "/api/v1/reports/profit-loss/export/xlsx",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 403
    assert "export" in response.json()["detail"].lower()


def test_non_export_report_route_still_works_without_export_permission(as_user, no_limit, monkeypatch):
    """The guard must not block ordinary page requests."""
    as_user("profit_loss", "sensitive_data")

    from app.api import reports
    from app.cache.config import cache_settings

    monkeypatch.setattr(cache_settings, "REDIS_CACHE_ENABLED", False)
    monkeypatch.setattr(reports, "_resolve_org_id", lambda user: "qa-org")

    async def fake_pl(**kwargs):
        return {"left": [], "right": [], "total_left": 0, "total_right": 0}

    monkeypatch.setattr(reports, "fetch_profit_loss", fake_pl)

    response = TestClient(app).get(
        "/api/v1/reports/profit-loss", params={"company_name": "ABC Pvt Ltd"}
    )
    assert response.status_code == 200


# ------------------------------------------------------------------
# daily limit
# ------------------------------------------------------------------

def test_export_refused_when_daily_limit_reached(as_user, monkeypatch):
    as_user("profit_loss", "sensitive_data", "export")
    monkeypatch.setattr(export_guard, "daily_limit", lambda: 3)

    # Already at the cap for today.
    async def fake_remaining(org_id, user_id, limit):
        return 0

    async def fail_register(*args, **kwargs):
        raise AssertionError("register must not run once the limit is hit")

    monkeypatch.setattr(export_guard, "_remaining_exports", fake_remaining)
    monkeypatch.setattr(export_guard, "_register_export", fail_register)

    response = TestClient(app).get(
        "/api/v1/reports/profit-loss/export/xlsx",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 429
    assert "limit" in response.json()["detail"].lower()


def test_limit_fails_open_when_redis_unavailable(as_user, monkeypatch):
    """Redis None (offline) must allow the export."""
    as_user("profit_loss", "sensitive_data", "export")
    monkeypatch.setattr(export_guard, "daily_limit", lambda: 5)

    async def no_redis(_org, _user, _limit):
        return None  # fail-open

    monkeypatch.setattr(export_guard, "_remaining_exports", no_redis)

    async def no_redis_register(_org, _user, _limit):
        return None

    monkeypatch.setattr(export_guard, "_register_export", no_redis_register)

    # Reuse the real profit-loss exporter through a mocked fetcher.
    from app.api import reports
    from app.cache.config import cache_settings

    monkeypatch.setattr(cache_settings, "REDIS_CACHE_ENABLED", False)
    monkeypatch.setattr(reports, "_resolve_org_id", lambda user: "qa-org")

    async def fake_pl(**kwargs):
        return {"left": [], "right": [], "total_left": 0, "total_right": 0}

    monkeypatch.setattr(reports, "fetch_profit_loss", fake_pl)

    response = TestClient(app).get(
        "/api/v1/reports/profit-loss/export/xlsx",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith(
        "application/vnd.openxmlformats"
    )


# ------------------------------------------------------------------
# no watermark / provenance in the generated files
# ------------------------------------------------------------------

def test_excel_has_no_exported_by_sheet():
    """Downloads are logged, not stamped: the workbook carries no provenance sheet."""
    from openpyxl import load_workbook

    from app.export import exporter
    from app.export import report_specs

    spec = report_specs.trial_balance_spec(
        [{"name": "Cash", "debit": 100, "credit": 0}], "ABC Pvt Ltd", None
    )
    content = exporter.build_report_excel(spec)

    workbook = load_workbook(io.BytesIO(content))
    assert "Exported by" not in workbook.sheetnames
    assert workbook.sheetnames == ["Trial Balance"]


def test_pdf_has_no_exported_by_watermark():
    from pypdf import PdfReader

    from app.export import exporter
    from app.export import report_specs

    spec = report_specs.trial_balance_spec(
        [{"name": "Cash", "debit": 100, "credit": 0}], "ABC Pvt Ltd", None
    )
    content = exporter.build_report_pdf(spec)

    text = "\n".join(
        page.extract_text() or "" for page in PdfReader(io.BytesIO(content)).pages
    )
    assert "Exported by" not in text


def test_endpoint_export_has_no_watermark(as_user, no_limit, monkeypatch):
    """End-to-end: a real download is clean - no watermark sheet in the file."""
    from openpyxl import load_workbook

    as_user("profit_loss", "sensitive_data", "export")

    from app.api import reports
    from app.cache.config import cache_settings

    monkeypatch.setattr(cache_settings, "REDIS_CACHE_ENABLED", False)
    monkeypatch.setattr(reports, "_resolve_org_id", lambda user: "qa-org")

    async def fake_pl(**kwargs):
        return {"left": [], "right": [], "total_left": 0, "total_right": 0}

    monkeypatch.setattr(reports, "fetch_profit_loss", fake_pl)

    response = TestClient(app).get(
        "/api/v1/reports/profit-loss/export/xlsx",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 200

    workbook = load_workbook(io.BytesIO(response.content))
    assert "Exported by" not in workbook.sheetnames


# ------------------------------------------------------------------
# audit (now owned by app.audit's request middleware)
# ------------------------------------------------------------------

def test_export_is_audited_by_app_audit(as_user, no_limit, monkeypatch):
    """The app.audit middleware must record a REPORT_EXPORT event for the download."""
    as_user("profit_loss", "sensitive_data", "export")

    from app.api import reports
    from app.cache.config import cache_settings
    import app.audit.context as audit_context

    monkeypatch.setattr(cache_settings, "REDIS_CACHE_ENABLED", False)
    monkeypatch.setattr(reports, "_resolve_org_id", lambda user: "qa-org")

    async def fake_pl(**kwargs):
        return {"left": [], "right": [], "total_left": 0, "total_right": 0}

    monkeypatch.setattr(reports, "fetch_profit_loss", fake_pl)

    captured = {}

    def fake_record(**kwargs):
        captured.update(kwargs)
        return {"id": 1}

    # app.audit.context imports record_audit_event lazily inside the middleware.
    monkeypatch.setattr("app.audit.service.record_audit_event", fake_record)

    response = TestClient(app).get(
        "/api/v1/reports/profit-loss/export/xlsx",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 200
    assert captured.get("action") == "REPORT_EXPORT"
    assert captured.get("result") == "SUCCESS"
    assert captured.get("company") == "ABC Pvt Ltd"


def test_denied_export_is_audited_as_denied(as_user, no_limit, monkeypatch):
    """A blocked download (no export permission) is still audited, as DENIED."""
    as_user("profit_loss", "sensitive_data")

    captured = {}

    def fake_record(**kwargs):
        captured.update(kwargs)
        return {"id": 1}

    monkeypatch.setattr("app.audit.service.record_audit_event", fake_record)

    response = TestClient(app).get(
        "/api/v1/reports/profit-loss/export/xlsx",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 403
    assert captured.get("action") == "REPORT_EXPORT"
    assert captured.get("result") == "DENIED"
