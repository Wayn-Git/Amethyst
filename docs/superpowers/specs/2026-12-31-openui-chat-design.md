# OpenUI Generative UI Integration in Amethyst Chat

**Date:** 2026-12-31
**Status:** Draft for Review
**Approach:** Approach 1 — Conditional `inlineMode` OpenUI Lang + Zero Pre-Flight LLM Calls + Scoped `@openuidev/react-ui` Renderer
**Scope:** `/chat` backend director/prompt/routing pipeline and frontend Markdown/streaming/action integration.

---

## 1. Problem Statement & Goals

Amethyst's current `/chat` interactive UI pipeline adds unnecessary latency and renders generated interfaces outside the native React tree:

1. **Pre-flight classifier latency:** `apps/backend/backend/agent/director.py` runs `classify_presentation()` (`jev.py`, up to 1.5 s network call) and `classify_and_extract()` (`widgets.py`, up to 20 s fast-tier LLM call) ahead of or alongside turn execution.
2. **Blocking iframe tool calls:** `intent_router.py` steers interactive UI requests (charts, calculators, tables, diagrams, quizzes) to `generate_sandboxed_ui` (`apps/backend/backend/tools/builtin/generative_ui.py`), requiring a full extra tool-call inference roundtrip and delaying rendering until an entire HTML/CSS/JS string completes before mounting an `<iframe>` (`SandboxedUi.jsx`).
3. **Rigid fixed schemas vs. open generative UI:** `widgets.py` covers a closed set of schemas and separates prose from structured UI envelopes.

### Goals

- Integrate **OpenUI** (`@openuidev/react-lang` + `@openuidev/react-ui` `openuiChatLibrary`) into `/chat` so the agent streams rich interactive UI (cards, charts, tables, forms, tabs, lists, calculators, comparisons, steps) natively inside chat responses.
- **Zero latency increase:** Add `0 ms` and `0` extra prompt tokens on normal prose, code, research, and connector turns; *reduce* latency on UI turns by eliminating pre-flight LLM/API calls and tool-call roundtrips.
- **Preserve OpenUI's component design untouched:** Render `openuiChatLibrary` components with `@openuidev/react-ui` default styling and `ThemeProvider` matched only to Amethyst's active `light` / `dark` mode, with zero redesign or token overrides.
- **Preserve Amethyst's chat layout & Markdown features:** Keep Amethyst's composer, sidebar, `TurnTrace`, `ApprovalCard`, `Markdown.jsx` (inline citations, syntax-highlighted code, ASCII tree/JSON viewers), `ResponseArtifactBox.jsx` actions, and persistence untouched.
- **Preserve backward compatibility:** Existing SQLite transcripts containing ```` ```amethyst:widget ```` JSON envelopes or `sandboxed_ui` payloads continue rendering via `WidgetRenderer.jsx`.

### Non-Goals

- Replacing `apps/web/src/views/Chat.jsx` with OpenUI's standalone `<AgentInterface />` shell.
- Customizing or rewriting `@openuidev/react-ui` component visuals, spacing, or colors beyond syncing `mode="light" | "dark"`.
- Replacing `generate_sandboxed_ui` for 3D/WebGL/physics Canvas `simulation` turns (those stay on `generate_sandboxed_ui`).
- Modifying Today dashboard widgets (`apps/web/src/dashboard/`) or `backend/dashboard/`.

---

## 2. Architecture Overview & End-to-End Data Flow

```mermaid
flowchart LR
  U[User prompt in Chat.jsx] --> API[POST /api/conversations/:id/turn]
  API --> IR[route_intent_fast in intent_router.py <0.1ms]
  IR -->|chat / agent / research / connector| PLAIN[No OpenUI prompt tokens added]
  IR -->|simulation 3D/Canvas| SBX[Steer generate_sandboxed_ui]
  IR -->|widget / UI intent| OUI[Inject cached openui_prompt.txt via presentation_steer]
  PLAIN --> LLM[Single streaming model call]
  SBX --> LLM
  OUI --> LLM
  LLM -->|assistant_delta SSE| MD[Markdown.jsx parseBlocks]
  MD -->|prose / code / tables| STD[Amethyst Markdown & CodeBlock]
  MD -->|openui fence live or closed| OBLK[OpenUiBlock.jsx]
  OBLK --> TP[ThemeProvider mode=light/dark scoped]
  TP --> REN[OpenUI Renderer + openuiChatLibrary]
  REN -->|@ToAssistant / @OpenUrl| ACT[OpenUiActionContext -> Chat.send / window.open]
