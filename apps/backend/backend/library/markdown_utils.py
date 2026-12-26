"""Frontmatter-safe Markdown parsing and lossless body preservation helpers."""

from __future__ import annotations

from datetime import date, datetime
import json
import re
from typing import Any

import yaml

from backend.library.tag_utils import parse_raw_tags

_UNDELIMITED_META_KEYS = frozenset(
    {
        "id",
        "uuid",
        "kind",
        "category",
        "title",
        "url",
        "author",
        "site",
        "consumed_on",
        "saved_at",
        "created_at",
        "tags",
        "media_type",
    }
)
_META_LINE_RE = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$")
_CANONICAL_META_ORDER = (
    "id",
    "uuid",
    "kind",
    "category",
    "title",
    "url",
    "author",
    "site",
    "consumed_on",
    "tags",
)


def _coerce_meta_value(val: Any) -> Any:
    if isinstance(val, (date, datetime)):
        return val.isoformat()
    return val


def _fallback_parse_block(lines: list[str]) -> dict[str, Any]:
    meta: dict[str, Any] = {}
    for line in lines:
        m = _META_LINE_RE.match(line)
        if not m:
            continue
        key = m.group(1).strip().lower().replace("-", "_")
        raw_val = m.group(2).strip()
        if not key or raw_val.lower() in ("", "none", "null", "~"):
            continue
        val: Any = raw_val
        if raw_val.startswith(("[", "{", '"')):
            try:
                val = json.loads(raw_val)
            except Exception:
                if raw_val.startswith("[") and raw_val.endswith("]") and key == "tags":
                    val = parse_raw_tags(raw_val)
                else:
                    val = raw_val.strip('"').strip("'")
        elif raw_val.startswith("'") and raw_val.endswith("'"):
            val = raw_val[1:-1]
        elif raw_val.isdigit():
            val = int(raw_val)
        if val not in (None, ""):
            meta[key] = _coerce_meta_value(val)
    return meta


def _parse_frontmatter_lines(lines: list[str]) -> dict[str, Any]:
    block = "\n".join(lines)
    if not block.strip():
        return {}
    try:
        loaded = yaml.safe_load(block)
        if isinstance(loaded, dict):
            meta: dict[str, Any] = {}
            for k, v in loaded.items():
                norm_k = str(k).strip().lower().replace("-", "_")
                if not norm_k or v is None:
                    continue
                meta[norm_k] = _coerce_meta_value(v)
            return meta
    except yaml.YAMLError:
        pass
    return _fallback_parse_block(lines)


def split_frontmatter(markdown: str) -> tuple[dict[str, Any], str]:
    """Extract leading YAML or un-delimited metadata header and return (meta, body)."""
    raw = markdown or ""
    text = raw.lstrip("\ufeff")
    if not text:
        return {}, ""
    lines = text.splitlines()

    if lines and lines[0].strip() == "---":
        end_idx = None
        for idx in range(1, min(len(lines), 120)):
            if lines[idx].strip() in ("---", "..."):
                end_idx = idx
                break
        if end_idx is not None:
            meta = _parse_frontmatter_lines(lines[1:end_idx])
            rest = "\n".join(lines[end_idx + 1 :])
            return meta, rest

        # Handle unclosed opening `---` followed by >= 2 known metadata lines
        meta_lines: list[str] = []
        for idx in range(1, min(len(lines), 40)):
            line = lines[idx]
            m = _META_LINE_RE.match(line)
            if not m or m.group(1).strip().lower().replace("-", "_") not in _UNDELIMITED_META_KEYS:
                break
            meta_lines.append(line)
        if len(meta_lines) >= 2:
            meta = _parse_frontmatter_lines(meta_lines)
            rest = "\n".join(lines[1 + len(meta_lines) :])
            return meta, rest
        return {}, raw

    # Detect leading un-delimited metadata prefix lines (>= 2 known metadata keys)
    meta_lines = []
    for line in lines[:40]:
        m = _META_LINE_RE.match(line)
        if not m or m.group(1).strip().lower().replace("-", "_") not in _UNDELIMITED_META_KEYS:
            break
        meta_lines.append(line)
    if len(meta_lines) >= 2:
        meta = _parse_frontmatter_lines(meta_lines)
        rest = "\n".join(lines[len(meta_lines) :])
        return meta, rest

    return {}, raw


def strip_frontmatter(markdown: str) -> str:
    """Return markdown body with any leading YAML or un-delimited metadata removed."""
    _, body = split_frontmatter(markdown)
    # Guard against legacy double-wrapped fenced frontmatter blocks
    for _ in range(3):
        trimmed = body.lstrip("\r\n")
        if not trimmed.startswith("---"):
            break
        next_meta, next_body = split_frontmatter(trimmed)
        if not next_meta and next_body == trimmed:
            break
        body = next_body
    return body.lstrip("\r\n")


