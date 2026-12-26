"""Tests for untruncated summarization, JSON continuation/repair, and provider cascade."""

from __future__ import annotations

import json

import pytest

from backend.library.enrich import enrich_text
from backend.library.enrichment.json_repair import (
    complete_json_with_continuation,
    has_placeholder_copy,
    looks_truncated,
    repair_truncated_json,
)
from backend.library.enrichment.summarizer import LibrarySummarizer
from backend.runtime.capability_profiles import get_capability_profile
from backend.runtime.types import ModelResponse


def test_json_repair_recovers_complete_prefix_and_flags_placeholders():
    truncated = (
        '{"title": "Shaders Showcase", "what_it_is": "Overview of tools", '
        '"entities": [{"name": "Photon", "type": "shader", "detail": "Volumetric clouds"}, '
        '{"name": "Incomp'
    )
    assert looks_truncated(truncated, finish_reason="length") is True
    repaired = repair_truncated_json(truncated)
    assert repaired is not None
    assert len(repaired["entities"]) == 1
    assert repaired["entities"][0]["name"] == "Photon"
    assert has_placeholder_copy({"summary": "Mod 1 summary and Mod 2 summary", "entities": []}) is True


def test_looks_truncated_cases():
    valid = '{"title": "Valid", "summary": "Complete sentence."}'
    assert looks_truncated(valid, finish_reason="stop") is False
    assert looks_truncated(valid, finish_reason=None) is False
    assert looks_truncated(valid, finish_reason="length") is True
    assert looks_truncated(valid, finish_reason="MAX_TOKENS") is True
    assert looks_truncated('```json\n{"title": "Cut', finish_reason=None) is True
    assert looks_truncated("not json at all", finish_reason=None) is False
    assert looks_truncated("{", finish_reason=None) is True


def test_has_placeholder_copy_cases():
    assert has_placeholder_copy({"summary": "Item 1 summary explains the concept."}) is True
    assert has_placeholder_copy({"overview_block": {"steps": [{"step": 1, "instruction": "Step 1 placeholder"}]}}) is True
    assert has_placeholder_copy({"summary": "This cuts off mid-thought..."}) is True
    assert has_placeholder_copy({"what_it_is": "Unfinished sentence…"}) is True
    assert has_placeholder_copy({"summary": "category: movie\ntags: [cinema]"}) is True
    assert has_placeholder_copy({"what_it_is": "---\ntitle: Something\n---\nBody"}) is True
    assert has_placeholder_copy({
        "title": "Practical Guide",
        "what_it_is": "Clear breakdown of modern workflows.",
        "summary": "A complete summary with concrete details and no placeholder text.",
        "key_points": ["First point", "Second point"],
        "entities": [{"name": "Photon", "type": "tool", "detail": "Renders clouds", "source_excerpt": "...quoted excerpt..."}],
    }) is False


def test_repair_truncated_json_recovers_sections_and_discards_incomplete_items():
    raw = (
        '{"title": "Field Guide", "what_it_is": "Structured analysis", '
        '"summary": "Full complete summary.", '
        '"sections": ['
        '{"heading": "Part 1", "body": "Complete section body.", "items": ["a", "b"]}, '
        '{"heading": "Part 2", "body": "Incomp'
    )
    repaired = repair_truncated_json(raw)
    assert repaired is not None
    assert repaired["title"] == "Field Guide"
    assert repaired["summary"] == "Full complete summary."
    assert len(repaired["sections"]) == 1
    assert repaired["sections"][0]["heading"] == "Part 1"

    assert repair_truncated_json("{") is None
    assert repair_truncated_json("[]") is None
    assert repair_truncated_json("not json") is None


@pytest.mark.asyncio
async def test_complete_json_with_continuation_stitches_and_runs_once():
    prefix = '{"title": "Deep Analysis", "summary": "Complete overview.", "entities": [{"name": "Alpha", "type": "tool", "detail": "Core engine"}'
    tail = ', {"name": "Beta", "type": "tool", "detail": "Companion module"}], "tags": ["analysis"]}'

    class ContinuingClient:
        def __init__(self):
            self.calls = 0
            self.last_messages = None
            self.last_params = None

        async def complete(self, messages, tools=None, params=None):
            self.calls += 1
            self.last_messages = messages
            self.last_params = params
            return ModelResponse(text=tail, stop_reason="stop")

    client = ContinuingClient()
    result = await complete_json_with_continuation(
        client,
        [{"role": "user", "content": "Summarize source"}],
        prefix,
        max_tokens=8192,
    )
    assert client.calls == 1
    assert client.last_params is not None
    assert client.last_params.max_tokens == 8192
    assert result is not None
    assert result["title"] == "Deep Analysis"
    assert [e["name"] for e in result["entities"]] == ["Alpha", "Beta"]
    assert result["tags"] == ["analysis"]


