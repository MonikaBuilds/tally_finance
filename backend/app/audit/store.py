"""
Append-only MySQL storage, indexes, hash-chained writes, querying, and retention
for the Audit Trail (`audit_log`).
"""

from __future__ import annotations

import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from mysql.connector import errors as mysql_errors

from app.audit.hash_chain import GENESIS_HASH, compute_event_hash, verify_hash_chain
from app.audit.redaction import serialize_redacted_details
from app.security.db import get_connection

logger = logging.getLogger(__name__)

_write_lock = threading.Lock()
_DEFAULT_RETENTION_DAYS = 180

_ALLOWED_SORT_COLUMNS = {
    "id": "id",
    "time_utc": "time_utc",
    "username": "username",
    "action": "action",
    "company": "company",
    "result": "result",
}

_CATEGORY_ACTIONS: dict[str, tuple[str, ...]] = {
    "auth": (
        "LOGIN_SUCCESS",
        "LOGIN_FAILED",
        "LOGIN_BLOCKED",
        "LOGOUT",
        "PASSWORD_CHANGE",
        "PASSWORD_RESET",
    ),
    "login": (
        "LOGIN_SUCCESS",
        "LOGIN_FAILED",
        "LOGIN_BLOCKED",
        "LOGOUT",
        "COMPANY_SWITCH",
    ),
    "downloads": (
        "REPORT_EXPORT",
    ),
    "add": (
        "USER_CREATE",
        "PERMISSION_ASSIGN",
        "COMPANY_SYNC",
    ),
    "updated": (
        "USER_STATUS_CHANGE",
        "USER_ROLE_CHANGE",
        "USER_COMPANIES_UPDATE",
        "PASSWORD_CHANGE",
        "PASSWORD_RESET",
    ),
    "delete": (
        "USER_DELETE",
        "PERMISSION_REMOVE",
    ),
    "user_management": (
        "USER_CREATE",
        "USER_STATUS_CHANGE",
        "USER_ROLE_CHANGE",
        "USER_COMPANIES_UPDATE",
        "PERMISSION_ASSIGN",
        "PERMISSION_REMOVE",
        "USER_DELETE",
        "COMPANY_SYNC",
    ),
    "reports": (
        "REPORT_EXPORT",
    ),
    "chatbot": (
        "CHATBOT_QUERY",
    ),
}

_INDEX_DEFINITIONS = (
    ("idx_audit_org_time", "(organization_id, time_utc)"),
    ("idx_audit_username", "(username)"),
    ("idx_audit_action", "(action)"),
    ("idx_audit_company", "(company)"),
    ("idx_audit_result", "(result)"),
    ("idx_audit_time", "(time_utc)"),
)