def _format_yaml_value(key: str, val: Any) -> str:
    if key == "tags":
        return json.dumps(parse_raw_tags(val), ensure_ascii=False)
    if isinstance(val, bool):
        return "true" if val else "false"
    if isinstance(val, int):
        return str(val)
    if isinstance(val, (list, dict)):
        return json.dumps(val, ensure_ascii=False)
    return json.dumps("" if val is None else str(val), ensure_ascii=False)


def _render_frontmatter(meta: dict[str, Any]) -> str:
    ordered_keys = [k for k in _CANONICAL_META_ORDER if k in meta]
    extra_keys = sorted(k for k in meta if k not in _CANONICAL_META_ORDER)
    lines = ["---"]
    for k in ordered_keys + extra_keys:
        lines.append(f"{k}: {_format_yaml_value(k, meta[k])}")
    lines.append("---")
    return "\n".join(lines)


def _merge_body_sections(existing_body: str, body_sections: list[str] | None) -> str:
    clean_existing = existing_body.strip()
    cleaned_sections = [s.strip() for s in (body_sections or []) if s and s.strip()]
    if not clean_existing:
        return "\n\n".join(cleaned_sections)
    if not cleaned_sections:
        return clean_existing

    existing_h2 = {
        m.group(1).strip().lower()
        for m in re.finditer(r"^##\s+(.+?)\s*$", clean_existing, re.MULTILINE)
    }
    has_h1 = bool(re.search(r"^#\s+.+", clean_existing, re.MULTILINE))
    has_tags_line = bool(re.search(r"^Tags:\s*", clean_existing, re.MULTILINE))

    h1_prefix: str | None = None
    lead_sections: list[str] = []
    tail_sections: list[str] = []

    for sec in cleaned_sections:
        first_line = sec.splitlines()[0].strip()
        if first_line.startswith("# ") and not first_line.startswith("## "):
            if not has_h1 and h1_prefix is None:
                h1_prefix = sec
            continue
        if first_line.startswith("## "):
            heading_name = first_line[3:].strip().lower()
            if heading_name in existing_h2:
                if heading_name in ("summary", "mentioned"):
                    sec_pat = re.compile(
                        rf"(?ims)^##\s+{re.escape(heading_name)}\s*\n.*?(?=^##\s+|\Z)"
                    )
                    clean_existing = sec_pat.sub(lambda _, s=sec: f"{s}\n\n", clean_existing).strip()
                continue
            if heading_name in ("summary", "notes"):
                lead_sections.append(sec)
            elif heading_name == "content" and not existing_h2:
                # Existing body already holds raw unheaded content; do not duplicate it.
                continue
            else:
                tail_sections.append(sec)
            continue
        if first_line.startswith("Tags:"):
            if not has_tags_line and not existing_h2:
                tail_sections.append(sec)
            continue
        # Skip redundant **URL:** / **Author:** / **Date:** lines when existing body already has content.

    if not lead_sections and not tail_sections and h1_prefix is None:
        return clean_existing

    parts: list[str] = []
    if lead_sections:
        existing_lines = clean_existing.splitlines()
        if existing_lines and existing_lines[0].strip().startswith("# "):
            h1_line = existing_lines[0]
            rest_existing = "\n".join(existing_lines[1:]).strip()
            parts.append(h1_line)
            parts.extend(lead_sections)
            if rest_existing:
                parts.append(rest_existing)
        else:
            if h1_prefix:
                parts.append(h1_prefix)
            parts.extend(lead_sections)
            parts.append(clean_existing)
    else:
        if h1_prefix:
            parts.append(h1_prefix)
        parts.append(clean_existing)

    parts.extend(tail_sections)
    return "\n\n".join(p for p in parts if p)


def merge_frontmatter_preserving_body(
    existing_md: str,
    meta: dict[str, Any],
    body_sections: list[str] | None = None,
) -> str:
    """Merge frontmatter metadata while preserving all existing raw markdown sections."""
    existing_meta, existing_body = split_frontmatter(existing_md or "")
    merged_meta = dict(existing_meta)
    for k, v in meta.items():
        norm_k = str(k).strip().lower().replace("-", "_")
        if not norm_k:
            continue
        if norm_k == "tags":
            merged_meta["tags"] = parse_raw_tags(v)
        else:
            merged_meta[norm_k] = v

    fm_block = _render_frontmatter(merged_meta)
    body_text = _merge_body_sections(existing_body, body_sections)
    if body_text:
        return f"{fm_block}\n\n{body_text}\n"
    return f"{fm_block}\n"
