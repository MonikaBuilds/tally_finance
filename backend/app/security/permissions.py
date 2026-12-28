from fastapi import Depends, HTTPException, status
from starlette.concurrency import run_in_threadpool

from app.security.auth import (
    UserContext,
    get_current_user,
)
from app.security.config import get_auth_settings
from app.security.db import get_connection


def has_role(
    user_id: str,
    role_name: str,
) -> bool:
    """
    Return True when the user has the requested role.
    """
    clean_user_id = user_id.strip()
    clean_role_name = role_name.strip()

    if not clean_user_id or not clean_role_name:
        return False

    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            SELECT 1
            FROM user_roles ur
            INNER JOIN roles r
                ON r.role_id = ur.role_id
            WHERE ur.user_id = %s
              AND r.role_name = %s
            LIMIT 1
            """,
            (
                clean_user_id,
                clean_role_name,
            ),
        )

        return cursor.fetchone() is not None

    finally:
        cursor.close()
        connection.close()


def is_superadmin(
    user_id: str,
) -> bool:
    """
    Return True when the user has the superadmin role.
    """
    return has_role(
        user_id,
        "superadmin",
    )


def is_admin(
    user_id: str,
) -> bool:
    """
    Return True when the user has the admin role.
    """
    return has_role(
        user_id,
        "admin",
    )

def can_manage_role(
    manager_user_id: str,
    target_role_name: str,
) -> bool:
    """
    Return True when the manager is allowed
    to create a user with the requested role.

    Superadmin may create admin or user.
    Admin may create user only.
    """
    clean_role_name = target_role_name.strip()

    if not clean_role_name:
        return False

    if is_superadmin(manager_user_id):
        return clean_role_name in {
            "admin",
            "user",
        }

    if is_admin(manager_user_id):
        return clean_role_name == "user"

    return False

async def require_admin(
    current_user: UserContext = Depends(get_current_user),
) -> UserContext:
    """
    Require the authenticated user to have the admin role.

    Authentication is handled by get_current_user().
    Admin authorization is resolved dynamically from MySQL.
    """
    def _is_manager(user_id: str) -> bool:
        return is_superadmin(user_id) or is_admin(user_id)

    if not await run_in_threadpool(_is_manager, current_user.user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required.",
        )

    return current_user

def require_permission(permission_code: str):
    """
    Route dependency: the user must hold `permission_code`
    (financial, inventory, banking or tax). Superadmin passes.

    Company access is checked separately by get_authorized_company; this
    adds the report-category check that the chatbot already enforced but
    the report, dashboard and export APIs did not.
    """

    async def _dependency(
        current_user: UserContext = Depends(get_current_user),
    ) -> UserContext:
        if not get_auth_settings().auth_enabled:
            return current_user

        if permission_code == SENSITIVE_DATA_PERMISSION:
            # Admins and superadmins have full clearance; standard users
            # need the explicit `sensitive_data` grant.
            allowed = await run_in_threadpool(
                user_has_sensitive_data_access,
                current_user.user_id,
            )
        else:
            allowed = await run_in_threadpool(
                user_has_permission,
                current_user.user_id,
                permission_code,
            )

        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"You do not have the '{permission_code}' "
                    "permission required for this information."
                ),
            )

        return current_user

    _dependency.__name__ = f"require_{permission_code}_permission"
    return _dependency


def get_all_permissions() -> list[dict]:
    """
    Return all available permissions from MySQL.
    """
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            SELECT
                permission_id,
                permission_code,
                permission_name,
                category,
                subcategory,
                description
            FROM permissions
            ORDER BY category, permission_name
            """
        )

        return cursor.fetchall()

    finally:
        cursor.close()
        connection.close()

