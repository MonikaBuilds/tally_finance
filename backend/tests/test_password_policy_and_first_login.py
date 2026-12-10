from __future__ import annotations

import uuid
import pytest
from fastapi.testclient import TestClient

from app.auth_password import validate_password, validate_username
from app.main import app
from app.security.auth import create_access_token, invalidate_user_state
from app.security.db import get_connection
from app.security.user_store import delete_user


def _enable_auth(monkeypatch):
    monkeypatch.setenv("CHAT_AUTH_ENABLED", "true")
    monkeypatch.setenv(
        "CHAT_JWT_SECRET",
        "test-chatbot-jwt-secret-key-that-is-long-enough-123456",
    )
    monkeypatch.setenv("CHAT_JWT_ALGORITHM", "HS256")


def _cleanup_user(user_id: str, username: str) -> None:
    delete_user(user_id)
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            "DELETE FROM users WHERE username = %s OR user_id = %s",
            (username, user_id),
        )
        conn.commit()
    finally:
        cur.close()
        conn.close()
    invalidate_user_state(user_id)


def test_password_policy_enforces_8_to_16_industry_standard():
    # Too short / too long / spaces / missing classes
    with pytest.raises(ValueError, match="8 to 16"):
        validate_password("Ab1!xyz")
    with pytest.raises(ValueError, match="8 to 16"):
        validate_password("Abcdef1!Abcdef1!x")
    with pytest.raises(ValueError, match="spaces"):
        validate_password("Abcd 1234!")
    with pytest.raises(ValueError, match="uppercase"):
        validate_password("abcd1234!")
    with pytest.raises(ValueError, match="lowercase"):
        validate_password("ABCD1234!")
    with pytest.raises(ValueError, match="number"):
        validate_password("Abcdefgh!")
    with pytest.raises(ValueError, match="special"):
        validate_password("Abcd1234")
    with pytest.raises(ValueError, match="same as your username"):
        validate_password("Mansi@123", username="mansi@123")
    with pytest.raises(ValueError, match="different"):
        validate_password("Valid@123", current_password="Valid@123")

    assert validate_password("Valid@123", username="mansi") == "Valid@123"
    assert validate_password("A1b2c3d4!@#$%^&*") == "A1b2c3d4!@#$%^&*"


def test_username_policy_rejects_spaces_and_bad_chars():
    with pytest.raises(ValueError, match="spaces"):
        validate_username("john doe")
    with pytest.raises(ValueError, match="3 to 50"):
        validate_username("ab")
    with pytest.raises(ValueError, match="only contain"):
        validate_username("user@name!")
    assert validate_username("  mansi_01  ") == "mansi_01"


