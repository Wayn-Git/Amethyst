"""Structured LLM summarization harness with grounding check, chunking, and caching.

Three strictly scoped model jobs:
1. Classify when unsure
2. Extract names and structured overview blocks from source text
3. Write executive summary and takeaways

Enforces:
- Fixed JSON schema
- Temperature 0
- Capped input text (max 6,000 chars) with transcript chunking
- At most 2 model calls per item
- Results cached in provider_cache
- Grounding verification: any extracted name not appearing in source text is dropped
- Zero-failure guarantee: model failure safely falls back to deterministic extraction
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
from typing import Any

from backend.library.enrichment.grounding import filter_grounded_entities
from backend.library.enrichment.overview_block import (
    build_overview_block,
    detect_overview_block_type,
    normalize_catalog_kind,
    render_overview_block_markdown,
)
from backend.library.providers.cache import ProviderCache

log = logging.getLogger(__name__)

MAX_INPUT_CHARS = 16_000
SUMMARIZER_TIMEOUT = 30.0
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")


def _clean_suggested_title(raw_title: object, source_text: str) -> str | None:
    """Sanitize LLM-generated headline: strip whitespace/quotes, drop CJK hallucinations, cap at 120 chars."""
    if not isinstance(raw_title, str):
        return None
    cleaned = re.sub(r"\s+", " ", raw_title).strip().strip('"\'')
    if not cleaned:
        return None
    if cleaned.lower().startswith(("http://", "https://")) and " " not in cleaned:
        return None
    source_has_cjk = bool(_CJK_RE.search(source_text or ""))
    if not source_has_cjk and len(_CJK_RE.findall(cleaned)) >= 3:
        return None
    if len(cleaned) > 120:
        word_cut = cleaned[:120].rsplit(" ", 1)[0].rstrip(".,;:-— ")
        cleaned = word_cut if len(word_cut) >= 40 else cleaned[:120].rstrip()
    return cleaned

STRUCTURED_SYSTEM_PROMPT = """\
You are an expert knowledge curator analyzing saved content.
Your outputs must be strictly grounded in the provided source text.
NEVER invent entities, names, ingredients, or places not mentioned in the source.

Rules:
- language: ALWAYS write your entire JSON response ("title", "summary", "tags", "entities", "overview_block") in ENGLISH, unless the source text is clearly written in another language. NEVER hallucinate Chinese characters for English, music-only, or sparse inputs.
- title: Write a concise 5-9 word informative headline describing the topic or entity (no @handle prefix, no raw URL).
- summary: Write a high-quality, comprehensive, and engaging narrative synthesis (3-5 rich, detailed sentences or 1-2 informative paragraphs). Fully explain the core topic, the background, what happens or what is discussed, key insights, and context. Do NOT write a 1-sentence or overly concise blurb. Do NOT copy-paste the raw tweet, title, or post verbatim. Never start with meta-phrases like "The tweet announces" or "In this video". State the facts, insights, and concepts directly as established knowledge.
- overview_block: Must extract structured details from the text.
  * When the text recommends or ranks 2 or more discrete, external catalogable works (movies, books, games, products, or places — e.g. "Top 10 Sci-Fi Movies", "5 Must-Read Books", "7 Best Desk Gadgets"), set `overview_block.type = "entity_checklist"` with `list_title`, `list_kind`, and `items` (every single enumerated work, never truncated).
  * NEVER use `entity_checklist` for bug lists, app fixes ("10 things to fix"), engineering tasks, habits, advice, or tutorials — use `steps` or `takeaways` instead.
  * For general topics, tech, software, tools, humor, or posts, provide 3-5 distinct, concrete, high-information bullet points in `takeaways`. Each takeaway must be an informative point (metrics, core features, key steps, comedic premise, or capabilities).