```

### Key Architectural Invariants

1. **Single-model-turn streaming:** OpenUI Lang streams directly inside `assistant_delta` SSE chunks alongside normal Markdown prose — no second classifier call, no tool roundtrip delay, and no new SSE event type.
2. **Zero schema migration:** The assistant's message (prose + fenced OpenUI Lang block) persists verbatim in the existing SQLite `messages` table. Reopening, branching, or reloading a conversation rebuilds the interactive OpenUI components deterministically.
3. **CSS & Theme isolation:** OpenUI CSS uses the `@layer openui` stylesheet (`@openuidev/react-ui/layered/styles/index.css`) and `<ThemeProvider cssSelector=".amethyst-openui-scope">` so OpenUI's variables and rules neither leak into Amethyst's shell nor get distorted by Amethyst's global styles.

---

## 3. Backend Design

### 3.1 Build-Time OpenUI Prompt Generation (`0 ms` Python Runtime Cost)

Because the FastAPI backend is pure Python and must not spawn Node.js on chat turns:

- **Generator script:** `apps/web/scripts/generate-openui-prompt.mjs`
  - Imports `openuiChatLibrary` and `openuiChatPromptOptions` from `@openuidev/react-ui/genui-lib` (and `@openuidev/lang-core`'s `generateSystemPrompt` if needed to pass `inlineMode: true` explicitly).
  - Generates the exact OpenUI `inlineMode: true` specification prompt and records the exact fence identifier(s) emitted by OpenUI Lang.
  - Writes the static output to `apps/backend/backend/agent/openui_prompt.txt` (checked into version control and regenerable via an npm script in `apps/web/package.json`).
- **Cached loader:** `apps/backend/backend/agent/prompt.py`
  - Exposes `load_openui_prompt() -> str` (cached in-process with `@lru_cache`, reading `openui_prompt.txt` once).
  - Appends concise Amethyst-specific rules around the spec:
    - Answer naturally in Markdown outside the OpenUI fence; place the OpenUI Lang program inside the OpenUI code fence when structured/interactive UI improves clarity.
    - If the user asks about live/checkable facts (weather, stocks, news, calendar, files, emails), fetch real data via tools *first*, then render verified values in OpenUI — never fabricate numbers.
    - Keep prose outside the fence concise; do not duplicate the full UI content as a duplicate prose table/list.

### 3.2 Sub-Millisecond Intent Routing & Classifier Removal

- **Remove pre-flight LLM/API latency** in `apps/backend/backend/agent/director.py`:
  - Remove calls to remote `classify_presentation()` (`jev.py`) and LLM-based `classify_and_extract()` (`widgets.py`) from the turn hot path.
  - Preserve the deterministic `@images` / `@image` / `/images` / `/image` fast search helper (or invoke via `widgets.py` without any LLM call when an explicit image tag is used).
  - Keep `widgets.py` schema helpers / `to_envelope` / `parse_envelope` intact for any legacy callers/tests and backward-compatible history parsing.
- **Update `apps/backend/backend/agent/intent_router.py`:**
  - `route_intent_fast()` remains strictly synchronous and `< 0.1 ms` (`need_remote_jev = False`, `need_widget_extract = False` always).
  - **Code / agent / connector / trivial chat guards remain first** so coding tasks, file edits, shell commands, connected-service actions, math expressions, and simple greetings route to `agent` / `connector` / `chat` with `presentation_steer = None` (`0` added tokens).
  - **Simulation sub-case:** Explicit 3D / WebGL / physics Canvas simulations (`local_pres == "simulation"`) continue steering `generate_sandboxed_ui` via `VISUALIZATION_STEER_INSTRUCTIONS["simulation"]` and keeping `generate_sandboxed_ui` in visible tools.
  - **OpenUI (`widget`) lane:**
    - Matches chart, table, calculator, converter, comparison, scorecard, itinerary, recipe, step-by-step guide, quiz/flashcards, dashboard, form, interactive UI, card/layout requests (expanded fast regex/keyword signals in `jev.py` / `intent_router.py`).
    - Sets `lane = "widget"`, `presentation = "openui"` (or sub-category label), `presentation_steer = build_openui_steer()`, and allows research/web/data tools (`search_web`, `fetch_url`, etc.) when live data may be needed (`step_budget = min(max_iterations, 12)` so tool-backed UI turns never hit an overly tight cap, while non-tool UI turns still finish in 1 iteration).
    - **Follow-up continuity** in `director.py`: if the previous assistant message contains an OpenUI fence (` ```openui ` / ` ```openui-lang `) and the user sends a short follow-up (`<= 8` words or action-driven reply like `"filter by Q4"`, `"make it a line chart"`, `"add a dark-horse option"`, `"update ..."` — provided no code/connector signal overrides it), preserve `lane = "widget"` and inject the OpenUI steer so iterative UI updates keep working natively.

### 3.3 Tool Selection & Token Budgeting

- **`apps/backend/backend/agent/tool_selector.py`:**
  - For `lane == "widget"` when `presentation != "simulation"`, `generate_sandboxed_ui` is *not* needed (unless explicitly requested for 3D/Canvas), saving its tool schema tokens and preventing the model from falling back to an iframe instead of streaming OpenUI Lang.
  - Keep `CORE` tools (`search_web`, `fetch_url`, `view_file`, etc.) available so data-backed OpenUI views (e.g., `"compare current flagship phones"`, `"chart NVDA revenue"`) can fetch real data first.
- **`apps/backend/backend/agent/director.py` & `prompt.py`:**
  - Account for `estimate_tokens(state.presentation_steer)` inside `budget_history()` and `enforce_token_budget()` before model dispatch, preventing context or TPM overflows (e.g., 8k TPM providers) when OpenUI instructions are attached.

---

## 4. Frontend Design

### 4.1 Dependencies & Styling Isolation

- **Packages in `apps/web/package.json`:**
  - `@openuidev/react-lang`
  - `@openuidev/react-ui`
  - `@openuidev/react-headless` (peer dependency of `@openuidev/react-ui`)
  - `zod` (`^3.25.0 || ^4.0.0`, required by `@openuidev/react-lang`)
  - `@openuidev/lang-core` (for `apps/web/scripts/generate-openui-prompt.mjs`)
- **Stylesheet & Theme Isolation:**
  - Import `@openuidev/react-ui/layered/styles/index.css` in `apps/web/src/components/openui/OpenUiBlock.jsx` (or `apps/web/src/main.jsx` alongside `globals.css`) so all OpenUI rules sit inside `@layer openui` and do not disrupt Amethyst's CSS/Tailwind utilities.
  - Wrap rendered blocks in `<div className="amethyst-openui-scope">` and `<ThemeProvider mode={themeMode} cssSelector=".amethyst-openui-scope">` without passing `lightTheme` or `darkTheme` overrides.
  - Observe `document.documentElement`'s `data-theme-mode` attribute (`"dark"` | `"light"`) via a lightweight `useThemeMode()` hook (initialized synchronously from `document.documentElement.getAttribute('data-theme-mode')`, updated via `MutationObserver`) so `"system"`, `"light"`, and `"dark"` switches in `store.jsx` update rendered OpenUI cards instantaneously with zero layout shift.
  - Keep OpenUI's component design completely intact; only constrain outer container width (`w-full max-w-full my-3`) in `.amethyst-openui-scope` so it fits cleanly inside `.chat-assistant-prose`.

### 4.2 Streaming Detection & Markdown Fence Integration

- **`apps/web/src/components/markdown/Markdown.jsx`:**
  - Accept an optional `onOpenUiAction` (or consume `OpenUiActionContext` provided by `ResponseArtifactBox.jsx` / `Chat.jsx`).
  - Pass `streaming` down to `block()` -> `CodeBlock`.
  - In `CodeBlock`: when `lang` (lowercased, stripped of optional metadata) matches the verified OpenUI fence tag(s) (`openui`, `openui-lang`), render `<OpenUiBlock code={text} isStreaming={Boolean(open) && streaming} />` instead of `AgentCodeBlock`.
  - Notice `parseBlocks()` in `apps/web/src/components/markdown/parse.js` already sets `open: true` while a backtick fence is still receiving `assistant_delta` tokens and flips `open: false` when the closing ` ``` ` arrives — enabling immediate progressive component rendering mid-stream with zero extra parser complexity.
