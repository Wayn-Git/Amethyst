# Library Extraction, Summarization, Link Resolution, Entity Notes & Tag Search Architecture

**Date:** 2026-12-26
**Status:** Draft for Review
**Approach:** Approach A — Unified Backend Engine + Mobile Parity
**Scope:** Generalized across all saved content domains, post types, platforms, and formats (Reels, TikToks, YouTube, carousels, threads, articles, papers, repositories, tutorials, recipes, travel guides, software/hardware lists, books, films, games, podcasts, and notes).

---

## 1. Problem Statement & Root Causes

Library items captured from mobile share sheets, desktop browser/relay, and web imports suffer from six systemic pipeline failures across every topic domain (illustrated by failures observed on software tool threads, AI workflow reels, gaming/addon roundups, tutorials, and general articles):

1. **Source Destruction & YAML Frontmatter Leakage:**
   - `ensure_item_markdown_file()` (`apps/backend/backend/library/storage/migration.py`) overwrites existing markdown files lacking `---\n` and omits `old_txt` (raw `## Caption`, `## Pinned Comment`, `## Transcript`, `## Visual Content`, `## Slide Analysis`) whenever `row["summary"]` is already populated.
   - `body_of()` (`apps/backend/backend/library/enrich.py`) fails to strip leading `---\n...\n---` YAML frontmatter; `_TAIL_SECTION` stops at the closing `---`, returning raw YAML metadata (`category: ...`, `title: ...`, `tags: [...]`) as the extracted body, which subsequently pollutes `summary`, `title`, and extractive fallbacks.
2. **Incomplete Multimodal Extraction (Audio, Video, Slides):**
   - When `providers.yaml` lacks a dedicated `transcription:` block (or Groq Whisper fails/is unconfigured), `reels.py` skips speech transcription completely and relies on 8–12 sparse keyframes via `vision.py`.
   - `GeminiClient._to_contents()` (`apps/backend/backend/runtime/providers/google.py`) only serializes `text` and `image` blocks, lacking `audio` and `video` multimodal support.
   - `POST /api/library/{item_id}/enrich` (`apps/backend/backend/api/main.py`) drops `body.get("force")` and cannot trigger source re-extraction when stored body text is empty or frontmatter-corrupted.
3. **Output Truncation, Quota Stalls & Weak Fallbacks:**
   - Arbitrary `4096` output token ceilings (`enrich.py`, `capability_profiles.py`), missing `maxOutputTokens`/`max_tokens` parameters (`apps/web/src/mobile/llmClient.js`), `2000`-character prompt truncation on JSON retry (`summarizer.py`), and `280`-character slicing in `_build_extractive_fallback` cut off summaries mid-sentence or discard structured lists.
   - Primary provider quota exhaustion (`429 RESOURCE_EXHAUSTED` on Google Gemini) causes early termination instead of cascading across configured healthy providers (`default_chain()`, e.g., `kilocode`, `openai`, `anthropic`, etc.).
   - Mobile rendering compounds truncation: `parseStructuredSummary()` only splits a narrow subset of headings, `GenerativeSummaryCard` defaults to a 3-line clamp inside detail views, `PostArticleScreen` uses legacy regex fallbacks, and `MobileLibrary.jsx:mapSavedPipelineItem` strips `extra_data`, `overview_block`, `entities`, `key_points`, `takeaways`, and `category`.
4. **Broad Classification False Positives (e.g., Movie Misrouting):**
   - Uncontextualized keyword matching (`cinema`, `film`, `runner`, `screen`) promotes non-movie content containing visual/aesthetic modifiers (e.g., `"cinematic"` in shader showcases, camera gear tutorials, travel reels, game mods, AI art) into `tags: ["cinema"]` and routes detail views to `MovieScreen`.
5. **Dropped Non-Media Entities, Weak Link Resolution & Bare Bottom Notes:**
   - `enrich.py` (`RESOURCE_TYPES`) and `entityDedup.js` (`FOUND_IN_POST_TYPES`) omit general software/knowledge/ecosystem types (`library`, `repo`, `mod`, `shader`, `plugin`, `extension`, `model`, `dataset`, `app`, `course`, `technique`, `workflow`), causing valid items mentioned in a post to be discarded or collapsed.
   - `_resolve_working_resource_url()` blindly guesses `.com/.dev/.io/.org/.app` domains without content verification, while general entity lookup lacks zero-key registry resolvers (GitHub, PyPI, npm, Modrinth, HuggingFace, arXiv, Steam) and grounded web search fallback.
   - Child notes (`NoteChecklistScreen.jsx`) lack structured specs/compatibility/link presentation and lack a 1-tap **"Save to Library"** flow.