def get_retention_days() -> int:
    raw = (os.getenv("AUDIT_RETENTION_DAYS", "") or "").strip()
    try:
        parsed = int(raw) if raw else _DEFAULT_RETENTION_DAYS
    except ValueError:
        parsed = _DEFAULT_RETENTION_DAYS
    return max(_DEFAULT_RETENTION_DAYS, parsed)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def initialize_audit_store() -> None:
    """Create `audit_log`, `audit_chain_anchor`, and supporting indexes idempotently."""
    connection = get_connection()
    cursor = connection.cursor()
    try:
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_log (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                time_utc VARCHAR(32) NOT NULL,
                user_id VARCHAR(100) NULL,
                username VARCHAR(255) NULL,
                organization_id VARCHAR(100) NOT NULL DEFAULT 'default',
                company VARCHAR(255) NULL,
                action VARCHAR(80) NOT NULL,
                resource VARCHAR(255) NULL,
                ip VARCHAR(64) NULL,
                user_agent VARCHAR(512) NULL,
                request_id VARCHAR(100) NULL,
                result VARCHAR(32) NOT NULL,
                details_json TEXT NULL,
                previous_hash CHAR(64) NOT NULL,
                current_hash CHAR(64) NOT NULL
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_chain_anchor (
                anchor_id INT PRIMARY KEY,
                anchor_hash CHAR(64) NOT NULL,
                last_pruned_id BIGINT NOT NULL DEFAULT 0,
                updated_utc VARCHAR(32) NOT NULL
            )
            """
        )

        cursor.execute("SHOW INDEX FROM audit_log")
        existing_indexes = {row[2] for row in cursor.fetchall()}

        for index_name, columns_sql in _INDEX_DEFINITIONS:
            if index_name not in existing_indexes:
                cursor.execute(
                    f"CREATE INDEX {index_name} ON audit_log {columns_sql}"
                )

        connection.commit()
    finally:
        cursor.close()
        connection.close()


def _get_anchor_hash(cursor) -> str:
    cursor.execute(
        "SELECT anchor_hash FROM audit_chain_anchor WHERE anchor_id = 1 LIMIT 1"
    )
    row = cursor.fetchone()
    if row is None:
        return GENESIS_HASH
    if isinstance(row, dict):
        return row.get("anchor_hash") or GENESIS_HASH
    return row[0] or GENESIS_HASH


def append_audit_event(
    *,
    action: str,
    result: str,
    user_id: str | None = None,
    username: str | None = None,
    organization_id: str = "default",
    company: str | None = None,
    resource: str | None = None,
    ip: str | None = None,
    user_agent: str | None = None,
    request_id: str | None = None,
    details: dict[str, Any] | None = None,
    time_utc: str | None = None,
) -> dict[str, Any]:
    """
    Append a single tamper-evident record to `audit_log` (INSERT-only).

    Serialized via an in-process lock and MySQL `FOR UPDATE` row lock with
    deadlock retries so concurrent writes maintain an unbroken SHA-256 chain.
    """
    clean_action = (action or "UNKNOWN").strip()[:80]
    clean_result = (result or "SUCCESS").strip().upper()[:32]
    clean_org = (organization_id or "default").strip()[:100] or "default"
    clean_user_id = user_id.strip()[:100] if isinstance(user_id, str) and user_id.strip() else None
    clean_username = username.strip()[:255] if isinstance(username, str) and username.strip() else None
    clean_company = company.strip()[:255] if isinstance(company, str) and company.strip() else None
    clean_resource = resource.strip()[:255] if isinstance(resource, str) and resource.strip() else None
    clean_ip = ip.strip()[:64] if isinstance(ip, str) and ip.strip() else None
    clean_ua = user_agent.strip()[:512] if isinstance(user_agent, str) and user_agent.strip() else None
    clean_req_id = request_id.strip()[:100] if isinstance(request_id, str) and request_id.strip() else None
    details_json = serialize_redacted_details(details)
    event_time = time_utc or _utc_now_iso()

    for attempt in range(3):
        with _write_lock:
            connection = get_connection()
            cursor = connection.cursor(dictionary=True)
            try:
                cursor.execute(
                    "SELECT id, current_hash FROM audit_log ORDER BY id DESC LIMIT 1 FOR UPDATE"
                )
                last_row = cursor.fetchone()
                if last_row is not None:
                    previous_hash = last_row["current_hash"] or GENESIS_HASH
                else:
                    previous_hash = _get_anchor_hash(cursor)

                current_hash = compute_event_hash(
                    time_utc=event_time,
                    user_id=clean_user_id,
                    username=clean_username,
                    organization_id=clean_org,
                    company=clean_company,
                    action=clean_action,
                    resource=clean_resource,
                    ip=clean_ip,
                    user_agent=clean_ua,
                    request_id=clean_req_id,
                    result=clean_result,
                    details_json=details_json,
                    previous_hash=previous_hash,
                )

                cursor.execute(
                    """
                    INSERT INTO audit_log (
                        time_utc,
                        user_id,
                        username,
                        organization_id,
                        company,
                        action,
                        resource,
                        ip,
                        user_agent,
                        request_id,
                        result,
                        details_json,
                        previous_hash,
                        current_hash
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        event_time,
                        clean_user_id,
                        clean_username,
                        clean_org,
                        clean_company,
                        clean_action,
                        clean_resource,
                        clean_ip,
                        clean_ua,
                        clean_req_id,
                        clean_result,
                        details_json,
                        previous_hash,
                        current_hash,
                    ),
                )
                inserted_id = cursor.lastrowid
                connection.commit()

                return {
                    "id": inserted_id,
                    "time_utc": event_time,
                    "user_id": clean_user_id,
                    "username": clean_username,
                    "organization_id": clean_org,
                    "company": clean_company,
                    "action": clean_action,
                    "resource": clean_resource,
                    "ip": clean_ip,
                    "user_agent": clean_ua,
                    "request_id": clean_req_id,
                    "result": clean_result,
                    "details_json": details_json,
                    "previous_hash": previous_hash,
                    "current_hash": current_hash,
                }
            except mysql_errors.DatabaseError as exc:
                connection.rollback()
                if getattr(exc, "errno", None) in (1205, 1213) and attempt < 2:
                    time.sleep(0.03 * (attempt + 1))
                    continue
                raise
            except Exception:
                connection.rollback()
                raise
            finally:
                cursor.close()
                connection.close()

    raise RuntimeError("Failed to append audit event after retries.")


