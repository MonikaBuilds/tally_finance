"""
Tamper-evident Audit Trail package for Tally Financial Intelligence.
"""

from app.audit.context import audit_request_middleware, set_audit_actor
from app.audit.hash_chain import GENESIS_HASH, compute_event_hash, verify_hash_chain
from app.audit.redaction import sanitize_csv_cell, serialize_redacted_details
from app.audit.router import router as audit_router
from app.audit.service import record_audit_event
from app.audit.store import (
    append_audit_event,
    export_audit_logs,
    get_retention_days,
    initialize_audit_store,
    prune_expired_audit_logs,
    query_audit_logs,
    verify_audit_integrity,
)

__all__ = [
    "GENESIS_HASH",
    "append_audit_event",
    "audit_request_middleware",
    "audit_router",
    "compute_event_hash",
    "export_audit_logs",
    "get_retention_days",
    "initialize_audit_store",
    "prune_expired_audit_logs",
    "query_audit_logs",
    "record_audit_event",
    "sanitize_csv_cell",
    "serialize_redacted_details",
    "set_audit_actor",
    "verify_audit_integrity",
    "verify_hash_chain",
]