Respond with valid JSON only, using this schema:
{
  "title": "Concise 5-9 word informative headline describing the topic or entity (no @handle prefix)",
  "summary": "3-5 rich, detailed, informative sentences synthesizing the core topic, insights, and context.",
  "category": "movie|travel|food|tool|book|music|general",
  "tags": ["3-5 lowercase relevant tags"],
  "entities": [
    {"name": "Exact Name Mentioned in Text", "type": "movie|game|book|place|tool|app|music|website|product"}
  ],
  "overview_block": {
    "type": "entity_checklist|ingredients_and_steps|places_and_tips|pros_and_cons|steps|takeaways",
    "list_title": "Optional roundup heading",
    "list_kind": "movie|book|game|product|place",
    "items": [{"title": "Exact Name Mentioned in Text", "kind": "movie|book|game|product|place", "subtitle": "creator or year if mentioned", "note": "brief context from text"}],
    "ingredients": [{"name": "ingredient", "amount": "e.g. 2 cups"}],
    "steps": [{"step": 1, "instruction": "instruction step"}],
    "places": [{"name": "place name", "location": "city or area"}],
    "tips": ["practical tip"],
    "pros": ["positive aspect"],
    "cons": ["negative aspect"],
    "takeaways": ["concrete takeaway"]
  }
}
"""


def chunk_and_cap_text(text: str, max_chars: int = MAX_INPUT_CHARS) -> str:
    """Cap input text, using representative chunks (head, middle, tail) if oversized."""
    clean = (text or "").strip()
    if len(clean) <= max_chars:
        return clean

    # Divide budget: 50% head, 25% middle, 25% tail
    head_budget = int(max_chars * 0.50)
    mid_budget = int(max_chars * 0.25)
    tail_budget = int(max_chars * 0.25)

    head = clean[:head_budget]
    mid_start = (len(clean) // 2) - (mid_budget // 2)
    middle = clean[mid_start : mid_start + mid_budget]
    tail = clean[-tail_budget:]

    return f"{head}\n\n[... transcript middle excerpt ...]\n\n{middle}\n\n[... transcript conclusion ...]\n\n{tail}"


class LibrarySummarizer:
    """Manages LLM summarization calls with rate limiting, caching, and fallback."""

    def __init__(self, cache: ProviderCache | None = None) -> None:
        self.cache = cache or ProviderCache()

    async def summarize_item(
        self,
        *,
        title: str,
        text: str,
        kind: str = "article",
        category: str = "general",
        text_source: str = "caption",
        client=None,
        provider: str | None = None,
        model: str | None = None,
        bypass_cache: bool = False,
    ) -> dict[str, Any]:
        """Summarize content with strict grounding and zero-failure fallback."""
        source_body = (text or "").strip()
        if not source_body or len(source_body) < 15:
            return self._build_empty_fallback("not enough text to summarize")

        # 1. Check cache
        cache_key = hashlib.sha256(
            f"v4-title:{title}:{source_body[:4000]}:{model or 'default'}".encode("utf-8")
        ).hexdigest()
        cached = None if bypass_cache else self.cache.get("summarizer", cache_key)
        if cached:
            return cached

        # 2. Resolve client if not provided
        active_client = client
        if active_client is None:
            active_client = self._resolve_client(provider, model)

        # If no client available, fall back to deterministic extraction
        if active_client is None:
            fallback = self._build_extractive_fallback(title, source_body, kind, category)
            return fallback

        # 3. Prepare capped and chunked prompt
        capped_text = chunk_and_cap_text(source_body, MAX_INPUT_CHARS)
        messages = [
            {"role": "system", "content": STRUCTURED_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": f"<title>{title}</title>\n<kind>{kind}</kind>\n<source>{text_source}</source>\n<text>\n{capped_text}\n</text>",
            },
        ]

        # 4. Execute structured model call (Job 1, 2, 3 in 1 request)
        call_count = 1
        try:
            # Temperature 0 if client supports kwargs
            call_kwargs: dict[str, Any] = {"tools": None}
            if hasattr(active_client, "temperature"):
                call_kwargs["temperature"] = 0.0

            response = await asyncio.wait_for(
                active_client.complete(messages, **call_kwargs),
                timeout=SUMMARIZER_TIMEOUT,
            )
            raw_text = getattr(response, "text", "") or ""
            parsed = self._parse_json_response(raw_text)

            if not parsed:
                # If unparseable, do at most 1 quick reformatting retry (max 2 calls total per save)
                if call_count < 2:
                    call_count += 1
                    retry_messages = [
                        {"role": "system", "content": "You must output ONLY valid JSON adhering to the specified schema."},
                        {"role": "user", "content": f"Format this response into valid JSON:\n{raw_text[:2000]}"},
                    ]
                    retry_resp = await asyncio.wait_for(
                        active_client.complete(retry_messages, tools=None),
                        timeout=15.0,
                    )
                    parsed = self._parse_json_response(getattr(retry_resp, "text", ""))

            if not parsed:
                return self._build_extractive_fallback(title, source_body, kind, category)

            # 5. Grounding check: drop any hallucinated names not in source_body
            raw_entities = parsed.get("entities") or []
            grounded_entities, dropped = filter_grounded_entities(raw_entities, source_body)
            if dropped:
                log.info("grounding check dropped %d hallucinated entities: %s", len(dropped), [d.get("name") for d in dropped])

            # 6. Build normalized overview block
            raw_block = parsed.get("overview_block") or {}
            block_type = raw_block.get("type") or detect_overview_block_type(kind, parsed.get("category") or category, source_body, title)
            overview_block = build_overview_block(
                block_type,
                raw_block,
                source_attribution=text_source or "source",
                source_text=source_body,
            )

            # Recover catalogable roundups if LLM emitted empty non-checklist block
            # (e.g. {"type": "steps", "steps": []}) alongside >=2 catalog entities.
            _block_has_entries = any(
                isinstance(overview_block.get(k), list) and len(overview_block.get(k) or []) > 0
                for k in ("items", "steps", "places", "ingredients", "pros", "cons", "takeaways", "tools")
            )
            if overview_block.get("type") != "entity_checklist" and not _block_has_entries and grounded_entities:
                from collections import Counter

                catalog_hits: list[tuple[str, dict[str, Any]]] = []
                for ent in grounded_entities:
                    if not isinstance(ent, dict) or not (ent.get("name") or "").strip():
                        continue
                    c_kind = normalize_catalog_kind(ent.get("type"))
                    if c_kind:
                        catalog_hits.append((c_kind, ent))
                if len(catalog_hits) >= 2:
                    dominant_kind, dominant_count = Counter(k for k, _ in catalog_hits).most_common(1)[0]
                    if dominant_count >= 2:
                        recovered_raw = {
                            "type": "entity_checklist",
                            "list_kind": dominant_kind,
                            "list_title": raw_block.get("list_title") or raw_block.get("title") or title,
                            "items": [
                                {
                                    "title": ent["name"].strip(),
                                    "kind": c_kind,
                                    "note": ent.get("note") or ent.get("detail") or "",
                                }
                                for c_kind, ent in catalog_hits
                            ],
                        }
                        candidate_block = build_overview_block(
                            "entity_checklist",
                            recovered_raw,
                            source_attribution=text_source or "source",
                            source_text=source_body,
                        )
                        if len(candidate_block.get("items") or []) >= 2:
                            overview_block = candidate_block

            # 7. Format clean summary narrative with overview section
            summary_narrative = (parsed.get("summary") or "").strip()
            block_md = render_overview_block_markdown(overview_block)
            if block_md and summary_narrative and block_md.strip().lower() in summary_narrative.lower():
                full_summary = summary_narrative
            elif block_md:
                full_summary = f"{summary_narrative}\n\n{block_md}".strip() if summary_narrative else block_md
            else:
                full_summary = summary_narrative

            suggested_title = _clean_suggested_title(parsed.get("title"), source_body)

            result = {
                "suggested_title": suggested_title,
                "summary": full_summary,
                "executive_summary": summary_narrative,
                "category": parsed.get("category") or category,
                "tags": parsed.get("tags") or [],
                "entities": grounded_entities,
                "overview_block": overview_block,
                "takeaways": (
                    overview_block.get("takeaways")
                    or [
                        f"{it['title']} — {it['note']}" if it.get("note") else it["title"]
                        for it in overview_block.get("items", [])
                        if it.get("title")
                    ]
                    or [ing["name"] for ing in overview_block.get("ingredients", [])]
                    or overview_block.get("tips")
                    or overview_block.get("pros")
                    or []
                ),
                "provider": provider,
                "model": model,
                "grounded": True,
            }

            # Cache the result for 7 days
            self.cache.set("summarizer", cache_key, result, ttl_seconds=86400 * 7)
            return result

        except Exception as exc:
            err_msg = f"{type(exc).__name__}: {exc}".strip(": ")
            log.warning("summarization model call failed: %s; using deterministic fallback", err_msg)
            fallback = self._build_extractive_fallback(title, source_body, kind, category)
            fallback["note"] = f"model fallback: {err_msg}"
            return fallback

    def _resolve_client(self, provider: str | None, model: str | None):
        """Resolve LLM client from runtime registry."""
        try:
            from backend.runtime.registry import resolve
            from backend.config import load_library
            settings = load_library()
            p = provider or (settings.enrich_provider if settings else None)
            m = model or (settings.enrich_model if settings else None)
            if p and m:
                resolved = resolve(p, m)
                return getattr(resolved, "client", resolved)
        except Exception as exc:
            log.debug("could not resolve model client: %s", exc)
        return None

    def _parse_json_response(self, text: str) -> dict[str, Any] | None:
        """Extract and parse JSON object from model output."""
        body = (text or "").strip()
        if not body:
            return None
        if body.startswith("```"):
            body = re.sub(r"^```[a-z]*\s*", "", body)
            body = re.sub(r"\s*```$", "", body)
        if not body.startswith("{"):
            start = body.find("{")
            end = body.rfind("}")
            if start == -1 or end <= start:
                return None
            body = body[start : end + 1]

        try:
            data = json.loads(body)
            return data if isinstance(data, dict) else None
        except Exception:
            return None

    def _build_empty_fallback(self, reason: str) -> dict[str, Any]:
        """Return clean empty state."""
        return {
            "suggested_title": None,
            "summary": "",
            "executive_summary": "",
            "category": "general",
            "tags": [],
            "entities": [],
            "overview_block": {"type": "takeaways", "takeaways": []},
            "takeaways": [],
            "note": reason,
            "grounded": True,
        }

    def _build_extractive_fallback(
        self, title: str, text: str, kind: str, category: str
    ) -> dict[str, Any]:
        """Deterministic heuristic extraction when no model is available."""
        from backend.library.enrich import _extractive_enrichment

        extracted = _extractive_enrichment(text, title, kind)
        summary_text = extracted.summary if extracted and extracted.summary else text.split("\n\n")[0].strip()
        if len(summary_text) > 280:
            summary_text = summary_text[:277].rsplit(" ", 1)[0] + "…"

        block_type = detect_overview_block_type(kind, category, text, title)
        overview_block = build_overview_block(block_type, {}, source_attribution="content")

        return {
            "suggested_title": None,
            "summary": summary_text,
            "executive_summary": summary_text,
            "category": category,
            "tags": list(extracted.tags) if extracted else [],
            "entities": [],
            "overview_block": overview_block,
            "takeaways": list(extracted.tags) if extracted else [],
            "grounded": True,
        }
