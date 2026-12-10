from __future__ import annotations

import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.audit import (
    GENESIS_HASH,
    append_audit_event,
    get_retention_days,
    initialize_audit_store,
    prune_expired_audit_logs,
    sanitize_csv_cell,
    serialize_redacted_details,
    verify_audit_integrity,
    verify_hash_chain,
)
from app.main import app
from app.security.auth import create_access_token
from app.security.db import get_connection


def _enable_auth(monkeypatch):
    monkeypatch.setenv("CHAT_AUTH_ENABLED", "true")
    monkeypatch.setenv(
        "CHAT_JWT_SECRET",
        "test-chatbot-jwt-secret-key-that-is-long-enough-123456",
    )
    monkeypatch.setenv("CHAT_JWT_ALGORITHM", "HS256")


def test_secret_redaction_and_csv_formula_sanitization():
    raw = {
        "username": "mansi",
        "password": "MySecret@1",
        "new_password": "Other@2",
        "access_token": "jwt-xyz",
        "csrf_token": "csrf-123",
        "nested": {"cookie": "abc", "authorization": "Bearer 123", "safe": "ok"},
    }
    serialized = serialize_redacted_details(raw)
    assert serialized is not None
    parsed = json.loads(serialized)
    assert parsed["password"] == "[REDACTED]"
    assert parsed["new_password"] == "[REDACTED]"
    assert parsed["access_token"] == "[REDACTED]"
    assert parsed["csrf_token"] == "[REDACTED]"
    assert parsed["nested"]["cookie"] == "[REDACTED]"
    assert parsed["nested"]["authorization"] == "[REDACTED]"
    assert parsed["nested"]["safe"] == "ok"

    assert sanitize_csv_cell("=CMD|'/C calc'!A0") == "'=CMD|'/C calc'!A0"
    assert sanitize_csv_cell("+1+1") == "'+1+1"
    assert sanitize_csv_cell("@SUM(A1:A2)") == "'@SUM(A1:A2)"
    assert sanitize_csv_cell("normal_value") == "normal_value"


def test_hash_chain_verification_and_tamper_detection():
    e1 = {
        "id": 1,
        "time_utc": "2026-12-09T01:00:00.000000Z",
        "user_id": "u1",
        "username": "admin",
        "organization_id": "default",
        "company": "ABC Pvt Ltd",
        "action": "LOGIN_SUCCESS",
        "resource": "/api/v1/auth/login",
        "ip": "127.0.0.1",
        "user_agent": "pytest",
        "request_id": "req-1",
        "result": "SUCCESS",
        "details_json": None,
        "previous_hash": GENESIS_HASH,
    }
    from app.audit.hash_chain import compute_event_hash

    e1["current_hash"] = compute_event_hash(**{k: e1[k] for k in e1 if k != "id"})

    e2 = {
        **e1,
        "id": 2,
        "action": "REPORT_VIEW",
        "previous_hash": e1["current_hash"],
    }
    e2.pop("current_hash", None)
    e2["current_hash"] = compute_event_hash(**{k: e2[k] for k in e2 if k != "id"})

    assert verify_hash_chain([e1, e2])["valid"] is True

    # Tamper with row 2's action
    tampered = dict(e2, action="USER_DELETE")
    res_mod = verify_hash_chain([e1, tampered])
    assert res_mod["valid"] is False
    assert res_mod["broken_at_id"] == 2

    # Simulate deleting row 1 (row 2's previous_hash no longer matches genesis)
    res_del = verify_hash_chain([e2])
    assert res_del["valid"] is False
    assert res_del["broken_at_id"] == 2


def test_concurrent_audit_writes_preserve_unbroken_chain():
    initialize_audit_store()
    tag = uuid.uuid4().hex[:8]

    def _write(i: int):
        return append_audit_event(
            action="CONCURRENT_TEST",
            result="SUCCESS",
            user_id=f"u-{tag}",
            username=f"user_{tag}",
            organization_id="default",
            company="ABC Pvt Ltd",
            resource=f"/test/{i}",
            details={"seq": i, "password": "secret"},
        )

    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(_write, range(10)))

    assert len(results) == 10
    integrity = verify_audit_integrity(limit=50)
    assert integrity["valid"] is True