def verify_audit_integrity(*, limit: int | None = None) -> dict[str, Any]:
    """Verify the `audit_log` SHA-256 hash chain against its stored anchor."""
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        anchor_hash = _get_anchor_hash(cursor)
        if limit is not None and limit > 0:
            # Verify the most recent `limit` rows, anchored to the row before them if any.
            cursor.execute(
                """
                SELECT * FROM (
                    SELECT * FROM audit_log ORDER BY id DESC LIMIT %s
                ) sub
                ORDER BY id ASC
                """,
                (int(limit),),
            )
            rows = cursor.fetchall()
            if rows:
                first_id = rows[0]["id"]
                cursor.execute(
                    "SELECT current_hash FROM audit_log WHERE id < %s ORDER BY id DESC LIMIT 1",
                    (first_id,),
                )
                prior = cursor.fetchone()
                effective_anchor = prior["current_hash"] if prior else anchor_hash
            else:
                effective_anchor = anchor_hash
        else:
            cursor.execute("SELECT * FROM audit_log ORDER BY id ASC")
            rows = cursor.fetchall()
            effective_anchor = anchor_hash

        verification = verify_hash_chain(rows, anchor_hash=effective_anchor)
        verification["checked_at_utc"] = _utc_now_iso()
        return verification
    finally:
        cursor.close()
        connection.close()


def _build_where_clause(
    *,
    organization_id: str,
    is_superadmin: bool,
    allowed_companies: tuple[str, ...],
    actor_user_id: str | None = None,
    q: str | None = None,
    username: str | None = None,
    action: str | None = None,
    category: str | None = None,
    company: str | None = None,
    result: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> tuple[str, list[Any], bool]:
    clauses: list[str] = ["organization_id = %s", "action != 'REPORT_VIEW'"]
    params: list[Any] = [organization_id]

    if not is_superadmin:
        real_companies = [c for c in allowed_companies if c and c != "*"]
        if not real_companies:
            if actor_user_id:
                clauses.append("(company IS NULL AND user_id = %s)")
                params.append(actor_user_id)
            else:
                return "1 = 0", [], True
        else:
            placeholders = ", ".join(["%s"] * len(real_companies))
            if actor_user_id:
                clauses.append(
                    f"(company IN ({placeholders}) OR (company IS NULL AND user_id = %s))"
                )
                params.extend([*real_companies, actor_user_id])
            else:
                clauses.append(f"company IN ({placeholders})")
                params.extend(real_companies)

    if username and username.strip():
        clauses.append("username = %s")
        params.append(username.strip())

    if action and action.strip():
        clauses.append("action = %s")
        params.append(action.strip())

    if category and category.strip():
        cat_actions = _CATEGORY_ACTIONS.get(category.strip().lower())
        if cat_actions:
            placeholders = ", ".join(["%s"] * len(cat_actions))
            clauses.append(f"action IN ({placeholders})")
            params.extend(cat_actions)

    if company and company.strip():
        clauses.append("company = %s")
        params.append(company.strip())

    if result and result.strip():
        clauses.append("result = %s")
        params.append(result.strip().upper())

    if from_date and from_date.strip():
        clauses.append("time_utc >= %s")
        params.append(f"{from_date.strip()}T00:00:00.000000Z")

    if to_date and to_date.strip():
        clauses.append("time_utc <= %s")
        params.append(f"{to_date.strip()}T23:59:59.999999Z")

    if q and q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "("
            "username LIKE %s OR "
            "action LIKE %s OR "
            "resource LIKE %s OR "
            "company LIKE %s OR "
            "ip LIKE %s OR "
            "request_id LIKE %s OR "
            "details_json LIKE %s"
            ")"
        )
        params.extend([like] * 7)

    return " AND ".join(clauses), params, False