@pytest.mark.asyncio
async def test_complete_json_with_continuation_falls_back_to_prefix_repair_on_error():
    prefix = (
        '{"title": "Partial Guide", "summary": "Complete summary.", '
        '"entities": [{"name": "Alpha", "type": "tool", "detail": "Works"}, {"name": "Cut'
    )

    class FailingClient:
        async def complete(self, *a, **kw):
            raise RuntimeError("network blip")

    result = await complete_json_with_continuation(
        FailingClient(),
        [{"role": "user", "content": "Summarize source"}],
        prefix,
        max_tokens=8192,
    )
    assert result is not None
    assert result["title"] == "Partial Guide"
    assert [e["name"] for e in result["entities"]] == ["Alpha"]


def test_capability_profiles_allow_8192_output_tokens():
    for provider in ("kilocode", "google", "openai", "anthropic", "groq", "openrouter", "deepseek", "nvidia"):
        profile = get_capability_profile(provider)
        assert profile.max_tokens_ceiling >= 8192, f"{provider} ceiling is {profile.max_tokens_ceiling}"


@pytest.mark.asyncio
async def test_enrich_cascades_on_429_to_healthy_provider(monkeypatch):
    class QuotaClient:
        name = "google"

        async def complete(self, *a, **kw):
            raise RuntimeError("429 RESOURCE_EXHAUSTED")

    class HealthyClient:
        name = "kilocode"

        async def complete(self, *a, **kw):
            return (
                '{"title": "Healthy Guide", '
                '"what_it_is": "A clear practical breakdown of workflows.", '
                '"summary": "Full complete summary sentence without truncation.", '
                '"key_points": ["Point A"], '
                '"sections": [], '
                '"entities": [], '
                '"tags": ["workflow"]}'
            )

    monkeypatch.setattr(
        "backend.library.enrich._candidate_clients",
        lambda *a, **kw: [QuotaClient(), HealthyClient()],
    )
    res = await enrich_text("Long genuine article body " * 20, kind="article", url="https://example.com/guide")
    assert res is not None
    assert "Healthy Guide" in res.title
    assert "Full complete summary" in res.summary
    assert res.note is None


@pytest.mark.asyncio
async def test_enrich_cascades_on_410_and_placeholder_output(monkeypatch):
    class EolClient:
        name = "nvidia"

        async def complete(self, *a, **kw):
            raise RuntimeError("HTTP 410 Gone: model has reached its end of life")

    class PlaceholderClient:
        name = "groq"

        async def complete(self, *a, **kw):
            return json.dumps({
                "title": "Bad Response",
                "summary": "Mod 1 summary and Mod 2 summary",
                "entities": [],
                "tags": ["bad"],
            })

    class GoodClient:
        name = "kilocode"

        async def complete(self, *a, **kw):
            return json.dumps({
                "title": "Complete Reference",
                "content_domain": "reference",
                "what_it_is": "Structured overview of real tools.",
                "summary": "Comprehensive reference explaining every listed tool accurately.",
                "key_points": ["Covers installation", "Compares performance"],
                "sections": [{"heading": "Core Tools", "body": "Detailed comparison.", "items": ["Alpha", "Beta"]}],
                "entities": [
                    {"name": "Alpha", "type": "tool", "detail": "Fast CLI", "specs": {"license": "MIT"}, "source_excerpt": "Alpha is a fast CLI"},
                ],
                "overview_block": {"type": "takeaways", "takeaways": ["Covers installation"]},
                "tags": ["Tools", "reference"],
            })

    monkeypatch.setattr(
        "backend.library.enrich._candidate_clients",
        lambda *a, **kw: [EolClient(), PlaceholderClient(), GoodClient()],
    )
    res = await enrich_text("Alpha is a fast CLI tool for structured workflows. " * 6, kind="article", text_source="page")
    assert res.note is None
    assert res.title == "Complete Reference"
    assert res.what_it_is == "Structured overview of real tools."
    assert res.key_points == ("Covers installation", "Compares performance")
    assert len(res.sections) == 1
    assert res.entities[0]["specs"] == {"license": "MIT"}
    assert res.overview_block is not None
    assert res.tags == ("tools", "reference")


@pytest.mark.asyncio
async def test_enrich_uses_8192_budget_and_continues_truncated_response():
    class TruncatingThenContinuingClient:
        def __init__(self):
            self.calls = 0
            self.max_tokens_seen = []

        async def complete(self, messages, tools=None, params=None):
            self.calls += 1
            if params is not None:
                self.max_tokens_seen.append(params.max_tokens)
            if self.calls == 1:
                return ModelResponse(
                    text='{"title": "Long Roundup", "summary": "Complete roundup summary.", "tags": ["tools"], "resources": [{"type": "tool", "name": "Alpha", "detail": "First"}',
                    stop_reason="length",
                )
            return ModelResponse(
                text=', {"type": "tool", "name": "Beta", "detail": "Second"}]}',
                stop_reason="stop",
            )

    client = TruncatingThenContinuingClient()
    res = await enrich_text(
        "Alpha and Beta are practical tools covered in this roundup article. " * 6,
        title="Roundup",
        kind="article",
        text_source="page",
        client=client,
    )
    assert client.calls == 2
    assert all(m >= 8192 for m in client.max_tokens_seen)
    assert res.note is None
    assert [r["name"] for r in res.resources] == ["Alpha", "Beta"]