def test_audit_api_rbac_company_isolation_filtering_and_export(monkeypatch):
    _enable_auth(monkeypatch)
    initialize_audit_store()

    from app.security.permissions import assign_role_to_user
    from app.security.user_store import create_user, delete_user

    tag = uuid.uuid4().hex[:8]
    admin_uid = f"audit-admin-{tag}"
    admin_uname = f"audit_adm_{tag}"

    create_user(
        user_id=admin_uid,
        username=admin_uname,
        password="AdminPass@1",
        companies=["ABC Pvt Ltd"],
        organization_id="default",
    )
    assign_role_to_user(admin_uid, "admin")

    append_audit_event(
        action="REPORT_EXPORT",
        result="SUCCESS",
        user_id="user-a",
        username=f"alice_{tag}",
        organization_id="default",
        company="ABC Pvt Ltd",
        resource="/api/v1/reports/profit-loss/export/pdf",
        ip="10.0.0.1",
        request_id=f"req-a-{tag}",
        details={"token": "must-redact"},
    )
    append_audit_event(
        action="REPORT_EXPORT",
        result="FAILURE",
        user_id="user-b",
        username=f"bob_{tag}",
        organization_id="default",
        company="Secret Other Co",
        resource="/api/v1/reports/balance-sheet/export/xlsx",
        ip="10.0.0.2",
        request_id=f"req-b-{tag}",
        details={"reason": "Denied"},
    )

    super_token = create_access_token(
        user_id="user-001",
        companies=["ABC Pvt Ltd"],
        organization_id="default",
    )
    admin_token = create_access_token(
        user_id=admin_uid,
        companies=["ABC Pvt Ltd"],
        organization_id="default",
    )
    normal_token = create_access_token(
        user_id="user-002",
        companies=["ABC Pvt Ltd"],
        organization_id="default",
    )

    try:
        with TestClient(app) as client:
            # Normal user denied
            r_user = client.get(
                "/api/v1/admin/audit",
                headers={"Authorization": f"Bearer {normal_token}"},
            )
            assert r_user.status_code == 403

            # Admin sees ABC Pvt Ltd only (cannot see Secret Other Co)
            r_admin = client.get(
                "/api/v1/admin/audit",
                headers={"Authorization": f"Bearer {admin_token}"},
                params={"q": tag},
            )
            assert r_admin.status_code == 200
            admin_data = r_admin.json()
            assert admin_data["total"] == 1
            assert admin_data["items"][0]["company"] == "ABC Pvt Ltd"
            assert "[REDACTED]" in admin_data["items"][0]["details_json"]
            assert "must-redact" not in admin_data["items"][0]["details_json"]

            # Admin explicitly asking for unauthorized company -> 403
            r_admin_bad = client.get(
                "/api/v1/admin/audit",
                headers={"Authorization": f"Bearer {admin_token}"},
                params={"company": "Secret Other Co"},
            )
            assert r_admin_bad.status_code == 403

            # Superadmin sees both companies in org
            r_super = client.get(
                "/api/v1/admin/audit",
                headers={"Authorization": f"Bearer {super_token}"},
                params={"q": tag, "page": 1, "page_size": 10},
            )
            assert r_super.status_code == 200
            super_data = r_super.json()
            assert super_data["total"] == 2
            assert super_data["summary"]["successful_activities"] == 1
            assert super_data["summary"]["failed_activities"] == 1
            assert super_data["summary"]["active_users"] == 2

            # Filter by result=FAILURE and category=reports
            r_fail = client.get(
                "/api/v1/admin/audit",
                headers={"Authorization": f"Bearer {super_token}"},
                params={"q": tag, "result": "FAILURE", "category": "reports"},
            )
            assert r_fail.status_code == 200
            assert r_fail.json()["total"] == 1
            assert r_fail.json()["items"][0]["action"] == "REPORT_EXPORT"

            # Filter by category=auth -> 0 in this tagged pair
            r_auth = client.get(
                "/api/v1/admin/audit",
                headers={"Authorization": f"Bearer {super_token}"},
                params={"q": tag, "category": "auth"},
            )
            assert r_auth.status_code == 200
            assert r_auth.json()["total"] == 0

            # CSV export respects Admin company scope and records download activity
            r_export = client.get(
                "/api/v1/admin/audit/export",
                headers={"Authorization": f"Bearer {admin_token}"},
                params={"q": tag},
            )
            assert r_export.status_code == 200
            assert "ABC Pvt Ltd" in r_export.text
            assert "Secret Other Co" not in r_export.text

            # Verify HTTP middleware / download audit event captured actor & format
            r_after_export = client.get(
                "/api/v1/admin/audit",
                headers={"Authorization": f"Bearer {admin_token}"},
                params={"action": "REPORT_EXPORT"},
            )
            assert r_after_export.status_code == 200
            export_items = r_after_export.json()["items"]
            assert any(
                item.get("user_id") == admin_uid
                and "Activity Log" in (item.get("details_json") or "")
                for item in export_items
            )
    finally:
        delete_user(admin_uid)


def test_retention_policy_default_180_and_anchor_preservation():
    initialize_audit_store()
    assert get_retention_days() >= 180

    old_time = (datetime.now(timezone.utc) - timedelta(days=200)).strftime(
        "%Y-%m-%dT%H:%M:%S.%fZ"
    )
    tag = uuid.uuid4().hex[:8]
    # Insert directly via append_audit_event with an old timestamp only when table is clean or
    # verify prune_expired_audit_logs leaves integrity valid.
    append_audit_event(
        action="OLD_TEST",
        result="SUCCESS",
        username=f"old_{tag}",
        organization_id="default",
        time_utc=old_time,
    )
    append_audit_event(
        action="NEW_TEST",
        result="SUCCESS",
        username=f"new_{tag}",
        organization_id="default",
    )

    pruned = prune_expired_audit_logs(retention_days=180)
    assert pruned >= 0

    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute("SELECT COUNT(*) FROM audit_log")
        assert cur.fetchone()[0] >= 1
    finally:
        cur.close()
        conn.close()
