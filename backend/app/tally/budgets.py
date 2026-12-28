"""
Tally Budget discovery, XML export, and lookup helpers.

Only returns real Budget masters configured in Tally. If a company has no
budgets in Tally (or Tally returns no budget allocations), callers receive
``available=False`` and must never fabricate fallback figures.
"""

from __future__ import annotations

import logging
import re
from datetime import date
from typing import Any

from app.tally.client import TallyClient
from app.tally.parsers.common import (
    _first_text,
    _text,
    format_tally_date,
    parse_xml,
    to_optional_float,
)
from app.tally.xml_builders.common import build_company_variable

logger = logging.getLogger(__name__)

_PREFIX_RE = re.compile(r"^(add:|less:)\s*", re.IGNORECASE)


def _normalize_key(name: str | None) -> str:
    cleaned = _PREFIX_RE.sub("", name or "").strip()
    cleaned = re.sub(r":+$", "", cleaned)
    return " ".join(cleaned.split()).casefold()


def build_budgets_request(company_name: str | None = None) -> str:
    """Build Tally XML Collection request to fetch configured Budget masters."""
    company_xml = build_company_variable(company_name)
    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>Tally Budgets</ID>
    </HEADER>
    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {company_xml}
            </STATICVARIABLES>
            <TDL>
                <TDLMESSAGE>
                    <COLLECTION NAME="Tally Budgets">
                        <TYPE>Budget</TYPE>
                        <FETCH>
                            NAME,
                            PARENT,
                            PERIODFROM,
                            PERIODTO,
                            ISGROUPSBUDGET,
                            ISLEDGERSBUDGET,
                            BUDGETGROUPLIST.LIST,
                            BUDGETLEDGERLIST.LIST
                        </FETCH>
                    </COLLECTION>
                </TDLMESSAGE>
            </TDL>
        </DESC>
    </BODY>
</ENVELOPE>
"""


def _extract_budget_entries(budget_node, list_tag: str, name_tags: tuple[str, ...]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for item in budget_node.findall(f".//{list_tag}"):
        account_name = _first_text(item, *name_tags)
        raw_amount = _first_text(item, "BUDGETAMOUNT", "AMOUNT", "CLOSINGBALANCE")
        amount = to_optional_float(raw_amount)
        if not account_name or amount is None:
            continue
        entries.append(
            {
                "name": account_name.strip(),
                "amount": round(abs(float(amount)), 2),
                "raw_amount": round(float(amount), 2),
                "period_from": format_tally_date(_text(item, "PERIODFROM")),
                "period_to": format_tally_date(_text(item, "PERIODTO")),
            }
        )
    return entries


def parse_tally_budgets(xml_text: str) -> list[dict[str, Any]]:
    """Parse Tally's Budget collection XML into structured budget definitions."""
    if not xml_text or not xml_text.strip():
        return []

    root = parse_xml(xml_text)
    if root.find(".//LINEERROR") is not None:
        return []

    budgets: list[dict[str, Any]] = []
    for node in root.findall(".//BUDGET"):
        name = (node.get("NAME") or _first_text(node, "NAME") or "").strip()
        if not name:
            continue

        group_entries = _extract_budget_entries(
            node, "BUDGETGROUPLIST.LIST", ("GROUPNAME", "NAME")
        )
        ledger_entries = _extract_budget_entries(
            node, "BUDGETLEDGERLIST.LIST", ("LEDGERNAME", "NAME")
        )
        all_entries = group_entries + ledger_entries
        if not all_entries:
            continue

        budgets.append(
            {
                "name": name,
                "parent": _text(node, "PARENT") or None,
                "period_from": format_tally_date(_text(node, "PERIODFROM")),
                "period_to": format_tally_date(_text(node, "PERIODTO")),
                "groups": group_entries,
                "ledgers": ledger_entries,
                "entry_count": len(all_entries),
            }
        )

    return budgets


def select_budget(
    budgets: list[dict[str, Any]],
    *,
    budget_name: str | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict[str, Any] | None:
    """Pick the requested budget or best period match from Tally's budgets."""
    if not budgets:
        return None

    if budget_name:
        target = budget_name.strip().casefold()
        for b in budgets:
            if (b.get("name") or "").strip().casefold() == target:
                return b

    if from_date and to_date:
        from_iso = from_date.isoformat()
        to_iso = to_date.isoformat()
        for b in budgets:
            if b.get("period_from") == from_iso and b.get("period_to") == to_iso:
                return b
        for b in budgets:
            b_from = b.get("period_from")
            b_to = b.get("period_to")
            if b_from and b_to and b_from <= to_iso and b_to >= from_iso:
                return b

    return budgets[0]


def budget_to_amount_map(budget: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    """Aggregate Tally budget group & ledger amounts keyed by normalized account name."""
    lookup: dict[str, dict[str, Any]] = {}
    if not budget:
        return lookup

    for entry in (budget.get("groups") or []) + (budget.get("ledgers") or []):
        key = _normalize_key(entry.get("name"))
        if not key:
            continue
        amount = float(entry.get("amount") or 0.0)
        if key not in lookup:
            lookup[key] = {
                "name": entry.get("name"),
                "amount": round(amount, 2),
            }
        else:
            lookup[key]["amount"] = round(lookup[key]["amount"] + amount, 2)

    return lookup


async def fetch_tally_budgets(
    company_name: str | None = None,
    client: TallyClient | None = None,
) -> dict[str, Any]:
    """
    Query Tally for configured budgets in ``company_name``.

    Never raises for missing/empty budgets; connectivity errors return
    ``available=False`` when probing availability cleanly.
    """
    active_client = client or TallyClient()

    try:
        xml_response = await active_client.send_xml(
            build_budgets_request(company_name=company_name)
        )
        budgets = parse_tally_budgets(xml_response)
    except Exception as exc:
        logger.info("Tally budget probe unavailable for %r: %r", company_name, exc)
        return {"available": False, "budgets": []}

    return {
        "available": len(budgets) > 0,
        "budgets": budgets,
    }
