from unittest.mock import AsyncMock

import pytest

import app.chatbot.executor as executor
import app.chatbot.service as service
from app.security.permissions import (
    SENSITIVE_CHATBOT_TOOLS,
    SENSITIVE_DATA_PERMISSION,
    assign_permission_to_user,
    assign_role_to_user,
    can_execute_tool,
    can_execute_tool_with_args,
    remove_permission_from_user,
    requires_sensitive_data,
    user_has_sensitive_data_access,
)
from app.security.user_store import create_user, delete_user


def test_requires_sensitive_data_covers_all_confidential_tools():
    expected_sensitive = {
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
        "get_tds_payable",
        "get_tds_receivable",
        "get_tds_transactions",
        # Ledger / day book / payment flows
        "get_day_book",
        "get_ledger_list",
        "get_payment_transactions",
        "get_receipt_transactions",
    }
    assert expected_sensitive == SENSITIVE_CHATBOT_TOOLS

    for tool_name in expected_sensitive:
        assert requires_sensitive_data(tool_name) is True

    for non_sensitive in (
        "get_receivables",
        "get_payables",
        "get_pending_invoices",
        "get_stock_summary",
        "get_sales_transactions",
        "get_purchase_transactions",
    ):
        assert requires_sensitive_data(non_sensitive) is False

    assert requires_sensitive_data("get_monthly_summary", {"metric": "revenue"}) is True
    assert requires_sensitive_data("get_monthly_summary", {"metric": "expenses"}) is True
    assert requires_sensitive_data("get_monthly_summary", {"metric": "net_profit"}) is True
    assert requires_sensitive_data("get_monthly_summary", {}) is True
    assert requires_sensitive_data("get_monthly_summary", {"metric": "purchases"}) is False


def test_normal_user_restricted_without_sensitive_data_permission():
    # Ensure user-002 has base permissions but NOT sensitive_data.
    remove_permission_from_user("user-002", SENSITIVE_DATA_PERMISSION)
    assign_permission_to_user("user-002", "financial")
    assign_permission_to_user("user-002", "banking")
    assign_permission_to_user("user-002", "tax")
    assign_permission_to_user("user-002", "inventory")

    try:
        assert user_has_sensitive_data_access("user-002") is False

        # Legacy bundles must NOT unlock report-specific chat tools: the
        # exact Receivables/Payables toggle is required, matching the
        # dashboard rules.
        remove_permission_from_user("user-002", "receivables")
        remove_permission_from_user("user-002", "payables")
        assert can_execute_tool("user-002", "get_receivables") is False
        assert can_execute_tool("user-002", "get_payables") is False
        assert can_execute_tool("user-002", "get_outstanding_summary") is False

        assert assign_permission_to_user("user-002", "receivables") is True
        assert can_execute_tool("user-002", "get_receivables") is True
        # A combined totals tool still needs both sides.
        assert can_execute_tool("user-002", "get_outstanding_summary") is False

        assert assign_permission_to_user("user-002", "payables") is True
        assert can_execute_tool("user-002", "get_payables") is True
        assert can_execute_tool("user-002", "get_outstanding_summary") is True

        # Non-report tools keep their previous behaviour.
        assert can_execute_tool("user-002", "get_stock_summary") is True
        assert can_execute_tool_with_args("user-002", "get_monthly_summary", {"metric": "purchases"}) is True

        # Sensitive tools are blocked even though base permissions are present
        assert can_execute_tool("user-002", "get_profit_loss") is False
        assert can_execute_tool("user-002", "get_bank_balance") is False
        assert can_execute_tool("user-002", "get_gst_summary") is False
        assert can_execute_tool("user-002", "get_balance_sheet") is False
        assert can_execute_tool("user-002", "get_trial_balance") is False
        assert can_execute_tool("user-002", "get_product_profitability") is False
        assert can_execute_tool_with_args("user-002", "get_monthly_summary", {"metric": "revenue"}) is False

        # Granting sensitive_data unlocks sensitive tools
        assert assign_permission_to_user("user-002", SENSITIVE_DATA_PERMISSION) is True
        assert user_has_sensitive_data_access("user-002") is True
        assert can_execute_tool("user-002", "get_profit_loss") is True
        assert can_execute_tool("user-002", "get_bank_balance") is True
        assert can_execute_tool("user-002", "get_gst_summary") is True
        assert can_execute_tool_with_args("user-002", "get_monthly_summary", {"metric": "revenue"}) is True
    finally:
        remove_permission_from_user("user-002", SENSITIVE_DATA_PERMISSION)
        remove_permission_from_user("user-002", "banking")
        remove_permission_from_user("user-002", "tax")
        remove_permission_from_user("user-002", "receivables")
        remove_permission_from_user("user-002", "payables")


