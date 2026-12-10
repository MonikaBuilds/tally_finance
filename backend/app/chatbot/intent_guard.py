"""
Pre-LLM and fallback intent guard for the Tally Chatbot.

Separates user queries that do not map to an approved Tally tool into:
1. Greeting / small talk -> friendly welcome + Tally starter prompts
2. Ambiguous / incomplete Tally query -> targeted clarifying question + chips
3. Out-of-scope / non-Tally query -> polite Tally-only scope reminder + chips
"""

from __future__ import annotations

import re

_GREETING_RE = re.compile(
    r"^(?:hi+|hello+|hey+|hii+|good\s+(?:morning|afternoon|evening|day)|"
    r"thanks?(?:\s+you)?|thank\s+you|ok(?:ay)?|namaste)\b[!.,?\s]*$",
    re.IGNORECASE,
)

_TALLY_DOMAIN_RE = re.compile(
    r"\b(?:tally|profit|loss|p\s*&\s*l|balance\s*sheet|trial\s*balance|day\s*book|"
    r"ledger|ledgers|receivable|receivables|payable|payables|invoice|invoices|"
    r"bill|bills|pending|overdue|overdue|inventory|stock|godown|item|items|"
    r"gst|tds|tax|bank|cash|voucher|vouchers|payment|payments|receipt|receipts|"
    r"sales|purchase|purchases|revenue|expense|expenses|income|turnover|"
    r"customer|customers|supplier|suppliers|vendor|vendors|party|parties|"
    r"opening\s+balance|closing\s+balance|cost\s+centre|cost\s+center|"
    r"credit\s+note|debit\s+note|financial|accounting|fy|quarter)\b",
    re.IGNORECASE,
)

_OFF_TOPIC_RE = re.compile(
    r"\b(?:weather|forecast|temperature|rain|cricket|football|soccer|ipl|match|score|"
    r"movie|film|song|lyrics|music|recipe|cook|cooking|joke|poem|story|"
    r"python|javascript|java|html|css|react|sql\s+tutorial|code|programming|"
    r"president|prime\s+minister|capital\s+of|population\s+of|translate|"
    r"horoscope|zodiac|news|sports|game|gaming)\b",
    re.IGNORECASE,
)

_VAGUE_PROMPTS: tuple[tuple[re.Pattern[str], str, list[str]], ...] = (
    (
        re.compile(r"^(?:show\s+)?balances?\.?\??$", re.IGNORECASE),
        "What exact balance would you like to see — your Balance Sheet, Trial Balance, Bank & Cash Balance, or a specific ledger's balance?",
        [
            "Show Balance Sheet",
            "Show Trial Balance",
            "What is my bank balance?",
            "List ledgers",
        ],
    ),
    (
        re.compile(r"^(?:show\s+)?statements?\.?\??$", re.IGNORECASE),
        "Which statement would you like to view — a Customer/Party statement, Supplier statement, or Bank transactions?",
        [
            "Show receivables",
            "Show payables",
            "List ledgers",
        ],
    ),
    (
        re.compile(r"^(?:show\s+)?(?:totals?|amounts?|numbers?|figures?|details?)\.?\??$", re.IGNORECASE),
        "Could you clarify which figures you want — Revenue, Expenses, Pending Invoices, or a specific ledger?",
        [
            "What is my revenue this month?",
            "Show top expenses",
            "Which invoices are pending?",
            "Show Profit & Loss",
        ],
    ),
    (
        re.compile(r"^(?:show|open|get|check|give|tell|help|reports?|summary|data|tally)\.?\??$", re.IGNORECASE),
        "I didn't quite catch what exact Tally report you need. Which one would you like me to pull?",
        [
            "Show Profit & Loss",
            "Show Balance Sheet",
            "What are my outstanding receivables?",
            "Show stock summary",
        ],
    ),
)

OUT_OF_SCOPE_MESSAGE = (
    "This assistant is for Tally financial queries only. "
    "You can ask about Profit & Loss, Balance Sheet, Trial Balance, Day Book, "
    "Ledgers, Receivables, Payables, Banking, GST, or Inventory Books."
)

OUT_OF_SCOPE_SUGGESTIONS = [
    "Show Profit & Loss",
    "What are my receivables?",
    "Which invoices are pending?",
    "Show stock summary",
]

CLARIFICATION_FALLBACK_MESSAGE = (
    "I didn't quite understand what exact Tally information you need. "
    "Could you rephrase with the report or ledger name, or choose an option below?"
)


def classify_pre_llm_query(message: str) -> dict | None:
    """
    Fast deterministic guard before calling Gemini.
    Returns a response dict for greetings, obviously vague queries, or clear off-topic questions.
    Returns None when the query should proceed to the router / LLM.
    """
    cleaned = (message or "").strip()
    if not cleaned:
        return None

    if _GREETING_RE.match(cleaned):
        return {
            "success": True,
            "source": "assistant",
            "intent": "greeting",
            "answer": (
                "Hello! I'm your Tally Financial Intelligence assistant. "
                "Ask me about your Profit & Loss, Balance Sheet, Receivables, Payables, Ledgers, or Inventory."
            ),
            "suggestions": [
                "What is my revenue this month?",
                "Show Profit & Loss",
                "What are my outstanding receivables?",
                "Show stock summary",
            ],
            "data": None,
        }

    for pattern, prompt, suggestions in _VAGUE_PROMPTS:
        if pattern.match(cleaned):
            return {
                "success": False,
                "source": "clarification",
                "intent": "clarification",
                "answer": prompt,
                "suggestions": suggestions,
                "data": None,
            }

    if _OFF_TOPIC_RE.search(cleaned) and not _TALLY_DOMAIN_RE.search(cleaned):
        return {
            "success": False,
            "source": "scope_guard",
            "intent": "out_of_scope",
            "answer": OUT_OF_SCOPE_MESSAGE,
            "suggestions": OUT_OF_SCOPE_SUGGESTIONS,
            "data": None,
        }

    return None


def classify_unmatched_query(message: str) -> dict:
    """
    Classify a query that neither local routing nor Gemini could map to a Tally tool.
    If it mentions Tally/accounting terms, ask for clarification; otherwise treat as out-of-scope.
    """
    cleaned = (message or "").strip()
    if _TALLY_DOMAIN_RE.search(cleaned):
        return {
            "success": False,
            "source": "clarification",
            "intent": "clarification",
            "answer": CLARIFICATION_FALLBACK_MESSAGE,
            "suggestions": OUT_OF_SCOPE_SUGGESTIONS,
            "data": None,
        }

    return {
        "success": False,
        "source": "scope_guard",
        "intent": "out_of_scope",
        "answer": OUT_OF_SCOPE_MESSAGE,
        "suggestions": OUT_OF_SCOPE_SUGGESTIONS,
        "data": None,
    }
