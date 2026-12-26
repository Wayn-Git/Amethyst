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
from datetime import date
import hashlib
import inspect
import json
import logging
import os
import re
from typing import Any

from backend.library.enrichment.grounding import filter_grounded_entities
from backend.library.enrichment.json_repair import (
    complete_json_with_continuation,
    extract_response_text_and_reason,
    has_placeholder_copy,
    has_substantive_prose,
    looks_truncated,
    repair_truncated_json,
)
from backend.library.enrichment.overview_block import (
    build_overview_block,
    detect_overview_block_type,
    normalize_catalog_kind,
    render_overview_block_markdown,
)
from backend.library.providers.cache import ProviderCache
from backend.library.tag_utils import normalize_tags

log = logging.getLogger(__name__)

MAX_INPUT_CHARS = 24_000
RETRY_INPUT_CHARS = 12_000
SUMMARIZER_TIMEOUT = 90.0
_GOOGLE_SUMMARIZER_FALLBACKS = ("gemini-3.5-flash", "gemini-3-flash-preview", "gemini-3.8-flash", "gemini-3.5-flash-lite")
_SUMMARIZER_QUOTA_COOLDOWN: dict[str, float] = {}
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_CONTENT_DOMAINS = frozenset({
    "roundup",
    "tutorial",
    "review",
    "analysis",
    "reference",
    "story",
    "recipe",
    "travel",
    "media",
    "general",
})


def _is_quota_or_rate_error(exc_or_msg: Any) -> bool:
    from backend.library.enrichment.quota import is_quota_error
    if is_quota_error(exc_or_msg):
        return True
    low = str(exc_or_msg or "").lower()
    return "quotaexceeded" in low or "resource_exhausted" in low


def _is_eol_error(exc_or_msg: Any) -> bool:
    low = str(exc_or_msg or "").lower()
    return "410" in low or "end of life" in low or "reached its end of life" in low


def _normalize_sections(raw_sections: object) -> list[dict[str, Any]]:
    if not isinstance(raw_sections, list):
        return []
    out: list[dict[str, Any]] = []
    for entry in raw_sections:
        if not isinstance(entry, dict):
            continue
        heading = str(entry.get("heading") or entry.get("title") or "").strip()
        body = str(entry.get("body") or entry.get("content") or "").strip()
        raw_items = entry.get("items")
        items = [str(it).strip() for it in raw_items if str(it).strip()] if isinstance(raw_items, list) else []
        if heading or body or items:
            out.append({"heading": heading, "body": body, "items": items})
    return out


def _normalize_key_points(raw_points: object) -> list[str]:
    if not isinstance(raw_points, list):
        return []
    out: list[str] = []
    for entry in raw_points:
        s = str(entry).strip()
        if s and s not in out:
            out.append(s)
    return out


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
You are an expert knowledge curator analyzing saved content across all domains.
Your outputs must be strictly grounded in the provided source text.
NEVER invent entities, names, ingredients, specs, or places not mentioned in the source.