6. **Corrupted Tag Storage, Broken Tag Search & Dead Browse Pills:**
   - `sync_engine.py` splits JSON-array YAML frontmatter (`tags: ["ai", "design"]`) on commas, corrupting `library_tags` with malformed literals (`"ai"`, `tags]`, `[]`).
   - `service.tag_counts()`, `store.list()`, and `store.search_text()` mix normalized join-table lookups with unnormalized `json_each` strings and raw FTS5 queries that fail on `#tag` searches, hyphenated/punctuation tokens, and resource-nested names.
   - `FilterSortSheet.jsx` reads `res?.counts?.total` instead of `filtered_total`; `MobileLibrary.jsx` drops multi-tag filters (`applied.tags[0]`) and performs substring `includes`; `LibrarySearchScreen.jsx` leaves `Creators`/`Sources`/`Date saved` as no-ops and sets `Tags` to `query='#'`; `api/main.py` does not expose `LibraryService`'s existing `browse_*` methods.

---

## 2. Design Goals & Non-Goals

### Goals
- **Domain-Agnostic Intelligence:** Every extraction, summarization, entity typing, link resolution, and child-note layout mechanism operates identically on structured meaning rather than topic-specific hacks. Whether a post covers software tools, coding frameworks, game mods, cooking recipes, travel itineraries, scientific papers, books, films, fitness routines, or design resources, the system preserves full depth, real links, specs, and takeaways.
- **Zero Data Loss & No Fabrication:** Raw captured captions, pinned comments, transcripts, slide OCR, and article bodies are never overwritten by frontmatter generation or truncated retries. URLs are never hallucinated via blind TLD probing (`name.com`) — every attached link carries explicit provenance (`explicit_post_url | registry | web_verified | search_fallback`).
- **Complete, Continuation-Safe Summaries:** Multi-item breakdowns, technical compatibility/requirements, ingredients/steps, and pros/cons complete untruncated; truncated JSON outputs automatically attempt continuation or clean repair before falling back across providers.
- **Rich "Found in this post" Cards + 1-Tap Save:** Every item mentioned in a post renders cleanly at the bottom of the detail screen (`VideoDetailScreen`, `PostArticleScreen`) with specs and verified links, opens into a detailed Note view, and supports 1-tap **"Save to Library"** (and parent **"Save All as Notes"**).
- **Working Normalized Tags & Faceted Search:** One canonical tag format everywhere; `#tag` and keyword searches match tags, bodies, and nested resource names accurately; multi-tag filtering and all 4 browse facets (`Tags`, `Creators`, `Sources`, `Date saved`) work online and offline.
- **Clean Existing Library Recovery:** An idempotent repair pass fixes polluted YAML titles/summaries, malformed tags, and false `cinema`/`movie` misclassifications, rebuilds FTS5, and re-enriches failed items safely.

### Non-Goals
- Re-architecting unrelated Amethyst modules (Tasks, Habits, Today widgets, Auth/Pairing transport).
- Persisting full raw third-party video files permanently (zero-video persistence rules in `apps/9PhasesOfLibrary.md` remain intact; temporary media used during extraction continues following cleanup policies unless user explicitly saved a local file).
- Hardcoding paid API keys; all default resolvers use configured keys/tiers and zero-key public registries.

---

## 3. Unified Architecture (4 Subsystems)

### 3.1 Subsystem 1: Lossless Storage & Full Multimodal Extraction

#### 3.1.1 Canonical Frontmatter & Markdown Preservation (`backend/library/markdown_utils.py`)
Create `apps/backend/backend/library/markdown_utils.py` as the single markdown parser/writer shared by `enrich.py`, `storage/migration.py`, `storage/sync_engine.py`, `service.py`, and `repair.py`:
- `split_frontmatter(text: str) -> tuple[dict[str, Any], str]`:
  - Uses `yaml.safe_load` on leading `---\n...\n---` block (with safe line-key fallback if unquoted colons/quotes exist).
  - Never treats the closing `---` of top YAML frontmatter as a section terminator.