def get_user_access(user_id: str) -> dict:
    """
    Return a user's assigned roles and direct permissions.
    """
    if not user_id:
        return {
            "roles": [],
            "permissions": [],
        }

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            SELECT r.role_name
            FROM user_roles ur
            INNER JOIN roles r
                ON r.role_id = ur.role_id
            WHERE ur.user_id = %s
            ORDER BY r.role_name
            """,
            (user_id,),
        )

        role_rows = cursor.fetchall()

        cursor.execute(
            """
            SELECT p.permission_code
            FROM user_permissions up
            INNER JOIN permissions p
                ON p.permission_id = up.permission_id
            WHERE up.user_id = %s
            ORDER BY p.permission_code
            """,
            (user_id,),
        )

        permission_rows = cursor.fetchall()

    finally:
        cursor.close()
        connection.close()

    return {
        "roles": [
            row["role_name"]
            for row in role_rows
        ],
        "permissions": [
            row["permission_code"]
            for row in permission_rows
        ],
    }

def get_all_roles() -> list[dict]:
    """
    Return all roles stored in MySQL.
    """
    connection = get_connection()
    cursor = connection.cursor(
        dictionary=True
    )

    try:
        cursor.execute(
            """
            SELECT
                role_id,
                role_name
            FROM roles
            ORDER BY role_name
            """
        )

        return cursor.fetchall()

    finally:
        cursor.close()
        connection.close()
        
def role_exists(role_name: str) -> bool:
    """
    Return True when the role exists in MySQL.
    """
    if not role_name:
        return False

    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            SELECT 1
            FROM roles
            WHERE role_name = %s
            LIMIT 1
            """,
            (role_name,),
        )

        return cursor.fetchone() is not None

    finally:
        cursor.close()
        connection.close()
        
def assign_role_to_user(
    user_id: str,
    role_name: str,
) -> bool:
    """
    Assign an existing role to an existing user.

    Returns True when the role is assigned.
    Returns False when the user or role does not exist.
    """
    if not user_id or not role_name:
        return False

    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            SELECT 1
            FROM users
            WHERE user_id = %s
            LIMIT 1
            """,
            (user_id,),
        )

        if cursor.fetchone() is None:
            return False

        cursor.execute(
            """
            SELECT role_id
            FROM roles
            WHERE role_name = %s
            LIMIT 1
            """,
            (role_name,),
        )

        row = cursor.fetchone()

        if row is None:
            return False

        role_id = row[0]

        cursor.execute(
            """
            INSERT IGNORE INTO user_roles (
                user_id,
                role_id
            )
            VALUES (%s, %s)
            """,
            (
                user_id,
                role_id,
            ),
        )

        connection.commit()
        return True

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()


def remove_role_from_user(
    user_id: str,
    role_name: str,
) -> bool:
    """
    Remove an assigned role from an existing user.

    Returns True when the role assignment was removed.
    Returns False when the user or role does not exist or was not assigned.
    """
    if not user_id or not role_name:
        return False

    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            DELETE ur FROM user_roles ur
            JOIN roles r ON ur.role_id = r.role_id
            WHERE ur.user_id = %s
              AND r.role_name = %s
            """,
            (
                user_id,
                role_name,
            ),
        )

        removed = cursor.rowcount > 0
        connection.commit()
        return removed

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()

  
      
def assign_permission_to_user(
    user_id: str,
    permission_code: str,
) -> bool:
    """
    Assign a permission to a user.

    Returns True when the permission is assigned.
    Returns False when the user or permission does not exist.
    """
    if not user_id or not permission_code:
        return False

    connection = get_connection()
    cursor = connection.cursor()

    try:
        # Verify that the user exists.
        cursor.execute(
            """
            SELECT 1
            FROM users
            WHERE user_id = %s
            LIMIT 1
            """,
            (user_id,),
        )

        if cursor.fetchone() is None:
            return False

        # Find the requested permission.
        cursor.execute(
            """
            SELECT permission_id
            FROM permissions
            WHERE permission_code = %s
            LIMIT 1
            """,
            (permission_code,),
        )

        row = cursor.fetchone()

        if row is None:
            return False

        permission_id = row[0]

        # Assign the permission.
        # Duplicate assignments are safely ignored.
        cursor.execute(
            """
            INSERT IGNORE INTO user_permissions (
                user_id,
                permission_id
            )
            VALUES (%s, %s)
            """,
            (
                user_id,
                permission_id,
            ),
        )

        connection.commit()

        return True

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()
    
