"""Grounding validation to eliminate LLM hallucinations.

Every entity, title, person, place, movie, game, book, app, or ingredient
extracted by an LLM MUST be verifiable in the source text (transcripts, captions,
on-screen OCR, or document body). If a name cannot be traced to the source,
it is dropped.
"""

from __future__ import annotations

import re
from typing import Any

# Punctuation stripper for clean token comparison
_PUNCT_RE = re.compile(r"[^\w\s]")
_WHITESPACE_RE = re.compile(r"\s+")
_STOPWORDS = {"the", "a", "an", "and", "or", "of", "in", "on", "at", "to", "for", "with", "by"}


def normalize_text(text: str) -> str:
    """Normalize text by lowercasing and standardizing whitespace."""
    if not text:
        return ""
    clean = _PUNCT_RE.sub(" ", text.lower())
    return _WHITESPACE_RE.sub(" ", clean).strip()


def strip_articles(name: str) -> str:
    """Strip leading articles from a name (e.g. 'The Matrix' -> 'Matrix')."""
    clean = name.strip()
    lower = clean.lower()
    for art in ("the ", "a ", "an "):
        if lower.startswith(art):
            return clean[len(art):].strip()
    return clean


def is_grounded(name: str, source_text: str) -> bool:
    """Check if a name appears in the source text.
    
    Checks:
    1. Direct case-insensitive substring match.
    2. Normalized text match (ignoring punctuation).
    3. Article-stripped match ('The Matrix' matched if 'Matrix' is in text).
    4. Multi-word phrase token-set match for slight word variation.
    """
    if not name or not source_text:
        return False
    
    clean_name = name.strip()
    if not clean_name:
        return False

    # 1. Exact case-insensitive substring
    if clean_name.lower() in source_text.lower():
        return True

    # 2. Normalized substring (ignoring punctuation & whitespace)
    norm_source = normalize_text(source_text)
    norm_name = normalize_text(clean_name)
    if norm_name and norm_name in norm_source:
        return True

    # 3. Strip leading article
    bare_name = strip_articles(clean_name)
    if bare_name != clean_name and bare_name:
        if bare_name.lower() in source_text.lower():
            return True
        norm_bare = normalize_text(bare_name)
        if norm_bare and norm_bare in norm_source:
            return True

    # 4. Multi-word contiguous or near-contiguous token match
    tokens = norm_name.split()
    if len(tokens) >= 2:
        # Filter stopwords
        content_tokens = [t for t in tokens if t not in _STOPWORDS and len(t) > 2]
        if content_tokens:
            # If all key content tokens appear in the text
            if all(t in norm_source for t in content_tokens):
                # Check that they appear within a reasonable proximity window (e.g. 15 words)
                source_tokens = norm_source.split()
                indices = [i for i, w in enumerate(source_tokens) if w in content_tokens]
                if indices:
                    # Check if there is any cluster of matches where all content tokens appear within span
                    for start_idx in indices:
                        span = source_tokens[start_idx : start_idx + len(tokens) + 4]
                        if all(t in span for t in content_tokens):
                            return True

    return False


def find_grounding_evidence(name: str, source_text: str, window: int = 60) -> str | None:
    """Return a short excerpt from source_text where name was matched."""
    if not name or not source_text:
        return None

    clean_name = name.strip()
    idx = source_text.lower().find(clean_name.lower())
    if idx != -1:
        start = max(0, idx - window)
        end = min(len(source_text), idx + len(clean_name) + window)
        excerpt = source_text[start:end].replace("\n", " ").strip()
        prefix = "…" if start > 0 else ""
        suffix = "…" if end < len(source_text) else ""
        return f"{prefix}{excerpt}{suffix}"

    norm_source = normalize_text(source_text)
    norm_name = normalize_text(clean_name)
    idx = norm_source.find(norm_name)
    if idx != -1:
        start = max(0, idx - window)
        end = min(len(norm_source), idx + len(norm_name) + window)
        return norm_source[start:end]

    return None


def filter_grounded_entities(
    entities: list[dict[str, Any]], source_text: str
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Filter entity records, keeping only those grounded in source_text.
    
    Returns:
        (grounded_entities, dropped_hallucinations)
    """
    grounded = []
    dropped = []

    for ent in entities:
        name = ent.get("name") or ent.get("title") or ""
        if is_grounded(name, source_text):
            evidence = find_grounding_evidence(name, source_text)
            item = dict(ent)
            if evidence:
                item["evidence"] = evidence
            item["grounded"] = True
            grounded.append(item)
        else:
            dropped.append(ent)

    return grounded, dropped

