"""
Secret redaction and CSV export sanitization utilities for the Audit Trail.
"""

from __future__ import annotations

import json
from typing import Any

_SENSITIVE_KEY_FRAGMENTS = (
    "password",
    "passwd",
    "secret",
    "token",
    "cookie",
    "authorization",
    "csrf",
    "hash",
    "session_id",
    "api_key",
)

_MAX_STR_LEN = 500
_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _is_sensitive_key(key: str) -> bool:
    lowered = key.strip().casefold()
    return any(fragment in lowered for fragment in _SENSITIVE_KEY_FRAGMENTS)


def redact_value(value: Any, *, _depth: int = 0) -> Any:
    """Recursively scrub secrets and normalize values for JSON storage."""
    if _depth > 6:
        return "[TRUNCATED]"

    if value is None or isinstance(value, (bool, int, float)):
        return value

    if isinstance(value, str):
        if len(value) > _MAX_STR_LEN:
            return value[:_MAX_STR_LEN] + "..."
        return value

    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            key_str = str(k)
            if _is_sensitive_key(key_str):
                cleaned[key_str] = "[REDACTED]"
            else:
                cleaned[key_str] = redact_value(v, _depth=_depth + 1)
        return cleaned

    if isinstance(value, (list, tuple, set)):
        return [redact_value(item, _depth=_depth + 1) for item in list(value)[:50]]

    return redact_value(str(value), _depth=_depth + 1)


def serialize_redacted_details(details: dict[str, Any] | None) -> str | None:
    """Redact and serialize event details into deterministic JSON."""
    if not details:
        return None
    scrubbed = redact_value(details)
    return json.dumps(scrubbed, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sanitize_csv_cell(value: Any) -> str:
    """Protect exported CSV cells against spreadsheet formula injection."""
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in _CSV_FORMULA_PREFIXES:
        return f"'{text}"
    return text