def test_admin_role_has_sensitive_data_access_without_explicit_assignment():
    admin_id = "test-admin-sensitive-check"
    delete_user(admin_id)
    create_user(
        user_id=admin_id,
        username="test_admin_sensitive",
        password="password123",
        organization_id="default",
        companies=["ABC Pvt Ltd"],
    )
    try:
        assign_role_to_user(admin_id, "admin")
        assign_permission_to_user(admin_id, "financial")
        assign_permission_to_user(admin_id, "banking")

        assert user_has_sensitive_data_access(admin_id) is True
        assert can_execute_tool(admin_id, "get_profit_loss") is True
        assert can_execute_tool(admin_id, "get_bank_balance") is True
    finally:
        delete_user(admin_id)


@pytest.mark.asyncio
async def test_executor_blocks_sensitive_monthly_metric_and_sensitive_ledgers(monkeypatch):
    monkeypatch.setattr(executor, "can_execute_tool", lambda user_id, tool_name: True)
    monkeypatch.setattr(executor, "user_has_sensitive_data_access", lambda user_id: False)

    res = await executor.execute_tool(
        "get_monthly_summary",
        {"metric": "revenue", "company_name": "ABC Pvt Ltd"},
        user_id="user-002",
    )
    assert res["success"] is False
    assert res["source"] == "authorization"
    assert "Sensitive Data Access" in res["message"]

    monkeypatch.setattr(
        "app.tally.service.fetch_ledger_list",
        AsyncMock(
            return_value=[
                {"name": "HDFC Bank", "parent": "Bank Accounts"},
                {"name": "Acme Traders", "parent": "Sundry Debtors"},
            ]
        ),
    )

    bank_res = await executor.execute_tool(
        "get_ledger_balance",
        {"ledger_name": "HDFC Bank", "company_name": "ABC Pvt Ltd"},
        user_id="user-002",
    )
    assert bank_res["success"] is False
    assert bank_res["source"] == "authorization"
    assert "Sensitive Data Access" in bank_res["message"]


@pytest.mark.asyncio
async def test_follow_up_show_all_items_rechecks_permission(monkeypatch):
    monkeypatch.setattr(
        service,
        "get_session_state",
        AsyncMock(
            return_value={
                "last_tool": "get_profit_loss",
                "last_data": {"net_profit": 1000},
                "last_arguments": {"company_name": "ABC Pvt Ltd"},
            }
        ),
    )
    monkeypatch.setattr(service, "can_execute_tool", lambda user_id, tool_name: False)

    res = await service.process_chat_message(
        "show all items",
        company_name="ABC Pvt Ltd",
        allowed_companies=["ABC Pvt Ltd"],
        user_id="user-002",
        session_id="s-1",
    )
    assert res["success"] is False
    assert res["source"] == "authorization"
    assert res["data"] is None


@pytest.mark.asyncio
async def test_executor_denial_explains_missing_sensitive_data_when_financial_is_assigned():
    """
    When a user has 'financial' assigned but lacks 'sensitive_data', the denial
    message must explicitly name 'Sensitive Data Access' instead of blaming 'Financial'.
    """
    remove_permission_from_user("user-002", SENSITIVE_DATA_PERMISSION)
    assign_permission_to_user("user-002", "financial")

    try:
        res = await executor.execute_tool(
            "get_profit_loss",
            {"company_name": "ABC Pvt Ltd"},
            user_id="user-002",
        )
        assert res["success"] is False
        assert res["source"] == "authorization"
        assert "Sensitive Data Access" in res["message"]
        assert "'Financial' data" not in res["message"]
    finally:
        remove_permission_from_user("user-002", SENSITIVE_DATA_PERMISSION)


@pytest.mark.asyncio
async def test_executor_blocks_sensitive_custom_subgroup_ledger(monkeypatch):
    monkeypatch.setattr(executor, "can_execute_tool", lambda user_id, tool_name: True)
    monkeypatch.setattr(executor, "user_has_sensitive_data_access", lambda user_id: False)
    monkeypatch.setattr(
        "app.tally.service.fetch_ledger_list",
        AsyncMock(
            return_value=[
                {"name": "HDFC Sweep", "parent": "Corporate Bank Accounts"},
            ]
        ),
    )
    monkeypatch.setattr(
        "app.tally.service.fetch_group_list",
        AsyncMock(
            return_value=[
                {"name": "Corporate Bank Accounts", "parent": "Bank Accounts"},
            ]
        ),
    )

    res = await executor.execute_tool(
        "get_ledger_balance",
        {"ledger_name": "HDFC Sweep", "company_name": "ABC Pvt Ltd"},
        user_id="user-002",
    )
    assert res["success"] is False
    assert res["source"] == "authorization"
    assert "Sensitive Data Access" in res["message"]
