from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from backend.api.main import app
from backend.db.connection import get_connection, reset_connection
from backend.library.enrich import Enrichment
from backend.library.repair import repair_library_database
from backend.library.service import LibraryService, as_dict
from backend.library.store import LibraryStore
from backend.retrieval.indexer import Indexer


class _FakeEmbedder:
    provider, model = "ollama", "nomic-embed-text"

    async def embed(self, texts):
        return [[0.1, 0.2] for _ in texts]

    async def embed_one(self, text):
        return [0.1, 0.2]


@pytest.mark.asyncio
async def test_hashtag_and_punctuation_search_matches_tag_and_resource_without_fts_error(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    _ = get_connection()
    svc = LibraryService(indexer=Indexer(embedder=_FakeEmbedder()))

    captured = await svc.log_manual(
        kind="note",
        title="Build setup",
        text="Uses compiler flags",
        tags=["rust-lang", "v1.21"],
    )
    item = captured.item
    svc.store.update(item["id"], resources='[{"name": "Next.js App Router", "type": "library", "detail": "React framework"}]')
    svc.store.save_extracted_link(
        source_item_id=item["id"],
        url="https://nextjs.org/docs/app",
        normalized_url="https://nextjs.org/docs/app",
        domain="nextjs.org",
        title="App Router Docs",
    )

    by_hash = await svc.search("#rust-lang")
    assert [r["id"] for r in by_hash] == [item["id"]]

    by_punct = await svc.search("c++ v1.21")
    assert [r["id"] for r in by_punct] == [item["id"]]

    by_csharp = await svc.search("c#")
    assert isinstance(by_csharp, list)

    by_nextjs = await svc.search("next-js")
    assert [r["id"] for r in by_nextjs] == [item["id"]]

    by_res = await svc.search("App Router")
    assert [r["id"] for r in by_res] == [item["id"]]

    by_link = await svc.search("nextjs.org")
    assert [r["id"] for r in by_link] == [item["id"]]


def test_store_normalizes_tags_and_syncs_relational_tables_1_to_1(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    conn = get_connection()
    store = LibraryStore(conn)

    id1 = store.create(
        kind="article",
        title="Tag Normalization",
        tags='["#AI", "Tools", "[]", "null", "c++"]',
        author="Alice",
        url="https://example.com/post-1",
    )
    id2 = store.create(kind="note", title="Second Note")
    store.update(id2, tags=["#Rust-Lang", "v1.21", "[]"])
    store.bulk_tag_details([id1, id2], ["#Backend", "[]", "tools"])

    row1_tags = json.loads(store.get(id1)["tags"])
    row2_tags = json.loads(store.get(id2)["tags"])
    assert row1_tags == ["ai", "tools", "c++", "backend"]
    assert row2_tags == ["rust-lang", "v1.21", "backend", "tools"]

    rel1 = {
        r[0]
        for r in conn.execute(
            "SELECT t.name FROM library_item_tags it JOIN library_tags t ON t.id = it.tag_id WHERE it.item_id = ?",
            (id1,),
        ).fetchall()
    }
    assert rel1 == set(row1_tags)

    # Rename & merge keep JSON and relational tags in strict sync
    store.rename_tag("#AI", "artificial-intelligence-custom")
    assert "artificial-intelligence-custom" in json.loads(store.get(id1)["tags"])
    rel_renamed = {
        r[0]
        for r in conn.execute(
            "SELECT t.name FROM library_item_tags it JOIN library_tags t ON t.id = it.tag_id WHERE it.item_id = ?",
            (id1,),
        ).fetchall()
    }
    assert rel_renamed == set(json.loads(store.get(id1)["tags"]))

    store.merge_tags(["c++", "artificial-intelligence-custom"], "#Systems")
    merged1 = json.loads(store.get(id1)["tags"])
    assert "systems" in merged1
    assert "c++" not in merged1

    # Soft delete excludes from LibraryService.tag_counts()
    store.soft_delete(id2)
    svc = LibraryService(store=store)
    counts = svc.tag_counts()
    assert counts["tools"] == 1
    assert "rust-lang" not in counts
    assert "[]" not in counts

    store.delete_tag("#Systems")
    assert "systems" not in json.loads(store.get(id1)["tags"])
    assert "systems" not in svc.tag_counts()


def test_multi_tag_query_and_list_library_filtered_total(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    conn = get_connection()
    store = LibraryStore(conn)

    id1 = store.create(kind="note", title="Alpha Shader", consumed_on="2026-12-20", tags=["ai", "shader", "tools"])
    id2 = store.create(kind="note", title="Beta AI", consumed_on="2026-12-21", tags=["ai", "python"])
    id3 = store.create(kind="article", title="Gamma Shader", consumed_on="2026-12-22", tags=["ai", "shader"])

    with TestClient(app) as client:
        # Multi-tag CSV with limit=1 must return filtered_total=2 while returning 1 item
        res = client.get("/api/library?tags=%23AI,shader&limit=1&offset=0")
        assert res.status_code == 200
        body = res.json()
        assert body["filtered_total"] == 2
        assert len(body["items"]) == 1

        # Multi-tag tags[] style
        res_arr = client.get("/api/library?tags[]=ai&tags[]=shader&from=2026-12-21")
        assert res_arr.status_code == 200
        body_arr = res_arr.json()
        assert body_arr["filtered_total"] == 1
        assert [it["id"] for it in body_arr["items"]] == [id3]

        # Query + tag + limit=1 returns accurate filtered_total before slicing
        res_q = client.get("/api/library?q=Shader&tags=ai&limit=1&offset=0")
        assert res_q.status_code == 200
        body_q = res_q.json()
        assert body_q["filtered_total"] == 2
        assert len(body_q["items"]) == 1


def test_browse_endpoints_and_repair_http_mounted(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    conn = get_connection()
    store = LibraryStore(conn)

    p1 = store.create(
        kind="article",
        title="Post One",
        author="Ada Lovelace",
        site="github.com",
        url="https://github.com/ada/notes",
        consumed_on="2026-11-05",
        tags=["ai", "tools"],
    )
    conn.execute("UPDATE library_items SET saved_at = '2026-11-05 12:00:00' WHERE id = ?", (p1,))
    conn.commit()
    store.create(
        kind="article",
        title="Post Two",
        author="Ada Lovelace",
        site="github.com",
        url="https://github.com/ada/notes2",
        consumed_on="2026-12-05",
        tags=["ai"],
    )
    store.create(
        kind="note",
        title="Post Three",
        author="Grace Hopper",
        site="arxiv.org",
        url="https://arxiv.org/abs/1234.5678",
        consumed_on="2026-12-06",
        tags=["compilers"],
    )

    with TestClient(app) as client:
        r_tags = client.get("/api/library/browse/tags?limit=1")
        assert r_tags.status_code == 200
        t_data = r_tags.json()
        assert len(t_data["items"]) == 1
        assert t_data["has_more"] is True
        assert t_data["next_cursor"]
        r_tags_p2 = client.get(f"/api/library/browse/tags?limit=10&cursor={t_data['next_cursor']}")
        assert r_tags_p2.status_code == 200
        assert len(r_tags_p2.json()["items"]) >= 1

        r_creators = client.get("/api/library/browse/creators?q=Ada")
        assert r_creators.status_code == 200
        assert r_creators.json()["items"][0]["name"] == "Ada Lovelace"
        assert r_creators.json()["items"][0]["count"] == 2

        r_sources = client.get("/api/library/browse/sources?q=github")
        assert r_sources.status_code == 200
        assert r_sources.json()["items"][0]["host"] == "github.com"

        r_dates = client.get("/api/library/browse/dates?tz=UTC")
        assert r_dates.status_code == 200
        assert r_dates.json()["total"] == 2

        r_dry = client.post("/api/library/repair?dry_run=true")
        assert r_dry.status_code == 200
        assert r_dry.json()["dry_run"] is True

        r_repair = client.post("/api/library/repair", json={"dry_run": False})
        assert r_repair.status_code == 200
        assert r_repair.json()["dry_run"] is False
        assert r_repair.json()["rebuilt_fts"] is True


def test_repair_cleans_yaml_pollution_malformed_tags_and_false_cinema(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    db_conn = get_connection()
    store = LibraryStore(db_conn)

    # Item 900: flattened YAML in title & summary, malformed tags, false movie/cinema
    db_conn.execute(
        "INSERT INTO library_items (id, kind, category, title, summary, tags, consumed_on) VALUES "
        "(900, 'video', 'movie', 'category: \"general\" title: \"Shader Pack\"', "
        "'category: \"general\" title: \"Shader Pack\" tags: [\"cinema\"]', "
        "'[\"[\"\"cinema\"\"\", \"instagram]\"]', '2026-12-26')"
    )
    # Item 901: genuine movie must keep category='movie' and tag 'cinema'
    db_conn.execute(
        "INSERT INTO library_items (id, kind, category, title, summary, url, tags, consumed_on) VALUES "
        "(901, 'movie', 'movie', 'Inception', 'Feature film directed by Christopher Nolan.', "
        "'https://www.imdb.com/title/tt1375666/', '[\"cinema\", \"sci-fi\"]', '2026-12-26')"
    )
    # Item 902: markdown file with leaked YAML in body + quota failure note
    md_path = tmp_path / "library" / "000902-quota.md"
    md_path.parent.mkdir(parents=True, exist_ok=True)
    md_path.write_text(
        "---\ncategory: \"general\"\ntitle: \"Clean Tool Guide\"\ntags: [\"#tools\"]\n---\n\n"
        "category: \"general\"\ntitle: \"Clean Tool Guide\"\n\nReal body prose about tooling.\n",
        encoding="utf-8",
    )
    db_conn.execute(
        "INSERT INTO library_items (id, kind, category, title, summary, text_path, enrichment_note, tags, consumed_on) VALUES "
        "(902, 'article', 'general', '---\ncategory: \"general\"\ntitle: \"Clean Tool Guide\"\n---', "
        "'---\ncategory: \"general\"\ntitle: \"Clean Tool Guide\"\n---\n\nUseful tool overview.', "
        "?, 'HTTP 429 quota exceeded', '[\"tools\", \"[]\"]', '2026-12-26')",
        (str(md_path),),
    )
    # Corrupt orphaned library_tags rows
    db_conn.execute("INSERT OR IGNORE INTO library_tags (name) VALUES ('[\"ai\"'), (']'), ('[]'), ('#corrupt')")
    db_conn.commit()

    # Dry run must not mutate DB or markdown
    dry_report = repair_library_database(db_conn, dry_run=True)
    assert dry_report["dry_run"] is True
    assert dry_report["repaired_rows"] >= 2
    row_before = db_conn.execute("SELECT title, category FROM library_items WHERE id = 900").fetchone()
    assert str(row_before["title"]).startswith("category:")

    # Real run
    report = repair_library_database(db_conn, dry_run=False)
    assert report["dry_run"] is False
    assert report["repaired_rows"] >= 2
    assert report["cleaned_tags"] >= 2
    assert report["fixed_yaml_rows"] >= 2
    assert report["fixed_movie_rows"] >= 1
    assert report["rebuilt_fts"] is True
    assert 902 in report["needs_re_enrich_ids"]

    row = db_conn.execute("SELECT title, summary, category, tags FROM library_items WHERE id = 900").fetchone()
    assert row["title"] == "Shader Pack"
    assert not str(row["summary"] or "").startswith("category:")
    assert row["category"] != "movie"
    assert "cinema" not in str(row["tags"] or "")
    assert "[]" not in str(row["tags"] or "")
    assert json.loads(row["tags"]) == ["instagram"]

    genuine = db_conn.execute("SELECT category, tags FROM library_items WHERE id = 901").fetchone()
    assert genuine["category"] == "movie"
    assert "cinema" in json.loads(genuine["tags"])

    row902 = db_conn.execute("SELECT title, summary FROM library_items WHERE id = 902").fetchone()
    assert row902["title"] == "Clean Tool Guide"
    assert row902["summary"] == "Useful tool overview."
    cleaned_md = md_path.read_text(encoding="utf-8")
    assert cleaned_md.count("category:") == 1
    assert "Real body prose about tooling." in cleaned_md

    # Corrupt library_tags purged
    bad_tags = db_conn.execute(
        "SELECT name FROM library_tags WHERE name IN ('[\"ai\"', ']', '[]', '#corrupt')"
    ).fetchall()
    assert bad_tags == []

    # FTS rebuilt cleanly: Shader Pack searchable via search_text
    assert any(r["id"] == 900 for r in store.search_text("Shader Pack"))

    # Idempotency check: second run is a strict no-op
    report2 = repair_library_database(db_conn, dry_run=False)
    assert report2["repaired_rows"] == 0
    assert report2["cleaned_tags"] == 0
    assert report2["fixed_yaml_rows"] == 0
    assert report2["fixed_movie_rows"] == 0


@pytest.mark.asyncio
async def test_service_cross_task_wiring_preserves_provenance_and_guards(db, amethyst_home):
    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=_FakeEmbedder()))

    # 1. as_dict and category_counts pass title & text to infer_category (aesthetic non-film guard)
    aes_id = store.create(
        kind="video",
        title="Cinematic Minecraft Shader Pack",
        notes="Installing Iris loader and shader presets",
        category="general",
        tags=["cinematic", "cinema"],
    )
    d = as_dict(store.get(aes_id), include_content=False, store=store)
    assert d["category"] != "movie"
    assert svc.category_counts().get("movie", 0) == 0

    # 2. enrich() passes title & tags to resolve_links_and_entities, uses is_search_stub_url,
    # copies url_verified/source_urls/specs/search_url, and preserves sections/entities/key_points/overview_block.
    item_id = store.create(
        kind="article",
        title="BSL Shaders Review",
        notes="Detailed review of BSL Shaders for Minecraft.",
        consumed_on="2026-12-26",
    )
    t_file = amethyst_home / "library" / f"{item_id:06d}-bsl.md"
    t_file.parent.mkdir(parents=True, exist_ok=True)
    t_file.write_text("BSL Shaders delivers warm lighting and custom reflections in Minecraft.", encoding="utf-8")
    store.update(item_id, text_source="page", text_path=str(t_file))

    mock_enrichment = Enrichment(
        category="game",
        summary="BSL Shaders review.",
        tags=("shaders", "minecraft"),
        resources=(
            {
                "type": "shader",
                "name": "BSL Shaders",
                "detail": "Minecraft shader pack",
                "url": "https://modrinth.com/shaders?q=BSL+Shaders",
            },
        ),
    )
    sum_res = {
        "suggested_title": "BSL Shaders Review",
        "content_domain": "review",
        "what_it_is": "Overview of BSL Shaders.",
        "summary": "BSL Shaders adds customizable atmospheric lighting.",
        "category": "game",
        "tags": ["shaders", "minecraft"],
        "key_points": ["Supports Iris and OptiFine"],
        "sections": [{"heading": "Visuals", "body": "Warm lighting and volumetric clouds.", "items": ["Clouds"]}],
        "entities": [{"name": "BSL Shaders", "type": "shader", "detail": "Shader pack"}],
        "overview_block": {"type": "takeaways", "takeaways": ["Supports Iris and OptiFine"]},
        "takeaways": ["Supports Iris and OptiFine"],
        "provider": "fake",
        "model": "fake-1",
    }
    captured_resolver_kwargs: dict = {}

    async def fake_resolve_links_and_entities(*args, **kwargs):
        captured_resolver_kwargs.update(kwargs)
        return [
            {
                "type": "shader",
                "name": "BSL Shaders",
                "detail": "Minecraft shader pack",
                "url": "https://modrinth.com/shader/bsl-shaders",
                "url_verified": True,
                "source_urls": ["https://api.modrinth.com/v2/search?query=BSL+Shaders"],
                "specs": {"downloads": 50000000, "loaders": ["iris", "optifine"]},
                "search_url": "https://modrinth.com/shaders?q=BSL+Shaders",
                "provider": "modrinth",
                "favicon": "https://modrinth.com/favicon.ico",
            }
        ]

    with patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)), \
         patch("backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item", new=AsyncMock(return_value=sum_res)), \
         patch("backend.library.enrichment.links_resolver.resolve_links_and_entities", new=fake_resolve_links_and_entities):
        enriched = await svc.enrich(item_id)

    assert captured_resolver_kwargs.get("title") == "BSL Shaders Review"
    assert set(captured_resolver_kwargs.get("tags") or []) >= {"shaders", "minecraft"}
    bsl_res = next(r for r in enriched["resources"] if r.get("name") == "BSL Shaders")
    assert bsl_res["url"] == "https://modrinth.com/shader/bsl-shaders"
    assert bsl_res["url_verified"] is True
    assert bsl_res["source_urls"] == ["https://api.modrinth.com/v2/search?query=BSL+Shaders"]
    assert bsl_res["specs"] == {"downloads": 50000000, "loaders": ["iris", "optifine"]}
    assert bsl_res["search_url"] == "https://modrinth.com/shaders?q=BSL+Shaders"
    assert enriched["overview_block"]["type"] == "takeaways"
    assert enriched["key_points"] == ["Supports Iris and OptiFine"]
    assert enriched["sections"] == [{"heading": "Visuals", "body": "Warm lighting and volumetric clouds.", "items": ["Clouds"]}]
    assert enriched["entities"] == [{"name": "BSL Shaders", "type": "shader", "detail": "Shader pack"}]


@pytest.mark.asyncio
async def test_hashtag_search_vector_fallback_filters_tag_and_deleted(tmp_path, monkeypatch):
    from backend.retrieval.search import SearchHit

    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    conn = get_connection()
    store = LibraryStore(conn)
    svc = LibraryService(store=store, indexer=Indexer(embedder=_FakeEmbedder()))

    def _attach_chunk(item_id: int, path: str, content: str) -> int:
        cur_doc = conn.execute(
            "INSERT INTO documents (path, content_hash, file_type, source) VALUES (?, ?, 'md', 'library')",
            (path, f"hash-{item_id}"),
        )
        doc_id = cur_doc.lastrowid
        cur_chunk = conn.execute(
            "INSERT INTO document_chunks (document_id, chunk_index, content, content_hash) VALUES (?, 0, ?, ?)",
            (doc_id, content, f"ch-{item_id}"),
        )
        conn.execute("UPDATE library_items SET document_id = ? WHERE id = ?", (doc_id, item_id))
        conn.commit()
        return cur_chunk.lastrowid

    id_active = store.create(
        kind="note",
        title="Pinned Crate Guide",
        notes="Ownership patterns",
        tags=["rust-lang"],
        consumed_on="2026-12-20",
    )
    ch_active = _attach_chunk(id_active, "lib/active.md", "Ownership patterns in Rust")

    id_body_only = store.create(
        kind="note",
        title="Comparing Languages",
        notes="Discusses rust-lang borrow checker in prose without tagging",
        tags=["python"],
        consumed_on="2026-12-21",
    )
    ch_body_only = _attach_chunk(id_body_only, "lib/body_only.md", "Borrow checker notes for rust-lang")

    id_deleted = store.create(
        kind="note",
        title="Archived Rust Crate",
        notes="Old rust-lang crate",
        tags=["rust-lang"],
        consumed_on="2026-12-22",
    )
    ch_deleted = _attach_chunk(id_deleted, "lib/deleted.md", "Old rust-lang crate")
    store.soft_delete(id_deleted)

    id_vec_tagged = store.create(
        kind="note",
        title="Systems Memory Model",
        notes="Zero-cost abstractions via LLVM",
        tags=["rust-lang"],
        consumed_on="2026-12-23",
    )
    ch_vec_tagged = _attach_chunk(id_vec_tagged, "lib/vec_tagged.md", "LLVM compiler backend optimizations")

    mock_search = AsyncMock(
        return_value=[
            SearchHit(chunk_id=ch_body_only, content="Borrow checker notes", path="lib/body_only.md", heading_path=None, score=0.95, source="library"),
            SearchHit(chunk_id=ch_deleted, content="Old rust-lang crate", path="lib/deleted.md", heading_path=None, score=0.92, source="library"),
            SearchHit(chunk_id=ch_vec_tagged, content="LLVM compiler backend", path="lib/vec_tagged.md", heading_path=None, score=0.88, source="library"),
            SearchHit(chunk_id=ch_active, content="Ownership patterns", path="lib/active.md", heading_path=None, score=0.85, source="library"),
        ]
    )

    with patch("backend.library.service.SearchService.search", new=mock_search):
        pure_hash = await svc.search("#rust-lang")
        mock_search.assert_not_called()
        assert {r["id"] for r in pure_hash} == {id_active, id_vec_tagged}
        assert id_body_only not in {r["id"] for r in pure_hash}
        assert id_deleted not in {r["id"] for r in pure_hash}

        mixed = await svc.search("#rust-lang compiler")
        assert mock_search.await_count == 1
        mixed_ids = [r["id"] for r in mixed]
        assert id_vec_tagged in mixed_ids
        assert id_body_only not in mixed_ids
        assert id_deleted not in mixed_ids

    with TestClient(app) as client, patch("backend.library.service.SearchService.search", new=mock_search):
        resp_pure = client.get("/api/library?q=%23rust-lang")
        assert resp_pure.status_code == 200
        pure_items = resp_pure.json()["items"]
        assert {it["id"] for it in pure_items} == {id_active, id_vec_tagged}
        assert resp_pure.json()["filtered_total"] == 2

        resp_mixed = client.get("/api/library?q=%23rust-lang%20compiler")
        assert resp_mixed.status_code == 200
        mixed_api_ids = {it["id"] for it in resp_mixed.json()["items"]}
        assert id_vec_tagged in mixed_api_ids
        assert id_body_only not in mixed_api_ids
        assert id_deleted not in mixed_api_ids


def test_repair_preserves_movie_urls_and_clean_movie_kind_and_dry_run_parity(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    conn = get_connection()
    _ = LibraryStore(conn)

    # 910: sparse movie saved with IMDb URL must keep category='movie' and 'cinema'
    conn.execute(
        "INSERT INTO library_items (id, kind, category, title, summary, url, tags, consumed_on) VALUES "
        "(910, 'article', 'movie', 'The Matrix', 'Short entry', 'https://www.imdb.com/title/tt0133093/', '[\"cinema\"]', '2026-12-26')"
    )
    # 911: clean hand-logged kind='movie' with no non-film conflict keeps category='movie'
    conn.execute(
        "INSERT INTO library_items (id, kind, category, title, summary, notes, tags, consumed_on) VALUES "
        "(911, 'movie', 'movie', 'Hand Logged Film', '', '', '[]', '2026-12-26')"
    )
    # 912: missing creator/source FK backfill row
    conn.execute(
        "INSERT INTO library_items (id, kind, category, title, author, site, url, consumed_on) VALUES "
        "(912, 'article', 'general', 'Creator Backfill', 'Jane Doe', 'example.org', 'https://example.org/x', '2026-12-26')"
    )
    conn.commit()

    dry = repair_library_database(conn, dry_run=True)
    real = repair_library_database(conn, dry_run=False)
    assert dry["repaired_rows"] == real["repaired_rows"]
    assert dry["repaired_rows"] == 2

    r910 = conn.execute("SELECT category, tags FROM library_items WHERE id = 910").fetchone()
    assert r910["category"] == "movie"
    assert "cinema" in json.loads(r910["tags"])

    r911 = conn.execute("SELECT category FROM library_items WHERE id = 911").fetchone()
    assert r911["category"] == "movie"

    r912 = conn.execute("SELECT creator_id, source_id FROM library_items WHERE id = 912").fetchone()
    assert r912["creator_id"] is not None
    assert r912["source_id"] is not None

    noop = repair_library_database(conn, dry_run=False)
    assert noop["repaired_rows"] == 0


def test_unfiled_filters_like_escaping_clear_creator_and_tag_counts_dedup(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    conn = get_connection()
    store = LibraryStore(conn)
    svc = LibraryService(store=store)

    # Create unfiled (empty category) items with varied kinds/status/dates
    id_a = store.create(
        kind="note",
        title="Beta Unfiled",
        category="",
        consumed_on="2026-12-22",
        tags=["100%", "tools"],
        author="Ada Lovelace",
        url="https://github.com/ada/repo",
    )
    store.update(id_a, status="unread")

    id_b = store.create(
        kind="note",
        title="Alpha Unfiled",
        category="",
        consumed_on="2026-12-21",
        tags=["tools"],
    )
    store.update(id_b, status="unread")

    id_wrong_status = store.create(
        kind="note",
        title="Done Unfiled",
        category="",
        consumed_on="2026-12-23",
        tags=["tools"],
    )
    store.update(id_wrong_status, status="done")

    id_old = store.create(
        kind="note",
        title="Old Unfiled",
        category="",
        consumed_on="2026-11-01",
        tags=["tools"],
    )
    store.update(id_old, status="unread")

    id_deleted = store.create(
        kind="note",
        title="Deleted Unfiled",
        category="",
        consumed_on="2026-12-24",
        tags=["tools"],
    )
    store.update(id_deleted, status="unread")
    store.soft_delete(id_deleted)

    # Verify recent(..., category=...) applies unfiled filters & sort modes
    filtered = svc.recent(
        category="tool",
        kinds=["note"],
        since="2026-12-01",
        status="unread",
        sort="a_to_z",
        limit=10,
    )
    assert [it["id"] for it in filtered] == [id_b, id_a]
    assert svc.count_recent(
        category="tool",
        kinds=["note"],
        since="2026-12-01",
        status="unread",
    ) == 2

    # Verify LIKE wildcard escaping in browse_tags and search_text
    assert [t["name"] for t in svc.browse_tags(q="100%")["items"]] == ["100%"]
    wild_hits = store.search_text("100%")
    assert [r["id"] for r in wild_hits] == [id_a]

    # Verify tag_counts deduplicates (item_id, lower_tag) even with unmerged casing in DB
    cur = conn.execute("INSERT INTO library_tags (name) VALUES ('#TOOLS')")
    conn.execute("INSERT OR IGNORE INTO library_item_tags (item_id, tag_id) VALUES (?, ?)", (id_a, cur.lastrowid))
    conn.commit()
    assert svc.tag_counts()["tools"] == 4

    # Verify clearing author/site/url resets creator_id and source_id to NULL
    assert store.get(id_a)["creator_id"] is not None
    assert store.get(id_a)["source_id"] is not None
    store.update(id_a, author=None, site=None, url=None)
    cleared = store.get(id_a)
    assert cleared["creator_id"] is None
    assert cleared["source_id"] is None
