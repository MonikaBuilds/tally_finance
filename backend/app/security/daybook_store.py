"""
Day Book review notes and saved filters (TFI-only data).

Tally is read-only for TFI, so any "checked" tick or comment an
accountant adds to a Day Book row must live in TFI's own MySQL tables,
never in Tally. This module stores:

- day_book_reviews  : the per-voucher Reviewed / Open tick (one row per
                      company + voucher), with who ticked it and when.
- day_book_comments : the comment thread on a voucher (one row per
                      comment, tied to the user and time).
- day_book_saved_filters : a user's named Day Book filter sets so a
                      commonly used view can be re-applied in one click.

Vouchers are identified the same way the rest of the app drills them:
(company, voucher_type, voucher_number, voucher_date, ledger_name).
That tuple is flattened into a stable `voucher_key` so one lookup is
enough on the frontend.
"""

import hashlib
import json
import uuid
from datetime import date, datetime

from app.security.db import get_connection

# Review states kept in day_book_reviews.status.
REVIEW_OPEN = "open"
REVIEW_REVIEWED = "reviewed"
REVIEW_STATUSES = (REVIEW_OPEN, REVIEW_REVIEWED)


def _norm(value) -> str:
    return str(value or "").strip().casefold()


def make_voucher_key(
    voucher_type: str | None,
    voucher_number: str | None,
    voucher_date: str | None,
    ledger_name: str | None,
) -> str:
    """
    Stable identity of a Day Book voucher for review / comment lookup.

    Mirrors the tuple every report drill-down uses, so the same voucher
    always maps to the same key regardless of what else changed.
    """
    return "|".join(
        (
            _norm(voucher_type),
            _norm(voucher_number),
            _norm(voucher_date),
            _norm(ledger_name),
        )
    )


def _voucher_hash(voucher_key: str) -> str:
    """
    Fixed-length SHA-256 of a voucher_key for indexed lookups.

    voucher_key is unbounded free text (up to 512 chars), and a composite
    UNIQUE index over organization_id + company_name + voucher_key exceeds
    MySQL's 3072-byte key limit under utf8mb4. The hash is a constant
    64 hex characters, so the unique/index constraints stay valid while
    the readable voucher_key is still stored for the API.
    """
    return hashlib.sha256(voucher_key.encode("utf-8")).hexdigest()


