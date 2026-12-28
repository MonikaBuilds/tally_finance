"""
Reports API package modularized into domain routers:
- financial: Profit & Loss, Balance Sheet, Trial Balance, Group Summary
- ledgers: Ledger report, voucher detail, ledger lists
- outstandings: Receivables, Payables, Bill allocations, Pending Invoices
- inventory: Stock Summary, Godowns, Groups, Categories, Movement, Registers
"""

import re

from fastapi import APIRouter, Depends, HTTPException, Request, status
from starlette.concurrency import run_in_threadpool

from app.security.auth import UserContext, get_current_user
from app.security.config import get_auth_settings
import app.security.permissions as _permissions
from app.security.permissions import require_permission
from app.security.export_guard import export_guard

# Re-export all common helpers, constants, and column definitions
from app.api.reports.common import (
    _resolve_org_id,
    _cached_report,
    _period_label,
    _as_rows,
    _pl_rows_to_two_columns,
    _download_headers,
    _check_format,
    _safe_name,
    _spec_response,
    _export_response,
    _fmt_period,
    _check_period,
    LEDGER_COLUMNS,
    PROFIT_LOSS_COLUMNS,
    TRIAL_BALANCE_COLUMNS,
    BALANCE_SHEET_COLUMNS,
    BILLS_COLUMNS,
    STOCK_SUMMARY_COLUMNS,
    STOCK_GROUP_COLUMNS,
    STOCK_CATEGORY_COLUMNS,
    GODOWN_COLUMNS,
    STOCK_MOVEMENT_COLUMNS,
    STOCK_VALUATION_COLUMNS,
    NEGATIVE_STOCK_COLUMNS,
    PENDING_INVOICES_COLUMNS,
    INVENTORY_REGISTER_COLUMNS,
)

# Re-export Tally service fetchers for backward compatibility
from app.tally.service import (
    fetch_profit_loss,
    fetch_group_summary,
    fetch_trial_balance,
    fetch_balance_sheet,
    fetch_balance_sheet_report,
    fetch_bill_allocations,
    fetch_bills_receivable,
    fetch_bills_payable,
    fetch_ledger_list,
    fetch_ledger_report,
    fetch_voucher_detail,
    fetch_stock_summary,
    fetch_stock_item,
    fetch_stock_groups,
    fetch_stock_categories,
    fetch_godowns,
    fetch_stock_movement,
    fetch_stock_valuation,
    fetch_negative_stock,
    fetch_inventory_register,
    fetch_stock_group_items,
    fetch_inventory_voucher_detail,
    fetch_stock_group_summary,
    fetch_stock_category_summary,
    fetch_godown_summary,
    fetch_stock_item_monthly,
    fetch_stock_item_vouchers,
    fetch_sales_bills_pending,
    fetch_register_months,
    fetch_register_voucher_list,
    fetch_godown_item_monthly,
)

# Import sub-routers
from app.api.reports.financial import router as financial_router
from app.api.reports.cash_flow import router as cash_flow_router
from app.api.reports.exceptions import router as exceptions_router
from app.api.reports.gst import router as gst_router
from app.api.reports.msme import router as msme_router
from app.api.reports.tds import router as tds_router
from app.api.reports.funds_flow import router as funds_flow_router
from app.api.reports.ratio_analysis import router as ratio_analysis_router
from app.api.reports.ledgers import router as ledgers_router
from app.api.reports.outstandings import router as outstandings_router
from app.api.reports.inventory import router as inventory_router
from app.api.reports.account_books import router as account_books_router
from app.api.reports.tax_center import router as tax_center_router

# Unified reports router for main application inclusion
# Every report also needs the matching permission category, not only
# access to the company (RBAC was previously enforced only in the chatbot).
# The export guard is listed LAST so a user lacking the category (e.g. an
# inventory-only user on a financial report) is refused with the category
# message fhttps://github.com/MonikaBuilds/tally_finance/pull/55/conflict?name=backend%252Fapp%252Fapi%252Freports%252F__init__.py&ancestor_oid=8957110c1a8b0a276cf767f7bfc20cde599cabd8&base_oid=4b3fd1161b437fbca651251bf320c6c750fdff7e&head_oid=99702d817866c4035b1cbb2b2b4b4a304e4ce088irst; only users who pass the category check reach the export
# permission / daily-limit gate.
_REPORT_PATH_PERMISSIONS: tuple[tuple[str, str | tuple[str, ...]], ...] = (
    ("/cash-flow", "cash_flow"),
    ("/funds-flow", "funds_flow"),
    ("/account-books", "account_books"),
    ("/inventory-register", "inventory_books"),
    ("/exception-reports", "exception_reports"),
    ("/negative-ledgers", ("exception_reports", "ledger")),
    ("/ratio-analysis", "ratio_analysis"),
    ("/profit-loss", "profit_loss"),
    ("/group-summary", ("profit_loss", "account_books", "balance_sheet", "ratio_analysis")),
    ("/balance-sheet", "balance_sheet"),
    ("/trial-balance", "trial_balance"),
    ("/gst", "trial_balance"),
    ("/msme", "trial_balance"),
    ("/tds", "trial_balance"),
    ("/tax-center", "tax_center"),
    ("/day-book", "day_book"),
    ("/ledgers", "ledger"),
    ("/ledger", "ledger"),
    ("/voucher", ("ledger", "account_books", "cash_flow", "funds_flow", "day_book", "exception_reports")),
    ("/receivables", "receivables"),
    ("/payables", "payables"),
    ("/pending-invoices", "pending_invoices"),
    ("/bill-allocations", "pending_invoices"),
)


