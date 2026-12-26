"""Truncation detection, balanced JSON repair, continuation, and placeholder checks."""

from __future__ import annotations

import inspect
import json
import logging
import re
from typing import Any

log = logging.getLogger(__name__)

_TRUNCATED_FINISH_REASONS = frozenset({
    "length",
    "max_tokens",
    "max_output_tokens",
    "truncated",
})

_PLACEHOLDER_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(?:mod|item|step|section|entity|tool|resource|slide|card|entry|point|option|chapter|part|tip|idea|example)\s+\d+\s+"
        r"(?:summary|description|detail|details|placeholder|overview|text|body|content|notes?)\b",
        re.I,
    ),
    re.compile(r"\blorem\s+ipsum\b", re.I),
    re.compile(
        r"(?<!\bno\s)(?<!\bnot\s)(?<!\bwithout\s)\bplaceholder\s+(?:text|summary|copy|content|description)\b"
        r"|\[placeholder\]|<placeholder>",
        re.I,
    ),
)

_YAML_PREFIX_RE = re.compile(
    r"^\s*(?:---\s*(?:\r?\n|$)|(?:category|tags|url|author|site|consumed_on|saved_at|created_at|id|uuid|kind|title|media_type)\s*:)",
    re.I,
)

_ELLIPSIS_EXEMPT_KEYS = frozenset({"url", "poster", "favicon", "id", "source_excerpt", "evidence"})
_YAML_CHECK_KEYS = frozenset({"summary", "what_it_is", "executive_summary"})
_FENCE_OPEN_RE = re.compile(r"^\s*```[a-zA-Z0-9_-]*\s*")
_FENCE_CLOSE_RE = re.compile(r"\s*```\s*$")


def _strip_fences(raw: str) -> str:
    body = (raw or "").strip()
    if body.startswith("```"):
        body = _FENCE_OPEN_RE.sub("", body)
        body = _FENCE_CLOSE_RE.sub("", body)
    return body.strip()


def extract_response_text_and_reason(response: Any) -> tuple[str, str | None]:
    """Read text and stop/finish reason from either a ModelResponse or raw string."""
    if isinstance(response, str):
        return response, None
    text = getattr(response, "text", None) or ""
    reason = getattr(response, "stop_reason", None) or getattr(response, "finish_reason", None)
    return str(text), (str(reason) if reason is not None else None)


def looks_truncated(text: str, finish_reason: str | None = None) -> bool:
    """Return True when the provider stopped on length or emitted unfinished JSON."""
    if finish_reason and finish_reason.strip().lower() in _TRUNCATED_FINISH_REASONS:
        return True

    body = _strip_fences(text)
    if not body:
        return False
    if body[0] not in ("{", "["):
        # Look for an embedded JSON object only if it appears unclosed
        brace = body.find("{")
        if brace == -1:
            return False
        body = body[brace:]

    try:
        json.loads(body, strict=False)
        return False
    except Exception:
        pass

    in_string = False
    escape = False
    stack: list[str] = []
    for ch in body:
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            stack.append("}")
        elif ch == "[":
            stack.append("]")
        elif ch in ("}", "]"):
            if stack and stack[-1] == ch:
                stack.pop()

    if in_string or stack:
        return True
    return body.endswith((",", ":", "\\"))


def _check_string_for_placeholder(value: str, *, key: str | None) -> bool:
    stripped = value.strip()
    if not stripped:
        return False
    if key in _YAML_CHECK_KEYS and _YAML_PREFIX_RE.match(stripped):
        return True
    for pat in _PLACEHOLDER_PATTERNS:
        if pat.search(stripped):
            return True
    if key not in _ELLIPSIS_EXEMPT_KEYS and (stripped.endswith("...") or stripped.endswith("…")):
        return True
    return False


