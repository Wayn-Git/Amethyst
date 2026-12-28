"""Idempotent database and Markdown repair for Library items, tags, and FTS5."""

from __future__ import annotations

import json
import logging
from pathlib import Path
import re
import sqlite3
from typing import Any

from backend.config import write_atomic
from backend.library.enrichment.classification import (
    has_non_film_context,
    infer_category,
    is_genuine_movie_context,
)
from backend.library.markdown_utils import (
    _UNDELIMITED_META_KEYS,
    merge_frontmatter_preserving_body,
    split_frontmatter,
    strip_frontmatter,
)
from backend.library.store import (
    ensure_library_normalized_tables,
    normalize_host,
    sync_creator_and_source,
    sync_item_tags,
)
from backend.library.tag_utils import normalize_tags, parse_raw_tags

log = logging.getLogger(__name__)

_FALSE_FILM_TAGS = frozenset({"cinema", "movie", "movies", "film", "films"})
_KNOWN_KEYS_ALT = "|".join(sorted(_UNDELIMITED_META_KEYS, key=len, reverse=True))
_KEY_START_RE = re.compile(rf"^({_KNOWN_KEYS_ALT})\s*:\s*", re.IGNORECASE)
_NEXT_KEY_RE = re.compile(rf"\s+(?:{_KNOWN_KEYS_ALT})\s*:\s*", re.IGNORECASE)
_RE_ENRICH_MARKERS = (
    "429",
    "quota",
    "rate limit",
    "resource_exhausted",
    "timed out",
    "placeholder",
    "incomplete",
    "410",
    "could not be reached",
)


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    return bool(
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?",
            (table_name,),
        ).fetchone()
    )


def _row_to_dict(row: sqlite3.Row | tuple) -> dict[str, Any]:
    if isinstance(row, sqlite3.Row):
        return {k: row[k] for k in row.keys()}
    return dict(row)


def _json_list(raw: Any) -> list[Any]:
    if not raw:
        return []
    if isinstance(raw, list):
        return list(raw)
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def _json_dict(raw: Any) -> dict[str, Any] | None:
    if not raw:
        return None
    if isinstance(raw, dict):
        return dict(raw)
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _consume_inline_value(rest: str, key: str) -> tuple[Any, str]:
    """Consume one quoted, bracketed, or bare scalar metadata value from `rest`."""
    s = rest.lstrip()
    if not s:
        return "", ""
    if s[0] == '"':
        idx = 1
        while idx < len(s):
            if s[idx] == "\\" and idx + 1 < len(s):
                idx += 2
                continue
            if s[idx] == '"':
                raw_slice = s[: idx + 1]
                try:
                    val = json.loads(raw_slice)
                except Exception:
                    val = raw_slice[1:-1]
                return val, s[idx + 1 :].lstrip()
            idx += 1
        return s.strip('"'), ""
    if s[0] == "'":
        idx = 1
        while idx < len(s):
            if s[idx] == "\\" and idx + 1 < len(s):
                idx += 2
                continue
            if s[idx] == "'":
                return s[1:idx], s[idx + 1 :].lstrip()
            idx += 1
        return s.strip("'"), ""
    if s[0] == "[":
        depth = 0
        in_quote: str | None = None
        idx = 0
        while idx < len(s):
            ch = s[idx]
            if in_quote:
                if ch == "\\" and idx + 1 < len(s):
                    idx += 2
                    continue
                if ch == in_quote:
                    in_quote = None
            else:
                if ch in ('"', "'"):
                    in_quote = ch
                elif ch == "[":
                    depth += 1
                elif ch == "]":
                    depth -= 1
                    if depth == 0:
                        raw_slice = s[: idx + 1]
                        if key == "tags":
                            val: Any = parse_raw_tags(raw_slice)
                        else:
                            try:
                                val = json.loads(raw_slice)
                            except Exception:
                                val = raw_slice
                        return val, s[idx + 1 :].lstrip()
            idx += 1
        return (parse_raw_tags(s) if key == "tags" else s), ""

    m_next = _NEXT_KEY_RE.search(s)
    if m_next:
        val_str = s[: m_next.start()].strip()
        return val_str, s[m_next.start() :].lstrip()
    nl = s.find("\n")
    if nl != -1:
        return s[:nl].strip(), s[nl + 1 :].lstrip()
    return s.strip(), ""