def _resolve_accepted_permissions_for_path(
    path: str, default_code: str
) -> tuple[str, ...]:
    clean = (path or "").lower()
    for prefix, perm_codes in _REPORT_PATH_PERMISSIONS:
        # Match complete path segments so "/voucher" does not capture "/vouchers".
        if re.search(rf"{re.escape(prefix)}(?:/|$)", clean):
            return (perm_codes,) if isinstance(perm_codes, str) else perm_codes
    return (default_code,)


def _resolve_report_permission_for_path(path: str, default_code: str) -> str:
    return _resolve_accepted_permissions_for_path(path, default_code)[0]


def _require_report_permission(default_code: str):
    async def _dependency(
        request: Request,
        current_user: UserContext = Depends(get_current_user),
    ) -> UserContext:
        if not get_auth_settings().auth_enabled:
            return current_user

        accepted_codes = _resolve_accepted_permissions_for_path(
            request.url.path, default_code
        )
        primary_code = accepted_codes[0]

        def _check_access() -> bool:
            # Admins and superadmins keep full access; standard users must
            # hold the exact report toggle. The legacy `financial` bundle
            # must not silently unlock a report the admin turned off.
            if (
                _permissions.is_superadmin(current_user.user_id)
                or _permissions.is_admin(current_user.user_id)
            ):
                return True
            return any(
                _permissions.user_has_explicit_permission(
                    current_user.user_id,
                    perm_code,
                )
                for perm_code in accepted_codes
            )

        allowed = await run_in_threadpool(_check_access)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"You do not have the '{primary_code}' "
                    "permission required for this information."
                ),
            )
        return current_user

    _dependency.__name__ = f"require_{default_code}_report_permission"
    return _dependency


_financial = [
    Depends(_require_report_permission("profit_loss")),
    Depends(require_permission("sensitive_data")),
    Depends(export_guard),
]
# Receivables / payables / pending invoices are report-toggle data, not
# `sensitive_data`-gated P&L figures. This matches the dashboard and the
# AI Assistant rules, so granting only "Receivables" is enough to open it.
_outstandings = [
    Depends(_require_report_permission("receivables")),
    Depends(export_guard),
]
_inventory = [
    Depends(_require_report_permission("inventory_books")),
    Depends(export_guard),
]

router = APIRouter()
router.include_router(financial_router, dependencies=_financial)
router.include_router(cash_flow_router, dependencies=_financial)
router.include_router(exceptions_router, dependencies=_financial)
router.include_router(funds_flow_router, dependencies=_financial)
router.include_router(ratio_analysis_router, dependencies=_financial)
router.include_router(ledgers_router, dependencies=_financial)
router.include_router(account_books_router, dependencies=_financial)
router.include_router(tax_center_router, dependencies=_financial)
router.include_router(gst_router, dependencies=_financial)
router.include_router(msme_router, dependencies=_financial)
router.include_router(tds_router, dependencies=_financial)
router.include_router(outstandings_router, dependencies=_outstandings)
router.include_router(inventory_router, dependencies=_inventory)

__all__ = [
    "router",
    "financial_router",
    "ledgers_router",
    "outstandings_router",
    "inventory_router",
    "account_books_router",
    "tax_center_router",
    "_resolve_org_id",
    "_cached_report",
    "_period_label",
    "_as_rows",
    "_pl_rows_to_two_columns",
    "_download_headers",
    "_check_format",
    "_safe_name",
    "_spec_response",
    "_export_response",
    "_fmt_period",
    "_check_period",
    "LEDGER_COLUMNS",
    "PROFIT_LOSS_COLUMNS",
    "TRIAL_BALANCE_COLUMNS",
    "BALANCE_SHEET_COLUMNS",
    "BILLS_COLUMNS",
    "STOCK_SUMMARY_COLUMNS",
    "STOCK_GROUP_COLUMNS",
    "STOCK_CATEGORY_COLUMNS",
    "GODOWN_COLUMNS",
    "STOCK_MOVEMENT_COLUMNS",
    "STOCK_VALUATION_COLUMNS",
    "NEGATIVE_STOCK_COLUMNS",
    "PENDING_INVOICES_COLUMNS",
    "INVENTORY_REGISTER_COLUMNS",
    "fetch_profit_loss",
    "fetch_group_summary",
    "fetch_trial_balance",
    "fetch_balance_sheet",
    "fetch_balance_sheet_report",
    "fetch_bill_allocations",
    "fetch_bills_receivable",
    "fetch_bills_payable",
    "fetch_ledger_list",
    "fetch_ledger_report",
    "fetch_voucher_detail",
    "fetch_stock_summary",
    "fetch_stock_item",
    "fetch_stock_groups",
    "fetch_stock_categories",
    "fetch_godowns",
    "fetch_stock_movement",
    "fetch_stock_valuation",
    "fetch_negative_stock",
    "fetch_inventory_register",
    "fetch_stock_group_items",
    "fetch_inventory_voucher_detail",
    "fetch_stock_group_summary",
    "fetch_stock_category_summary",
    "fetch_godown_summary",
    "fetch_stock_item_monthly",
    "fetch_stock_item_vouchers",
    "fetch_sales_bills_pending",
    "fetch_register_months",
    "fetch_register_voucher_list",
    "fetch_godown_item_monthly",
]