- `strip_frontmatter(text: str) -> str`:
  - Returns clean body after leading YAML frontmatter.
  - Additionally strips accidental un-delimited YAML metadata headers left at line 0 from prior bugs (`^(category|title|consumed_on|tags|url|kind|author|site):\s+.*$` when ≥ 2 consecutive metadata lines appear at the top of a string).
- `merge_frontmatter_preserving_body(existing_md: str, frontmatter: dict[str, Any], summary_text: str | None = None, extracted_sections: dict[str, str] | None = None) -> str`:
  - Splits any existing markdown into `(old_meta, old_body)`.
  - Preserves ALL existing source sections verbatim (`## Caption`, `## Pinned Comment`, `## Transcript`, `## Visual Content`, `## Slide Analysis`, `## Content`, `## Notes`), plus any custom user headings, updating only YAML frontmatter and optional `## Summary` / `## Details` blocks cleanly without erasing raw content even when `row["summary"]` is already non-empty.
- Wire `ensure_item_markdown_file()` (`storage/migration.py`) and `body_of()` (`enrich.py`) to use `markdown_utils.py` exclusively. `body_of()` returns `(clean_body, tail_metadata)` with frontmatter stripped cleanly first.

#### 3.1.2 Multimodal Speech, Visual OCR & Web Content Pipeline
- **Google Gemini Audio/Video Support (`backend/runtime/providers/google.py`):**
  - Extend `GeminiClient._to_contents()` to serialize `{"type": "audio", "data": b64, "mime_type": ...}` and `{"type": "video", "data": b64, "mime_type": ...}` content blocks as Gemini `inlineData` (for payloads ≤ 14 MB) and Google Files API `fileData` (upload via `/upload/v1beta/files` + poll `ACTIVE` state + auto-delete after completion for larger clips up to 50 MB).
- **Audio + Dense Visual Extraction (`backend/library/reels.py`, `backend/media/reel.py`, `backend/runtime/vision.py`):**
  - **Speech-to-Text Hierarchy:**
    1. First try `backend/runtime/transcribe.py` Whisper chain (`resolve_transcription_chain()` — supports Groq, OpenAI, or configured `transcription:` provider) on `ffmpeg`-extracted mono audio (`mp3`/`ogg`).
    2. If `resolve_transcription_chain()` is empty OR all Whisper providers fail (e.g., missing key, 429, network/auth error) AND a multimodal audio/video provider (`google` Gemini or configured vision+audio model) is available, extract compressed mono audio / compact video clip via `ffmpeg` and invoke single-pass multimodal transcription + overlay OCR + item inventory extraction.
  - **Scene-Aware Frame & Slide OCR (`media/vision.py`, `reels.py`):**
    - Extract up to 16 scene-diverse keyframes (deduped by perceptual/frame-diff change alongside uniform timestamps covering intro, middle items, and outro) plus ALL carousel slides (`fetch_slides_for_item`).
    - Dedicated vision extraction prompt explicitly captures: **on-screen text overlays, tool/app/mod/book/product names, version tags, compatibility labels, URLs/domains, CLI commands, ingredient amounts, prices, and creator shoutouts**.
    - Merge extracted text deterministically as labeled sections (`## Caption`, `## Pinned Comment`, `## Transcript`, `## Visual Content`, `## Slide Analysis`) inside the item's markdown file so downstream summarization always sees complete factual evidence.
- **Explicit Re-Enrich & Force Re-Extract (`apps/backend/backend/api/main.py`):**
  - Update `POST /api/library/{item_id}/enrich` to accept `{ provider?: str, model?: str, force?: bool = True, re_extract?: bool = False }`:
    - Default `force=True` on explicit manual `/enrich` triggers (while preserving `force: bool` parameter on `LibraryService.enrich`).
    - If `re_extract=True` OR current body text is empty / frontmatter-polluted / missing transcript despite having `media_path` or `url`, re-run media/page extraction cleanly before calling the LLM.
    - Recognize `"quota"`, `"429"`, `"resource_exhausted"`, `"truncated"` in error classification when deciding HTTP fallback status.

---

### 3.2 Subsystem 2: Complete Summarization, Continuation & Domain-Adaptive Schema