def remove_permission_from_user(
    user_id: str,
    permission_code: str,
) -> bool:
    """
    Remove a directly assigned permission from a user.

    Returns True when a permission assignment was removed.
    Returns False when no matching assignment exists.
    """
    if not user_id or not permission_code:
        return False

    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            DELETE up
            FROM user_permissions up
            INNER JOIN permissions p
                ON p.permission_id = up.permission_id
            WHERE up.user_id = %s
              AND p.permission_code = %s
            """,
            (
                user_id,
                permission_code,
            ),
        )

        removed = cursor.rowcount > 0

        connection.commit()

        return removed

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()
        
def get_required_permission(
    tool_name: str,
) -> str | None:
    """
    Return the permission code required by a tool.

    Example:
        get_profit_loss -> financial
        get_stock_summary -> inventory
    """
    if not tool_name:
        return None

    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            SELECT p.permission_code
            FROM tool_permissions tp
            INNER JOIN permissions p
                ON p.permission_id = tp.permission_id
            WHERE tp.tool_name = %s
            LIMIT 1
            """,
            (tool_name,),
        )

        row = cursor.fetchone()

    finally:
        cursor.close()
        connection.close()

    if row is None:
        return None

    return row[0]


REPORT_PERMISSION_LEGACY_FALLBACK: dict[str, str] = {
    "profit_loss": "financial",
    "balance_sheet": "financial",
    "cash_flow": "financial",
    "funds_flow": "financial",
    "ratio_analysis": "financial",
    "trial_balance": "financial",
    "tax_center": "financial",
    "day_book": "financial",
    "account_books": "financial",
    "ledger": "financial",
    "receivables": "financial",
    "payables": "financial",
    "pending_invoices": "financial",
    "exception_reports": "financial",
    "inventory_books": "inventory",
}

CATEGORY_REPORT_EXPANSION: dict[str, tuple[str, ...]] = {
    "financial": (
        "financial",
        "profit_loss",
        "balance_sheet",
        "cash_flow",
        "funds_flow",
        "ratio_analysis",
        "trial_balance",
        "tax_center",
        "day_book",
        "account_books",
        "ledger",
        "receivables",
        "payables",
        "pending_invoices",
        "exception_reports",
    ),
    "inventory": (
        "inventory",
        "inventory_books",
    ),
}


def user_has_permission(
    user_id: str,
    permission_code: str,
) -> bool:
    """
    Return True when the user has the requested
    permission assigned in MySQL (or its legacy/report-level equivalent).
    """
    if not user_id or not permission_code:
        return False

    if is_superadmin(user_id):
        return True

    expanded = CATEGORY_REPORT_EXPANSION.get(permission_code)
    legacy_code = REPORT_PERMISSION_LEGACY_FALLBACK.get(permission_code)
    codes_to_check: tuple[str, ...]
    if expanded:
        codes_to_check = expanded
    elif legacy_code:
        codes_to_check = (permission_code, legacy_code)
    else:
        codes_to_check = (permission_code,)

    connection = get_connection()
    cursor = connection.cursor()

    try:
        placeholders = ", ".join(["%s"] * len(codes_to_check))
        cursor.execute(
            f"""
            SELECT 1
            FROM user_permissions up
            INNER JOIN permissions p
                ON p.permission_id = up.permission_id
            WHERE up.user_id = %s
              AND p.permission_code IN ({placeholders})
            LIMIT 1
            """,
            (
                user_id,
                *codes_to_check,
            ),
        )

        return cursor.fetchone() is not None

    finally:
        cursor.close()
        connection.close()


SENSITIVE_DATA_PERMISSION = "sensitive_data"