def _walk_placeholder(node: Any, *, key: str | None = None) -> bool:
    if isinstance(node, str):
        return _check_string_for_placeholder(node, key=key)
    if isinstance(node, dict):
        for k, v in node.items():
            if _walk_placeholder(v, key=str(k).strip().lower()):
                return True
        return False
    if isinstance(node, list):
        for item in node:
            if _walk_placeholder(item, key=key):
                return True
        return False
    return False


def has_placeholder_copy(payload: dict[str, Any]) -> bool:
    """Return True when payload contains placeholder copy, ellipsis truncation, or YAML leaks."""
    if not isinstance(payload, dict):
        return False
    return _walk_placeholder(payload, key=None)


def _skip_ws(s: str, idx: int) -> int:
    n = len(s)
    while idx < n and s[idx] in " \t\r\n":
        idx += 1
    return idx


def _parse_partial_array(s: str, idx: int, decoder: json.JSONDecoder) -> tuple[list[Any], bool]:
    arr: list[Any] = []
    n = len(s)
    idx = _skip_ws(s, idx)
    if idx >= n or s[idx] != "[":
        return arr, False
    idx += 1
    while True:
        idx = _skip_ws(s, idx)
        if idx >= n:
            return arr, False
        if s[idx] == "]":
            return arr, True
        try:
            val, end = decoder.raw_decode(s, idx)
        except json.JSONDecodeError:
            return arr, False
        arr.append(val)
        idx = _skip_ws(s, end)
        if idx >= n:
            return arr, False
        if s[idx] == ",":
            idx += 1
            continue
        if s[idx] == "]":
            return arr, True
        return arr, False


def _parse_partial_object(
    s: str,
    idx: int,
    decoder: json.JSONDecoder,
    *,
    is_array_element: bool = False,
) -> tuple[dict[str, Any], bool]:
    obj: dict[str, Any] = {}
    n = len(s)
    idx = _skip_ws(s, idx)
    if idx >= n or s[idx] != "{":
        return obj, False
    idx += 1
    while True:
        idx = _skip_ws(s, idx)
        if idx >= n:
            return obj, False
        if s[idx] == "}":
            return obj, True
        try:
            key, next_idx = decoder.raw_decode(s, idx)
        except json.JSONDecodeError:
            return obj, False
        if not isinstance(key, str):
            return obj, False
        next_idx = _skip_ws(s, next_idx)
        if next_idx >= n or s[next_idx] != ":":
            return obj, False
        val_start = _skip_ws(s, next_idx + 1)
        if val_start >= n:
            return obj, False
        try:
            val, val_end = decoder.raw_decode(s, val_start)
        except json.JSONDecodeError:
            if is_array_element:
                return obj, False
            if s[val_start] == "[":
                arr, _ = _parse_partial_array(s, val_start, decoder)
                if arr:
                    obj[key] = arr
            elif s[val_start] == "{":
                nested, _ = _parse_partial_object(s, val_start, decoder, is_array_element=False)
                if nested:
                    obj[key] = nested
            return obj, False
        obj[key] = val
        idx = _skip_ws(s, val_end)
        if idx >= n:
            return obj, False
        if s[idx] == ",":
            idx += 1
            continue
        if s[idx] == "}":
            return obj, True
        return obj, False


def repair_truncated_json(raw: str) -> dict[str, Any] | None:
    """Recover complete top-level fields and complete array elements from truncated JSON."""
    body = _strip_fences(raw)
    if not body:
        return None
    start = body.find("{")
    if start == -1:
        return None
    candidate = body[start:]
    decoder = json.JSONDecoder(strict=False)
    try:
        parsed, _ = decoder.raw_decode(candidate, 0)
        if isinstance(parsed, dict) and parsed:
            return parsed
    except json.JSONDecodeError:
        pass

    obj, _ = _parse_partial_object(candidate, 0, decoder, is_array_element=False)
    return obj if obj else None