#### 3.2.1 Canonical Enrichment Schema (Domain-Agnostic)
Both backend (`enrich.py`, `summarizer.py`) and mobile (`llmClient.js`, `geminiPipeline.js`) align on one unified JSON contract stored cleanly in `extra_data` / `summary_fields` / `resources` / `summary`:

```json
{
  "title": "Clean descriptive title without hashtag/emoji clutter or YAML",
  "category": "programming|ai|design|productivity|business|finance|science|learning|health|food|travel|gaming|media|product|career|general",
  "topic_type": "roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general",
  "what_it_is": "Clear 1-3 sentence synthesis of what the post/article/video is about, its purpose, and who it is for.",
  "summary": "Rich multi-paragraph readable synthesis (never a 280-char stub, never repeating title verbatim, never containing YAML).",
  "key_points": [
    "Concrete takeaway with real names, numbers, versions, steps, quantities, or criteria from source"
  ],
  "sections": [
    {
      "heading": "Compatibility & Requirements | Steps | Ingredients | Places & Tips | Pros & Cons | Breakdown",
      "kind": "bullets|steps|pairs|checklist|prose",
      "items": ["..."]
    }
  ],
  "entities": [
    {
      "type": "tool|library|repo|mod|shader|plugin|extension|model|dataset|app|workflow|book|article|paper|movie|show|game|music|podcast|video|creator|recipe|ingredient|place|product|course|event|technique|resource|other",
      "name": "Exact Named Item",
      "detail": "What it does / role in this content (2-4 informative sentences when source provides detail)",
      "specs": {
        "version": "...",
        "compatibility": "...",
        "platform": "...",
        "price": "...",
        "rating": "..."
      },
      "url": "Verified URL from post text if present, else empty until resolver fills it",
      "source_excerpt": "Short contextual evidence from caption/transcript/page"
    }
  ],
  "tags": ["clean-lowercase-tag-1", "clean-lowercase-tag-2"]
}
```

Rules enforced by both prompt and parser:
- Zero invented data: omit unknown `specs` keys cleanly rather than guessing.
- Zero template placeholders: reject any output matching `/\b(?:mod|item|step|tool|resource|example|product)\s*#?\d+\s*(?:summary|description|placeholder|tbd)\b/i` or unfinished trailing ellipsis fragments (`"..."` at JSON leaf end).
- Every named item in a list, roundup, tutorial, gear breakdown, recipe, reading list, or travel post gets an explicit entry in `entities` with its specific role/specs rather than being folded into vague generic prose.

#### 3.2.2 Output Budget, Continuation & Multi-Provider Fallback Chain
- **Token Ceilings & Parameters:**
  - Raise default/library output cap in `capability_profiles.py` to `>= 8192` tokens for all modern cloud/free providers (`google`, `kilocode`, `openai`, `anthropic`, `groq`, `openrouter`, `deepseek`, `nvidia`) while respecting provider hard context bounds.
  - Pass `max_tokens=8192` cleanly in `enrich.py` and `summarizer.py` AND `maxOutputTokens: 8192` / `max_tokens: 8192` in `apps/web/src/mobile/llmClient.js`.
  - Raise `summarizer.py` JSON-retry input window from `2000` chars to `12000` chars using structural slicing (preserving caption + transcript + visual/slide headers).
  - Remove the `280`-character chop in `_build_extractive_fallback()` so offline/extractive fallbacks return complete multi-sentence summaries and extracted item bullets instead of slicing at character 277.
- **JSON Continuation & Truncation Repair (`backend/library/enrichment/json_repair.py` + `generativeSummary.js`):**
  - Inspect finish reason (`length` / `max_tokens`) and syntactic completeness before parsing.
  - On truncated JSON output, issue **1 targeted continuation call** passing the tail (`last 600 chars`) and instructing immediate JSON continuation without repeating finished keys.
  - If still unclosed after continuation (or if continuation fails), run balanced-delimiter JSON prefix recovery extracting only complete, validated top-level fields and complete `entities[]` objects — discarding any partial trailing element rather than storing corrupted partial strings.
  - Quality Gate: if cleaned output still lacks `what_it_is`/`summary`, contains template placeholder phrases, or ends mid-word/mid-sentence, mark provider result unusable and trigger provider fallback!