def user_has_explicit_permission(
    user_id: str,
    permission_code: str,
) -> bool:
    """
    Return True only when the exact permission row is assigned.

    Unlike `user_has_permission`, this does NOT expand the legacy
    `financial` bundle into the granular report codes. It is used for
    report toggles that must be honoured exactly (dashboard blocks, chat
    receivables/payables).
    """
    if not user_id or not permission_code:
        return False

    if is_superadmin(user_id):
        return True

    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            SELECT 1
            FROM user_permissions up
            INNER JOIN permissions p
                ON p.permission_id = up.permission_id
            WHERE up.user_id = %s
              AND p.permission_code = %s
            LIMIT 1
            """,
            (user_id, permission_code),
        )
        return cursor.fetchone() is not None

    finally:
        cursor.close()
        connection.close()

# Chatbot tools that expose confidential financial, banking, profitability,
# statement, or tax figures and therefore require `sensitive_data` for
# non-admin users.
SENSITIVE_CHATBOT_TOOLS: frozenset[str] = frozenset({
    # Bank and cash
    "get_bank_balance",
    "get_cash_balance",
    "get_bank_transactions",
    "get_cash_transactions",
    "get_cash_flow_summary",
    # Profit and business performance
    "get_net_profit",
    "get_profit_loss",
    "get_profitability_summary",
    "get_financial_summary",
    "get_revenue",
    "get_expenses",
    "get_top_expenses",
    "get_financial_trends",
    "get_period_trend",
    "get_period_comparison",
    "get_company_comparison",
    "get_customer_profitability",
    "get_product_profitability",
    "get_cost_centre_analysis",
    # Balance Sheet and Trial Balance
    "get_balance_sheet",
    "get_trial_balance",
    # Tax
    "get_gst_summary",
    "get_input_gst",
    "get_output_gst",
    "get_tax_liability",
    "get_tds_summary",
    "get_day_book",
    "get_ledger_list",
    "get_payment_transactions",
    "get_receipt_transactions",
    "get_tds_payable",
    "get_tds_receivable",
    "get_tds_transactions",
})

SENSITIVE_MONTHLY_METRICS: frozenset[str] = frozenset({
    "revenue",
    "expenses",
    "net_profit",
})

# Chat tools that must follow the granular report toggles exactly for
# standard users. The legacy `financial` bundle must not unlock these:
# turning "Receivables"/"Payables"/"Pending Invoices" off really hides the
# data in the AI Assistant, matching the dashboard rules.
# Admins and superadmins keep full access.
STRICT_CHATBOT_TOOL_PERMISSIONS: dict[str, tuple[str, ...]] = {
    # Receivables
    "get_receivables": ("receivables",),
    "get_aged_receivables": ("receivables",),
    "get_overdue_receivables": ("receivables",),
    "get_top_receivables": ("receivables",),
    "get_highest_receivable": ("receivables",),
    "get_customer_statement": ("receivables",),
    "get_credit_note_transactions": ("receivables",),
    # Payables
    "get_payables": ("payables",),
    "get_aged_payables": ("payables",),
    "get_overdue_payables": ("payables",),
    "get_top_payables": ("payables",),
    "get_highest_payable": ("payables",),
    "get_supplier_statement": ("payables",),
    "get_debit_note_transactions": ("payables",),
    # Combined views need both sides, otherwise a permitted total could
    # reveal the side the user is not allowed to see.
    "get_outstanding_summary": ("receivables", "payables"),
    "get_party_outstanding_summary": ("receivables", "payables"),
    # Pending invoices
    "get_pending_invoices": ("pending_invoices",),
    "get_invoice_details": ("pending_invoices",),
    "get_invoice_status": ("pending_invoices",),
    "get_overdue_invoices": ("pending_invoices",),
}

# Tally ledger parent groups whose balances/transactions expose sensitive
# bank, cash, tax, revenue, expense, or profit & loss information.
SENSITIVE_LEDGER_GROUPS: frozenset[str] = frozenset({
    "bank accounts",
    "bank od a/c",
    "bank occ a/c",
    "cash-in-hand",
    "duties & taxes",
    "direct expenses",
    "indirect expenses",
    "expenses (direct)",
    "expenses (indirect)",
    "sales accounts",
    "direct incomes",
    "indirect incomes",
    "income (direct)",
    "income (indirect)",
    "profit & loss a/c",
})


def requires_sensitive_data(
    tool_name: str,
    arguments: dict | None = None,
) -> bool:
    """
    Return True when executing the given chatbot tool (with optional arguments)
    exposes sensitive financial data.
    """
    if not tool_name:
        return False

    if tool_name in SENSITIVE_CHATBOT_TOOLS:
        return True

    if tool_name == "get_monthly_summary" and arguments is not None:
        metric = str(arguments.get("metric") or "revenue").strip().casefold()
        return metric in SENSITIVE_MONTHLY_METRICS

    return False


def user_has_sensitive_data_access(
    user_id: str,
) -> bool:
    """
    Return True when the user may access sensitive financial data in the chatbot.

    Superadmin and Admin users have full access; other users require the
    `sensitive_data` permission.
    """
    if not user_id:
        return False

    if is_superadmin(user_id) or is_admin(user_id):
        return True

    return user_has_permission(
        user_id,
        SENSITIVE_DATA_PERMISSION,
    )


def _has_chat_tool_permission(
    user_id: str,
    tool_name: str,
) -> bool:
    """
    Permission check for one chatbot tool.

    Tools in STRICT_CHATBOT_TOOL_PERMISSIONS follow the granular report
    toggles exactly; legacy bundles such as `financial` do not apply.
    Other tools keep the existing bundle + sensitive_data behaviour.
    """
    strict_codes = STRICT_CHATBOT_TOOL_PERMISSIONS.get(tool_name)

    if strict_codes:
        if is_superadmin(user_id) or is_admin(user_id):
            return True
        return all(
            user_has_explicit_permission(user_id, code)
            for code in strict_codes
        )

    required_permission = get_required_permission(tool_name)
    if required_permission is None:
        return False

    return user_has_permission(user_id, required_permission)


def can_execute_tool(
    user_id: str,
    tool_name: str,
) -> bool:
    """
    Decide whether a user may execute a chatbot tool.

    Superadmin may execute every mapped tool. Admin keeps full access.
    Standard users must hold the tool's permission; tools in
    STRICT_CHATBOT_TOOL_PERMISSIONS need the exact granular report code,
    so the legacy `financial` bundle cannot unlock receivables/payables.
    Unknown or unmapped tools are denied.
    """
    if not user_id or not tool_name:
        return False

    if not _has_chat_tool_permission(user_id, tool_name):
        return False

    if is_superadmin(user_id) or is_admin(user_id):
        return True

    return (
        not requires_sensitive_data(tool_name)
        or user_has_sensitive_data_access(user_id)
    )


def can_execute_tool_with_args(
    user_id: str,
    tool_name: str,
    arguments: dict | None = None,
) -> bool:
    """
    Like `can_execute_tool`, also enforcing argument-dependent sensitive data
    rules (such as `get_monthly_summary` metrics).
    """
    if not user_id or not tool_name:
        return False

    if not _has_chat_tool_permission(user_id, tool_name):
        return False

    if is_superadmin(user_id) or is_admin(user_id):
        return True

    if requires_sensitive_data(tool_name, arguments):
        return user_has_sensitive_data_access(user_id)

    return True


def get_tool_denial_message(
    user_id: str | None,
    tool_name: str,
    arguments: dict | None = None,
) -> str:
    """
    Return a clear authorization error message explaining which permission
    is missing for a denied chatbot tool.
    """
    strict_codes = STRICT_CHATBOT_TOOL_PERMISSIONS.get(tool_name)

    if strict_codes:
        label = " + ".join(
            code.replace("_", " ").title() for code in strict_codes
        )
        has_required = bool(user_id) and (
            is_superadmin(user_id)
            or is_admin(user_id)
            or all(
                user_has_explicit_permission(user_id, code)
                for code in strict_codes
            )
        )
    else:
        req_perm = get_required_permission(tool_name)
        label = req_perm.title() if req_perm else "this type of financial"
        has_required = bool(user_id and req_perm) and user_has_permission(
            user_id,
            req_perm,
        )

    if (
        has_required
        and requires_sensitive_data(tool_name, arguments)
        and not user_has_sensitive_data_access(user_id or "")
    ):
        return (
            "You are not authorized to access sensitive financial data "
            "('Sensitive Data Access' permission required). "
            "Please contact your administrator to request access."
        )

    return (
        f"You are not authorized to access '{label}' data. "
        "Please contact your administrator to request access."
    )


DEFAULT_ROLES: tuple[str, ...] = ("admin", "user", "superadmin")

DEFAULT_PERMISSIONS: tuple[tuple[str, str, str, str, str], ...] = (
    ("profit_loss", "Profit & Loss", "Reports", "Profit & Loss", "Income and expenditure for the selected period."),
    ("balance_sheet", "Balance Sheet", "Reports", "Balance Sheet", "Assets and liabilities as on a given date."),
    ("cash_flow", "Cash Flow", "Reports", "Cash Flow", "Monthly cash inflow, outflow and net flow, as in Tally."),
    ("funds_flow", "Funds Flow", "Reports", "Funds Flow", "Monthly working capital and the sources and applications behind it, as in Tally."),
    ("ratio_analysis", "Ratio Analysis", "Reports", "Ratio Analysis", "Working capital, principal groups and the ratios Tally derives from them."),
    ("trial_balance", "Trial Balance", "Reports", "Trial Balance", "Ledger-wise debit and credit closing balances."),
    ("tax_center", "GST & TDS Tax Center", "Reports", "GST & TDS Tax Center", "GST Input/Output summary, net liability, and TDS ledgers from Tally."),
    ("day_book", "Day Book", "Reports", "Day Book", "Every voucher of a period, day by day."),
    ("account_books", "Account Books", "Reports", "Account Books", "Cash/Bank books, ledgers, group summary, group vouchers, and registers."),
    ("ledger", "Ledger", "Reports", "Ledger", "Voucher-wise entries for any ledger account."),
    ("receivables", "Receivables", "Reports", "Receivables", "Bills receivable and ageing by party."),
    ("payables", "Payables", "Reports", "Payables", "Bills payable and ageing by party."),
    ("pending_invoices", "Pending Invoices", "Reports", "Pending Invoices", "Invoices awaiting payment or approval."),
    ("exception_reports", "Exception Reports", "Reports", "Exception Reports", "Optional, cancelled, post-dated vouchers, negative ledgers/stock, and overdue bills."),
    ("inventory_books", "Inventory Books", "Reports", "Inventory Books", "Stock summary and registers, as in Tally."),
    ("financial", "Financial", "Accounting", "Financial Reports", "Legacy combined financial reports permission."),
    ("inventory", "Inventory / Stock", "Inventory", "Stock Management", "Legacy combined inventory reports permission."),
    ("banking", "Banking", "Banking", "Bank and Cash", "Access Bank & Cash Balances, Cash Flow, and Bank/Cash Transactions in AI Assistant. Requires Sensitive Data Access for standard users."),
    ("tax", "Tax / TDS", "Taxation", "TDS and GST", "Access GST Summary, Input/Output GST, Tax Liability, and TDS reports in AI Assistant. Requires Sensitive Data Access for standard users."),
    ("sensitive_data", "Sensitive Data Access", "Chatbot", "Confidential Data", "Confidential AI Assistant clearance for standard users. Required together with Financial, Banking, or Tax/TDS to ask about Profit & Loss, Revenue, Expenses, Balance Sheet, Trial Balance, Bank/Cash, and GST/TDS."),
    ("export", "Export / Download (PDF & Excel)", "Reports", "Download Reports", "Download reports and AI Assistant results as PDF or Excel. Off by default: every download is logged and limited per day."),
)

DEFAULT_TOOL_PERMISSIONS: dict[str, str] = {
    # financial
    "get_aged_payables": "financial",
    "get_aged_receivables": "financial",
    "get_balance_sheet": "financial",
    "get_company_comparison": "financial",
    "get_cost_centre_analysis": "financial",
    "get_credit_note_transactions": "financial",
    "get_customer_profitability": "financial",
    "get_customer_statement": "financial",
    "get_day_book": "financial",
    "get_debit_note_transactions": "financial",
    "get_expenses": "financial",
    "get_financial_summary": "financial",
    "get_financial_trends": "financial",
    "get_highest_payable": "financial",
    "get_highest_receivable": "financial",
    "get_invoice_details": "financial",
    "get_invoice_status": "financial",
    "get_ledger_balance": "financial",
    "get_ledger_report": "financial",
    "get_ledger_list": "financial",
    "get_ledger_transactions": "financial",
    "get_net_profit": "financial",
    "get_monthly_summary": "financial",
    "get_outstanding_summary": "financial",
    "get_overdue_invoices": "financial",
    "get_overdue_payables": "financial",
    "get_overdue_receivables": "financial",
    "get_party_outstanding_summary": "financial",
    "get_party_statement": "financial",
    "get_payables": "financial",
    "get_payment_transactions": "financial",
    "get_pending_invoices": "financial",
    "get_period_comparison": "financial",
    "get_period_trend": "financial",
    "get_profit_loss": "financial",
    "get_profitability_summary": "financial",
    "get_purchase_transactions": "financial",
    "get_purchases_by_supplier": "financial",
    "get_receipt_transactions": "financial",
    "get_receivables": "financial",
    "get_revenue": "financial",
    "get_sales_by_customer": "financial",
    "get_sales_transactions": "financial",
    "get_supplier_statement": "financial",
    "get_top_customers": "financial",
    "get_top_expenses": "financial",
    "get_top_payables": "financial",
    "get_top_receivables": "financial",
    "get_top_suppliers": "financial",
    "get_trial_balance": "financial",

    # inventory
    "get_low_selling_items": "inventory",
    "get_negative_stock_items": "inventory",
    "get_product_profitability": "inventory",
    "get_purchases_by_item": "inventory",
    "get_sales_by_item": "inventory",
    "get_stock_item_details": "inventory",
    "get_stock_items": "inventory",
    "get_stock_movement": "inventory",
    "get_stock_summary": "inventory",
    "get_top_selling_items": "inventory",
    "get_top_stock_items": "inventory",

    # banking
    "get_bank_balance": "banking",
    "get_bank_transactions": "banking",
    "get_cash_balance": "banking",
    "get_cash_flow_summary": "banking",
    "get_cash_transactions": "banking",

    # tax
    "get_gst_summary": "tax",
    "get_input_gst": "tax",
    "get_output_gst": "tax",
    "get_tax_liability": "tax",
    "get_tds_payable": "tax",
    "get_tds_receivable": "tax",
    "get_tds_summary": "tax",
    "get_tds_transactions": "tax",
}


def initialize_rbac_store() -> None:
    """
    Create RBAC tables if they do not exist and idempotently seed
    baseline roles, permissions, and tool-permission mappings.
    """
    connection = get_connection()
    cursor = connection.cursor()

    try:
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS roles (
                role_id INT NOT NULL AUTO_INCREMENT,
                role_name VARCHAR(50) NOT NULL UNIQUE,
                PRIMARY KEY (role_id)
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS permissions (
                permission_id INT NOT NULL AUTO_INCREMENT,
                permission_code VARCHAR(50) NOT NULL UNIQUE,
                permission_name VARCHAR(100) NOT NULL,
                category VARCHAR(100) NOT NULL,
                subcategory VARCHAR(100),
                description TEXT,
                PRIMARY KEY (permission_id)
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS tool_permissions (
                tool_name VARCHAR(150) NOT NULL PRIMARY KEY,
                permission_id INT NOT NULL,
                CONSTRAINT fk_tool_permissions_permission
                    FOREIGN KEY (permission_id)
                    REFERENCES permissions (permission_id)
                    ON DELETE CASCADE
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS user_roles (
                user_id VARCHAR(100) NOT NULL,
                role_id INT NOT NULL,
                PRIMARY KEY (user_id, role_id),
                CONSTRAINT fk_user_roles_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE,
                CONSTRAINT fk_user_roles_role FOREIGN KEY (role_id) REFERENCES roles (role_id) ON DELETE CASCADE
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS user_permissions (
                user_id VARCHAR(100) NOT NULL,
                permission_id INT NOT NULL,
                PRIMARY KEY (user_id, permission_id),
                CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE,
                CONSTRAINT fk_user_permissions_permission FOREIGN KEY (permission_id) REFERENCES permissions (permission_id) ON DELETE CASCADE
            )
            """
        )

        for role_name in DEFAULT_ROLES:
            cursor.execute(
                "INSERT IGNORE INTO roles (role_name) VALUES (%s)",
                (role_name,),
            )

        for code, name, cat, subcat, desc in DEFAULT_PERMISSIONS:
            cursor.execute(
                """
                INSERT INTO permissions (permission_code, permission_name, category, subcategory, description)
                VALUES (%s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    permission_name = VALUES(permission_name),
                    category = VALUES(category),
                    subcategory = VALUES(subcategory),
                    description = VALUES(description)
                """,
                (code, name, cat, subcat, desc),
            )

        for tool_name, perm_code in DEFAULT_TOOL_PERMISSIONS.items():
            cursor.execute(
                """
                INSERT INTO tool_permissions (tool_name, permission_id)
                SELECT %s, permission_id
                FROM permissions
                WHERE permission_code = %s
                ON DUPLICATE KEY UPDATE permission_id = VALUES(permission_id)
                """,
                (tool_name, perm_code),
            )

        connection.commit()

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()