Library backend: build phases and prompts
16 Nov 2026 · @ghhgf
This turns the Library backend plan and the Library retrieval spec into ten phases in build order, each with a prompt you can paste. Phases 0 to 4 run one at a time. Phases 5 and 6 can run in parallel. Nothing starts until you reply "approved" to the agent's plan for that phase.
Order at a glance
Phase
Name
Runs
Depends on
0
Prepare
Alone
None
1
Correctness fixes
Alone
0
2
Schema and migrations
Alone
1
3
Query layer and smart collections
Alone
2
4
Provider layer
Alone
2
5
Movies, games and books
Up to 3 agents in parallel
4
6
Podcasts, places, recipes, products and apps
Up to 3 agents in parallel
4
7
Video, summaries and routing
Alone
5 and 6
8
Saving, share confirmation and live events
Alone
3 and 7
9
Safety and upkeep
Alone
8
Phase 3 and Phase 4 are independent of each other, so they can overlap if you use two branches and one agent owns the shared files.
Rules to paste at the top of every phase prompt
• Work on a new branch in its own worktree, with its own copy of the development database. Never touch my real database.
• Before writing code, reply with a short plan: the files you will change, the schema changes, the endpoints, and the tests. Then wait for me to reply "approved".
• Migrations must be reversible and must run on a copy of my real database first.
• Do not change the UI except where the phase says the client must read a new response shape.
• Every user link still passes check_url_async. Every failed fetch still creates a row with its capture_note. Capture still downloads no full videos.
• Everything uses free sources. A missing free key shows an empty state and never an error.
• When finished, run the existing tests plus the phase's acceptance tests, and report: files changed, schema changes, test results, and anything not done.
• Report every field that came back empty for the real items you tried.
Phase 0: Prepare
Goal: a safe place to work and a baseline to compare against.
• Create the branch and worktree layout, a dev database copy, and a script that refreshes the copy.
• Run the full test suite and record the result (104 backend, 77 frontend at the last audit).
• Replace the ad-hoc ALTER TABLE startup code with a versioned migration runner that records applied migrations in a table. Existing columns become migration 1.
• Add a settings group for provider keys and per-provider privacy switches.
• Add a feature flag per new capability, so a half-built phase never reaches the app.
Done when: the tests match the baseline, a migration can be applied and reversed on the dev copy, and the flags exist.
Prompt: "Read the Library backend plan and the Library retrieval spec. Do Phase 0 only: versioned migrations, provider key settings with privacy switches, feature flags, a dev database copy script, and a recorded test baseline. Follow the rules above."
Phase 1: Correctness fixes
Goal: fix what is already wrong, with no schema change.
1.  GET /api/library/resume accepts limit (default 6, maximum 12) and returns {items}; the client reads it correctly.
2.  Collection membership queries and every count ignore items with deleted_at set, including category counts.
3.  Remove the duplicate tags field in LibraryPatch.
4.  Replace the per-item collections lookup with one batched query.
5.  Remove base64 thumbnails from the list response; return thumbnail_url only.
6.  Bulk endpoints cap at 100 ids and return {succeeded, failed}.
7.  Accept a tz parameter and return a day_key per item, computed in the user's timezone.
Done when: a deleted item disappears from every collection and count; listing 500 items runs a constant number of queries; a user in India saving at 00:30 sees the item under Today.
Prompt: "Do Phase 1 of the Library build phases: the seven correctness fixes. Add a test for each one. No schema changes."
Phase 2: Schema and migrations
Goal: the data the new screens need.
1.  Add last_opened_at, opened_count, position_value, position_unit, position_total to library_items, with POST /api/library/{id}/open and PUT /api/library/{id}/position. The Last opened sort uses the real column.
2.  Add saved_at (UTC) and backfill it from consumed_on and created_at.
3.  Add library_tags and an item-tag join table, backfilled from the JSON column. Tag rename, merge and delete become single statements. Keep the JSON column in sync until the client moves.
4.  Add creators and sources tables linked from items, backfilled from author and site, with GET /api/library/creators and GET /api/library/sources.
5.  Add an FTS5 table over title, summary, notes, tags, author and site, kept in sync by triggers, and use it for search.
6.  Add the missing indexes (title sort, last_opened_at, progress, kind with saved_at).
7.  Add a summary_fields JSON column with a per-field status and source, and a provider_cache table (provider, key, response, fetched_at, expires_at).
Done when: each migration applies and reverses on a copy of my real database with no data loss; renaming a tag across 5,000 items is one statement; search returns title, tag and note matches from the FTS table.
Prompt: "Do Phase 2: the schema changes listed, as reversible migrations, with backfills and tests. Run every migration on a copy of my real database and show the row counts before and after."
Phase 3: Query layer and smart collections
Goal: the list, filters and collections come from one place.
• Replace limit=500 with cursor pagination on (saved_at, id), 40 per page, with counts returned separately.
• Filters accept canonical states (wishlist, in_progress, done) and resolve them per type; add saved_within for 7 and 30 days.
• Add rule (JSON) and is_system to library_lists, and seed Favorites, Wishlist and watchlist, and Not opened yet as system collections that cannot be deleted.
• Smart collections run through the same query builder as the list, so counts and detail always agree.
• Rename the overloaded API field: lifecycle becomes save_state, the user's state stays progress.
• Browse endpoints for tags, creators, sources and date saved return counts and a first page of items.
Done when: each built-in smart collection returns the same count as the equivalent filter; paging through 1,000 items has no duplicates or gaps.
Prompt: "Do Phase 3: cursor pagination, canonical state filters, server-side smart collections, browse endpoints, and the save_state rename. Keep the old response shape available behind a flag until the client is updated."
Phase 4: Provider layer
Goal: one small, testable place for every outside source, with no model involved.
• A common interface: fetch(identifier) -> fields, each with value, source, fetched_at, status.
• A shared HTTP client: User-Agent on every request, timeouts, retries with backoff, and a per-provider rate limiter that respects the limits in the spec.
• A cache in provider_cache with a lifetime per provider (availability and prices 24 hours, ratings 7 days).
• A health record per provider (last success, last error), shown in the logs and Settings.
• Lookup endpoints: GET /api/library/lookup/{type}?id=... and GET /api/library/lookup/search?type=...&q=..., which return 5 results with image, title and year.
• A link router that follows the "What the agent does with each link or typed title" table in the spec.
Done when: a provider failing or rate-limiting returns an empty state and never an error; a second identical lookup is served from the cache; the router sends each link pattern in the spec to the right provider.
Prompt: "Do Phase 4: the provider interface, shared HTTP client with rate limits and cache, the lookup endpoints, and the link router. Include one fake provider for tests. Do not write real providers yet."
Phase 5: Movies, games and books (parallel)
One agent per type, each on its own branch, each adding only new files plus a route registration that the shared-file owner merges.
Agent
Build
Done when
Movies and TV
TMDB (details, credits, videos, recommendations, watch providers for the device region) and OMDb scores, with the reason for each similar title
An IMDb link and a typed title both fill the Movie page: trailer, ratings, where to watch in India, cast, 4 similar titles
Games
IGDB or RAWG, Steam appdetails and store search, CheapShark prices
A Steam link and a typed title fill cover, platforms, price in INR, score and similar games
Books
Open Library and Google Books
An ISBN link and a typed title fill cover, pages, description, borrow or buy link and similar books
Prompt for each: "Do the [Movies and TV / Games / Books] part of Phase 5. Build the providers on the Phase 4 interface, map them to the page fields in the spec, and show three real items with each stored field and its source. Add only new files, plus the route registration for me to merge."
Phase 6: Podcasts, places, recipes, products and apps (parallel)
Agent
Build
Done when
Podcasts and music
RSS, iTunes, Podcast Index, Odesli, MusicBrainz, Cover Art Archive
A Spotify or Apple episode link fills show, episode, length, show notes, chapters and listen links
Places
Nominatim or Photon, Overpass, Wikimedia Commons, a map query by bounding box, a geocoding switch in Settings
A Maps link and a typed place get a pin, address and hours, or a request to confirm the location
Recipes, products and apps
Recipe JSON-LD, Open Food Facts, TheMealDB, Product JSON-LD with saved price checks, iTunes Lookup, GitHub API
A recipe page fills ingredients with amounts and timed steps; a product page fills price and where to buy; a GitHub link fills a tool card
Prompt for each: same as Phase 5, with the type name changed.
Phase 7: Video, summaries and routing
Goal: the most-used page gets its full data, and summaries stop inventing things.
• Video and reel enrichment: caption, hashtags, on-screen text from a few frames, transcript, tagged location and pinned comment.
• The Overview content block (Takeaways, Ingredients and Steps, Places and tips, Pros and cons, Steps) chosen from what the video is about.
• The Links tab: every URL with title, favicon and kind, plus a row for every named movie, show, book, game, place, app or website, resolved through the Phase 5 and 6 providers, with a Search link when nothing matches.
• Summaries with the configured model, limited to three jobs (classify when unsure, extract names and structure from retrieved text, write the summary and takeaways): a fixed JSON schema, temperature 0, capped input, chunked transcripts, at most two model calls per save, results cached.
• A grounding check: any name the model returns must appear in the source text or it is dropped.
• Per-type required fields and the card description line, built from the fields, 2 lines at most.
• Article improvements: Wayback fallback for dead or paywalled pages, lists of items to Links rows, numbered takeaways for lists with no links.
Done when: a recipe reel shows Ingredients and Steps with amounts marked as pulled from the video; a film review reel lists each film in Links with a TMDB link; every name in a summary can be traced to the source; a model call failing never fails the save.
Prompt: "Do Phase 7. Run the acceptance checks for video, article and the hallucination test on three real items per case and show the stored fields with their sources."
Phase 8: Saving, share confirmation and live events
Goal: the share flow and Create sheet behave like the new screens.
• Detection endpoint returns type, confidence, title, collection suggestion, already-saved flag and the existing item.
• GET /api/mobile/captures/{job_id} returns {outcome: saved | duplicate | failed, item_id, reason} for the three share confirmation screens.
• GET /api/library/events (server-sent events) for save-state changes, with polling as the fallback.
• Retry for failed saves, with a clear reason code per failure (login required, blocked, network, unsupported).
• Clipboard and share-sheet saves create the item first and enrich after, so the card appears in about a second.
Done when: a new link, a duplicate and a blocked link each return the right outcome; the app sees a state change without polling.
Prompt: "Do Phase 8: the detection response, the capture outcome endpoint, server-sent events with polling fallback, and failure reason codes."
Phase 9: Safety and upkeep
• PATCH accepts an If-Match version for notes and checklists, so two devices cannot silently overwrite each other.
• Rate limits on capture, lookup and enrich endpoints.
• A purge job removes soft-deleted items and their files after 30 days; hard delete also removes the markdown and media files.
• Privacy switches per provider in Settings, listing what each one receives.
• Provider health and cache hit rate in the logs.
• Update the project's agent-context documentation for the Library.
Done when: two devices editing one note get a conflict response; purge removes files; turning a provider off stops every call to it.
Prompt: "Do Phase 9. Then write a short Library backend overview for the agent-context docs."
What I need from you before Phase 4
Item
Why
A free TMDB key, a free OMDb key
Movie page
A Twitch developer account for IGDB, or a free RAWG key
Game page
A free Podcast Index key
Podcast page
Your decision on geocoding
Places need the opt-in switch on or off by default
The free-tier limits of your configured Gemini model
Sets the call budget per save