- **Real Cascade Fallback Across Providers (`enrich.py`, `summarizer.py`, `llmClient.js`):**
  - Build candidate provider chain: `[explicit/configured library provider]` -> `tiers.default` -> remaining `configured_providers()` (excluding non-chat providers).
  - On HTTP `429`, `RESOURCE_EXHAUSTED`, `QuotaExceeded`, `5xx`, timeout, or Quality Gate failure, immediately log reason and continue to the next healthy provider rather than halting on the first error.
  - Only record `enrichment_note` failure if ALL configured providers fail; once any fallback succeeds, record actual `"provider:model"` in `enrichment_model` and clear any prior error `enrichment_note`.

#### 3.2.3 Mobile Rendering & Pipeline State Parity
- `apps/web/src/mobile/views/MobileLibrary.jsx` (`mapSavedPipelineItem`): preserve `extra_data`, `overview_block`, `entities`, `resources`, `key_points`, `takeaways`, `category`, `enrichment_model`, `enrichment_note`, `text_source` without stripping during load/save/sync.
- `apps/web/src/mobile/components/library/generativeSummary.js`: parse ALL structured headings (`Overview`, `Key Takeaways|Key Points|Takeaways|Highlights`, `Steps`, `Places & Tips|Places and Tips`, `Pros & Cons|Pros and Cons`, `Compatibility & Requirements`, `Featured List|Items Referenced`, `Comprehensive Analysis`, Markdown tables/pairs) cleanly into uniform section objects; mirror truncation sanitization.
- `apps/web/src/mobile/components/library/GenerativeSummaryCard.jsx`: default `defaultExpanded = true` inside detail screens (`VideoDetailScreen`, `PostArticleScreen`, child entity notes) so full takeaways and summaries appear immediately without 3-line clipping.
- `apps/web/src/mobile/components/library/PostArticleScreen.jsx`: retire legacy duplicate regex parsers and `"Summary pending"` placeholder defaults; delegate directly to `GenerativeSummaryCard`, `parseStructuredSummary`, and shared `buildFoundItemsForPost`.

---

### 3.3 Subsystem 3: Accurate Classification Guards, Universal Link Resolution & Rich Bottom Notes

#### 3.3.1 Context-Aware Category & Entity Disambiguation
Create one shared classification guard specification implemented identically in Python (`enrich.py`) and JS (`entityDedup.js`, `VideoDetailScreen.jsx`, `MobileLibrary.jsx`, `libraryPresentation.js`):
- **Negative Film Disambiguation Rules:**
  - Adjectives and production/tech terms (`cinematic`, `cinematography`, `cinematic lighting`, `cinematic shaders`, `reshade`, `color grading`, `lut`, `camera settings`, `b-roll`, `showcase`, `trailer-style`) are **never** standalone evidence of `category = "movie"` or a `Movie` entity.
  - Remove `cinema` from unguarded keyword regexes (`/movie|cinema|film.../i`) and remove `tagsStr.includes('cinema')` from `MobileLibrary.jsx` Movies filter; remove `cinema -> movie` blind alias in `entityDedup.js`.
  - A post triggers `movie` classification or synthetic `Movie` entity ONLY when:
    1. Verified TMDB/OMDb/IMDb match exists with matching entity evidence, OR
    2. Positive film-release signals exist (`feature film`, `in theaters`, `official trailer`, `box office`, `starring <Proper Name>`, `directed by <Proper Name>`, `imdb.com/title/`, `letterboxd.com/film/`, or exact standalone tag `"movie"`/`"movies"`/`"film"`/`"films"`), AND primary domain signals (`mod`, `shader`, `software`, `plugin`, `code`, `recipe`, `travel`, `tutorial`, `game`) do not contradict film classification.
- **No Unintended Screen Morphing:** `libraryPresentation.js` preserves the saved item's true presentation mode (`video`, `post`, `article`, `note`) unless an item is explicitly a single film/book/game/recipe/place/podcast backed by verified domain evidence.

#### 3.3.2 Universal, Zero-Guessing Link & Entity Resolution (`links_resolver.py`, `enrich.py`)
Pipeline executes in strict provenance priority for every item and every extracted entity:
1. **Explicit Post & Metadata URL Harvesting:**
   - Extract URLs from item URL, HTML links/meta/JSON-LD, caption, pinned comments, YouTube/social description boxes, carousel slide OCR, and body prose.
   - Unwrap redirectors and link-in-bio hubs (`bit.ly`, `t.co`, `l.instagram.com`, `youtu.be`, `linktr.ee`, `beacons.ai`, `stan.store`) via `unshorten_url()` and lightweight link-hub matching so named entities match creator-linked destination URLs directly.