def query_audit_logs(
    *,
    organization_id: str,
    is_superadmin: bool,
    allowed_companies: tuple[str, ...],
    actor_user_id: str | None = None,
    page: int = 1,
    page_size: int = 20,
    q: str | None = None,
    username: str | None = None,
    action: str | None = None,
    category: str | None = None,
    company: str | None = None,
    result: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    sort_by: str = "id",
    sort_dir: str = "desc",
) -> dict[str, Any]:
    """Query paginated, filtered audit events + real summary metrics + filter options."""
    safe_page = max(1, int(page))
    safe_size = max(1, min(200, int(page_size)))
    offset = (safe_page - 1) * safe_size

    sort_col = _ALLOWED_SORT_COLUMNS.get(sort_by, "id")
    sort_order = "ASC" if str(sort_dir).lower() == "asc" else "DESC"

    where_sql, params, empty_scope = _build_where_clause(
        organization_id=organization_id,
        is_superadmin=is_superadmin,
        allowed_companies=allowed_companies,
        actor_user_id=actor_user_id,
        q=q,
        username=username,
        action=action,
        category=category,
        company=company,
        result=result,
        from_date=from_date,
        to_date=to_date,
    )

    summary_where_sql, summary_params, _ = _build_where_clause(
        organization_id=organization_id,
        is_superadmin=is_superadmin,
        allowed_companies=allowed_companies,
        actor_user_id=actor_user_id,
        q=q,
        username=username,
        company=company,
        from_date=from_date,
        to_date=to_date,
    )

    if empty_scope:
        return {
            "items": [],
            "total": 0,
            "page": safe_page,
            "page_size": safe_size,
            "summary": {
                "total_activities": 0,
                "successful_activities": 0,
                "failed_activities": 0,
                "active_users": 0,
                "downloads_count": 0,
                "changes_count": 0,
            },
            "filter_options": {"users": [], "actions": [], "companies": []},
            "integrity": verify_audit_integrity(limit=250),
            "retention_days": get_retention_days(),
        }

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        cursor.execute(
            f"SELECT COUNT(*) AS filtered_total FROM audit_log WHERE {where_sql}",
            tuple(params),
        )
        total = int((cursor.fetchone() or {}).get("filtered_total") or 0)

        cursor.execute(
            f"""
            SELECT
                COUNT(*) AS total_activities,
                SUM(CASE WHEN result = 'SUCCESS' THEN 1 ELSE 0 END) AS successful_activities,
                SUM(CASE WHEN result <> 'SUCCESS' THEN 1 ELSE 0 END) AS failed_activities,
                COUNT(DISTINCT NULLIF(COALESCE(user_id, username), '')) AS active_users,
                SUM(CASE WHEN action = 'REPORT_EXPORT' THEN 1 ELSE 0 END) AS downloads_count,
                SUM(
                    CASE WHEN action IN (
                        'USER_CREATE',
                        'USER_STATUS_CHANGE',
                        'USER_ROLE_CHANGE',
                        'USER_COMPANIES_UPDATE',
                        'PERMISSION_ASSIGN',
                        'PERMISSION_REMOVE',
                        'USER_DELETE',
                        'PASSWORD_CHANGE',
                        'PASSWORD_RESET',
                        'COMPANY_SYNC'
                    ) THEN 1 ELSE 0 END
                ) AS changes_count
            FROM audit_log
            WHERE {summary_where_sql}
            """,
            tuple(summary_params),
        )
        summary_row = cursor.fetchone() or {}
        summary_total = int(summary_row.get("total_activities") or 0)

        cursor.execute(
            f"""
            SELECT
                id,
                time_utc,
                user_id,
                username,
                organization_id,
                company,
                action,
                resource,
                ip,
                user_agent,
                request_id,
                result,
                details_json,
                previous_hash,
                current_hash
            FROM audit_log
            WHERE {where_sql}
            ORDER BY {sort_col} {sort_order}, id DESC
            LIMIT %s OFFSET %s
            """,
            tuple([*params, safe_size, offset]),
        )
        items = cursor.fetchall()

        # Scope filter dropdown options to the actor's base organization/company access.
        base_where, base_params, _ = _build_where_clause(
            organization_id=organization_id,
            is_superadmin=is_superadmin,
            allowed_companies=allowed_companies,
            actor_user_id=actor_user_id,
        )
        cursor.execute(
            f"SELECT DISTINCT username FROM audit_log WHERE {base_where} AND username IS NOT NULL ORDER BY username LIMIT 200",
            tuple(base_params),
        )
        users_opt = [r["username"] for r in cursor.fetchall() if r.get("username")]

        cursor.execute(
            f"SELECT DISTINCT action FROM audit_log WHERE {base_where} ORDER BY action LIMIT 200",
            tuple(base_params),
        )
        actions_opt = [r["action"] for r in cursor.fetchall() if r.get("action")]

        cursor.execute(
            f"SELECT DISTINCT company FROM audit_log WHERE {base_where} AND company IS NOT NULL ORDER BY company LIMIT 200",
            tuple(base_params),
        )
        companies_opt = [r["company"] for r in cursor.fetchall() if r.get("company")]

        return {
            "items": items,
            "total": total,
            "page": safe_page,
            "page_size": safe_size,
            "summary": {
                "total_activities": summary_total,
                "successful_activities": int(summary_row.get("successful_activities") or 0),
                "failed_activities": int(summary_row.get("failed_activities") or 0),
                "active_users": int(summary_row.get("active_users") or 0),
                "downloads_count": int(summary_row.get("downloads_count") or 0),
                "changes_count": int(summary_row.get("changes_count") or 0),
            },
            "filter_options": {
                "users": users_opt,
                "actions": actions_opt,
                "companies": companies_opt,
            },
            "integrity": verify_audit_integrity(limit=100),
            "retention_days": get_retention_days(),
        }
    finally:
        cursor.close()
        connection.close()