def _strip_inline_yaml_prefix(text: str) -> tuple[dict[str, Any], str, bool]:
    """Strip single-line or flattened `key: val key2: val2` metadata prefixes."""
    raw = (text or "").lstrip("\ufeff").strip()
    if not raw:
        return {}, "", False
    had_fence = False
    working = raw
    if working.startswith("---"):
        had_fence = True
        working = working[3:].lstrip()

    meta: dict[str, Any] = {}
    cursor = working
    while cursor:
        if cursor.startswith("---"):
            cursor = cursor[3:].lstrip()
            had_fence = True
            break
        m = _KEY_START_RE.match(cursor)
        if not m:
            break
        key = m.group(1).strip().lower().replace("-", "_")
        val, cursor = _consume_inline_value(cursor[m.end() :], key)
        if val not in (None, ""):
            meta[key] = val

    if not had_fence and len(meta) < 2:
        return {}, text, False
    if not meta and not had_fence:
        return {}, text, False
    cleaned = cursor.lstrip("\r\n ")
    if cleaned.startswith("---"):
        cleaned = cleaned[3:].lstrip("\r\n ")
    return meta, cleaned, True


def _strip_polluted_yaml(raw: str | None) -> tuple[dict[str, Any], str, bool]:
    """Strip multiline or single-line YAML frontmatter pollution from text."""
    text = (raw or "").strip()
    if not text:
        return {}, "", False

    merged_meta: dict[str, Any] = {}
    working = text
    had_pollution = False

    for _ in range(3):
        meta_ml, body_ml = split_frontmatter(working)
        if meta_ml or (working.lstrip().startswith("---") and body_ml != working):
            had_pollution = True
            merged_meta.update({k: v for k, v in meta_ml.items() if v not in (None, "")})
            working = strip_frontmatter(working).strip()
            continue
        meta_il, body_il, stripped_il = _strip_inline_yaml_prefix(working)
        if stripped_il:
            had_pollution = True
            merged_meta.update({k: v for k, v in meta_il.items() if v not in (None, "")})
            working = body_il.strip()
            continue
        break

    return merged_meta, working, had_pollution


def _recover_clean_title(
    item_id: int,
    kind: str,
    raw_title: str | None,
    title_meta: dict[str, Any],
    summary_meta: dict[str, Any],
    md_meta: dict[str, Any],
    md_body: str,
    notes: str | None,
    url: str | None,
) -> str:
    """Pick a clean fallback title after YAML frontmatter pollution is stripped."""
    for cand in (
        title_meta.get("title"),
        summary_meta.get("title"),
        md_meta.get("title"),
    ):
        if isinstance(cand, str) and cand.strip():
            _, inner_clean, inner_polluted = _strip_polluted_yaml(cand)
            val = inner_clean if inner_polluted else cand.strip()
            if val:
                return val[:400]

    for line in (md_body or "").splitlines():
        s = line.strip()
        if s.startswith("# "):
            heading = s[2:].strip()
            _, inner_clean, inner_polluted = _strip_polluted_yaml(heading)
            val = inner_clean if inner_polluted else heading
            if val:
                return val[:400]

    if notes and notes.strip():
        first_note = notes.strip().splitlines()[0].strip()
        _, inner_clean, inner_polluted = _strip_polluted_yaml(first_note)
        val = inner_clean if inner_polluted else first_note
        if val and not val.startswith(("http://", "https://")) and len(val) <= 100:
            return val[:400]

    if raw_title:
        _, title_body, _ = _strip_polluted_yaml(raw_title)
        if title_body:
            return title_body[:400]

    if url:
        return url[:400]
    return f"Saved {kind or 'item'} #{item_id}"


