"""
Append-only audit log (S1 foundation, used now for export controls / S8).

Every export writes one row here: who, which report, which company, the
period, the file type and the outcome. Nothing in this module ever edits
or deletes a row - the table is a diary.

The table follows the roadmap's starter schema so S1 can build on the
same table later. Writes are best-effort: a failed audit insert must
never block a report download, so callers log and move on.
"""

import json
import logging
import uuid
from datetime import datetime, timezone

from app.security.db import get_connection

logger = logging.getLogger(__name__)

ACTION_EXPORT = "EXPORT"

RESULT_SUCCESS = "success"
RESULT_DENIED = "denied"
RESULT_ERROR = "error"


def initialize_audit_store() -> None:
    """Create the audit_log table if it does not exist."""
    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_log (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                occurred_at DATETIME(3) NOT NULL
                    DEFAULT CURRENT_TIMESTAMP(3),
                user_id VARCHAR(100) NULL,
                username VARCHAR(255) NULL,
                organization_id VARCHAR(100) NULL,
                company_name VARCHAR(255) NULL,
                action VARCHAR(80) NOT NULL,
                resource VARCHAR(255) NULL,
                result VARCHAR(16) NOT NULL,
                ip_address VARCHAR(45) NULL,
                user_agent VARCHAR(255) NULL,
                request_id CHAR(36) NULL,
                details_json JSON NULL,

                INDEX idx_audit_occurred (occurred_at),
                INDEX idx_audit_user (user_id, occurred_at),
                INDEX idx_audit_action (action, occurred_at)
            )
            """
        )

        connection.commit()

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()


def record_event(
    *,
    action: str,
    result: str,
    user_id: str | None = None,
    username: str | None = None,
    organization_id: str | None = None,
    company_name: str | None = None,
    resource: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    details: dict | None = None,
) -> bool:
    """
    Append one audit row. Returns True on success, False otherwise.

    Never raises: audit persistence must not break the action it records.
    """
    connection = None
    cursor = None

    try:
        connection = get_connection()
        cursor = connection.cursor()

        cursor.execute(
            """
            INSERT INTO audit_log (
                occurred_at,
                user_id,
                username,
                organization_id,
                company_name,
                action,
                resource,
                result,
                ip_address,
                user_agent,
                request_id,
                details_json
            )
            VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s
            )
            """,
            (
                # Naive UTC: MySQL DATETIME has no timezone, matching the
                # convention the rest of the stores use.
                datetime.now(timezone.utc).replace(tzinfo=None),
                (user_id or "").strip() or None,
                _clip(username, 255),
                (organization_id or "").strip() or None,
                _clip(company_name, 255),
                (action or "UNKNOWN").strip()[:80],
                _clip(resource, 255),
                (result or RESULT_SUCCESS).strip()[:16],
                _clip(ip_address, 45),
                _clip(user_agent, 255),
                str(uuid.uuid4()),
                json.dumps(details or {}, default=str),
            ),
        )

        connection.commit()
        return True

    except Exception:
        logger.warning("Unable to write audit log row", exc_info=True)
        if connection is not None:
            try:
                connection.rollback()
            except Exception:
                pass
        return False

    finally:
        if cursor is not None:
            cursor.close()
        if connection is not None:
            connection.close()


def list_events(*, limit: int = 100) -> list[dict]:
    """Most recent audit rows (newest first). Used by tests / future admin UI."""
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            SELECT
                id,
                occurred_at,
                user_id,
                username,
                organization_id,
                company_name,
                action,
                resource,
                result,
                ip_address,
                user_agent,
                details_json
            FROM audit_log
            ORDER BY id DESC
            LIMIT %s
            """,
            (max(1, min(int(limit or 100), 1000)),),
        )

        return cursor.fetchall()

    finally:
        cursor.close()
        connection.close()


def _clip(value, limit: int):
    if value is None:
        return None
    text = str(value).strip()
    return text[:limit] if text else None