def export_audit_logs(
    *,
    organization_id: str,
    is_superadmin: bool,
    allowed_companies: tuple[str, ...],
    actor_user_id: str | None = None,
    q: str | None = None,
    username: str | None = None,
    action: str | None = None,
    category: str | None = None,
    company: str | None = None,
    result: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    max_rows: int = 5000,
) -> list[dict[str, Any]]:
    """Fetch filtered audit records for export while honoring RBAC & company scope."""
    where_sql, params, empty_scope = _build_where_clause(
        organization_id=organization_id,
        is_superadmin=is_superadmin,
        allowed_companies=allowed_companies,
        actor_user_id=actor_user_id,
        q=q,
        username=username,
        action=action,
        category=category,
        company=company,
        result=result,
        from_date=from_date,
        to_date=to_date,
    )
    if empty_scope:
        return []

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        cursor.execute(
            f"""
            SELECT
                id,
                time_utc,
                user_id,
                username,
                company,
                action,
                resource,
                ip,
                request_id,
                result,
                details_json
            FROM audit_log
            WHERE {where_sql}
            ORDER BY id DESC
            LIMIT %s
            """,
            tuple([*params, max(1, min(10000, int(max_rows)))]),
        )
        return cursor.fetchall()
    finally:
        cursor.close()
        connection.close()


def prune_expired_audit_logs(retention_days: int | None = None) -> int:
    """
    Prune audit records older than `retention_days` (default/min 180 days unless
    explicitly passed by tests) and advance the hash-chain anchor cleanly.
    """
    days = int(retention_days) if retention_days is not None else get_retention_days()
    if days < 1:
        raise ValueError("retention_days must be at least 1")

    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).strftime(
        "%Y-%m-%dT%H:%M:%S.%fZ"
    )

    with _write_lock:
        connection = get_connection()
        cursor = connection.cursor(dictionary=True)
        try:
            cursor.execute(
                """
                SELECT id, current_hash
                FROM audit_log
                WHERE time_utc < %s
                ORDER BY id DESC
                LIMIT 1
                FOR UPDATE
                """,
                (cutoff,),
            )
            last_expired = cursor.fetchone()
            if last_expired is None:
                connection.commit()
                return 0

            last_id = int(last_expired["id"])
            anchor_hash = last_expired["current_hash"]
            now_utc = _utc_now_iso()

            cursor.execute(
                """
                INSERT INTO audit_chain_anchor (anchor_id, anchor_hash, last_pruned_id, updated_utc)
                VALUES (1, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    anchor_hash = VALUES(anchor_hash),
                    last_pruned_id = VALUES(last_pruned_id),
                    updated_utc = VALUES(updated_utc)
                """,
                (anchor_hash, last_id, now_utc),
            )

            cursor.execute("DELETE FROM audit_log WHERE id <= %s", (last_id,))
            deleted_count = int(cursor.rowcount or 0)
            connection.commit()
            return deleted_count
        except Exception:
            connection.rollback()
            raise
        finally:
            cursor.close()
            connection.close()
