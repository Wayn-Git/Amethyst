"""Library Query Engine: Cursor pagination, canonical state mapping, smart collection rules, and count queries.

Provides deterministic pagination across all sorts, safe parameter-based rule compilation,
and unified count/list resolution.
"""

from __future__ import annotations

import base64
import json
import logging
from typing import Any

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
        clean_tags = [str(t).strip().lstrip("#").lower() for t in tags if str(t).strip()]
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
    category: str | None = None,
    tag: str | None = None,
    list_id: int | None = None,
    state: str | None = None,
    save_state: str | None = None,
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

    # 2. Kind filter
    if kind and kind.strip():
        where.append("library_items.kind = ?")
        params.append(kind.strip())

    # 3. Category filter
    if category and category.strip():
        where.append("library_items.category = ?")
        params.append(category.strip())

    # 4. Tag filter
    if tag and tag.strip():
        norm_tag = tag.strip().lstrip("#").lower()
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

    # 7. Processing save_state filter
    if save_state and save_state.strip():
        where.append("library_items.status = ?")
        params.append(save_state.strip())

    # 8. Saved within filter
    if saved_within and saved_within.strip():
        sw = saved_within.strip().lower()
        if sw == "7d":
            where.append("library_items.saved_at >= datetime('now', '-7 days')")
        elif sw == "30d":
            where.append("library_items.saved_at >= datetime('now', '-30 days')")

    # 9. Text search query (if q passed)
    if q and q.strip():
        tokens = [t.strip().replace('"', '""') for t in q.strip().split() if t.strip()]
        if tokens:
            fts_q = " ".join(f'"{t}"*' for t in tokens)
            joins.append("JOIN library_items_fts fts ON fts.rowid = library_items.id")
            where.append("library_items_fts MATCH ?")
            params.append(fts_q)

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