@pytest.mark.asyncio
async def test_summarizer_retry_window_is_12000_and_fallback_not_chopped_to_280():
    long_source = ("This detailed technical section explains exact tuning parameters for reliable performance. " * 10).strip()
    assert len(long_source) > 400

    summarizer = LibrarySummarizer()
    fallback = summarizer._build_extractive_fallback("Perf Guide", long_source, "article", "general")
    assert len(fallback["summary"]) > 280
    assert not fallback["summary"].endswith("…")

    marker = "UNIQUE_TAIL_MARKER_BEYOND_2000"
    malformed = ("invalid prefix " * 300) + marker
    assert malformed.index(marker) > 2000
    assert malformed.index(marker) < 12000

    class RetryCaptureClient:
        def __init__(self):
            self.calls = 0
            self.retry_prompt = ""
            self.max_tokens = []

        async def complete(self, messages, tools=None, params=None):
            self.calls += 1
            if params is not None:
                self.max_tokens.append(params.max_tokens)
            if self.calls == 1:
                return ModelResponse(text=malformed, stop_reason="stop")
            self.retry_prompt = messages[-1]["content"]
            return ModelResponse(
                text=json.dumps({
                    "title": "Recovered Guide",
                    "content_domain": "reference",
                    "what_it_is": "Guide recovered via wide retry window.",
                    "summary": "Full recovered summary with no truncation.",
                    "category": "general",
                    "tags": ["performance"],
                    "key_points": ["Uses 12000 char window"],
                    "sections": [],
                    "entities": [],
                    "overview_block": {"type": "takeaways", "takeaways": ["Uses 12000 char window"]},
                }),
                stop_reason="stop",
            )

    client = RetryCaptureClient()
    res = await summarizer.summarize_item(
        title="Perf Guide",
        text=long_source,
        kind="article",
        client=client,
        provider="fake",
        model="fake-1",
        bypass_cache=True,
    )
    assert client.calls == 2
    assert marker in client.retry_prompt
    assert all(m >= 8192 for m in client.max_tokens)
    assert res.get("note") is None
    assert res["what_it_is"] == "Guide recovered via wide retry window."


@pytest.mark.asyncio
async def test_summarizer_cascades_on_429_410_and_placeholder_copy(monkeypatch):
    class QuotaClient:
        async def complete(self, *a, **kw):
            raise RuntimeError("429 RESOURCE_EXHAUSTED")

    class EolClient:
        async def complete(self, *a, **kw):
            raise RuntimeError("410 Gone: reached its end of life")

    class PlaceholderClient:
        async def complete(self, *a, **kw):
            return json.dumps({
                "title": "Bad",
                "summary": "Item 1 summary with unfinished text...",
                "category": "general",
                "tags": [],
                "entities": [],
                "overview_block": {"type": "takeaways", "takeaways": []},
            })

    class HealthyClient:
        async def complete(self, *a, **kw):
            return json.dumps({
                "title": "Clean Architecture Breakdown",
                "content_domain": "analysis",
                "what_it_is": "An in-depth architecture review.",
                "summary": "This analysis covers trade-offs across storage engines and consistency models.",
                "category": "general",
                "tags": ["architecture", "systems"],
                "key_points": ["Compares WAL throughput"],
                "sections": [{"heading": "Storage", "body": "WAL keeps writes sequential.", "items": []}],
                "entities": [],
                "overview_block": {"type": "takeaways", "takeaways": ["Compares WAL throughput"]},
            })

    summarizer = LibrarySummarizer()
    monkeypatch.setattr(summarizer, "_resolve_client", lambda *a, **kw: None)
    monkeypatch.setattr(
        summarizer,
        "_resolve_candidate_clients",
        lambda *a, **kw: [
            ("google", "gemini-3.5-flash", QuotaClient()),
            ("nvidia", "old-model", EolClient()),
            ("groq", "bad-model", PlaceholderClient()),
            ("kilocode", "healthy-model", HealthyClient()),
        ],
    )
    res = await summarizer.summarize_item(
        title="Architecture",
        text="This analysis covers trade-offs across storage engines, WAL throughput, and consistency models. " * 4,
        kind="article",
        bypass_cache=True,
    )
    assert res.get("note") is None
    assert res["provider"] == "kilocode"
    assert res["model"] == "healthy-model"
    assert res["content_domain"] == "analysis"
    assert len(res["sections"]) == 1


@pytest.mark.asyncio
async def test_enrich_returns_none_summary_when_all_candidates_fail(monkeypatch):
    class DeadClient:
        name = "nvidia"

        async def complete(self, *a, **kw):
            raise RuntimeError("410 Gone: end of life")

    monkeypatch.setattr("backend.library.enrich._candidate_clients", lambda *a, **kw: [DeadClient()])
    res = await enrich_text(
        "Substantial article body about pour over coffee grind size and ratios. " * 5,
        title="Coffee",
        kind="article",
        text_source="page",
    )
    assert res.summary is None
    assert res.note is not None