def _is_clean_json_tags(raw_tags: Any, target_tags: list[str]) -> bool:
    if raw_tags is None:
        return len(target_tags) == 0
    if not isinstance(raw_tags, str):
        return False
    try:
        parsed = json.loads(raw_tags)
    except Exception:
        return False
    if not isinstance(parsed, list):
        return False
    if not all(isinstance(x, str) for x in parsed):
        return False
    return parsed == target_tags


def _current_item_rel_tags(conn: sqlite3.Connection, item_id: int) -> set[str]:
    if not _table_exists(conn, "library_item_tags") or not _table_exists(conn, "library_tags"):
        return set()
    rows = conn.execute(
        "SELECT t.name FROM library_item_tags it JOIN library_tags t ON t.id = it.tag_id WHERE it.item_id = ?",
        (item_id,),
    ).fetchall()
    return {str(r[0]).lower() for r in rows if r[0]}


def repair_library_database(conn: sqlite3.Connection, *, dry_run: bool = False) -> dict[str, Any]:
    """Run idempotent data repair over library_items, library_tags, markdown files, and FTS5.

    Args:
        conn: Open SQLite connection to the library database.
        dry_run: When True, inspects and reports needed repairs without mutating DB or files.

    Returns:
        Summary dictionary with repaired_rows, cleaned_tags, fixed_yaml_rows,
        fixed_movie_rows, rebuilt_fts, needs_re_enrich_ids, and dry_run.
    """
    if conn.row_factory is None:
        conn.row_factory = sqlite3.Row

    if not dry_run:
        ensure_library_normalized_tables(conn)

    has_tags_tables = _table_exists(conn, "library_tags") and _table_exists(conn, "library_item_tags")
    has_creators_table = _table_exists(conn, "library_creators")
    has_sources_table = _table_exists(conn, "library_sources")
    has_fts_table = _table_exists(conn, "library_items_fts")

    repaired_rows = 0
    cleaned_tags = 0
    fixed_yaml_rows = 0
    fixed_movie_rows = 0
    needs_re_enrich_ids: list[int] = []

    rows = conn.execute("SELECT * FROM library_items ORDER BY id ASC").fetchall()
    for raw_row in rows:
        row = _row_to_dict(raw_row)
        item_id = int(row["id"])
        kind = str(row.get("kind") or "article")
        deleted_at = row.get("deleted_at")
        is_deleted = bool(deleted_at and str(deleted_at).strip())

        md_path: Path | None = None
        raw_md = ""
        md_meta: dict[str, Any] = {}
        md_body = ""
        if row.get("text_path"):
            cand = Path(str(row["text_path"])).expanduser()
            if cand.is_file():
                md_path = cand
                try:
                    raw_md = cand.read_text(encoding="utf-8", errors="replace")
                    md_meta, md_body = split_frontmatter(raw_md)
                except OSError:
                    md_path = None

        raw_title = row.get("title")
        title_meta, title_clean_body, title_had_yaml = _strip_polluted_yaml(raw_title)

        raw_summary = row.get("summary")
        summary_meta, summary_clean_body, summary_had_yaml = _strip_polluted_yaml(raw_summary)

        body_had_yaml = False
        cleaned_md_body = md_body
        if md_path is not None and md_body:
            _, body_after_strip, body_had_yaml = _strip_polluted_yaml(md_body)
            if body_had_yaml:
                cleaned_md_body = body_after_strip

        yaml_fixed_here = title_had_yaml or summary_had_yaml or body_had_yaml
        new_title = str(raw_title or "")
        if title_had_yaml:
            new_title = _recover_clean_title(
                item_id=item_id,
                kind=kind,
                raw_title=raw_title,
                title_meta=title_meta,
                summary_meta=summary_meta,
                md_meta=md_meta,
                md_body=cleaned_md_body,
                notes=row.get("notes"),
                url=row.get("url"),
            )

        new_summary: str | None = raw_summary
        summary_emptied_by_yaml = False
        if summary_had_yaml:
            new_summary = summary_clean_body or None
            if not new_summary:
                summary_emptied_by_yaml = True

        # Normalize tags
        raw_tags = row.get("tags")
        norm_tags = normalize_tags(parse_raw_tags(raw_tags), apply_synonyms=True, max_tags=50)
        had_malformed_tags = not _is_clean_json_tags(raw_tags, norm_tags)

        # Check false cinema / movie misclassification
        res_list = _json_list(row.get("resources"))
        res_text = " ".join(
            f"{r.get('name') or ''} {r.get('detail') or ''}"
            for r in res_list
            if isinstance(r, dict)
        )
        combined_text = "\n".join(
            part
            for part in (
                new_summary or "",
                str(row.get("notes") or ""),
                str(row.get("url") or ""),
                res_text,
                cleaned_md_body[:8000],
            )
            if part.strip()
        )
        cur_category = str(row.get("category") or "").strip().lower()
        entity_dict = _json_dict(row.get("entity"))
        verified_tmdb = bool(
            entity_dict
            and (
                entity_dict.get("verified_tmdb_match")
                or str(entity_dict.get("provider") or "").lower() in ("tmdb", "imdb")
            )
        )

        new_category = row.get("category")
        movie_fixed_here = False
        has_movie_signal = (
            cur_category == "movie"
            or kind.lower() == "movie"
            or any(t in _FALSE_FILM_TAGS for t in norm_tags)
        )
        is_clean_movie_kind = (
            kind.lower() == "movie"
            and not has_non_film_context(new_title, combined_text, norm_tags)
        )
        if (
            has_movie_signal
            and not is_clean_movie_kind
            and not is_genuine_movie_context(
                new_title,
                combined_text,
                norm_tags,
                verified_tmdb_match=verified_tmdb,
            )
        ):
            filtered_tags = [t for t in norm_tags if t not in _FALSE_FILM_TAGS]
            if len(filtered_tags) != len(norm_tags):
                norm_tags = filtered_tags
                movie_fixed_here = True
            if cur_category == "movie":
                inferred = infer_category(
                    res_list,
                    norm_tags,
                    kind=kind,
                    title=new_title,
                    text=combined_text,
                )
                if not inferred or inferred == "movie":
                    inferred = "general"
                if inferred != cur_category:
                    new_category = inferred
                    movie_fixed_here = True

        # Check relational tag sync state
        current_rel_tags = _current_item_rel_tags(conn, item_id) if has_tags_tables else set(norm_tags)
        rel_tags_out_of_sync = has_tags_tables and (current_rel_tags != set(norm_tags))

        # Check markdown frontmatter sync if file exists and yaml/title/category/tags repaired
        md_needs_write = False
        new_md_text = raw_md
        if md_path is not None and (
            body_had_yaml
            or title_had_yaml
            or movie_fixed_here
            or (md_meta and md_meta.get("tags") != norm_tags and had_malformed_tags)
        ):
            if md_meta or body_had_yaml:
                updated_meta = dict(md_meta)
                if new_title:
                    updated_meta["title"] = new_title
                if new_category:
                    updated_meta["category"] = new_category
                updated_meta["tags"] = norm_tags
                new_md_text = merge_frontmatter_preserving_body(cleaned_md_body, updated_meta)
                if new_md_text != raw_md:
                    md_needs_write = True

        # Check creator/source backfill
        want_source = (
            has_sources_table
            and bool(normalize_host(row.get("site") or row.get("url")))
            and row.get("source_id") is None
        )
        want_creator = (
            has_creators_table
            and bool(str(row.get("author") or "").strip())
            and row.get("creator_id") is None
        )
        needs_creator_source = want_source or want_creator

        # Compute updates
        updates: dict[str, Any] = {}
        if new_title != (raw_title or ""):
            updates["title"] = new_title
        if new_summary != raw_summary:
            updates["summary"] = new_summary
        if new_category != row.get("category"):
            updates["category"] = new_category
        if not _is_clean_json_tags(raw_tags, norm_tags):
            updates["tags"] = json.dumps(norm_tags, ensure_ascii=False) if norm_tags else None

        row_repaired = bool(updates or rel_tags_out_of_sync or md_needs_write or needs_creator_source)
        if yaml_fixed_here:
            fixed_yaml_rows += 1
        if had_malformed_tags or rel_tags_out_of_sync:
            cleaned_tags += 1
        if movie_fixed_here:
            fixed_movie_rows += 1
        if row_repaired:
            repaired_rows += 1

        if not dry_run:
            if updates:
                clauses = ", ".join(f"{col} = ?" for col in updates)
                conn.execute(
                    f"UPDATE library_items SET {clauses}, updated_at = datetime('now') WHERE id = ?",
                    (*updates.values(), item_id),
                )
            if has_tags_tables and (rel_tags_out_of_sync or "tags" in updates):
                sync_item_tags(conn, item_id, norm_tags)
            if needs_creator_source:
                sync_creator_and_source(
                    conn,
                    item_id,
                    author=row.get("author"),
                    site=row.get("site"),
                    url=row.get("url"),
                )
            if md_needs_write and md_path is not None:
                write_atomic(md_path, new_md_text)

        # Flag quota-failed / damaged items for optional re-enrichment
        if not is_deleted:
            note_low = str(row.get("enrichment_note") or "").lower()
            status_low = str(row.get("status") or "").lower()
            if (
                status_low == "failed"
                or summary_emptied_by_yaml
                or any(marker in note_low for marker in _RE_ENRICH_MARKERS)
            ):
                needs_re_enrich_ids.append(item_id)

    # Purge corrupt or non-canonical library_tags rows
    if has_tags_tables:
        tag_rows = conn.execute("SELECT id, name FROM library_tags ORDER BY id ASC").fetchall()
        for t_row in tag_rows:
            t_id = int(t_row[0])
            t_name = str(t_row[1] or "")
            cleaned = normalize_tags(parse_raw_tags(t_name), apply_synonyms=True, max_tags=1)
            is_corrupt = (not cleaned) or (cleaned[0] != t_name)
            if not is_corrupt:
                continue
            cleaned_tags += 1
            if not dry_run:
                if cleaned:
                    target_name = cleaned[0]
                    existing = conn.execute(
                        "SELECT id FROM library_tags WHERE name = ? COLLATE NOCASE AND id != ?",
                        (target_name, t_id),
                    ).fetchone()
                    if existing:
                        conn.execute(
                            "UPDATE OR IGNORE library_item_tags SET tag_id = ? WHERE tag_id = ?",
                            (int(existing[0]), t_id),
                        )
                        conn.execute("DELETE FROM library_item_tags WHERE tag_id = ?", (t_id,))
                        conn.execute("DELETE FROM library_tags WHERE id = ?", (t_id,))
                    else:
                        conn.execute(
                            "UPDATE library_tags SET name = ? WHERE id = ?",
                            (target_name, t_id),
                        )
                else:
                    conn.execute("DELETE FROM library_item_tags WHERE tag_id = ?", (t_id,))
                    conn.execute("DELETE FROM library_tags WHERE id = ?", (t_id,))

    rebuilt_fts = False
    if not dry_run and has_fts_table:
        conn.execute("INSERT INTO library_items_fts(library_items_fts) VALUES('rebuild')")
        rebuilt_fts = True

    if not dry_run:
        conn.commit()

    return {
        "repaired_rows": repaired_rows,
        "cleaned_tags": cleaned_tags,
        "fixed_yaml_rows": fixed_yaml_rows,
        "fixed_movie_rows": fixed_movie_rows,
        "rebuilt_fts": rebuilt_fts,
        "needs_re_enrich_ids": needs_re_enrich_ids,
        "dry_run": bool(dry_run),
    }