2. **Pluggable Zero-Key Domain Registry Resolvers (parallel async lookup with caching):**
   - **Gaming / Addons / Mods / Shaders / Plugins:** Modrinth API v2 (`https://api.modrinth.com/v2/search?query=...`) -> canonical URL (`modrinth.com/{project_type}/{slug}`), supported loaders, game versions, client/server compatibility, summary; Steam Store Search API (`store.steampowered.com/api/storesearch`); RAWG/CheapShark (when configured/available).
   - **Software / Libraries / AI / Open Source:** GitHub Search API (`api.github.com/search/repositories`), PyPI JSON (`pypi.org/pypi/<name>/json`), npm Registry (`registry.npmjs.org/<name>`), HuggingFace Hub (`huggingface.co/api/models` & `/datasets`).
   - **Academic / Docs:** arXiv API (`export.arxiv.org/api/query`), Crossref API (`api.crossref.org/works`).
   - **Media / Culture / Real World:** Existing TMDB/OMDb (when configured), OpenLibrary & Google Books, iTunes Search API (podcasts/music/apps), Nominatim/OpenStreetMap (places), Wikimedia/Wikipedia (concepts/entities).
3. **Contextual Web Search Verification Fallback (Replacing Blind TLD Probing):**
   - **Delete** blind `https://{slug}.{com,dev,io,org,app}` TLD probing from `enrich.py:_resolve_working_resource_url`.
   - When neither explicit post URLs nor domain registries match, execute `backend.web.search_service` query combining `"<Entity Name>"` + domain context tokens (derived cleanly from `category`, `tags`, or parent topic), require HTTP `200..399` and non-soft-404 / title/snippet relevance match, and record verified link with `url_verified: true`.
   - If still unverified, store `url: null, url_verified: false` (never fabricate a fake `.com` URL) and attach optional labeled `"search_url"` strictly marked as a web search shortcut in the UI.

#### 3.3.3 Rich Bottom Per-Item Cards ("Found in this post") & 1-Tap "Save to Library" Child Notes
- **Expanded Canonical `FOUND_IN_POST_TYPES`:**
  Support all entity domains cleanly (`tool`, `library`, `repo`, `mod`, `shader`, `plugin`, `extension`, `model`, `dataset`, `app`, `workflow`, `book`, `article`, `paper`, `movie`, `show`, `game`, `music`, `podcast`, `video`, `creator`, `recipe`, `ingredient`, `place`, `product`, `course`, `event`, `technique`, `resource`, `other`) via unified `buildFoundItemsForPost()` rendered in both `VideoDetailScreen.jsx` and `PostArticleScreen.jsx`.
- **Card UI Contract (Clean Main Feed, Deep Bottom Drawer/Cards):**
  - Main feed stays compact; bottom **"Found in this post"** section renders one structured card per extracted item:
    - Type icon & category pill (`Mod`, `Library`, `Tool`, `Book`, `Recipe`, `Place`, `Product`, etc.)
    - Exact item title + 1–2 line summary
    - Up to 3 scannable spec/compatibility pills (e.g., `v1.21.4`, `Fabric · NeoForge`, `MIT`, `$19`, `30 min`) when extracted
    - Direct verified domain pill(s) (`modrinth.com`, `github.com`, `Official Site`, etc.) — opens link directly on tap without blocking opening the item note
- **Upgraded Detail Note Screen (`NoteChecklistScreen.jsx` / Specialized Entity Screens) + 1-Tap Save:**
  - Tapping a general/technical/knowledge bottom card opens the enriched `NoteChecklistScreen` displaying:
    - Full Overview / What It Does
    - Specs & Compatibility / Requirements / Attributes breakdown
    - Verified Direct Links list (with Open in Browser & Copy Link buttons)
    - Source Excerpt & clickable backlink (`From: <Parent Post Title>`)
  - **1-Tap "Save to Library" Button:**
    - Prominent action bar button in `NoteChecklistScreen` (and specialized entity screens) calls existing `POST /api/library` (or mobile queue when offline) with:
      - `kind: "note"`, `title: found.name`, `url: found.url || parentItem.url`
      - `source_ref: "entity:${parentItem.uuid || parentItem.id}:${entityKey}"` (enabling idempotent dedup so re-opening shows `"Saved ✓ — View Note"` instead of creating duplicates)
      - `summary`, complete structured `notes` Markdown, `resources: found.links`, normalized inherited `tags` + entity type tag, and provenance link to parent item
    - Parent post bottom header also includes **"Save All as Notes"** action creating non-duplicate child Library notes for every extracted item in one tap.

