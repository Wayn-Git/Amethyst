# Phase 02 - The four tabs

> Depends on: Phase 00, Phase 01. Unlocks: Phase 03 and Phase 04.
> Screens: 6 exported - `Main`, `MainNoPC`, `Library`, `Ask`, `Tasks`, `Confirm`.
> Missing: `Search`, `Item`, `NewCollection`, `AddTask`.

## Outcome

The app's core: a connected home, a no-PC home, a saved-content library, an AI workspace, and a
task list, all sharing one navigation shell and one data layer. This phase sets the navigation
transitions that every later screen uses.

## Build order

1. Navigation shell: four tabs, quick-add FAB, back stack, page-transition adapter.
2. Data layer: library items, tasks, chats, PC state, collections.
3. Home connected: dashboard sections, live status, shortcuts.
4. Home without a PC: add-PC card and the offline feature set.
5. Library: stats, jump back in, day groups, collections.
6. Search, Item, NewCollection.
7. Ask: suggestions, history, composer, model picker.
8. Tasks: tabs, rows, completion.
9. AddTask. `Confirm` is already exported; wire it to every power and destructive action.
10. Empty, loading, offline, and error states for each tab.

## Navigation shell

- Tabs: Home, Library, Ask, Tasks. The active tab is indicated by fill and icon, not colour alone.
- Quick add FAB is separate from the tabs and opens Search.
- The nav pill and FAB sit above the content with reserved bottom padding. Never let them cover the
  last row.
- Detail screens (Item, Chat, Settings, etc.) push over the tab shell and keep a visible back
  target. Back returns to the exact scroll position.
- Deep links open the same route with the tab bar in the correct state.

### Page transitions

Use the `page-transition-animation` skill.

- Tab change: 200-250 ms crossfade plus 4 px lift. Do not replay a full entrance.
- Detail push: 280-320 ms slide from the right with a fade. Back reverses.
- Modal/sheet: 300-500 ms rise from the bottom.
- No flash of the outgoing route's new content. Use the FrozenRouter pattern with a persistent
  `AnimatePresence` keyed by pathname, or the View Transitions API with a guarded
  `document.startViewTransition`.
- Exit must actually run. Keep the wrapper mounted above the route, key the transitioned child, and
  freeze the router context if using Framer Motion in Next.js.
- Reduced motion: 80-120 ms crossfade, no slide.
- Do not block navigation on the transition. Input responds immediately.

## Data contract

- Library items: id, type (video, game, link, note), title, source, author, tags, thumbnail,
  progress, savedAt, collectionIds, body/transcript.
- Tasks: id, title, note, list, due, done, source (local or Microsoft To Do), priority.
- Chats: id, title, model, messages, createdAt.
- PC: id, name, connection, latency, battery, capabilities, lastSeen.
- Collections: id, name, colour or icon, itemIds.
- Search: query, group, recent queries.
- All lists must have deterministic ordering. Do not reorder on every render.

## Home contract

The connected Home is a dashboard, not a settings page:

1. Greeting header with date, notifications, pair, settings.
2. Five-day strip and the `0/8` task count.
3. Active screen-sharing banner with Stop.
4. PC status card: connection, latency, name, battery, Disconnect.
5. Screen, camera and input shortcuts.
6. Quick transfer and clipboard shortcuts.
7. Sound and media: now playing, speaker/mic switches, volume, play phone sound.
8. System and power: Wi-Fi, Bluetooth, record, ring, lock, sleep, hibernate, shut down.
9. Permissions/setup, clipboard history, timeline.
10. Transfers list.
11. Bottom nav and FAB.

Rules:

- Every shortcut goes to a real route or a real action. No decorative tiles.
- Power actions open the exported Confirm screen. The screen names the action and the PC.
- The screen-sharing banner is driven by session state. Stop is immediate and confirmed by state.
- Latency, battery, and connection state update without re-rendering the whole list.
- If the PC disconnects, the page transitions to the Disconnected state without losing the user's
  place.
- The no-PC Home keeps the same header and tab shell, but shows the add-PC card first and then the
  features that work locally. It must not show dead PC shortcuts.

## Library contract

- Header: title, sync status, search, filter, settings.
- Stats row: saved count, collections count, type filter.
- "Jump back in": up to two items with resume progress.
- Day groups: date label, item count, then video/link cards with source, author, date, duration or
  word count, tags.
- Collections rail: name, item count, "New collection".
- Item detail: reader or player, metadata, save state, collection picker, open original.
- Search: grouped results, recent searches, no-result state.
- Empty state: "Share a link to Amethyst to save it" with a real share action.
- Sync state: "Synced 11h ago" is real. Offline saves stay local and show a queued badge.
- Images: real thumbnails or marked placeholders. Never build fake screenshots from divs.

## Ask contract

