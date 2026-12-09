"""
SHA-256 hash chaining and tamper-evident integrity verification for audit_log.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

GENESIS_HASH = "0" * 64


def compute_event_hash(
    *,
    time_utc: str,
    user_id: str | None,
    username: str | None,
    organization_id: str,
    company: str | None,
    action: str,
    resource: str | None,
    ip: str | None,
    user_agent: str | None,
    request_id: str | None,
    result: str,
    details_json: str | None,
    previous_hash: str,
) -> str:
    """Compute deterministic SHA-256 hash over immutable event fields + previous_hash."""
    payload = {
        "time_utc": time_utc or "",
        "user_id": user_id or "",
        "username": username or "",
        "organization_id": organization_id or "default",
        "company": company or "",
        "action": action or "",
        "resource": resource or "",
        "ip": ip or "",
        "user_agent": user_agent or "",
        "request_id": request_id or "",
        "result": result or "",
        "details_json": details_json or "",
        "previous_hash": previous_hash or GENESIS_HASH,
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def verify_hash_chain(
    rows: list[dict[str, Any]],
    *,
    anchor_hash: str = GENESIS_HASH,
) -> dict[str, Any]:
    """
    Verify an ordered (ascending by `id`) slice of audit_log rows.

    Detects:
    - Modified fields (recomputed SHA-256 != stored current_hash)
    - Broken links / deleted middle rows (stored previous_hash != expected prior hash)
    """
    if not rows:
        return {
            "valid": True,
            "checked_count": 0,
            "broken_at_id": None,
            "reason": None,
        }

    expected_prev = anchor_hash or GENESIS_HASH

    for row in rows:
        row_id = row.get("id")
        stored_prev = row.get("previous_hash") or ""
        stored_curr = row.get("current_hash") or ""

        if stored_prev != expected_prev:
            return {
                "valid": False,
                "checked_count": rows.index(row) + 1,
                "broken_at_id": row_id,
                "reason": (
                    f"Chain link mismatch at audit record #{row_id}: "
                    "a prior record may have been deleted or reordered."
                ),
            }

        recomputed = compute_event_hash(
            time_utc=row.get("time_utc") or "",
            user_id=row.get("user_id"),
            username=row.get("username"),
            organization_id=row.get("organization_id") or "default",
            company=row.get("company"),
            action=row.get("action") or "",
            resource=row.get("resource"),
            ip=row.get("ip"),
            user_agent=row.get("user_agent"),
            request_id=row.get("request_id"),
            result=row.get("result") or "",
            details_json=row.get("details_json"),
            previous_hash=stored_prev,
        )

        if recomputed != stored_curr:
            return {
                "valid": False,
                "checked_count": rows.index(row) + 1,
                "broken_at_id": row_id,
                "reason": (
                    f"Hash mismatch at audit record #{row_id}: "
                    "record contents were modified after insertion."
                ),
            }

        expected_prev = stored_curr

    return {
        "valid": True,
        "checked_count": len(rows),
        "broken_at_id": None,
        "reason": None,
    }