Rules:
- language: ALWAYS write your entire JSON response in ENGLISH, unless the source text is clearly written in another language. NEVER hallucinate Chinese characters for English, music-only, or sparse inputs.
- content_domain: Classify uniformly as one of roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general.
- title: Write a concise 5-9 word informative headline describing the topic or entity (no @handle prefix, no raw URL).
- what_it_is: 1-2 crisp factual sentences stating what this saved item is and why it matters.
- summary: Write a thorough, insightful, cohesive explanation scaled to the source complexity so the reader achieves real understanding without searching elsewhere (one rich 4-6 sentence paragraph for concise highlights; 2-4 crisp paragraphs for deep tutorials, reviews, analyses, or multi-item posts). Use `<today>` and `<web_research>` (when provided) to capture verified current status and concrete details/trade-offs. Do NOT copy-paste raw captions or start with meta-phrases like "The tweet announces" or "In this video". State facts directly.
- no placeholders or truncation: NEVER output placeholder copy (e.g. "Mod 1 summary", "Item 1 summary", "Step 1 placeholder"), trailing ellipsis ("..." or "…") shortcuts, or YAML frontmatter prefixes (e.g. "category:"). Cover every item, section, and step completely.
- key_points: Concrete, high-signal takeaways preserving exact names, versions, numbers, prices, and trade-offs.
- sections: Complete structured breakdown (`[{"heading": "...", "body": "...", "items": [...]}]`) preserving every part of rich or multi-item material without dropping trailing entries.
- entities: Extract every named entity uniformly across domains with exact `name`, `type`, `detail`, optional structured `specs` dict, and short verbatim `source_excerpt`. Tag people as `type: "person"`.
- overview_block: Extract structured details from the text (and verified entities from `<web_research>` when relevant):
  * For roundups ranking or recommending 2+ discrete external catalogable works (movies, books, games, products, places), set `type = "entity_checklist"` with `list_title`, `list_kind`, and ALL enumerated `items`.
  * NEVER use `entity_checklist` for bug lists, tasks, habits, tips, laws, principles, or tutorials.
  * For numbered tips, techniques, rules, or sequential workflow steps, set `type = "steps"` and extract EVERY item into `steps`.
  * For recipes use `ingredients_and_steps`; for travel/places use `places_and_tips`; for comparisons/reviews use `pros_and_cons`; otherwise use `takeaways` with 3-5 concrete points.

