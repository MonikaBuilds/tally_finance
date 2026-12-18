"""
Configuration settings for Redis caching and background refresh.
"""

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_ENV = Path(__file__).resolve().parent.parent.parent / ".env"


class CacheSettings(BaseSettings):
    REDIS_URL: str = "redis://127.0.0.1:6379/0"
    REDIS_HOST: str = "127.0.0.1"
    REDIS_PORT: int = 6379
    REDIS_PASSWORD: str | None = None
    REDIS_DB: int = 0
    REDIS_CACHE_ENABLED: bool = True
    REDIS_CACHE_DEFAULT_FRESH_TTL: int = 300  # 5 minutes fresh
    REDIS_CACHE_STALE_RETENTION_TTL: int = 86400  # 24 hours retention for failover
    REDIS_CACHE_KEY_PREFIX: str = "tally:cache"
    REDIS_CACHE_REFRESH_ENABLED: bool = True
    REDIS_CACHE_REFRESH_INTERVAL_SECONDS: int = 600  # 10 minutes background refresh
    REDIS_CONNECT_TIMEOUT: float = 2.0
    REDIS_PROTOCOL: int = 2  # RESP2 for maximum compatibility across Redis versions
    REDIS_UNAVAILABLE_COOLDOWN_SECONDS: float = 30.0  # Cooldown when Redis is offline
    TALLY_UNAVAILABLE_COOLDOWN_SECONDS: int = 30
    TALLY_CONNECT_TIMEOUT: float = 2.5
    # How long a request may wait for the single Tally request lock before
    # it gives up and lets the cache layer serve retained data.
    TALLY_LOCK_TIMEOUT_SECONDS: float = 20.0

    # Specific report freshness TTLs (in seconds)
    TTL_COMPANIES: int = 600
    TTL_DASHBOARD_SUMMARY: int = 300
    TTL_PROFIT_LOSS: int = 300
    TTL_BALANCE_SHEET: int = 300
    TTL_TRIAL_BALANCE: int = 300
    TTL_BILLS_RECEIVABLE: int = 180
    TTL_BILLS_PAYABLE: int = 180
    TTL_STOCK_SUMMARY: int = 300
    TTL_LEDGER_LIST: int = 600

    model_config = SettingsConfigDict(
        env_file=(".env", str(_BACKEND_ENV)),
        extra="ignore",
    )

    @property
    def effective_redis_url(self) -> str:
        """
        Return the effective Redis connection URL.
        If custom host/port/db were specified and differ from default while REDIS_URL
        is default, construct the URL using those parameters.
        """
        if self.REDIS_HOST != "127.0.0.1" or self.REDIS_PORT != 6379 or self.REDIS_DB != 0:
            if self.REDIS_URL == "redis://127.0.0.1:6379/0":
                return f"redis://{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"
        return self.REDIS_URL

    def get_fresh_ttl(self, report_name: str) -> int:
        """Return the specific fresh TTL for a report, or the default fresh TTL."""
        mapping = {
            "companies": self.TTL_COMPANIES,
            "dashboard_summary": self.TTL_DASHBOARD_SUMMARY,
            "dashboard_monthly": self.TTL_DASHBOARD_SUMMARY,
            "profit_loss": self.TTL_PROFIT_LOSS,
            "balance_sheet": self.TTL_BALANCE_SHEET,
            "cash_flow": self.TTL_PROFIT_LOSS,
            "funds_flow": self.TTL_PROFIT_LOSS,
            "ratio_analysis": self.TTL_BALANCE_SHEET,
            "trial_balance": self.TTL_TRIAL_BALANCE,
            "bills_receivable": self.TTL_BILLS_RECEIVABLE,
            # app/tally/service.py caches receivables under the report
            # name "receivables"; without this key it fell back to the
            # default TTL instead of the intended bills TTL.
            "receivables": self.TTL_BILLS_RECEIVABLE,
            "bills_payable": self.TTL_BILLS_PAYABLE,
            "stock_summary": self.TTL_STOCK_SUMMARY,
            "ledger_list": self.TTL_LEDGER_LIST,
            # Report names used by the routers that had no entry and so
            # silently took the 300s default. Keep each one at the TTL of
            # the data it serves.
            "ledger_report": self.TTL_LEDGER_LIST,
            "group_summary": self.TTL_PROFIT_LOSS,
            "day_book": self.TTL_LEDGER_LIST,
            "voucher_detail": self.TTL_LEDGER_LIST,
            "stock_movement": self.TTL_STOCK_SUMMARY,
            "stock_item": self.TTL_STOCK_SUMMARY,
            "stock_item_monthly": self.TTL_STOCK_SUMMARY,
            "stock_group_summary": self.TTL_STOCK_SUMMARY,
            "stock_category_summary": self.TTL_STOCK_SUMMARY,
            "godown_summary": self.TTL_STOCK_SUMMARY,
            "stock_group_items": self.TTL_STOCK_SUMMARY,
            "stock_groups": self.TTL_STOCK_SUMMARY,
            "stock_categories": self.TTL_STOCK_SUMMARY,
            "godowns": self.TTL_STOCK_SUMMARY,
            "stock_valuation": self.TTL_STOCK_SUMMARY,
            "negative_stock": self.TTL_STOCK_SUMMARY,
            "inventory_register": self.TTL_STOCK_SUMMARY,
            "inventory_voucher": self.TTL_STOCK_SUMMARY,
            "bill_allocations": self.TTL_BILLS_PAYABLE,
            "pending_invoices": self.TTL_BILLS_PAYABLE,
            "purchase_bills_pending": self.TTL_STOCK_SUMMARY,
        }
        return mapping.get(report_name, self.REDIS_CACHE_DEFAULT_FRESH_TTL)


cache_settings = CacheSettings()


def parse_refresh_flag(value: object) -> bool:
    """Parse refresh / force_refresh flags from bool, int, or string."""
    if value is None:
        return False
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        text = value.strip().lower()
        if text in {"1", "true", "yes", "on"}:
            return True
        if text in {"", "0", "false", "no", "off"}:
            return False
        # The dashboard UI sends Date.now() as the refresh token to make
        # each click a new URL. Treat any non-zero numeric token as true.
        try:
            return float(text) != 0
        except ValueError:
            return False
    return False


def is_force_refresh(force_refresh: object = None, refresh: object = None) -> bool:
    """Determine whether force refresh was explicitly requested via either parameter."""
    return parse_refresh_flag(force_refresh) or parse_refresh_flag(refresh)