- Header: Ask, current model, new chat, history, models.
- Suggestion cards: Plan my evening, Find a saved note, Summarize my clipboard, What's due today.
- Recent chats with message count and date.
- Composer with text, attach, mic, send. Sending is optimistic with a retry on failure.
- If no AI key exists, the composer is replaced by a calm setup card, not a broken send.
- AI answers that use library or tasks cite the source item or task. Do not invent sources.
- Model picker uses real provider names and marks. Default is Gemini 2.5 Flash.
- Streaming text must not shift the layout. Reserve space or pin the composer.

## Tasks contract

- Header: Tasks, `0 of 8 done today`, add task.
- Tabs: Today, Upcoming, Done.
- Rows: title, note, list, due, checkbox. Completed rows move to Done and remain undoable.
- Checkbox uses a draw-on check, not a colour swap.
- Microsoft To Do is optional. Local tasks work with no account. If connected, sync and conflict
  resolution are explicit.
- AddTask: title, note, list, due date, priority, save. Validate the title.
- Empty state: "All tasks done" for the Done filter, "Nothing due today" for Today.
- Do not gamify with confetti or streak pressure. Keep the calm tone.

## Missing screens

### Search

Universal search across Library, Tasks, Messages, Settings, and commands. Search field at the top,
recent searches, grouped results, keyboard focus on the field, clear action, no-result state.
Selecting a result opens the item or filters the relevant tab. Debounce 200 ms; cancel stale
requests. This is a high-frequency surface: no entrance animation, no decorative motion.

### Item

Saved item reader. Header with back, source, title, author/date, tags, body or transcript, progress
for video/audio, Save, Add to collection, Open original, Share. Long text must be readable at 390
px with 16-18 px body and 1.5 leading. Do not put the body in a card with a nested scroll.

### NewCollection

Sheet or screen with name, optional colour/icon, Create, Cancel. Validate a non-empty name and a
duplicate check. Keyboard opens focused on the name. Reduced motion: no sheet travel.

### AddTask

Title, note, list, due date, priority, Save. Works offline. If Microsoft To Do is connected, show
the target list. If not, create locally and explain the local state.

## Confirm screen

`Confirm` is an exported screen, not a missing one. Shared destructive confirmation. Title names
the action ("Shut down cavelinux?"), body states the consequence, Cancel is the default focus, the
destructive button repeats the verb. Never use a generic "Are you sure?". Used by sleep, hibernate,
shut down, disconnect, delete, and clear.

## Icons

UI: `lu-layout-grid`, `lu-book-open`, `lu-sparkles`, `lu-circle-check`, `lu-plus`, `lu-search`,
`lu-list-filter`, `lu-chevron-right`, `lu-chevron-left`, `lu-play`, `lu-pause`, `lu-send`,
`lu-paperclip`, `lu-mic`, `lu-clock`, `lu-calendar`, `lu-circle`, `lu-check`, `lu-x`,
`lu-settings`, `lu-bell`, `lu-refresh-cw`.

Brands: `gemini-google` for the Ask model, `openai`, `claude`, `openrouter`, `groq` in the model
picker; `instagram`, `steam`, `youtube`, `spotify` only where the saved item's source is actually
that product.

## Motion

- Home entrance: hero number count-up (once), 60 ms stagger for the first cards, sheet rise. Do not
  replay on every tab return.
- Library: list entrance once; thumbnail hover lift only on pointer devices; progress bars use
  scaleX.
- Ask: message bubble entrance 150 ms; streaming text is not animated per character; the send icon
  does not loop.
- Tasks: check draw-on and a 150 ms row settle; no bounce on completion.
- FAB: press scale .94, no idle pulse.
- Tab change: crossfade, not a full page slide.
- Do not animate: tab bar on every tap, task counts, scroll position, search results, or chat
  history.
- Reduced motion: no count-up, no stagger, no sheet travel; instant content.

## Font lock

Inter Tight only. The hero number is 80/500 with -0.05em. Header 18/600. Section 16/600. Row 14/600
+ 12/400. Body 14/400, 1.5 leading. Tab labels 12/600. Keep the `0/8` tabular so it does not jitter
during count-up.

## Acceptance

- [ ] Tab bar works from every core screen and preserves scroll position.
- [ ] Page transitions run both enter and exit with no content flash; reduced motion crossfades.
- [ ] Home connected shows live PC state and every shortcut resolves.
- [ ] Home without a PC is useful, not a dead dashboard.
- [ ] Power actions use Confirm and name the PC and action.
- [ ] Library loads, searches, opens an item, creates a collection, and handles empty/offline.
- [ ] Ask sends, streams, retries, switches model, and handles a missing key.
- [ ] Tasks add, complete, undo, filter, and sync or stay local.
- [ ] Search, Item, NewCollection, and AddTask exist and match the system.
- [ ] Confirm is wired to power and destructive actions and shows the named action and PC.
- [ ] Real thumbnails or marked placeholders; no fake screenshots.
- [ ] No entrance animation on high-frequency search and tab interactions.
- [ ] Inter Tight is unchanged across all five tabs.
- [ ] Every screen in this phase is in the phase folder and all local links resolve.