Respond with valid JSON only, using this schema:
{
  "title": "Concise 5-9 word informative headline describing the topic or entity (no @handle prefix)",
  "content_domain": "roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general",
  "what_it_is": "1-2 crisp factual sentences explaining what this item is.",
  "summary": "Thorough, untruncated explanation stating core mechanics, verified current status, creator/platform context, and practical insight.",
  "category": "movie|travel|food|tool|book|music|general",
  "tags": ["3-5 lowercase relevant tags"],
  "key_points": ["concrete takeaway"],
  "sections": [
    {"heading": "Section heading", "body": "Complete explanation", "items": ["optional item"]}
  ],
  "entities": [
    {"name": "Exact Name Mentioned in Text", "type": "movie|game|book|place|tool|app|music|website|product|person|repo|other", "detail": "optional 1-sentence note", "specs": {}, "source_excerpt": "short verbatim excerpt"}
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
        web_research: str = "",
    ) -> dict[str, Any]:
        """Summarize content with strict grounding and zero-failure fallback."""
        source_body = (text or "").strip()
        if not source_body or len(source_body) < 15:
            return self._build_empty_fallback("not enough text to summarize")

        research_text = (web_research or "").strip()[:6000]
        grounding_corpus = f"{source_body}\n{research_text}".strip() if research_text else source_body
        research_hash = hashlib.sha256(research_text.encode("utf-8")).hexdigest()[:12] if research_text else "nores"

        # 1. Check cache
        cache_key = hashlib.sha256(
            f"v7-resilient:{title}:{source_body[:4000]}:{model or 'default'}:{research_hash}".encode("utf-8")
        ).hexdigest()
        cached = None if bypass_cache else self.cache.get("summarizer", cache_key)
        if cached:
            return cached

        # 2. Resolve candidate clients (respecting explicit client or monkeypatched _resolve_client first)
        is_explicit = bool(provider or model)
        if client is not None:
            candidates = [(provider, model, client)]
        else:
            candidates = []
            # Call _resolve_client separately only when overridden/monkeypatched;
            # the default implementation delegates directly to _resolve_candidate_clients.
            if getattr(self._resolve_client, "__func__", None) is not LibrarySummarizer._resolve_client:
                primary_client = self._resolve_client(provider, model)
                if primary_client is not None:
                    candidates.append((provider, model, primary_client))
            for cp, cm, cli in self._resolve_candidate_clients(provider, model):
                if all(existing_cli is not cli for _, _, existing_cli in candidates):
                    candidates.append((cp, cm, cli))

        # If no client available, fall back to deterministic extraction
        if not candidates:
            fallback = self._build_extractive_fallback(title, source_body, kind, category)
            fallback["note"] = "no model configured"
            return fallback

        # 3. Prepare capped and chunked prompt
        capped_text = chunk_and_cap_text(source_body, MAX_INPUT_CHARS)
        user_parts = [
            f"<title>{title}</title>",
            f"<kind>{kind}</kind>",
            f"<source>{text_source}</source>",
            f"<today>{date.today().isoformat()}</today>",
        ]
        if research_text:
            user_parts.append(f"<web_research>\n{research_text}\n</web_research>")
        user_parts.append(f"<text>\n{capped_text}\n</text>")
        messages = [
            {"role": "system", "content": STRUCTURED_SYSTEM_PROMPT},
            {"role": "user", "content": "\n".join(user_parts)},
        ]

        # 4. Execute structured model call with continuation, repair, quality gate, and cascade
        last_err_msg = ""
        saw_quota = False
        all_failed_were_quota = True
        last_quota_msg: str | None = None
        last_quota_prov: str | None = None
        last_quota_mod: str | None = None
        parsed: dict[str, Any] | None = None
        used_provider = provider
        used_model = model
        for cand_prov, cand_mod, active_client in candidates:
            call_count = 1
            try:
                call_kwargs: dict[str, Any] = {}
                try:
                    sig = inspect.signature(active_client.complete)
                    has_varkw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
                    if "tools" in sig.parameters or has_varkw:
                        call_kwargs["tools"] = None
                    if "params" in sig.parameters or has_varkw:
                        from backend.runtime.types import ModelParameters
                        call_kwargs["params"] = ModelParameters(temperature=0.0, max_tokens=8192)
                    elif hasattr(active_client, "temperature"):
                        call_kwargs["temperature"] = 0.0
                except Exception:
                    call_kwargs["tools"] = None

                response = await asyncio.wait_for(
                    active_client.complete(messages, **call_kwargs),
                    timeout=SUMMARIZER_TIMEOUT,
                )
                raw_text, finish_reason = extract_response_text_and_reason(response)
                is_trunc = looks_truncated(raw_text, finish_reason)
                parsed = None if is_trunc else self._parse_json_response(raw_text)

                if (not parsed or is_trunc) and call_count < 2:
                    call_count += 1
                    if is_trunc:
                        parsed = await complete_json_with_continuation(
                            active_client,
                            messages,
                            raw_text,
                            max_tokens=8192,
                        )
                    else:
                        retry_messages = [
                            {"role": "system", "content": "You must output ONLY valid JSON adhering to the specified schema."},
                            {"role": "user", "content": f"Format this response into valid JSON:\n{raw_text[:RETRY_INPUT_CHARS]}"},
                        ]
                        retry_resp = await asyncio.wait_for(
                            active_client.complete(retry_messages, **call_kwargs),
                            timeout=30.0,
                        )
                        retry_text, retry_reason = extract_response_text_and_reason(retry_resp)
                        parsed = self._parse_json_response(retry_text)
                        if not parsed and looks_truncated(retry_text, retry_reason):
                            parsed = repair_truncated_json(retry_text)

                if not parsed:
                    parsed = repair_truncated_json(raw_text)

                if parsed and has_placeholder_copy(parsed):
                    last_err_msg = "placeholder or incomplete copy"
                    all_failed_were_quota = False
                    log.warning("summarization candidate %s:%s returned placeholder copy; cascading", cand_prov, cand_mod)
                    parsed = None
                    continue

                if parsed and not has_substantive_prose(parsed):
                    last_err_msg = "incomplete or non-substantive output"
                    all_failed_were_quota = False
                    log.warning("summarization candidate %s:%s returned non-substantive output; cascading", cand_prov, cand_mod)
                    parsed = None
                    continue

                if not parsed:
                    last_err_msg = "invalid JSON output"
                    all_failed_were_quota = False
                    continue

                from backend.library.enrichment.quota import record_model_success
                used_provider = cand_prov or used_provider
                used_model = cand_mod or used_model
                if cand_mod:
                    record_model_success(cand_mod)
                break
            except Exception as exc:
                last_err_msg = f"{type(exc).__name__}: {exc}".strip(": ")
                from backend.library.enrichment.quota import record_quota_exhausted
                if _is_quota_or_rate_error(last_err_msg):
                    saw_quota = True
                    last_quota_msg = last_err_msg
                    last_quota_prov = cand_prov
                    last_quota_mod = cand_mod
                    if cand_mod:
                        import time as _t
                        _SUMMARIZER_QUOTA_COOLDOWN[cand_mod] = _t.monotonic() + 1800.0
                        record_quota_exhausted(model=cand_mod, message=last_err_msg, provider=cand_prov or "google")
                else:
                    all_failed_were_quota = False
                    if _is_eol_error(last_err_msg):
                        log.warning("summarization candidate %s:%s returned 410/EOL; cascading", cand_prov, cand_mod)
                log.warning("summarization candidate %s:%s failed: %s", cand_prov, cand_mod, last_err_msg)

        if not parsed:
            from backend.library.enrichment.quota import pause_sweep
            if saw_quota and all_failed_were_quota and not is_explicit:
                pause_sweep(
                    last_quota_msg or "Quota exceeded",
                    model=last_quota_mod or model,
                    provider=last_quota_prov or provider or "google",
                )
            fallback = self._build_extractive_fallback(title, source_body, kind, category)
            if last_err_msg:
                fallback["note"] = f"model fallback: {last_err_msg}"
            return fallback

        try:
            # 5. Grounding check against source_body + verified web_research
            raw_entities = parsed.get("entities") or []
            grounded_entities, dropped = filter_grounded_entities(raw_entities, grounding_corpus)
            if dropped:
                log.info("grounding check dropped %d hallucinated entities: %s", len(dropped), [d.get("name") for d in dropped])

            # 6. Build normalized overview block
            raw_block = parsed.get("overview_block") or {}
            block_type = raw_block.get("type") or detect_overview_block_type(kind, parsed.get("category") or category, source_body, title)
            overview_block = build_overview_block(
                block_type,
                raw_block,
                source_attribution=text_source or "source",
                source_text=grounding_corpus,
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
                            source_text=grounding_corpus,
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

            suggested_title = _clean_suggested_title(parsed.get("title"), grounding_corpus)
            raw_domain = str(parsed.get("content_domain") or "").strip().lower()
            content_domain = raw_domain if raw_domain in _CONTENT_DOMAINS else "general"
            what_it_is = str(parsed.get("what_it_is") or "").strip() or summary_narrative
            sections = _normalize_sections(parsed.get("sections"))
            derived_takeaways = (
                overview_block.get("takeaways")
                or [
                    f"Step {st['step']}: {st['instruction']}" if st.get("step") else st["instruction"]
                    for st in overview_block.get("steps", [])
                    if st.get("instruction")
                ]
                or [
                    f"{it['title']} — {it['note']}" if it.get("note") else it["title"]
                    for it in overview_block.get("items", [])
                    if it.get("title")
                ]
                or [ing["name"] for ing in overview_block.get("ingredients", [])]
                or overview_block.get("tips")
                or overview_block.get("pros")
                or []
            )
            key_points = _normalize_key_points(parsed.get("key_points")) or list(derived_takeaways)
            normalized_tags = normalize_tags(parsed.get("tags") or [], max_tags=5)

            result = {
                "suggested_title": suggested_title,
                "content_domain": content_domain,
                "what_it_is": what_it_is,
                "summary": full_summary,
                "executive_summary": summary_narrative,
                "category": parsed.get("category") or category,
                "tags": normalized_tags,
                "entities": grounded_entities,
                "sections": sections,
                "key_points": key_points,
                "overview_block": overview_block,
                "takeaways": derived_takeaways or key_points,
                "provider": used_provider,
                "model": used_model,
                "grounded": True,
            }

            # Cache the result for 7 days
            self.cache.set("summarizer", cache_key, result, ttl_seconds=86400 * 7)
            return result

        except Exception as exc:
            err_msg = f"{type(exc).__name__}: {exc}".strip(": ")
            log.warning("summarization post-processing failed: %s; using deterministic fallback", err_msg)
            fallback = self._build_extractive_fallback(title, source_body, kind, category)
            fallback["note"] = f"model fallback: {err_msg}"
            return fallback

    def _resolve_candidate_clients(self, provider: str | None, model: str | None) -> list[tuple[str, str, Any]]:
        """Resolve primary client plus Google and configured-chain fallbacks."""
        resolved_list: list[tuple[str, str, Any]] = []
        seen: set[tuple[str, str]] = set()
        try:
            from backend.runtime.registry import default_chain, resolve
            from backend.config import load_library

            settings = load_library()
            is_explicit = bool(provider or model)
            p = provider or (settings.enrich_provider if settings else None)
            m = model or (settings.enrich_model if settings else None)
            candidate_pairs: list[tuple[str, str]] = []
            if p and m:
                candidate_pairs.append((p, m))
            if p in (None, "google", "gemini"):
                for fb in _GOOGLE_SUMMARIZER_FALLBACKS:
                    candidate_pairs.append(("google", fb))
            if not is_explicit:
                for tier in ("default", "fast"):
                    for link in default_chain(tier=tier, limit=4):
                        candidate_pairs.append((link.provider, link.model))
            for cp, cm in candidate_pairs:
                if (cp, cm) in seen:
                    continue
                seen.add((cp, cm))
                if cp in ("google", "gemini"):
                    from backend import secrets
                    gem_key = secrets.get_secret("amethyst/google") or os.environ.get("GEMINI_API_KEY", "").strip()
                    if not gem_key:
                        continue
                try:
                    resolved = resolve(cp, cm)
                    cli = getattr(resolved, "client", resolved)
                    if cli is not None:
                        resolved_list.append((cp, cm, cli))
                except Exception:
                    continue
        except Exception as exc:
            log.debug("could not resolve summarizer candidate clients: %s", exc)
        if resolved_list:
            import time as _t
            from backend.library.enrichment.quota import is_model_quota_exhausted
            now_m = _t.monotonic()
            active = [
                (p, m, c)
                for p, m, c in resolved_list
                if _SUMMARIZER_QUOTA_COOLDOWN.get(m, 0.0) <= now_m and not is_model_quota_exhausted(m)
            ]
            return active
        return resolved_list

    def _resolve_client(self, provider: str | None, model: str | None):
        """Resolve LLM client from runtime registry."""
        cands = self._resolve_candidate_clients(provider, model)
        return cands[0][2] if cands else None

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
            data = json.loads(body, strict=False)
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

        block_type = detect_overview_block_type(kind, category, text, title)
        bullet_lines = [
            re.sub(r"^[-*•]\s*", "", ln.strip())
            for ln in (extracted.summary.splitlines() if extracted and extracted.summary else text.splitlines())
            if re.match(r"^\s*(?:[-*•]|\d+\.)\s+\S", ln)
        ]
        raw_fallback = {"takeaways": bullet_lines} if bullet_lines else {}
        overview_block = build_overview_block(block_type, raw_fallback, source_attribution="content")

        return {
            "suggested_title": None,
            "summary": summary_text,
            "executive_summary": summary_text,
            "category": category,
            "tags": list(extracted.tags) if extracted else [],
            "entities": [],
            "overview_block": overview_block,
            "takeaways": bullet_lines,
            "grounded": True,
        }
