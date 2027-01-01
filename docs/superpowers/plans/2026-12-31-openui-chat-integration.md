# OpenUI Generative UI in Amethyst Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrate OpenUI (`@openuidev/react-lang` + `@openuidev/react-ui` `openuiChatLibrary`) into Amethyst `/chat` so the agent streams native interactive UI inline with Markdown prose at zero extra latency on normal turns and lower latency on UI turns.

**Architecture:** Build a static `inlineMode: true` OpenUI system prompt file from `openuiChatLibrary` at build time so the Python backend injects it synchronously (`0 ms` Node-free lookup) only on sub-millisecond-routed UI turns (`intent_router.py`), retiring the slow remote `jev.py` and LLM `widgets.py` pre-flight calls. On the frontend, `Markdown.jsx` intercepts OpenUI fences during live `assistant_delta` streaming and mounts `@openuidev/react-ui` `<Renderer />` inside a cascade-layered (`@layer openui`), `ThemeProvider`-scoped container whose `mode` (`light` | `dark`) mirrors `data-theme-mode` with zero modifications to OpenUI's component design.

**Tech Stack:** FastAPI / Python 3.11+, React 19, Vite, `@openuidev/react-lang`, `@openuidev/react-ui`, `@openuidev/react-headless`, `@openuidev/lang-core`, `zod`, `pytest`, Node assert tests (`tests/markdown.mjs`, `tests/openui.mjs`), `oxlint`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-31-openui-chat-design.md`

## Global Constraints

- **Zero latency overhead on normal turns:** Prose, code, research, and connector turns add `0` OpenUI prompt tokens (`presentation_steer = None`) and `0` pre-flight LLM/API calls.
- **Zero pre-flight UI classifier LLM/API calls:** Remove `classify_presentation()` (`jev.py`) and LLM `classify_and_extract()` (`widgets.py`) from the `director.py` turn hot path (preserve zero-LLM `@images` search fast-path).
- **Keep OpenUI's component design untouched:** Use `@openuidev/react-ui` `openuiChatLibrary` + `@openuidev/react-ui/layered/styles/index.css` (`@layer openui`) + `<ThemeProvider mode={themeMode} cssSelector=".amethyst-openui-scope">` with no `lightTheme`/`darkTheme` visual token overrides.
- **Keep Amethyst's chat layout & Markdown intact:** Preserve `Chat.jsx`, `TurnTrace`, `ApprovalCard`, inline citations, code blocks, `ResponseArtifactBox.jsx`, and backward-compatible `amethyst:widget` / `sandboxed_ui` history rendering (`WidgetRenderer.jsx`).
- **Keep `generate_sandboxed_ui` only for 3D/WebGL/physics Canvas `simulation` turns.**
- **No SQLite migration & no new SSE event types:** Stream OpenUI Lang inside existing `assistant_delta` frames and persist verbatim in `messages`.
- **Verification discipline:** Run only targeted tests for touched modules (`pytest` on touched test files, `npm run test:markdown --prefix apps/web`, OpenUI frontend test, `oxlint`, `vite build`, and live Playwright browser verification).

## Review Focus

1. **Unsafe URL in `@OpenUrl` (`javascript:` / `data:` URI):** `OpenUiBlock` must validate URLs against `SAFE_PROTOCOL` (`https:`, `http:`, `mailto:`) before opening and ignore unsafe schemes (pinned in Task 4).
2. **`@ToAssistant` click while a turn is already streaming (`turnState !== 'idle'`):** `Chat.jsx` action handler must block/notify with a toast instead of issuing a conflicting `POST /turn` (`409`) (pinned in Task 5).
3. **Mid-fence stream truncation (`open: true` then `streaming=false`):** `Markdown.jsx` + `OpenUiBlock` must render valid partial OpenUI nodes when streaming ends without a closing fence, and fall back to `AgentCodeBlock` via `ErrorBoundary` on unrecoverable errors (pinned in Tasks 4 and 6).
4. **Tight provider context / TPM budget with `presentation_steer`:** `budget_history()` and `enforce_token_budget()` must include `state.presentation_steer` tokens so small-window / 8k-TPM endpoints trim history/tools rather than returning HTTP 400/413 (pinned in Task 2).
5. **Unfenced fallback false positives on Python/JS code:** `isStandaloneOpenUiProgram()` must only match strict line-1 `root = <UpperCamelCase>(` programs and never hijack ordinary `root = 1` or JS assignments (pinned in Task 4).

---

## File Structure

| File | Responsibility | Action |
|---|---|---|
| `apps/web/package.json` | Add `@openuidev/react-lang`, `@openuidev/react-ui`, `@openuidev/react-headless`, `@openuidev/lang-core`, `zod`, and `generate:openui-prompt` script | Modify |
| `apps/web/scripts/generate-openui-prompt.mjs` | Build-time generator exporting `openuiChatLibrary` `inlineMode: true` prompt text + fence metadata | Create |
| `apps/backend/backend/agent/openui_prompt.txt` | Checked-in static `inlineMode` prompt spec read by Python at `0 ms` runtime cost | Create |
| `apps/backend/backend/agent/prompt.py` | `load_openui_prompt()`, `build_openui_steer()`, and `extra_system_tokens` accounting in `budget_history()` / `enforce_token_budget()` | Modify |
| `apps/backend/backend/agent/intent_router.py` | Sub-ms UI intent routing (`lane="widget"`, `need_remote_jev=False`, `need_widget_extract=False`), OpenUI steer vs `simulation` `generate_sandboxed_ui` | Modify |
| `apps/backend/backend/agent/jev.py` | Expand `_HEURISTIC_PATTERNS` / `WIDGET_SIGNALS` for sub-ms UI detection (tables, dashboards, forms, scorecards, cards, UI keywords) | Modify |
| `apps/backend/backend/agent/tool_selector.py` | Withhold `generate_sandboxed_ui` on `lane="widget"` unless explicit 3D/Canvas/simulation terms match | Modify |
| `apps/backend/backend/agent/director.py` | Remove `_run_jev()` / LLM `_run_widget_extract()` calls, preserve `@images` fast-path, update OpenUI follow-up detection, pass `presentation_steer` tokens to `enforce_token_budget()` | Modify |
| `apps/web/src/components/markdown/parse.js` | Pure helpers `isOpenUiFenceLang(lang)` and `isStandaloneOpenUiProgram(text)` | Modify |
| `apps/web/src/components/openui/openuiHelpers.js` | React-free pure helpers (`isSafeOpenUiUrl`, `formatOpenUiActionPrompt`, `dispatchOpenUiAction`, `stripOpenUiBlocksForPlainText`) | Create |
| `apps/web/src/components/openui/OpenUiActionContext.js` | React context delivering `{ onAction, disabled }` from `Chat.jsx` to `OpenUiBlock.jsx` | Create |
| `apps/web/src/components/openui/OpenUiBlock.jsx` | Scoped `<ThemeProvider>` + `<Renderer library={openuiChatLibrary} />` + `ErrorBoundary` + `@OpenUrl` / `@ToAssistant` handling + DevTools suppression | Create |
| `apps/web/src/components/markdown/Markdown.jsx` | Thread `streaming` to `CodeBlock`, render `<OpenUiBlock>` for OpenUI fences and strict standalone OpenUI fallback | Modify |
| `apps/web/src/components/ResponseArtifactBox.jsx` | Strip OpenUI blocks from read-aloud (`handleReadAloud`), plain-text export (`txt`), and `extractFollowUps` | Modify |
| `apps/web/src/views/Chat.jsx` | Provide `OpenUiActionContext` wired to `send(...)` with `turnState !== 'idle'` guard + toast | Modify |
| `tests/test_openui_prompt_and_budget.py` | Unit tests for prompt loader, steer text, and `presentation_steer` token budgeting | Create |
| `tests/test_intent_router.py` | Update & expand tests for zero pre-flight LLM/Jev routing, OpenUI steer, and `tool_selector` filtering | Modify |
| `tests/test_director_openui.py` | Unit tests verifying `director.py` skips `classify_presentation` / LLM `classify_and_extract`, preserves `@images`, and keeps OpenUI follow-ups | Create |
| `apps/web/tests/markdown.mjs` | Add tests for open/closed OpenUI fences and `isStandaloneOpenUiProgram` non-interference | Modify |
| `apps/web/tests/openui.mjs` | Component/runtime test verifying `OpenUiBlock` rendering, theme sync, ErrorBoundary fallback, and URL/action safety | Create |
| `docs/agent-context/sections/chat.md`, `AGENT-SYSTEM.md`, `components/shared.md` | Document OpenUI chat flow and components | Modify |

---

### Task 1: Install OpenUI Dependencies & Generate Static `inlineMode` Prompt Artifact

**Files:**
- Modify: `apps/web/package.json`
- Create: `apps/web/scripts/generate-openui-prompt.mjs`
- Create: `apps/backend/backend/agent/openui_prompt.txt`

**Interfaces:**
- Produces: Installed `@openuidev/react-lang`, `@openuidev/react-ui`, `@openuidev/react-headless`, `@openuidev/lang-core`, `zod` in `apps/web/package.json`; script `apps/web/scripts/generate-openui-prompt.mjs`; static artifact `apps/backend/backend/agent/openui_prompt.txt` containing the verified `openuiChatLibrary` `inlineMode: true` prompt; exact verified fence identifier recorded in `apps/web/scripts/generate-openui-prompt.mjs` stdout and `openui_prompt.txt`.

- [ ] **Step 1: Install OpenUI packages and `zod` in `apps/web`**

Run:
```bash
npm install --prefix apps/web @openuidev/react-lang @openuidev/react-ui @openuidev/react-headless zod && npm install -D --prefix apps/web @openuidev/lang-core
```
Expected: `apps/web/package.json` updated cleanly with React 19 compatible versions and `npm ls --prefix apps/web @openuidev/react-lang @openuidev/react-ui zod` resolves without peer-dependency errors.

- [ ] **Step 2: Inspect the installed `openuiChatLibrary` and `inlineMode` prompt generator API**

Inspect `node_modules/@openuidev/react-ui` and `node_modules/@openuidev/lang-core` exports (including `layered/styles/index.css`, `genui-lib`, `inlineMode` prompt text, exact fence tag such as ```` ```openui ```` or ```` ```openui-lang ````, and any dev-only DevTools auto-mount flag in `@openuidev/react-lang`).

- [ ] **Step 3: Write `apps/web/scripts/generate-openui-prompt.mjs` and add npm script**

Create `apps/web/scripts/generate-openui-prompt.mjs` to:
- Load `openuiChatLibrary` and `openuiChatPromptOptions` from `@openuidev/react-ui/genui-lib` (and/or `generateSystemPrompt` from `@openuidev/lang-core`).
- Generate the system prompt with `inlineMode: true` enabled.
- Assert the generated prompt is non-empty (`length > 500`) and includes the OpenUI fence instruction.
- Write deterministically to `../../apps/backend/backend/agent/openui_prompt.txt` (resolved relative to script path).
Add `"generate:openui-prompt": "node scripts/generate-openui-prompt.mjs"` to `apps/web/package.json`.

- [ ] **Step 4: Run the generator and verify `openui_prompt.txt`**

Run:
```bash
npm run generate:openui-prompt --prefix apps/web && head -n 40 apps/backend/backend/agent/openui_prompt.txt && wc -c apps/backend/backend/agent/openui_prompt.txt
```
Expected: `apps/backend/backend/agent/openui_prompt.txt` exists, is non-empty, contains component signatures from `openuiChatLibrary`, and states the exact `inlineMode` fence format.

- [ ] **Step 5: Commit**

```bash
git add package-lock.json apps/web/package.json apps/web/scripts/generate-openui-prompt.mjs apps/backend/backend/agent/openui_prompt.txt
git commit -m "chore(chat): add OpenUI packages and prompt artifact generator"
```

---

### Task 2: Backend OpenUI Prompt Loader & Token Budget Accounting

**Files:**
- Modify: `apps/backend/backend/agent/prompt.py`
- Create: `tests/test_openui_prompt_and_budget.py`

**Interfaces:**
- Consumes: `apps/backend/backend/agent/openui_prompt.txt` (from Task 1).
- Produces:
  - `load_openui_prompt() -> str` in `apps/backend/backend/agent/prompt.py`
  - `build_openui_steer(presentation: str | None = None) -> str` in `apps/backend/backend/agent/prompt.py`
  - `budget_history(..., extra_system_tokens: int = 0) -> list[dict]` and `enforce_token_budget(..., extra_system_tokens: int = 0) -> tuple[list[dict[str, Any]], list[Any] | None, list[str]]` in `apps/backend/backend/agent/prompt.py`

- [ ] **Step 1: Write the failing test in `tests/test_openui_prompt_and_budget.py`**

```python
from __future__ import annotations

from backend.agent.prompt import (
    budget_history,
    build_openui_steer,
    enforce_token_budget,
    estimate_tokens,
    load_openui_prompt,
)
from backend.runtime.types import ToolSchema


def test_load_openui_prompt_returns_cached_spec():
    text = load_openui_prompt()
    assert len(text) > 500
    assert "Card" in text
    assert load_openui_prompt() is text


def test_build_openui_steer_includes_amethyst_grounding_rules():
    steer = build_openui_steer("chart")
    assert load_openui_prompt() in steer
    assert "fetch" in steer.lower() or "tool" in steer.lower()
    assert "prose" in steer.lower() or "markdown" in steer.lower()


def test_enforce_token_budget_accounts_for_extra_system_tokens():
    # Review Focus #4: tight TPM/context window when presentation_steer carries OpenUI prompt
    steer = build_openui_steer("chart")
    steer_tokens = estimate_tokens(steer)
    msgs = [
        {"role": "system", "content": "You are AMETHYST."},
        {"role": "user", "content": "old turn " * 120},
        {"role": "assistant", "content": "old reply " * 120},
        {"role": "user", "content": "chart Q1-Q4 revenue"},
    ]
    tools = [ToolSchema(name="search_web", description="Search web", parameters={})]
    budgeted, _, _ = enforce_token_budget(
        msgs,
        tool_schemas=tools,
        context_window=8000,
        tokens_per_minute=3000,
        extra_system_tokens=steer_tokens,
    )
    assert budgeted[-1]["content"] == "chart Q1-Q4 revenue"
    assert len(budgeted) < len(msgs)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_openui_prompt_and_budget.py -v`
Expected: FAIL with `ImportError: cannot import name 'load_openui_prompt'`.

- [ ] **Step 3: Implement `load_openui_prompt`, `build_openui_steer`, and `extra_system_tokens` in `apps/backend/backend/agent/prompt.py`**

- Add `@lru_cache(maxsize=1)` `load_openui_prompt() -> str` reading `Path(__file__).with_name("openui_prompt.txt")` (returning `""` gracefully if missing while logging a warning).
- Add `build_openui_steer(presentation: str | None = None) -> str` combining a concise Amethyst steer header (prose outside OpenUI fence, OpenUI Lang inside the verified fence, tool-first data grounding so live values are fetched before rendering, no duplicate prose tables) with `load_openui_prompt()`.
- Add `extra_system_tokens: int = 0` keyword parameter to `budget_history()` (subtracted from `available`) and `enforce_token_budget()` (subtracted from `target_ceiling` before computing `cost` / `tool_allowance`).

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_openui_prompt_and_budget.py -v`
Expected: PASS (3 passed).

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/agent/prompt.py tests/test_openui_prompt_and_budget.py
git commit -m "feat(agent): load OpenUI prompt and include steer tokens in budgeting"
```

---

### Task 3: Sub-Millisecond Intent Router, Tool Selection & Pre-Flight Classifier Removal

**Files:**
- Modify: `apps/backend/backend/agent/jev.py`
- Modify: `apps/backend/backend/agent/intent_router.py`
- Modify: `apps/backend/backend/agent/tool_selector.py`
- Modify: `apps/backend/backend/agent/director.py`
- Modify: `tests/test_intent_router.py`
- Create: `tests/test_director_openui.py`

**Interfaces:**
- Consumes: `build_openui_steer(presentation: str | None = None) -> str` from `backend.agent.prompt` (Task 2).
- Produces:
  - `route_intent_fast(...) -> tuple[IntentRoute, Literal[False], Literal[False]]` in `backend.agent.intent_router` (`simulation` steers `generate_sandboxed_ui`; all other UI intents steer `build_openui_steer(...)` with `step_budget=min(max_iterations, 12)`).
  - `select_tools(..., lane: str | None = None, presentation: str | None = None)` in `backend.agent.tool_selector` (only includes `generate_sandboxed_ui` on `lane="widget"` when `presentation == "simulation"` or explicit 3D/Canvas/sandbox terms appear).
  - `Director` turn loop in `backend.agent.director`: zero calls to `classify_presentation()` or LLM `classify_and_extract()`; deterministic `@images` lookup preserved; follow-ups on OpenUI fence messages keep `lane="widget"` + OpenUI steer; `enforce_token_budget` receives `extra_system_tokens=estimate_tokens(state.presentation_steer or "")`.

- [ ] **Step 1: Write/update failing tests in `tests/test_intent_router.py` and `tests/test_director_openui.py`**

Update `tests/test_intent_router.py`:
- `test_lane_classification_widget_local_heuristic`: assert `need_jev is False` and `need_extract is False` across `chart`, `calculator`, `recipe`, `table`, `comparison`, `quiz`, `itinerary`, `diagram`, `simulation`; assert `presentation != "simulation"` carries OpenUI steer (`"Card" in route.presentation_steer`) while `"simulation"` carries `generate_sandboxed_ui` steer.
- `test_lane_classification_widget_tentative_signals`: assert `"visualize our quarterly distribution"` returns `lane="widget"`, `need_jev is False`, `need_extract is False`, and OpenUI steer (0 ms local routing, zero remote Jev/LLM extraction).
- `test_tool_selector_lane_filtering`: assert `lane="widget"` with `presentation="chart"` does *not* inject `generate_sandboxed_ui` (saving schema tokens), while `presentation="simulation"` *does* keep `generate_sandboxed_ui` (preserving `select_tools(..., lane="widget")` backward compatibility when `presentation="simulation"` or explicit 3D/simulator keywords appear).

Create `tests/test_director_openui.py`:
- Monkeypatch `backend.agent.jev.classify_presentation` and `backend.agent.widgets.classify_and_extract` (and check `@images` deterministic path separately) to assert running a turn for `"Plot a bar chart of Q1-Q4 revenue"` NEVER calls `classify_presentation` or `classify_and_extract`, passes `state.presentation_steer` containing OpenUI prompt into `enforce_token_budget` / model call, and preserves OpenUI steer on a short follow-up after an assistant message containing the OpenUI fence.

- [ ] **Step 2: Run tests to verify they fail**

Run: `.venv/bin/pytest tests/test_intent_router.py tests/test_director_openui.py -v`
Expected: FAIL on old `need_jev` / `need_extract` assertions and missing `presentation` parameter / OpenUI steer.

- [ ] **Step 3: Update `jev.py`, `intent_router.py`, `tool_selector.py`, and `director.py`**

- In `apps/backend/backend/agent/jev.py`: expand `_HEURISTIC_PATTERNS` / `WIDGET_SIGNALS` cleanly (e.g., `"dashboard"`, `"scorecard"`, `"form"`, `"card"`, `"timeline"`, `"checklist"`, `"interactive"`, `"ui"`, `"visualize"`, `"visualise"`, `"breakdown"`) without interfering with code or reminder/calendar phrases.
- In `apps/backend/backend/agent/intent_router.py`:
  - Update `route_intent_fast()` so `need_remote_jev` and `need_widget_extract` are always `False`.
  - For `local_pres == "simulation"`: keep `VISUALIZATION_STEER_INSTRUCTIONS["simulation"]` (`generate_sandboxed_ui`).
  - For all other matched UI presentations or `has_widget_signals(clean_text)`: route to `lane="widget"`, `presentation=local_pres` (or `"openui"` if matched via `has_widget_signals`), `presentation_steer=build_openui_steer(local_pres)`, `step_budget=min(max_iterations, 12)`, `tool_filter="widget"`.
  - Keep `resolve_intent_route()` clean (returning `initial_route` directly when no pre-flight overrides exist, preserving backward-compatible signature for any unit tests passing `jev_decision`).
- In `apps/backend/backend/agent/tool_selector.py`:
  - Add optional `presentation: str | None = None` to `select_tools()`. Only add `generate_sandboxed_ui` for `lane == "widget"` when `presentation == "simulation"` or 3D/WebGL/Canvas/simulation terms appear in `haystack`. Keep `CORE` (`search_web`, `fetch_url`, etc.) available.
- In `apps/backend/backend/agent/director.py`:
  - Replace `_run_jev()` / `_run_widget_extract()` LLM calls with zero-LLM handling: only handle explicit `@images` / `@image` / `/images` / `/image` fast search via `_detect_image_intent` + `search_images` (extracted into a small deterministic helper in `widgets.py`, no LLM call), and record `0.0` ms / `skipped=True` for `classify_presentation` and `classify_and_extract` trace steps.
  - Update short follow-up preservation (lines ~1336-1346) so if the last assistant message contains an OpenUI fence (` ```openui` / ` ```openui-lang`) or `"sandboxed_ui"` / `"generate_sandboxed_ui"`, short non-code follow-ups keep `lane="widget"` and inject the corresponding steer (`build_openui_steer()` for OpenUI, `"calculator"`/`"simulation"` steer for `sandboxed_ui`).
  - Pass `presentation=intent_route.presentation` to `select_tools()` and `extra_system_tokens=estimate_tokens(state.presentation_steer or "")` to `enforce_token_budget()`.

- [ ] **Step 4: Run backend tests to verify pass**

Run: `.venv/bin/pytest tests/test_intent_router.py tests/test_director_openui.py tests/test_openui_prompt_and_budget.py tests/test_jev.py tests/test_widgets.py -v`
Expected: PASS across all tests in these 5 files.

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/agent/jev.py apps/backend/backend/agent/intent_router.py apps/backend/backend/agent/tool_selector.py apps/backend/backend/agent/director.py apps/backend/backend/agent/widgets.py tests/test_intent_router.py tests/test_director_openui.py
git commit -m "feat(agent): route chat UI intents to OpenUI with zero pre-flight LLM latency"
```

---

### Task 4: Frontend Markdown Fence Detection & Scoped `OpenUiBlock` Renderer

**Files:**
- Modify: `apps/web/src/components/markdown/parse.js`
- Create: `apps/web/src/components/openui/openuiHelpers.js`
- Create: `apps/web/src/components/openui/OpenUiActionContext.js`
- Create: `apps/web/src/components/openui/OpenUiBlock.jsx`
- Modify: `apps/web/src/components/markdown/Markdown.jsx`
- Modify: `apps/web/tests/markdown.mjs`
- Create: `apps/web/tests/openui.mjs`

**Interfaces:**
- Consumes: Verified fence tag(s) from Task 1 (`openui`, `openui-lang`, or exact tag emitted by `openui_prompt.txt`), `SAFE_PROTOCOL` from `apps/web/src/components/markdown/parse.js`, and `@openuidev/react-lang` / `@openuidev/react-ui` packages.
- Produces:
  - `isOpenUiFenceLang(lang: string) -> boolean` and `isStandaloneOpenUiProgram(text: string) -> boolean` in `apps/web/src/components/markdown/parse.js`
  - `isSafeOpenUiUrl(url: string) -> boolean` in `apps/web/src/components/openui/openuiHelpers.js` (React-free so `node` tests import it directly)
  - `OpenUiActionContext` (`createContext({ onAction: null, disabled: false })`) in `apps/web/src/components/openui/OpenUiActionContext.js`
  - `OpenUiBlock({ code, isStreaming })` in `apps/web/src/components/openui/OpenUiBlock.jsx`
  - `Markdown({ text, sources = [], streaming = false })` passing `streaming` to `CodeBlock` and rendering `<OpenUiBlock>`

- [ ] **Step 1: Write failing tests in `apps/web/tests/markdown.mjs` and `apps/web/tests/openui.mjs`**

In `apps/web/tests/markdown.mjs`:
- Test open and closed OpenUI fences mixed with Markdown prose (`parseBlocks('Intro\n\n```openui\nroot = Card([title])\n')` yields `p` + `code` with `lang: 'openui'`, `open: true`).
- Test `isOpenUiFenceLang('openui') === true`, `isOpenUiFenceLang('openui-lang') === true`, `isOpenUiFenceLang('python') === false`.
- Test Review Focus #5: `isStandaloneOpenUiProgram('root = Card([h])\nh = Header("Hi")') === true`, while `isStandaloneOpenUiProgram('root = 1\nprint(root)') === false` and `isStandaloneOpenUiProgram('const root = () => {}') === false`.

In `apps/web/tests/openui.mjs` (pure Node + `@openuidev/lang-core`):
- Test Review Focus #1: `isSafeOpenUiUrl('https://openui.com') === true`, `isSafeOpenUiUrl('javascript:alert(1)') === false`, `isSafeOpenUiUrl('data:text/html,hi') === false`.
- Test Review Focus #3: verify OpenUI's streaming parser (`createStreamingParser` / `parse` from `@openuidev/lang-core` with `openuiChatLibrary` spec) parses truncated streaming input (`root = Card([a])\na = TextContent("hel`) without throwing.

- [ ] **Step 2: Run frontend unit tests to verify they fail**

Run:
```bash
npm run test:markdown --prefix apps/web; node apps/web/tests/openui.mjs
```
Expected: FAIL because `isOpenUiFenceLang`, `isStandaloneOpenUiProgram`, and `openuiHelpers.js` do not exist yet.

- [ ] **Step 3: Implement `parse.js` helpers, `openuiHelpers.js`, `OpenUiActionContext.js`, `OpenUiBlock.jsx`, and `Markdown.jsx` integration**

- In `apps/web/src/components/markdown/parse.js`: export `isOpenUiFenceLang(lang)` matching the verified `inlineMode` tag(s) (`openui`, `openui-lang`) and `isStandaloneOpenUiProgram(text)` requiring line 1 to match `/^root\s*=\s*[A-Z][A-Za-z0-9]*\(/` with zero markdown fence markers.
- In `apps/web/src/components/openui/openuiHelpers.js`: export `isSafeOpenUiUrl(url)` validating against `SAFE_PROTOCOL`.
- In `apps/web/src/components/openui/OpenUiActionContext.js`: export React context with `{ onAction: null, disabled: false }`.
- In `apps/web/src/components/openui/OpenUiBlock.jsx`:
  - Import `@openuidev/react-ui/layered/styles/index.css` and `isSafeOpenUiUrl` from `./openuiHelpers.js`.
  - Implement `useDocumentThemeMode()` reading `document.documentElement.getAttribute('data-theme-mode')` and watching attribute changes via `MutationObserver`.
  - Render `<div className="amethyst-openui-scope w-full max-w-full my-3">` wrapping `<ThemeProvider mode={themeMode} cssSelector=".amethyst-openui-scope">` (with no `lightTheme`/`darkTheme` visual overrides) and `<Renderer response={code} library={openuiChatLibrary} isStreaming={isStreaming} onAction={handleAction} onError={handleError} />`.
  - Wrap `<Renderer />` in `OpenUiErrorBoundary` (resetting when `code` or `isStreaming` transitions from `true` -> `false`) falling back to `<AgentCodeBlock code={code} language="openui" showLineNumbers={true} />` if a render exception ever occurs.
  - Handle `BuiltinActionType.OpenUrl` with `isSafeOpenUiUrl` + `window.open(..., '_blank', 'noopener,noreferrer')`, and forward `BuiltinActionType.ContinueConversation` (and non-builtin action fallbacks if needed) to `OpenUiActionContext.onAction`.
- In `apps/web/src/components/markdown/Markdown.jsx`:
  - Pass `streaming` into `block()` -> `CodeBlock`.
  - In `CodeBlock`: if `isOpenUiFenceLang(lang)`, render `<OpenUiBlock code={code} isStreaming={Boolean(open) && streaming} />`.
  - In `Markdown`: if `blocks` contains no `code` fences and `isStandaloneOpenUiProgram(src)` is true, render `<OpenUiBlock code={src} isStreaming={streaming} />`.

- [ ] **Step 4: Run tests and Vite build to verify JSX compiles and pure assertions pass**

Run:
```bash
npm run test:markdown --prefix apps/web && node apps/web/tests/openui.mjs && npm run build --prefix apps/web
```
Expected: All assertions pass and Vite builds `OpenUiBlock.jsx` + CSS cleanly.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/markdown/parse.js apps/web/src/components/markdown/Markdown.jsx apps/web/src/components/openui/openuiHelpers.js apps/web/src/components/openui/OpenUiActionContext.js apps/web/src/components/openui/OpenUiBlock.jsx apps/web/tests/markdown.mjs apps/web/tests/openui.mjs
git commit -m "feat(chat-ui): render OpenUI Lang fences live with scoped untouched ThemeProvider"
```

---

### Task 5: Chat Action Wiring (`@ToAssistant`), `ResponseArtifactBox` Cleanups & DevTools Handling

**Files:**
- Modify: `apps/web/src/views/Chat.jsx`
- Modify: `apps/web/src/components/ResponseArtifactBox.jsx`
- Modify: `apps/web/src/components/openui/openuiHelpers.js`
- Modify: `apps/web/src/components/openui/OpenUiBlock.jsx`
- Modify: `apps/web/tests/openui.mjs`

**Interfaces:**
- Consumes: `OpenUiActionContext` (`OpenUiActionContext.js`), `send(overrideText, overrideFiles)` and `turnState` in `Chat.jsx`.
- Produces:
  - `formatOpenUiActionPrompt(event) -> string`, `dispatchOpenUiAction({ turnState, event, send, toast }) -> boolean`, and `stripOpenUiBlocksForPlainText(text) -> string` in `apps/web/src/components/openui/openuiHelpers.js`
  - `handleOpenUiAction(event)` in `Chat.jsx` wired via `OpenUiActionContext.Provider`

- [ ] **Step 1: Write failing tests in `apps/web/tests/openui.mjs`**

Add tests for:
- `formatOpenUiActionPrompt({ type: 'continue_conversation', humanFriendlyMessage: 'Filter by Q4', formState: { region: 'APAC' }, params: { context: { quarter: 'Q4' } } })` returns clean natural prompt carrying the label + state context without raw internal keys.
- Review Focus #2: calling `dispatchOpenUiAction({ turnState: 'streaming', event, send, toast })` does *not* call `send` and triggers `toast` warning, whereas `turnState: 'idle'` calls `send(prompt)`.
- `stripOpenUiBlocksForPlainText('Intro.\n\n```openui\nroot = Card([t])\n```\n\nSummary.')` returns `'Intro.\n\nSummary.'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node apps/web/tests/openui.mjs`
Expected: FAIL with missing `formatOpenUiActionPrompt` / `dispatchOpenUiAction` / `stripOpenUiBlocksForPlainText`.

- [ ] **Step 3: Implement Chat action handler, `ResponseArtifactBox` text stripping, and DevTools cleanup**

- Add `formatOpenUiActionPrompt`, `dispatchOpenUiAction`, and `stripOpenUiBlocksForPlainText` in `apps/web/src/components/openui/openuiHelpers.js` (React-free so `node apps/web/tests/openui.mjs` imports them directly).
- In `apps/web/src/views/Chat.jsx`: wrap the message list / `MessageBubble` area with `<OpenUiActionContext.Provider value={{ onAction: handleOpenUiAction, disabled: turnState !== 'idle' }}>`, where `handleOpenUiAction` delegates to `dispatchOpenUiAction({ turnState, event, send, toast })`.
- In `apps/web/src/components/ResponseArtifactBox.jsx`: apply `stripOpenUiBlocksForPlainText()` inside `handleReadAloud()`, `txt` download, and `extractFollowUps()` while keeping `text` / `.md` / copy preserving the full transcript.
- Suppress any auto-mounted `@openuidev/react-lang` DevTools floating widget (verified in Task 1 Step 2) via package config or CSS selector if `@openuidev/react-lang` injects one in dev mode, so Amethyst's `/chat` viewport stays clean.

- [ ] **Step 4: Run frontend tests, lint, and Vite production build**

Run:
```bash
node apps/web/tests/openui.mjs && npm run test:markdown --prefix apps/web && npm run lint --prefix apps/web && npm run build --prefix apps/web
```
Expected: All tests pass, `oxlint` reports zero errors, and `vite build` succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/views/Chat.jsx apps/web/src/components/ResponseArtifactBox.jsx apps/web/src/components/openui/openuiHelpers.js apps/web/src/components/openui/OpenUiBlock.jsx apps/web/tests/openui.mjs
git commit -m "feat(chat): wire OpenUI actions to Chat.send and strip DSL from read-aloud"
```

---

### Task 6: Live Playwright Verification & Agent Context Documentation

**Files:**
- Modify: `docs/agent-context/sections/chat.md`
- Modify: `docs/agent-context/AGENT-SYSTEM.md`
- Modify: `docs/agent-context/components/shared.md`

**Interfaces:**
- Consumes: Complete backend + frontend build from Tasks 1–5.
- Produces: Verified end-to-end Playwright screenshot/DOM check in light & dark mode, passing backend + frontend test runs, and up-to-date agent-context documentation.

- [ ] **Step 1: Verify live `/chat` rendering & interactions with Playwright**

Start the served app (backend + built frontend or Vite preview against test route/transcript) and run a Playwright verification script (in `tests/` or scratch directory outside committed code) exercising Review Focus #3 (mid-stream truncated OpenUI render + `ErrorBoundary` fallback in React DOM) and checking:
- An assistant message containing prose + a streaming/rendered OpenUI fence renders native `@openuidev/react-ui` components (`Card`, chart/table/interactive controls) inside `.amethyst-openui-scope`.
- Switching between `light` and `dark` theme updates OpenUI's `ThemeProvider` mode seamlessly with zero visual corruption to Amethyst's sidebar/composer/shell.
- Interactive client state (`@Set` / tabs / inputs) responds immediately, and clicking a `@ToAssistant` button triggers a follow-up message cleanly (or warns cleanly if a turn is active).
- Zero console/page errors.

- [ ] **Step 2: Update `docs/agent-context/` documentation**

Update:
- `docs/agent-context/sections/chat.md` (document `OpenUiBlock.jsx`, `OpenUiActionContext`, inline OpenUI Lang streaming, and `openui_prompt.txt`).
- `docs/agent-context/AGENT-SYSTEM.md` (document zero pre-flight UI classifier removal, `route_intent_fast` OpenUI lane vs `simulation` `generate_sandboxed_ui`).
- `docs/agent-context/components/shared.md` (list `openui/OpenUiBlock.jsx` under transcript components).

- [ ] **Step 3: Run full targeted verification suite after final edit**

Run:
```bash
.venv/bin/pytest tests/test_intent_router.py tests/test_openui_prompt_and_budget.py tests/test_director_openui.py tests/test_jev.py tests/test_widgets.py -v && npm run test:markdown --prefix apps/web && node apps/web/tests/openui.mjs && npm run lint --prefix apps/web && npm run build --prefix apps/web
```
Expected: All backend tests, frontend tests, `oxlint`, and `vite build` pass cleanly with zero failures or skipped assertions.

- [ ] **Step 4: Commit**

```bash
git add docs/agent-context/sections/chat.md docs/agent-context/AGENT-SYSTEM.md docs/agent-context/components/shared.md
git commit -m "docs(agent-context): document OpenUI chat integration"
```
