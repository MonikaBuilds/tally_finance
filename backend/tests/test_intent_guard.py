from app.chatbot.intent_guard import (
    classify_pre_llm_query,
    classify_unmatched_query,
)


def test_greetings_return_friendly_welcome_and_suggestions():
    res = classify_pre_llm_query("hi")
    assert res is not None
    assert res["intent"] == "greeting"
    assert res["success"] is True
    assert len(res["suggestions"]) >= 3


def test_vague_tally_queries_ask_clarifying_question():
    res = classify_pre_llm_query("balance")
    assert res is not None
    assert res["intent"] == "clarification"
    assert "Balance Sheet" in res["answer"]
    assert "Show Balance Sheet" in res["suggestions"]

    res2 = classify_pre_llm_query("show")
    assert res2 is not None
    assert res2["intent"] == "clarification"


def test_off_topic_queries_return_tally_only_scope_message():
    for q in ("What is the weather today?", "Write a python script to sort a list", "Who won the cricket match?"):
        res = classify_pre_llm_query(q)
        assert res is not None
        assert res["intent"] == "out_of_scope"
        assert "Tally" in res["answer"]
        assert len(res["suggestions"]) >= 3


def test_specific_tally_queries_proceed_to_router_or_llm():
    assert classify_pre_llm_query("Show Profit & Loss for FY 2025-26") is None
    assert classify_pre_llm_query("What is the weather impact on our sales ledger?") is None


def test_unmatched_fallback_distinguishes_tally_clarification_vs_out_of_scope():
    tally_unclear = classify_unmatched_query("check my abc ledger thing")
    assert tally_unclear["intent"] == "clarification"

    non_tally = classify_unmatched_query("tell me something interesting about mars")
    assert non_tally["intent"] == "out_of_scope"
