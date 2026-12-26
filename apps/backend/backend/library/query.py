"""Library Query Engine: Cursor pagination, canonical state mapping, smart collection rules, and count queries.

Provides deterministic pagination across all sorts, safe parameter-based rule compilation,
and unified count/list resolution.
"""

from __future__ import annotations

import base64
import json
import logging
import re
from typing import Any

from backend.library.tag_utils import normalize_tags, parse_raw_tags

log = logging.getLogger(__name__)

ALLOWED_RULE_FIELDS = frozenset(
    {"favorite", "state", "kinds", "tags", "unopened", "saved_within", "kind"}
)

ALLOWED_CANONICAL_STATES = frozenset({"wishlist", "in_progress", "done"})

ALLOWED_SORTS = frozenset({"newest", "oldest", "a_to_z", "last_opened", "manual"})


def encode_cursor(payload: dict[str, Any]) -> str:
    """Encode cursor dict to URL-safe base64 string."""
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    return base64.urlsafe_b64encode(raw.encode("utf-8")).decode("ascii")


def decode_cursor(cursor_str: str | None, expected_sort: str) -> dict[str, Any] | None:
    """Decode and validate cursor string."""
    if not cursor_str or not cursor_str.strip():
        return None
    try:
        raw = base64.urlsafe_b64decode(cursor_str.strip().encode("ascii")).decode("utf-8")
        data = json.loads(raw)
        if not isinstance(data, dict):
            return None
        # Enforce that cursor sort matches active query sort
        if data.get("sort") != expected_sort:
            return None
        return data
    except Exception:
        return None


def map_to_canonical_state(progress: str | None) -> str:
    """Map any stored progress value to one of: wishlist, in_progress, done."""
    if not progress:
        return "wishlist"
    p = str(progress).strip().lower()
    if p in ("completed", "visited", "finished", "watched", "read", "done"):
        return "done"
    elif p in ("in_progress", "planned", "watching", "reading", "cooking", "listening", "playing"):
        return "in_progress"
    return "wishlist"


def get_canonical_state_clause(state: str) -> tuple[str, list[Any]] | None:
    """Return SQL condition and binds for a canonical user progress state."""
    clean = str(state).strip().lower()
    if clean == "wishlist":
        return (
            "(library_items.progress IN ('wishlist', 'watchlist', 'want_to_go', 'unstarted', 'unread', 'unopened') "
            " OR library_items.progress IS NULL OR library_items.progress = '')",
            [],
        )
    elif clean == "in_progress":
        return (
            "library_items.progress IN ('in_progress', 'planned', 'watching', 'reading', 'cooking', 'listening', 'playing')",
            [],
        )
    elif clean == "done":
        return (
            "library_items.progress IN ('completed', 'visited', 'finished', 'watched', 'read', 'done')",
            [],
        )
    return None


def get_opened_tracking_date(conn) -> str:
    """Fetch date opened tracking started from settings, or fallback."""
    try:
        row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'library.opened_tracking_started_at'"
        ).fetchone()
        if row and row[0]:
            return str(row[0]).strip()
    except Exception:
        pass
    return "2026-11-16 00:00:00"


def normalize_filter_tags(
    tag: str | None = None,
    tags: list[str] | tuple[str, ...] | str | None = None,
) -> list[str]:
    """Normalize single or multi-tag filter inputs without expanding user tag synonyms."""
    inputs: list[Any] = []
    if tag is not None:
        inputs.append(tag)
    if tags is not None:
        if isinstance(tags, (list, tuple, set)):
            inputs.extend(tags)
        else:
            inputs.append(tags)
    flat: list[str] = []
    for item in inputs:
        flat.extend(parse_raw_tags(item))
    return normalize_tags(flat, apply_synonyms=False, max_tags=50)


def parse_search_query(query: str) -> tuple[list[str], list[str]]:
    """Split search query into explicit `#tag` filters and free-text tokens."""
    clean_q = (query or "").strip()
    if not clean_q:
        return [], []
    tag_filters: list[str] = []
    seen_tags: set[str] = set()
    text_tokens: list[str] = []
    for part in clean_q.split():
        tok = part.strip()
        if not tok:
            continue
        if tok.startswith("#") and len(tok) > 1:
            parsed = parse_raw_tags(tok)
            if parsed:
                for t in parsed:
                    if t not in seen_tags:
                        seen_tags.add(t)
                        tag_filters.append(t)
                continue
        text_tokens.append(tok)
    return tag_filters, text_tokens