- **Unfenced fallback (strict):**
  - If a model emits raw OpenUI Lang without triple backticks (detected strictly only when the message begins with `root = <UpperCamelCaseIdent>(` on line 1, no markdown headings/fences precede it, and `streaming` or OpenUI lines follow `ident = Expression` form), route the block to `<OpenUiBlock />` cleanly so a fence omission does not dump raw DSL text onto the screen.
- **DevTools suppression:**
  - Verify whether `@openuidev/react-lang` auto-mounts an inspection DevTools floating badge in dev mode (`NODE_ENV === "development"`). If so, ensure it stays hidden or disabled cleanly in Amethyst's UI unless explicitly toggled, so it does not clutter `/chat` or desktop WebView dev builds.

### 4.3 `OpenUiBlock.jsx` Component & Error Handling

Create `apps/web/src/components/openui/OpenUiBlock.jsx`:

- Renders `<ThemeProvider mode={themeMode} cssSelector=".amethyst-openui-scope">` wrapping `<Renderer response={code} library={openuiChatLibrary} isStreaming={isStreaming} onAction={handleAction} onError={handleError} />`.
- **Error Boundary & Fallback:**
  - Wrap `<Renderer />` in a React `ErrorBoundary` keyed on `code` recovery / `isStreaming`.
  - During `isStreaming === true`: tolerate partial/incomplete lines cleanly (`OpenUI`'s streaming parser handles incomplete statements natively; `onError` only logs debug warnings in dev).
  - If an unrecoverable render error occurs after `isStreaming === false` (or `Renderer` throws), fall back gracefully to displaying the raw block via `AgentCodeBlock` with a subtle notice rather than crashing the message or transcript.

### 4.4 Interactive Actions (`onAction`) in `Chat.jsx`

- Provide `OpenUiActionContext` from `Chat.jsx` → `ResponseArtifactBox.jsx` → `Markdown.jsx` → `OpenUiBlock.jsx`:
  - **`BuiltinActionType.ContinueConversation` (`@ToAssistant`):**
    - Format payload cleanly: start with `event.humanFriendlyMessage`; if `event.formState` or `event.params?.context` contains non-empty values, append a compact structured summary so the model receives the exact user form/selection inputs.
    - Guard against active-turn collisions (`turnState !== 'idle'`): if a turn is currently running in the active conversation, show a non-destructive toast (`"Wait for the current response to finish before sending this action."`) rather than triggering a `409` error.
    - Otherwise invoke `send(actionPrompt)` directly in `Chat.jsx`.
  - **`BuiltinActionType.OpenUrl` (`@OpenUrl`):**
    - Validate URL protocol against `SAFE_PROTOCOL` (`https:`, `http:`, `mailto:`); reject `javascript:` / `data:` URLs and open valid links via `window.open(url, '_blank', 'noopener,noreferrer')`.
  - **Client-side reactive actions (`@Set`, `@Reset`, `@Run`):**
    - Handled internally by OpenUI's `<Renderer />` runtime at `0 ms` latency (live sliders, tabs, filters, form inputs, toggles).

### 4.5 `ResponseArtifactBox.jsx` Compatibility

- Ensure `handleReadAloud()`, plain-text export (`txt`), and follow-up extraction in `ResponseArtifactBox.jsx` ignore/strip raw ```openui ... ``` blocks gracefully so "Read aloud" does not read `root = Card(...)` syntax verbatim and markdown/copy keeps the full source intact.
- Keep `SelectionActionMenu` active on surrounding Markdown prose without interfering with clicks/inputs inside `.amethyst-openui-scope`.

---

## 5. Error Handling & Edge Cases

| Scenario | Behavior |
|---|---|
| Normal prose / code / connector turn | `intent_router` adds `0` OpenUI prompt tokens; `0 ms` latency overhead. |
| Model streams prose, then ```` ```openui ````, then closing prose | Prose renders live; `<OpenUiBlock isStreaming={true}>` progressively renders lines as they arrive; closing prose renders below. |
| Provider truncates stream mid-OpenUI block (`guard` / disconnect) | `parseBlocks` keeps `open: true`; once `streaming` ends (`item.live === false`), `<OpenUiBlock isStreaming={false}>` renders all valid parsed nodes cleanly without crashing. |
| Model outputs invalid component name or malformed line | OpenUI's forgiving parser skips/isolates invalid nodes; remaining valid components render. Hard React exceptions trip `ErrorBoundary` fallback to `AgentCodeBlock`. |
| User clicks `@ToAssistant` action while another turn is streaming | Guarded via `turnState !== 'idle'`; notifies user cleanly instead of firing a conflicting `POST /turn` (`409`). |
| Theme toggled (`light` ↔ `dark` ↔ `system`) mid-conversation | `MutationObserver` on `data-theme-mode` updates `ThemeProvider mode` live for all mounted OpenUI blocks. |
| Legacy conversation with `amethyst:widget` or `sandboxed_ui` | Still parsed by `envelope.js` / `Markdown.jsx` and rendered via `WidgetRenderer.jsx`. |

---

## 6. Verification & Documentation Plan

1. **Backend Unit Tests (`tests/`):**
   - `intent_router.py`: assert `need_remote_jev` and `need_widget_extract` stay `False`; verify `chat`, `agent`, `research`, and `connector` lanes receive `presentation_steer=None`; verify UI intents receive OpenUI steer and `simulation` receives `generate_sandboxed_ui`.
   - `prompt.py` / `director.py`: verify `load_openui_prompt()` loads non-empty `inlineMode` instructions, `budget_history()` / `enforce_token_budget()` accounts for `presentation_steer`, and `director.py` never invokes `classify_presentation` or `classify_and_extract` LLM calls.
2. **Frontend Tests (`apps/web/tests/`):**
   - `tests/markdown.mjs`: test parsing open and closed ```` ```openui ```` / ```` ```openui-lang ```` fences mixed with prose, tables, and code blocks.
   - `tests/openui.mjs` (or renderer verification): verify `OpenUiBlock` renders `openuiChatLibrary` expressions, handles `ThemeProvider` `light`/`dark`, triggers `ContinueConversation` and `OpenUrl` safely, and survives malformed DSL via ErrorBoundary.
   - Run `npm run lint --prefix apps/web` (`oxlint`) and `npm run build --prefix apps/web` (`vite build`).
3. **End-to-End Live Verification:**
   - Start served desktop/web build and run Playwright verification on `/chat` testing:
     - Streaming prose + OpenUI Lang card/chart/table/form in both `light` and `dark` themes (verifying OpenUI's component design is intact and no Amethyst shell styles broke).
     - Interactive client-side `$var` state (`@Set` / tabs / form) and `@ToAssistant` follow-up action.
     - Normal chat/code turn latency & prompt check (confirming zero pre-flight classifier calls).
4. **Documentation Maintenance (`AGENTS.md` Section 4):**
   - Update `docs/agent-context/sections/chat.md`, `docs/agent-context/AGENT-SYSTEM.md`, and `docs/agent-context/components/shared.md` after implementation to reflect the OpenUI flow and new component paths.
