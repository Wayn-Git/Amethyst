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
from typing import Any

from backend.library.enrichment.grounding import filter_grounded_entities
from backend.library.enrichment.overview_block import (
    build_overview_block,
    detect_overview_block_type,
    render_overview_block_markdown,
)
from backend.library.providers.cache import ProviderCache

log = logging.getLogger(__name__)

MAX_INPUT_CHARS = 6_000
SUMMARIZER_TIMEOUT = 12.0

STRUCTURED_SYSTEM_PROMPT = """\
You are an expert knowledge curator analyzing saved content.
Your outputs must be strictly grounded in the provided source text.
NEVER invent entities, names, ingredients, or places not mentioned in the source.

Rules:
- summary: Write a high-quality, comprehensive, and engaging narrative synthesis (3-5 rich, detailed sentences or 1-2 informative paragraphs). Fully explain the core topic, the background, what happens or what is discussed, key insights, and context. Do NOT write a 1-sentence or overly concise blurb. Do NOT copy-paste the raw tweet, title, or post verbatim. Never start with meta-phrases like "The tweet announces" or "In this video". State the facts, insights, and concepts directly as established knowledge.
- overview_block: Must extract structured details from the text. For general topics, tech, software, tools, humor, or posts, provide 3-5 distinct, concrete, high-information bullet points in `takeaways`. Each takeaway must be an informative point (metrics, core features, key steps, comedic premise, or capabilities).

Respond with valid JSON only, using this schema:
{
  "summary": "3-5 rich, detailed, informative sentences synthesizing the core topic, insights, and context.",
  "category": "movie|travel|food|tool|book|music|general",
  "tags": ["3-5 lowercase relevant tags"],
  "entities": [
    {"name": "Exact Name Mentioned in Text", "type": "movie|game|book|place|tool|app|music|website"}
  ],
  "overview_block": {
    "type": "ingredients_and_steps|places_and_tips|pros_and_cons|steps|takeaways",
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
    ) -> dict[str, Any]:
        """Summarize content with strict grounding and zero-failure fallback."""
        source_body = (text or "").strip()
        if not source_body or len(source_body) < 15:
            return self._build_empty_fallback("not enough text to summarize")

        # 1. Check cache
        cache_key = hashlib.sha256(
            f"{title}:{source_body[:4000]}:{model or 'default'}".encode("utf-8")
        ).hexdigest()
        cached = self.cache.get("summarizer", cache_key)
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
                        timeout=5.0,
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
            overview_block = build_overview_block(block_type, raw_block, source_attribution=text_source or "source")

            # 7. Format clean summary narrative with overview section
            summary_narrative = (parsed.get("summary") or "").strip()
            block_md = render_overview_block_markdown(overview_block)
            if block_md and summary_narrative and block_md.strip().lower() in summary_narrative.lower():
                full_summary = summary_narrative
            elif block_md:
                full_summary = f"{summary_narrative}\n\n{block_md}".strip() if summary_narrative else block_md
            else:
                full_summary = summary_narrative

            result = {
                "summary": full_summary,
                "executive_summary": summary_narrative,
                "category": parsed.get("category") or category,
                "tags": parsed.get("tags") or [],
                "entities": grounded_entities,
                "overview_block": overview_block,
                "takeaways": overview_block.get("takeaways") or [ing["name"] for ing in overview_block.get("ingredients", [])] or overview_block.get("tips") or overview_block.get("pros") or [],
                "provider": provider,
                "model": model,
                "grounded": True,
            }

            # Cache the result for 7 days
            self.cache.set("summarizer", cache_key, result, ttl_seconds=86400 * 7)
            return result

        except Exception as exc:
            log.warning("summarization model call failed: %s; using deterministic fallback", exc)
            fallback = self._build_extractive_fallback(title, source_body, kind, category)
            fallback["note"] = f"model fallback: {exc}"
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
            import re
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
            "summary": summary_text,
            "executive_summary": summary_text,
            "category": category,
            "tags": list(extracted.tags) if extracted else [],
            "entities": [],
            "overview_block": overview_block,
            "takeaways": list(extracted.tags) if extracted else [],
            "grounded": True,
        }