def build_fts_match_expr(
    tokens: list[str] | tuple[str, ...],
    *,
    operator: str = "AND",
) -> str:
    """Safely quote punctuation-bearing tokens (c++, v1.21, next-js, c#) for FTS5 MATCH."""
    safe_terms: list[str] = []
    for raw in tokens:
        tok = str(raw or "").strip()
        if not tok or not any(ch.isalnum() for ch in tok):
            continue
        escaped = tok.replace('"', '""')
        safe_terms.append(f'"{escaped}"*')
    if not safe_terms:
        return ""
    sep = " OR " if str(operator).upper() == "OR" else " "
    return sep.join(safe_terms)


def escape_like(val: str) -> str:
    """Escape SQL LIKE wildcards (`%`, `_`, `\\\\`) for use with `ESCAPE '\\\\'`."""
    return str(val).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def token_like_clause(
    token: str,
    *,
    alias: str = "library_items",
    include_extracted_links: bool = True,
) -> tuple[str, list[Any]]:
    """Build per-token LIKE predicate across item text, tags, resources, and extracted links."""
    term = f"%{escape_like(token)}%"
    parts = [
        f"{alias}.title LIKE ? ESCAPE '\\'",
        f"{alias}.notes LIKE ? ESCAPE '\\'",
        f"{alias}.private_notes LIKE ? ESCAPE '\\'",
        f"{alias}.summary LIKE ? ESCAPE '\\'",
        f"{alias}.author LIKE ? ESCAPE '\\'",
        f"{alias}.url LIKE ? ESCAPE '\\'",
        f"{alias}.tags LIKE ? ESCAPE '\\'",
        f"{alias}.category LIKE ? ESCAPE '\\'",
        f"{alias}.site LIKE ? ESCAPE '\\'",
        f"{alias}.resources LIKE ? ESCAPE '\\'",
        f"EXISTS (SELECT 1 FROM library_item_tags it2 JOIN library_tags t2 ON it2.tag_id = t2.id "
        f"WHERE it2.item_id = {alias}.id AND t2.name LIKE ? ESCAPE '\\')",
    ]
    binds: list[Any] = [term] * 11
    if include_extracted_links:
        parts.append(
            f"EXISTS (SELECT 1 FROM library_extracted_links el "
            f"WHERE el.source_item_id = {alias}.id "
            f"AND (el.url LIKE ? ESCAPE '\\' OR el.normalized_url LIKE ? ESCAPE '\\' "
            f"OR el.domain LIKE ? ESCAPE '\\' OR el.title LIKE ? ESCAPE '\\'))"
        )
        binds.extend([term, term, term, term])
    sub_parts = [p for p in re.split(r"[-_.]+", token) if len(p) >= 2]
    if len(sub_parts) >= 2:
        res_sub = " AND ".join(f"{alias}.resources LIKE ? ESCAPE '\\'" for _ in sub_parts)
        parts.append(f"({res_sub})")
        binds.extend(f"%{escape_like(p)}%" for p in sub_parts)
    return "(" + " OR ".join(parts) + ")", binds