---

### 3.4 Subsystem 4: Normalized Tag System, Accurate Search, Multi-Facet Browsing & Data Repair

#### 3.4.1 Shared Tag Normalization (`backend/library/tag_utils.py` + Mobile Mirror)
- `parse_raw_tags(raw: Any) -> list[str]`:
  - Accepts `list`/`tuple`, JSON array strings (`'["ai", "design"]'`), Python repr lists, or comma/hashtag-delimited strings.
  - Parses JSON arrays **before** falling back to delimiter splitting; strips brackets `[` `]`, quotes `"` `'`, leading `#`, control chars, and whitespace.
  - Drops empty tokens, literal `"[]"`, `"null"`, `"none"`, `"undefined"`, pure numbers, and punctuation-only junk.
- `normalize_tags(raw: Any, *, apply_synonyms: bool = True, max_tags: int = 12) -> list[str]`:
  - Lowercases, deduplicates preserving order, enforces sensible length (`2..40` chars), applies synonym cleanup carefully (never mapping `"cinematic"` -> `"cinema"`/`"movie"`).
- Wire `sync_engine.py`, `LibraryStore.create()`, `LibraryStore.update()`, `enrich.py`, `service.py`, `capturePipeline.js`, and `TagManagerSheet.jsx` to read/write strictly through `parse_raw_tags` + `normalize_tags`. Every write keeps `library_items.tags` (JSON array) synchronized 1:1 with normalized rows in `library_tags` + `library_item_tags`.

#### 3.4.2 Tag Search, Multi-Tag Filtering & Browse Endpoints
- **Normalized Queries & FTS5 (`store.py`, `query.py`, `service.py`):**
  - `store.list()` and `query.py` resolve `tag` and `tags[]` exclusively against `library_item_tags JOIN library_tags WHERE t.name = ? COLLATE NOCASE` (no mixed raw `json_each` mismatches).
  - `LibraryService.tag_counts()` reads aggregated counts directly from normalized `library_tags JOIN library_item_tags` for active (`deleted_at IS NULL`) items, returning clean lowercase tag maps free of `#`, quotes, or `"[]"`.
  - `store.search_text(query, limit)` parses explicit `#tag` tokens cleanly:
    - Each `#foo` token filters/boosts items linked to tag `foo` in `library_item_tags JOIN library_tags` **even when `"foo"` never appears in `title`, `summary`, or `notes`**.
    - Remaining free-text terms run sanitized FTS5 `MATCH` (quoting/stripping FTS operators so tokens like `c++`, `v1.21`, `next-js`, `c#` never trigger SQLite syntax errors) combined with matches in `library_tags.name`, `library_items.resources`, and `library_extracted_links`.
- **Mounted Browse APIs & `filtered_total` (`api/main.py`, `apps/web/src/api.js`):**
  - `GET /api/library`: add `filtered_total` (total count matching active `q`, `kind`, `category`, `tags`, `list_id`, `status`, `from` before `limit`/`offset` slicing), normalize `q`/`tags` sets with `normalize_tags`, and support clean multi-tag filtering.
  - Mount the 4 browse routes already backed by `LibraryService`:
    - `GET /api/library/browse/tags?limit=40&cursor=&q=`
    - `GET /api/library/browse/creators?limit=40&cursor=&q=`
    - `GET /api/library/browse/sources?limit=40&cursor=&q=`
    - `GET /api/library/browse/dates?limit=40&cursor=&tz=`