def test_first_login_password_change_enforcement_and_reset_flow(monkeypatch):
    _enable_auth(monkeypatch)

    admin_token = create_access_token(
        user_id="user-001",
        companies=["ABC Pvt Ltd"],
        organization_id="default",
    )

    uid = f"first-login-{uuid.uuid4().hex[:8]}"
    uname = f"fl_{uuid.uuid4().hex[:8]}"
    temp_pw = "TempPass@1"
    new_pw = "StrongNew@2"
    reset_pw = "ResetPass@3"

    _cleanup_user(uid, uname)

    try:
        with TestClient(app) as client:
            # 1. Admin creates user with weak password -> rejected 400
            bad_res = client.post(
                "/api/v1/admin/users",
                headers={"Authorization": f"Bearer {admin_token}"},
                json={
                    "user_id": uid,
                    "username": uname,
                    "password": "password",
                    "companies": ["ABC Pvt Ltd"],
                    "role_name": "user",
                },
            )
            assert bad_res.status_code == 400

            # 2. Admin creates user with valid 8-16 char password -> marked must_change_password
            create_res = client.post(
                "/api/v1/admin/users",
                headers={"Authorization": f"Bearer {admin_token}"},
                json={
                    "user_id": uid,
                    "username": uname,
                    "password": temp_pw,
                    "companies": ["ABC Pvt Ltd"],
                    "role_name": "user",
                },
            )
            assert create_res.status_code == 201
            assert create_res.json()["must_change_password"] is True

            # 3. User signs in -> receives must_change_password=True
            login_res = client.post(
                "/api/v1/auth/login",
                json={"username": uname, "password": temp_pw},
            )
            assert login_res.status_code == 200
            assert login_res.json()["must_change_password"] is True

            # 4. /auth/me works and reports must_change_password=True
            me_res = client.get("/api/v1/auth/me")
            assert me_res.status_code == 200
            assert me_res.json()["must_change_password"] is True

            # 5. Protected dashboard/app API is blocked with 403 until password is changed
            blocked_res = client.get("/api/v1/dashboard/summary")
            assert blocked_res.status_code == 403
            assert blocked_res.headers.get("X-Auth-Action") == "PASSWORD_CHANGE_REQUIRED"

            # 6. Changing password with wrong current password MUST fail with 400
            # and keep must_change_password=True
            csrf_token = client.cookies.get("csrf_token", "")
            wrong_old = client.post(
                "/api/v1/auth/change-password",
                headers={"X-CSRF-Token": csrf_token},
                json={"current_password": "WrongOld@1", "new_password": new_pw},
            )
            assert wrong_old.status_code == 400
            assert "incorrect" in wrong_old.json()["detail"].lower()
            assert client.get("/api/v1/auth/me").json()["must_change_password"] is True

            # 6b. Changing password to weak or >16 char fails with 400
            weak_change = client.post(
                "/api/v1/auth/change-password",
                headers={"X-CSRF-Token": csrf_token},
                json={"current_password": temp_pw, "new_password": "TooLongPassword12345!"},
            )
            assert weak_change.status_code == 400

            # 7. Valid 8-16 char change succeeds and clears must_change_password
            ok_change = client.post(
                "/api/v1/auth/change-password",
                headers={"X-CSRF-Token": csrf_token},
                json={"current_password": temp_pw, "new_password": new_pw},
            )
            assert ok_change.status_code == 200
            assert ok_change.json()["must_change_password"] is False

            me_after = client.get("/api/v1/auth/me")
            assert me_after.status_code == 200
            assert me_after.json()["must_change_password"] is False

            # 8. Dashboard route is no longer blocked by PASSWORD_CHANGE_REQUIRED
            after_res = client.get("/api/v1/dashboard/summary")
            assert after_res.headers.get("X-Auth-Action") != "PASSWORD_CHANGE_REQUIRED"

            # 9. Admin resets user's password -> re-enables must_change_password
            client.cookies.clear()
            reset_res = client.post(
                f"/api/v1/admin/users/{uid}/reset-password",
                headers={"Authorization": f"Bearer {admin_token}"},
                json={"new_password": reset_pw},
            )
            assert reset_res.status_code == 200
            assert reset_res.json()["must_change_password"] is True

            relogin_res = client.post(
                "/api/v1/auth/login",
                json={"username": uname, "password": reset_pw},
            )
            assert relogin_res.status_code == 200
            assert relogin_res.json()["must_change_password"] is True
    finally:
        _cleanup_user(uid, uname)


def test_login_rate_limiter_normalizes_whitespace_and_case(monkeypatch):
    _enable_auth(monkeypatch)
    from app.security.login_limiter import LOGIN_MAX_ATTEMPTS, login_rate_limiter

    base_user = f"rl_{uuid.uuid4().hex[:8]}"
    variants = [
        base_user,
        f" {base_user}",
        f"{base_user} ",
        base_user.upper(),
        f"  {base_user.upper()}  ",
    ]
    try:
        with TestClient(app) as client:
            statuses = []
            for idx in range(LOGIN_MAX_ATTEMPTS + 1):
                candidate = variants[idx % len(variants)]
                res = client.post(
                    "/api/v1/auth/login",
                    json={"username": candidate, "password": "WrongPassword1!"},
                )
                statuses.append(res.status_code)
            assert statuses[-1] == 429
    finally:
        login_rate_limiter.reset("testclient", base_user)