def compile_smart_rule(
    conn, rule: dict[str, Any] | str | None
) -> tuple[list[str], list[Any], list[str]]:
    """Validate and compile smart collection rule into (where_clauses, params, joins)."""
    if not rule:
        return [], [], []

    parsed: dict[str, Any]
    if isinstance(rule, str):
        try:
            parsed = json.loads(rule)
        except Exception:
            return [], [], []
    elif isinstance(rule, dict):
        parsed = rule
    else:
        return [], [], []

    # Validate against whitelist
    unknown = set(parsed.keys()) - ALLOWED_RULE_FIELDS
    if unknown:
        log.warning("Ignoring unknown smart collection rule keys: %s", unknown)

    where: list[str] = []
    params: list[Any] = []
    joins: list[str] = []

    # 1. Favorite rule
    if parsed.get("favorite"):
        where.append("(library_items.is_favorite = 1)")

    # 2. Canonical state rule
    if parsed.get("state"):
        clause_bind = get_canonical_state_clause(parsed["state"])
        if clause_bind:
            clause, binds = clause_bind
            where.append(clause)
            params.extend(binds)

    # 3. Kinds rule
    kinds = parsed.get("kinds") or ([parsed["kind"]] if parsed.get("kind") else None)
    if kinds and isinstance(kinds, list):
        clean_kinds = [str(k).strip() for k in kinds if str(k).strip()]
        if clean_kinds:
            placeholders = ",".join("?" for _ in clean_kinds)
            where.append(f"library_items.kind IN ({placeholders})")
            params.extend(clean_kinds)

    # 4. Unopened rule (must be saved on or after opened-tracking started AND never opened)
    if parsed.get("unopened"):
        start_date = get_opened_tracking_date(conn)
        where.append(
            "(library_items.saved_at >= ? "
            " AND (library_items.last_opened_at IS NULL OR TRIM(library_items.last_opened_at) = '') "
            " AND (library_items.opened_count IS NULL OR library_items.opened_count = 0))"
        )
        params.append(start_date)

    # 5. Saved within rule (7d, 30d)
    if parsed.get("saved_within"):
        sw = str(parsed["saved_within"]).strip().lower()
        if sw == "7d":
            where.append("library_items.saved_at >= datetime('now', '-7 days')")
        elif sw == "30d":
            where.append("library_items.saved_at >= datetime('now', '-30 days')")

    # 6. Tags rule
    tags = parsed.get("tags")
    if tags and isinstance(tags, list):
        clean_tags = normalize_tags(parse_raw_tags(tags), apply_synonyms=False, max_tags=50)
        if clean_tags:
            placeholders = ",".join("?" for _ in clean_tags)
            where.append(
                f"EXISTS (SELECT 1 FROM library_item_tags it JOIN library_tags t ON it.tag_id = t.id "
                f"WHERE it.item_id = library_items.id AND t.name IN ({placeholders}))"
            )
            params.extend(clean_tags)

    return where, params, joins