- **Mobile Filter & Search UX (`LibrarySearchScreen.jsx`, `FilterSortSheet.jsx`, `MobileLibrary.jsx`):**
  - `LibrarySearchScreen.jsx`: wire ALL 4 facet pills (`Tags`, `Creators`, `Sources`, `Date saved`) to real browse views backed by the new API endpoints (with client-side fallback over loaded local items when offline). Clicking a tag chip executes a real `#tag` / `tag` search; clicking a creator, source domain, or date bucket filters live results.
  - `FilterSortSheet.jsx`: read `res?.filtered_total ?? res?.items?.length ?? 0`, display normalized clean tags without duplicate `#`/bracket artifacts, and allow multi-tag selection.
  - `MobileLibrary.jsx`: filter against ALL selected tags in `applied.tags` (normalized exact match instead of `applied.tags[0]` + substring `.includes()`), show removable active tag/filter pills above the library feed, and fix Movies quick-filter to use the shared non-film guard instead of `tagsStr.includes('cinema')`.

#### 3.4.3 Idempotent DB Repair & Re-Enrichment (`backend/library/repair.py` + `POST /api/library/repair`)
Provides `repair_library_database(conn, *, dry_run: bool = False) -> dict` invoked automatically via a one-time idempotent startup/migration guard and on demand via `POST /api/library/repair`:
1. Normalizes all `library_items.tags`, deletes malformed rows in `library_tags` (`["ai"`, `]`, `[]`, empty/punctuation), and re-populates `library_item_tags` cleanly.
2. Detects and strips leaked YAML frontmatter (`category: ... title: ...`) from `library_items.summary`, `library_items.title`, and linked `.md` files (restoring real titles from URL/body/notes without losing raw captions/transcripts/visual sections).
3. Removes false `"cinema"` tag & `category='movie'` misclassifications where item text has aesthetic/technical signals (`cinematic`, `shader`, `mod`, `tutorial`, `camera`, `game`) and zero verified film metadata.
4. Rebuilds `library_items_fts` cleanly (`INSERT INTO library_items_fts(library_items_fts) VALUES('rebuild')`).
5. Marks affected items (`enrichment_note` quota failures or recovered YAML-polluted summaries) in a returnable candidate list so `POST /api/library/sweep` / targeted re-enrich re-processes them through the upgraded multimodal + fallback chain cleanly.

---

## 4. Verification Strategy

1. **Automated Backend Tests (`.venv/bin/pytest`):**
   - Markdown frontmatter stripping & lossless section preservation across `ensure_item_markdown_file` + `body_of`.
   - Tag parser/normalizer + YAML sync roundtrip + `#tag` FTS search + normalized multi-tag `list()` queries + `/api/library/browse/*` + `filtered_total`.
   - Multimodal audio/video Gemini block construction + transcription fallback + `re_extract` on `/enrich`.
   - JSON continuation/repair, removal of 280-char fallback truncation & 2000-char chop, 429 cascade fallback across mock providers.
   - Contextual negative `movie` guard (`"Cinematic Minecraft Mods"`, `"Cinematic Color Grading Tutorial"`, `"Cinematic Tokyo Travel Reel"` vs actual `"Dune: Part Two — Official Trailer"`), Modrinth/GitHub/PyPI/npm + contextual web search resolution without blind `.com` guesses, and idempotent DB repair migration.
2. **Automated Mobile/Frontend Tests (`node --test apps/web/tests/mobile-*.mjs` + `npm run build`):**
   - `parseStructuredSummary` all heading variants, `entityDedup` expanded types + negative cinema guards, `mapSavedPipelineItem` lossless fields, 1-tap `Save to Library` child note creation & dedup, `LibrarySearchScreen` browse facets & `#tag` search, `MobileLibrary` multi-tag filter & active chips.
3. **End-to-End Live Verification (PC Server + ADB Android Phone `10BD6N042K000F3`):**
   - Run idempotent repair on live `~/.amethyst/amethyst.db` and re-enrich affected real items across distinct domains (`832322` Threads AI design post, `832324` Instagram dev tool reel, `832349` gaming additions reel, `832351` shader/mod showcase reel, plus non-tech web/recipe/travel test items) verifying non-truncated summaries, working direct links, zero YAML leakage, clean tags, and zero false `MovieScreen` routing.
   - Build & deploy updated APK (`npm run build && npx cap sync android`, `./gradlew assembleDebug`, `adb install -r`) on connected phone `10BD6N042K000F3` and verify visually via UI inspection/screenshots: `#tag` search, working `Tags`/`Creators`/`Sources`/`Date saved` pills, full summary display, `"Found in this post"` bottom cards, rich child Note view with links & specs, and 1-tap **"Save to Library"**.