def _parse_date(value) -> date | None:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value

    text = str(value or "").strip()

    if not text:
        return None

    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def _iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def initialize_daybook_store() -> None:
    """Create the Day Book review / comment / saved-filter tables."""
    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS day_book_reviews (
                review_id VARCHAR(100) PRIMARY KEY,
                organization_id VARCHAR(100) NOT NULL,
                company_name VARCHAR(255) NOT NULL,
                voucher_hash CHAR(64) NOT NULL,
                voucher_key VARCHAR(512) NOT NULL,
                voucher_type VARCHAR(150) NOT NULL,
                voucher_number VARCHAR(100) NOT NULL,
                voucher_date DATE NULL,
                ledger_name VARCHAR(255) NOT NULL DEFAULT '',
                status VARCHAR(20) NOT NULL DEFAULT 'open',
                reviewed_by VARCHAR(100) NULL,
                reviewed_by_name VARCHAR(255) NULL,
                created_at DATETIME NOT NULL
                    DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL
                    DEFAULT CURRENT_TIMESTAMP,

                UNIQUE KEY uq_day_book_reviews (
                    organization_id,
                    company_name,
                    voucher_hash
                ),
                INDEX idx_day_book_reviews_date (
                    organization_id,
                    company_name,
                    voucher_date
                )
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS day_book_comments (
                comment_id VARCHAR(100) PRIMARY KEY,
                organization_id VARCHAR(100) NOT NULL,
                company_name VARCHAR(255) NOT NULL,
                voucher_hash CHAR(64) NOT NULL,
                voucher_key VARCHAR(512) NOT NULL,
                voucher_type VARCHAR(150) NOT NULL,
                voucher_number VARCHAR(100) NOT NULL,
                voucher_date DATE NULL,
                ledger_name VARCHAR(255) NOT NULL DEFAULT '',
                comment TEXT NOT NULL,
                created_by VARCHAR(100) NULL,
                created_by_name VARCHAR(255) NULL,
                created_at DATETIME NOT NULL
                    DEFAULT CURRENT_TIMESTAMP,

                INDEX idx_day_book_comments_voucher (
                    organization_id,
                    company_name,
                    voucher_hash
                ),
                INDEX idx_day_book_comments_date (
                    organization_id,
                    company_name,
                    voucher_date
                )
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS day_book_saved_filters (
                filter_id VARCHAR(100) PRIMARY KEY,
                organization_id VARCHAR(100) NOT NULL,
                user_id VARCHAR(100) NOT NULL,
                name VARCHAR(120) NOT NULL,
                company_name VARCHAR(255) NULL,
                params_json JSON NOT NULL,
                created_at DATETIME NOT NULL
                    DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL
                    DEFAULT CURRENT_TIMESTAMP,

                INDEX idx_day_book_saved_filters_user (
                    organization_id,
                    user_id
                )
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


def list_reviews(
    *,
    organization_id: str,
    company_name: str,
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict[str, dict]:
    """
    Reviewed / Open ticks for a company's vouchers in a date window,
    keyed by voucher_key.
    """
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    clauses = [
        "organization_id = %s",
        "company_name = %s",
    ]
    params: list = [organization_id, company_name]

    if from_date is not None:
        clauses.append("voucher_date >= %s")
        params.append(from_date)
    if to_date is not None:
        clauses.append("voucher_date <= %s")
        params.append(to_date)

    try:
        cursor.execute(
            f"""
            SELECT
                voucher_key,
                status,
                reviewed_by,
                reviewed_by_name,
                updated_at
            FROM day_book_reviews
            WHERE {' AND '.join(clauses)}
            """,
            tuple(params),
        )

        rows = cursor.fetchall()

    finally:
        cursor.close()
        connection.close()

    result: dict[str, dict] = {}

    for row in rows:
        if row["status"] == REVIEW_OPEN:
            # Open is the default; keep the payload small by omitting it.
            continue

        result[row["voucher_key"]] = {
            "status": row["status"],
            "reviewed_by": row["reviewed_by"],
            "reviewed_by_name": row["reviewed_by_name"],
            "updated_at": _iso(row["updated_at"]),
        }

    return result


def list_comments(
    *,
    organization_id: str,
    company_name: str,
    from_date: date | None = None,
    to_date: date | None = None,
    viewer_user_id: str | None = None,
) -> dict[str, list[dict]]:
    """Comment threads for a company's vouchers in a date window."""
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    clauses = [
        "organization_id = %s",
        "company_name = %s",
    ]
    params: list = [organization_id, company_name]

    if from_date is not None:
        clauses.append("voucher_date >= %s")
        params.append(from_date)
    if to_date is not None:
        clauses.append("voucher_date <= %s")
        params.append(to_date)

    try:
        cursor.execute(
            f"""
            SELECT
                comment_id,
                voucher_key,
                comment,
                created_by,
                created_by_name,
                created_at
            FROM day_book_comments
            WHERE {' AND '.join(clauses)}
            ORDER BY created_at ASC
            """,
            tuple(params),
        )

        rows = cursor.fetchall()

    finally:
        cursor.close()
        connection.close()

    grouped: dict[str, list[dict]] = {}

    for row in rows:
        grouped.setdefault(row["voucher_key"], []).append(
            {
                "comment_id": row["comment_id"],
                "comment": row["comment"],
                "created_by": row["created_by"],
                "created_by_name": row["created_by_name"],
                "created_at": _iso(row["created_at"]),
                # Only the author may delete a comment, so the page can
                # hide the delete control on other people's notes.
                "can_delete": bool(
                    viewer_user_id and row["created_by"] == viewer_user_id
                ),
            }
        )

    return grouped


def set_review_status(
    *,
    organization_id: str,
    company_name: str,
    voucher_type: str,
    voucher_number: str,
    voucher_date: str | None,
    ledger_name: str | None,
    status: str,
    user_id: str,
    username: str | None,
) -> dict:
    """
    Create or update the Reviewed / Open tick for one voucher.

    Returns the stored review (voucher_key + status + who/when).
    """
    if status not in REVIEW_STATUSES:
        raise ValueError("status must be 'open' or 'reviewed'")

    voucher_key = make_voucher_key(
        voucher_type, voucher_number, voucher_date, ledger_name
    )
    parsed_date = _parse_date(voucher_date)

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            INSERT INTO day_book_reviews (
                review_id,
                organization_id,
                company_name,
                voucher_hash,
                voucher_key,
                voucher_type,
                voucher_number,
                voucher_date,
                ledger_name,
                status,
                reviewed_by,
                reviewed_by_name,
                created_at,
                updated_at
            )
            VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            )
            ON DUPLICATE KEY UPDATE
                status = VALUES(status),
                reviewed_by = VALUES(reviewed_by),
                reviewed_by_name = VALUES(reviewed_by_name),
                voucher_date = VALUES(voucher_date),
                updated_at = CURRENT_TIMESTAMP
            """,
            (
                str(uuid.uuid4()),
                organization_id,
                company_name,
                _voucher_hash(voucher_key),
                voucher_key,
                (voucher_type or "").strip(),
                (voucher_number or "").strip(),
                parsed_date,
                (ledger_name or "").strip(),
                status,
                user_id,
                (username or "").strip() or None,
            ),
        )

        connection.commit()

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()

    return {
        "voucher_key": voucher_key,
        "status": status,
        "reviewed_by": user_id,
        "reviewed_by_name": (username or "").strip() or None,
    }


def add_comment(
    *,
    organization_id: str,
    company_name: str,
    voucher_type: str,
    voucher_number: str,
    voucher_date: str | None,
    ledger_name: str | None,
    comment: str,
    user_id: str,
    username: str | None,
) -> dict:
    """Append a comment to a voucher's thread."""
    text = (comment or "").strip()

    if not text:
        raise ValueError("comment is required")

    voucher_key = make_voucher_key(
        voucher_type, voucher_number, voucher_date, ledger_name
    )
    parsed_date = _parse_date(voucher_date)
    comment_id = str(uuid.uuid4())

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            INSERT INTO day_book_comments (
                comment_id,
                organization_id,
                company_name,
                voucher_hash,
                voucher_key,
                voucher_type,
                voucher_number,
                voucher_date,
                ledger_name,
                comment,
                created_by,
                created_by_name,
                created_at
            )
            VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                CURRENT_TIMESTAMP
            )
            """,
            (
                comment_id,
                organization_id,
                company_name,
                _voucher_hash(voucher_key),
                voucher_key,
                (voucher_type or "").strip(),
                (voucher_number or "").strip(),
                parsed_date,
                (ledger_name or "").strip(),
                text,
                user_id,
                (username or "").strip() or None,
            ),
        )

        cursor.execute(
            """
            SELECT created_at
            FROM day_book_comments
            WHERE comment_id = %s
            """,
            (comment_id,),
        )
        row = cursor.fetchone()

        connection.commit()

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()

    return {
        "comment_id": comment_id,
        "voucher_key": voucher_key,
        "comment": text,
        "created_by": user_id,
        "created_by_name": (username or "").strip() or None,
        "created_at": _iso(row["created_at"]) if row else None,
    }


def delete_comment(
    *,
    organization_id: str,
    comment_id: str,
    user_id: str,
) -> bool:
    """
    Delete one of the caller's own comments.

    Only the author may delete a comment, and only within their own
    organization. Returns True when a row was removed.
    """
    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            DELETE FROM day_book_comments
            WHERE comment_id = %s
              AND organization_id = %s
              AND created_by = %s
            """,
            (comment_id, organization_id, user_id),
        )

        deleted = cursor.rowcount > 0

        connection.commit()

        return deleted

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()


# ------------------------------------------------------------
# Saved filters
# ------------------------------------------------------------

# The Day Book filter fields a saved filter may store. Anything else is
# dropped, so a filter can never smuggle an unexpected value in.
SAVED_FILTER_FIELDS = (
    "from_date",
    "to_date",
    "voucher_type",
    "view",
    "basis",
    "search",
    "detailed",
)


def normalize_filter_params(params: dict | None) -> dict:
    """Keep only the known Day Book filter fields, as strings."""
    normalized: dict[str, str] = {}

    for field in SAVED_FILTER_FIELDS:
        value = (params or {}).get(field)

        if value is None or value is False:
            continue

        if value is True:
            normalized[field] = "1"
            continue

        text = str(value).strip()

        if text:
            normalized[field] = text

    return normalized


def list_saved_filters(
    *,
    organization_id: str,
    user_id: str,
    company_name: str | None = None,
) -> list[dict]:
    """
    The caller's saved Day Book filters.

    A filter saved without a company applies to any company; a filter
    saved for a specific company is only returned for that company.
    """
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    clauses = [
        "organization_id = %s",
        "user_id = %s",
    ]
    params: list = [organization_id, user_id]

    if company_name:
        clauses.append(
            "(company_name IS NULL OR company_name = %s)"
        )
        params.append(company_name)

    try:
        cursor.execute(
            f"""
            SELECT
                filter_id,
                name,
                company_name,
                params_json,
                created_at
            FROM day_book_saved_filters
            WHERE {' AND '.join(clauses)}
            ORDER BY created_at DESC
            """,
            tuple(params),
        )

        rows = cursor.fetchall()

    finally:
        cursor.close()
        connection.close()

    filters = []

    for row in rows:
        raw = row["params_json"]

        if isinstance(raw, (str, bytes, bytearray)):
            try:
                raw = json.loads(raw)
            except (ValueError, TypeError):
                raw = {}

        filters.append(
            {
                "filter_id": row["filter_id"],
                "name": row["name"],
                "company_name": row["company_name"],
                "params": normalize_filter_params(raw or {}),
                "created_at": _iso(row["created_at"]),
            }
        )

    return filters


def create_saved_filter(
    *,
    organization_id: str,
    user_id: str,
    name: str,
    company_name: str | None,
    params: dict | None,
) -> dict:
    """Store a named Day Book filter for the caller."""
    clean_name = (name or "").strip()

    if not clean_name:
        raise ValueError("name is required")

    normalized = normalize_filter_params(params)

    if not normalized:
        raise ValueError("at least one filter value is required")

    filter_id = str(uuid.uuid4())

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            INSERT INTO day_book_saved_filters (
                filter_id,
                organization_id,
                user_id,
                name,
                company_name,
                params_json,
                created_at,
                updated_at
            )
            VALUES (
                %s, %s, %s, %s, %s, %s,
                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            )
            """,
            (
                filter_id,
                organization_id,
                user_id,
                clean_name,
                (company_name or "").strip() or None,
                json.dumps(normalized),
            ),
        )

        connection.commit()

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()

    return {
        "filter_id": filter_id,
        "name": clean_name,
        "company_name": (company_name or "").strip() or None,
        "params": normalized,
    }


def delete_saved_filter(
    *,
    organization_id: str,
    user_id: str,
    filter_id: str,
) -> bool:
    """Delete one of the caller's saved filters."""
    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            DELETE FROM day_book_saved_filters
            WHERE filter_id = %s
              AND organization_id = %s
              AND user_id = %s
            """,
            (filter_id, organization_id, user_id),
        )

        deleted = cursor.rowcount > 0

        connection.commit()

        return deleted

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()
