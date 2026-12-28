"""Canonical tag parsing and normalization utilities for Library items."""

from __future__ import annotations

import ast
import json
import re
from typing import Any, Iterator

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")
_GARBAGE_TAGS = frozenset({"", "[]", "null", "none"})

#: Safe linguistic/synonym mappings that never conflate aesthetics (e.g. "cinematic")
#: with entity domains (e.g. "cinema" or "movie").
SAFE_TAG_SYNONYMS: dict[str, str] = {
    "artificial intelligence": "ai",
    "artificial-intelligence": "ai",
    "machine learning": "ai",
    "machine-learning": "ai",
    "algorithm": "algorithms",
    "data science": "data-science",
    "film": "cinema",
    "films": "cinema",
    "movie": "cinema",
    "movies": "cinema",
    "tool": "tools",
    "book": "reading",
    "books": "reading",
    "coding": "programming",
    "software": "programming",
}


def _clean_single_tag(raw_token: Any) -> str | None:
    """Normalize one tag candidate, returning None for empty or garbage tokens."""
    if raw_token is None or isinstance(raw_token, bool):
        return None
    s = _CONTROL_CHARS_RE.sub(" ", str(raw_token)).strip()
    s = s.strip(" \t\r\n[]\"'`#")
    s = re.sub(r"\s+", " ", s).strip().lower()
    if s in _GARBAGE_TAGS:
        return None
    if not any(ch.isalnum() for ch in s):
        return None
    return s


def _iter_raw_tokens(raw: Any) -> Iterator[Any]:
    """Yield individual raw tag tokens from lists, JSON arrays, or comma-separated strings."""
    if raw is None or isinstance(raw, bool):
        return
    if isinstance(raw, (list, tuple, set)):
        for item in raw:
            if isinstance(item, (list, tuple, set)):
                yield from _iter_raw_tokens(item)
            elif isinstance(item, str):
                stripped = item.strip()
                if stripped.startswith("[") and stripped.endswith("]"):
                    yield from _iter_raw_tokens(stripped)
                else:
                    yield item
            else:
                yield item
        return
    if isinstance(raw, str):
        s = _CONTROL_CHARS_RE.sub(" ", raw).strip()
        if not s:
            return
        if s.startswith("[") and s.endswith("]"):
            for loader in (json.loads, ast.literal_eval):
                try:
                    parsed = loader(s)
                except Exception:
                    continue
                if isinstance(parsed, (list, tuple, set)):
                    yield from _iter_raw_tokens(parsed)
                    return
            s = s[1:-1].strip()
            if not s:
                return
        for part in re.split(r"[,\n]+", s):
            yield part
        return
    yield raw


def parse_raw_tags(raw: Any) -> list[str]:
    """Parse raw tag inputs (lists, JSON array strings, comma strings) into clean lowercase tags."""
    out: list[str] = []
    seen: set[str] = set()
    for token in _iter_raw_tokens(raw):
        cleaned = _clean_single_tag(token)
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
    return out


def normalize_tags(
    raw: Any,
    *,
    apply_synonyms: bool = True,
    max_tags: int = 12,
) -> list[str]:
    """Normalize tags with order-preserving deduplication and safe synonym mapping."""
    if max_tags <= 0:
        return []
    parsed = parse_raw_tags(raw)
    out: list[str] = []
    seen: set[str] = set()
    for tag in parsed:
        mapped = SAFE_TAG_SYNONYMS.get(tag, tag) if apply_synonyms else tag
        if mapped and mapped not in seen:
            seen.add(mapped)
            out.append(mapped)
            if len(out) >= max_tags:
                break
    return out
