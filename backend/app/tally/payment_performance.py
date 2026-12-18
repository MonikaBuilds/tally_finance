"""
Tally's Group / Ledger Payment Performance reports.

Tally's Ratio Analysis derives "Recv. Turnover in days" from the same
figures its Payment Performance screen prints:

    (Sundry Debtors closing balance / Total Sales) * 365

The "Total Sales" here is the debtor's own sales for the period, not the
company-wide Sales Accounts figure, so this report is read directly from
Tally instead of being recomputed from the Profit & Loss.

The two native reports used are:

  * Group Payment Performance  - one row per debtor and the group total
  * Ledger Payment Performance - the formula and bill-wise ageing for
                                 one debtor

Both are read-only HTML exports and are parsed with the same table parser
the rest of the app uses for native Tally reports.
"""

from __future__ import annotations

import logging
import re
from datetime import date
from xml.sax.saxutils import escape

from app.tally.client import TallyClient
from app.tally.dashboard import parse_native_table

logger = logging.getLogger(__name__)

_DAYS_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s*days?", re.IGNORECASE)
_DATE_RE = re.compile(r"^\d{1,2}-[A-Za-z]{3}-\d{2,4}$")


def _days(text) -> float | None:
    match = _DAYS_RE.search(str(text or ""))
    if not match:
        return None
    return round(float(match.group(1)), 2)


def _clean_rows(raw: str) -> list[list[str]]:
    rows = []
    for row in parse_native_table(raw).get("rows", []):
        cells = [str(cell).strip() for cell in row if str(cell or "").strip()]
        if cells:
            rows.append(cells)
    return rows


def _request(
    report_name: str,
    company_name: str | None,
    from_date: date,
    to_date: date,
    extra: str = "",
) -> str:
    company = escape(str(company_name or ""))
    return f"""
<ENVELOPE>
    <HEADER>
        <TALLYREQUEST>Export Data</TALLYREQUEST>
    </HEADER>
    <BODY>
        <EXPORTDATA>
            <REQUESTDESC>
                <REPORTNAME>{report_name}</REPORTNAME>
                <STATICVARIABLES>
                    <SVEXPORTFORMAT>$$SysName:HTML</SVEXPORTFORMAT>
                    <SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY>
                    <SVFROMDATE>{from_date.strftime("%Y%m%d")}</SVFROMDATE>
                    <SVTODATE>{to_date.strftime("%Y%m%d")}</SVTODATE>
                    {extra}
                </STATICVARIABLES>
            </REQUESTDESC>
        </EXPORTDATA>
    </BODY>
</ENVELOPE>
"""


# ============================================================
# PURE PARSERS (unit tested)
# ============================================================

def parse_group_payment_performance(
    raw: str,
    group: str = "Sundry Debtors",
) -> dict:
    """
    Read Tally's Group Payment Performance table.

    Returns one row per debtor, the group total, and the period Tally
    printed on the report.
    """
    table = parse_native_table(raw)
    rows: list[dict] = []
    total_days = None
    actual_total_days = None
    total_days_text = None
    actual_total_days_text = None
    particulars_label = None
    value_columns: list[str] = []
    total_label = None

    for cells in (
        [str(cell).strip() for cell in row if str(cell or "").strip()]
        for row in table.get("rows", [])
    ):
        if not cells:
            continue

        if cells[0] == "Performance for the Group":
            total_label = cells[0]
            total_days = _days(cells[1]) if len(cells) > 1 else None
            total_days_text = cells[1] if len(cells) > 1 else None
            actual_total_days = _days(cells[2]) if len(cells) > 2 else None
            actual_total_days_text = cells[2] if len(cells) > 2 else None
            continue

        if len(cells) >= 2 and cells[0] == "Particulars":
            particulars_label = cells[0]
            continue

        if len(cells) >= 2 and all(cell.startswith("Using ") for cell in cells):
            value_columns = cells
            continue

        if len(cells) < 2 or cells[0] in {
            "Group Payment Performance",
            group,
        }:
            continue

        days = _days(cells[1])
        if days is None:
            continue

        rows.append(
            {
                "ledger": cells[0],
                "days": days,
                "days_text": cells[1],
                "actual_days": _days(cells[2]) if len(cells) > 2 else None,
                "actual_days_text": cells[2] if len(cells) > 2 else None,
            }
        )

    if total_days is None and len(rows) == 1:
        total_days = rows[0]["days"]

    return {
        "mode": "group",
        "group": group,
        "columns": ([particulars_label] if particulars_label else []) + value_columns,
        "rows": rows,
        "total_label": total_label,
        "total_days": total_days,
        "total_days_text": total_days_text,
        "actual_total_days": actual_total_days,
        "actual_total_days_text": actual_total_days_text,
        "tally_from_date": table.get("from_date"),
        "tally_to_date": table.get("to_date"),
    }


def parse_ledger_payment_performance(raw: str, ledger: str) -> dict:
    """
    Read Tally's Ledger Payment Performance table.

    Includes the printed formula, the resulting days, and any bill-wise
    rows Tally returns.
    """
    table = parse_native_table(raw)
    formula_title = None
    formula = None
    days = None
    header: list[str] | None = None
    bills: list[dict] = []
    average: list[str] | None = None

    for cells in (
        [str(cell).strip() for cell in row if str(cell or "").strip()]
        for row in table.get("rows", [])
    ):
        if not cells:
            continue

        joined = " ".join(cells)

        if joined.startswith("Performance by Formula"):
            formula_title = joined
            continue

        if cells[0].startswith("(") and "=" in joined:
            formula = joined
            days = _days(joined)
            continue

        if cells[0] == "Date of Bill":
            header = cells
            continue

        if cells[0] == "Average Performance":
            average = cells
            continue

        if header and _DATE_RE.match(cells[0]):
            bills.append(dict(zip(header, cells)))

    return {
        "mode": "ledger",
        "ledger": ledger,
        "formula_title": formula_title,
        "formula": formula,
        "days": days,
        "bill_columns": header or [],
        "bills": bills,
        "average": average,
        "average_label": average[0] if average else None,
        "average_values": average[1:] if average else [],
        "tally_from_date": table.get("from_date"),
        "tally_to_date": table.get("to_date"),
    }


# ============================================================
# LIVE FETCHERS
# ============================================================

async def fetch_group_payment_performance(
    company_name: str | None,
    from_date: date,
    to_date: date,
    group: str = "Sundry Debtors",
) -> dict:
    raw = await TallyClient().send_xml(
        _request(
            "Group Payment Performance",
            company_name,
            from_date,
            to_date,
            f"<GROUPNAME>{escape(group)}</GROUPNAME>",
        ),
        timeout=30.0,
    )
    return parse_group_payment_performance(raw, group=group)


async def fetch_ledger_payment_performance(
    company_name: str | None,
    ledger: str,
    from_date: date,
    to_date: date,
) -> dict:
    raw = await TallyClient().send_xml(
        _request(
            "Ledger Payment Performance",
            company_name,
            from_date,
            to_date,
            f"<LEDGERNAME>{escape(ledger)}</LEDGERNAME>",
        ),
        timeout=30.0,
    )
    return parse_ledger_payment_performance(raw, ledger=ledger)