def build_library_query(
    conn,
    *,
    kind: str | None = None,
    kinds: list[str] | tuple[str, ...] | None = None,
    category: str | None = None,
    tag: str | None = None,
    tags: list[str] | tuple[str, ...] | str | None = None,
    list_id: int | None = None,
    state: str | None = None,
    save_state: str | None = None,
    status: str | None = None,
    since: str | None = None,
    saved_within: str | None = None,
    sort: str = "newest",
    cursor: str | None = None,
    include_deleted: bool = False,
    limit: int = 40,
    offset: int = 0,
    q: str | None = None,
) -> tuple[str, list[Any], str, list[Any], dict[str, Any] | None]:
    """Build list SQL query and matching count SQL query with cursor pagination and filters."""
    where: list[str] = []
    params: list[Any] = []
    joins: list[str] = []

    # 1. Soft-delete filter
    if not include_deleted:
        where.append("(library_items.deleted_at IS NULL OR library_items.deleted_at = '')")

    # 2. Kind filter (single or multiple)
    clean_kinds = [str(k).strip() for k in (kinds or []) if str(k).strip()]
    if kind and kind.strip():
        clean_kinds.append(kind.strip())
    clean_kinds = list(dict.fromkeys(clean_kinds))
    if len(clean_kinds) == 1:
        where.append("library_items.kind = ?")
        params.append(clean_kinds[0])
    elif len(clean_kinds) > 1:
        placeholders = ",".join("?" for _ in clean_kinds)
        where.append(f"library_items.kind IN ({placeholders})")
        params.extend(clean_kinds)

    # 3. Category filter
    if category and category.strip():
        where.append("library_items.category = ?")
        params.append(category.strip())

    # 4. Normalized single & multi-tag filters (AND intersection)
    norm_tags = normalize_filter_tags(tag, tags)
    for norm_tag in norm_tags:
        where.append(
            "EXISTS (SELECT 1 FROM library_item_tags it JOIN library_tags t ON it.tag_id = t.id "
            "WHERE it.item_id = library_items.id AND t.name = ? COLLATE NOCASE)"
        )
        params.append(norm_tag)

    # 5. List / collection filter (handles smart rules or manual membership)
    if list_id is not None:
        list_row = conn.execute(
            "SELECT is_smart, rule FROM library_lists WHERE id = ?", (list_id,)
        ).fetchone()
        if list_row and list_row[0] and list_row[1]:
            # Smart collection
            r_where, r_params, r_joins = compile_smart_rule(conn, list_row[1])
            where.extend(r_where)
            params.extend(r_params)
            joins.extend(r_joins)
        else:
            # Manual list membership
            joins.append(
                "JOIN library_list_members ON library_items.id = library_list_members.item_id"
            )
            where.append("library_list_members.list_id = ?")
            params.append(list_id)

    # 6. Canonical state filter
    if state and state.strip():
        state_clause = get_canonical_state_clause(state)
        if state_clause:
            c, p = state_clause
            where.append(c)
            params.extend(p)

    # 7. Processing save_state / status filter
    if save_state and save_state.strip():
        where.append("library_items.status = ?")
        params.append(save_state.strip())
    if status and status.strip():
        where.append("(library_items.status = ? OR library_items.progress = ?)")
        params.extend([status.strip(), status.strip()])

    # 7b. Consumed-since date filter
    if since and since.strip():
        where.append("library_items.consumed_on >= ?")
        params.append(since.strip())

    # 8. Saved within filter
    if saved_within and saved_within.strip():
        sw = saved_within.strip().lower()
        if sw == "7d":
            where.append("library_items.saved_at >= datetime('now', '-7 days')")
        elif sw == "30d":
            where.append("library_items.saved_at >= datetime('now', '-30 days')")

    # 9. Text + #tag search query (safe FTS5 quoting + resources/links/tags fallback)
    if q and q.strip():
        q_tags, text_tokens = parse_search_query(q)
        for q_tag in q_tags:
            where.append(
                "EXISTS (SELECT 1 FROM library_item_tags it JOIN library_tags t ON it.tag_id = t.id "
                "WHERE it.item_id = library_items.id AND t.name = ? COLLATE NOCASE)"
            )
            params.append(q_tag)
        if text_tokens:
            has_fts = bool(
                conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_items_fts'"
                ).fetchone()
            )
            has_links = bool(
                conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_extracted_links'"
                ).fetchone()
            )
            fts_q = build_fts_match_expr(text_tokens, operator="AND") if has_fts else ""
            token_clauses: list[str] = []
            token_params: list[Any] = []
            for tok in text_tokens:
                cl, bp = token_like_clause(tok, alias="library_items", include_extracted_links=has_links)
                token_clauses.append(cl)
                token_params.extend(bp)
            like_all = "(" + " AND ".join(token_clauses) + ")"
            if fts_q:
                where.append(
                    f"(library_items.id IN (SELECT rowid FROM library_items_fts WHERE library_items_fts MATCH ?) "
                    f"OR {like_all})"
                )
                params.append(fts_q)
                params.extend(token_params)
            else:
                where.append(like_all)
                params.extend(token_params)

    # Save base filter parameters before cursor clauses
    base_where = list(where)
    base_params = list(params)

    # Construct matching COUNT query (exact same filter conditions, no cursor, no pagination)
    join_clause = " " + " ".join(joins) if joins else ""
    base_where_clause = " WHERE " + " AND ".join(base_where) if base_where else ""
    count_sql = f"SELECT COUNT(DISTINCT library_items.id) FROM library_items{join_clause}{base_where_clause}"
    count_params = list(base_params)

    # Determine sort order
    norm_sort = sort.lower().strip() if sort else "newest"
    if norm_sort not in ALLOWED_SORTS:
        norm_sort = "newest"

    list_params = list(base_params)
    # Handle cursor pagination condition
    cursor_data = decode_cursor(cursor, norm_sort)
    if cursor_data:
        cur_p = int(cursor_data.get("p", 0))
        cur_v = cursor_data.get("v")
        cur_id = int(cursor_data.get("id", 0))

        if norm_sort == "newest":
            # is_pinned DESC, saved_at DESC, id DESC
            where.append(
                "((library_items.is_pinned < ?) "
                " OR (library_items.is_pinned = ? AND (COALESCE(library_items.saved_at, library_items.created_at) < ? "
                "     OR (COALESCE(library_items.saved_at, library_items.created_at) = ? AND library_items.id < ?))))"
            )
            list_params.extend([cur_p, cur_p, cur_v, cur_v, cur_id])
        elif norm_sort == "oldest":
            # is_pinned DESC, saved_at ASC, id ASC
            where.append(
                "((library_items.is_pinned < ?) "
                " OR (library_items.is_pinned = ? AND (COALESCE(library_items.saved_at, library_items.created_at) > ? "
                "     OR (COALESCE(library_items.saved_at, library_items.created_at) = ? AND library_items.id > ?))))"
            )
            list_params.extend([cur_p, cur_p, cur_v, cur_v, cur_id])
        elif norm_sort == "a_to_z":
            # is_pinned DESC, title COLLATE NOCASE ASC, id ASC
            where.append(
                "((library_items.is_pinned < ?) "
                " OR (library_items.is_pinned = ? AND (LOWER(library_items.title) > LOWER(?) "
                "     OR (LOWER(library_items.title) = LOWER(?) AND library_items.id > ?))))"
            )
            list_params.extend([cur_p, cur_p, cur_v, cur_v, cur_id])
        elif norm_sort == "last_opened":
            # is_pinned DESC, (has_opened) ASC, last_opened_at DESC, saved_at DESC, id DESC
            cur_ho = int(cursor_data.get("ho", 1))
            cur_lo = cursor_data.get("lo") or cursor_data.get("v") or ""
            cur_sv = cursor_data.get("sv") or ""
            if cur_ho == 0:
                where.append(
                    "((library_items.is_pinned < ?) "
                    " OR (library_items.is_pinned = ? AND "
                    "     ((CASE WHEN library_items.last_opened_at IS NOT NULL AND TRIM(library_items.last_opened_at) != '' THEN 0 ELSE 1 END) > 0 "
                    "      OR ((CASE WHEN library_items.last_opened_at IS NOT NULL AND TRIM(library_items.last_opened_at) != '' THEN 0 ELSE 1 END) = 0 "
                    "          AND (library_items.last_opened_at < ? "
                    "               OR (library_items.last_opened_at = ? AND "
                    "                   (COALESCE(library_items.saved_at, library_items.created_at) < ? "
                    "                    OR (COALESCE(library_items.saved_at, library_items.created_at) = ? AND library_items.id < ?))))))))"
                )
                list_params.extend([cur_p, cur_p, cur_lo, cur_lo, cur_sv, cur_sv, cur_id])
            else:
                where.append(
                    "((library_items.is_pinned < ?) "
                    " OR (library_items.is_pinned = ? AND "
                    "     (CASE WHEN library_items.last_opened_at IS NOT NULL AND TRIM(library_items.last_opened_at) != '' THEN 0 ELSE 1 END) = 1 "
                    "     AND (COALESCE(library_items.saved_at, library_items.created_at) < ? "
                    "          OR (COALESCE(library_items.saved_at, library_items.created_at) = ? AND library_items.id < ?))))"
                )
                list_params.extend([cur_p, cur_p, cur_sv, cur_sv, cur_id])
        elif norm_sort == "manual":
            # is_pinned DESC, position ASC, id ASC
            where.append(
                "((library_items.is_pinned < ?) "
                " OR (library_items.is_pinned = ? AND (library_items.position > ? "
                "     OR (library_items.position = ? AND library_items.id > ?))))"
            )
            list_params.extend([cur_p, cur_p, cur_v, cur_v, cur_id])

    # Build final list ORDER BY
    if norm_sort == "newest":
        order_by = (
            "ORDER BY library_items.is_pinned DESC, "
            "COALESCE(library_items.saved_at, library_items.created_at) DESC, library_items.id DESC"
        )
    elif norm_sort == "oldest":
        order_by = (
            "ORDER BY library_items.is_pinned DESC, "
            "COALESCE(library_items.saved_at, library_items.created_at) ASC, library_items.id ASC"
        )
    elif norm_sort == "a_to_z":
        order_by = (
            "ORDER BY library_items.is_pinned DESC, "
            "library_items.title COLLATE NOCASE ASC, library_items.id ASC"
        )
    elif norm_sort == "last_opened":
        order_by = (
            "ORDER BY library_items.is_pinned DESC, "
            "(CASE WHEN library_items.last_opened_at IS NOT NULL AND TRIM(library_items.last_opened_at) != '' THEN 0 ELSE 1 END) ASC, "
            "library_items.last_opened_at DESC, "
            "COALESCE(library_items.saved_at, library_items.created_at) DESC, library_items.id DESC"
        )
    elif norm_sort == "manual":
        order_by = "ORDER BY library_items.is_pinned DESC, library_items.position ASC, library_items.id ASC"

    list_where_clause = " WHERE " + " AND ".join(where) if where else ""
    # Fetch limit + 1 to detect has_more
    fetch_limit = limit + 1
    list_sql = f"SELECT DISTINCT library_items.* FROM library_items{join_clause}{list_where_clause} {order_by} LIMIT ? OFFSET ?"
    list_params.extend([fetch_limit, offset])

    return list_sql, list_params, count_sql, count_params, cursor_data