def _try_parse_complete_dict(raw: str) -> dict[str, Any] | None:
    body = _strip_fences(raw)
    if not body:
        return None
    start = body.find("{")
    if start == -1:
        return None
    try:
        parsed, _ = json.JSONDecoder(strict=False).raw_decode(body[start:], 0)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _stitch_continuation(prefix: str, continuation: str) -> str:
    clean_prefix = _strip_fences(prefix) if prefix.strip().startswith("```") else (prefix or "")
    clean_cont = _strip_fences(continuation)
    if not clean_cont:
        return clean_prefix
    if not clean_prefix:
        return clean_cont
    # Trim accidental short seam overlap if the model repeated the final characters
    max_overlap = min(200, len(clean_prefix), len(clean_cont))
    for k in range(max_overlap, 0, -1):
        if clean_prefix.endswith(clean_cont[:k]):
            return clean_prefix + clean_cont[k:]
    return clean_prefix + clean_cont


async def _invoke_complete(
    client: Any,
    messages: list[dict[str, Any]],
    *,
    temperature: float = 0.0,
    max_tokens: int = 8192,
) -> Any:
    call_kwargs: dict[str, Any] = {}
    try:
        sig = inspect.signature(client.complete)
        has_varkw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
        if "tools" in sig.parameters or has_varkw:
            call_kwargs["tools"] = None
        if "params" in sig.parameters or has_varkw:
            from backend.runtime.types import ModelParameters
            call_kwargs["params"] = ModelParameters(temperature=temperature, max_tokens=max_tokens)
    except Exception:
        call_kwargs["tools"] = None
    return await client.complete(messages, **call_kwargs)


async def complete_json_with_continuation(
    client: Any,
    messages: list[dict[str, Any]],
    raw: str,
    *,
    max_tokens: int = 8192,
) -> dict[str, Any] | None:
    """Issue one targeted continuation turn to finish cut-off JSON, then parse or repair."""
    raw_prefix = (raw or "").rstrip()
    if raw_prefix.endswith("```"):
        raw_prefix = _FENCE_CLOSE_RE.sub("", raw_prefix).rstrip()

    cont_messages = [
        *messages,
        {"role": "assistant", "content": raw_prefix},
        {
            "role": "user",
            "content": (
                "Your previous JSON response was cut off before finishing. "
                "Continue immediately from the exact last character shown below without "
                "repeating already completed keys or values, and without markdown fences. "
                f"Cut-off tail:\n{raw_prefix[-600:]}"
            ),
        },
    ]

    try:
        resp = await _invoke_complete(client, cont_messages, temperature=0.0, max_tokens=max_tokens)
        cont_text, _ = extract_response_text_and_reason(resp)
    except Exception as exc:
        log.debug("JSON continuation turn failed: %s", exc)
        return repair_truncated_json(raw_prefix)

    # 1. Exact direct stitch (handles both normal continuation and overlapping seams)
    direct = _try_parse_complete_dict(raw_prefix + cont_text)
    if direct and not has_placeholder_copy(direct):
        return direct

    stitched = _stitch_continuation(raw_prefix, cont_text)
    parsed_stitched = _try_parse_complete_dict(stitched)
    if parsed_stitched and not has_placeholder_copy(parsed_stitched):
        return parsed_stitched

    # 2. Standalone complete JSON returned instead of tail continuation
    parsed_standalone = _try_parse_complete_dict(cont_text)
    if parsed_standalone and not has_placeholder_copy(parsed_standalone):
        return parsed_standalone

    # 3. Partial balanced repair of stitched output, then original prefix
    repaired_stitched = repair_truncated_json(stitched)
    if repaired_stitched and not has_placeholder_copy(repaired_stitched):
        return repaired_stitched

    repaired_prefix = repair_truncated_json(raw_prefix)
    if repaired_prefix and not has_placeholder_copy(repaired_prefix):
        return repaired_prefix

    return direct or parsed_stitched or parsed_standalone or repaired_stitched or repaired_prefix
