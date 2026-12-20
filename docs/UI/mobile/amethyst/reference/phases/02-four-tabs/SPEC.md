# Phase 02 spec - screen by screen

All screens are 390 x 844. Shared header, sheet, rows, nav, and FAB apply unless stated.

## Shared shell

- Bottom nav: 56 px white pill, 28 px radius, Home / Library / Ask / Tasks, 44 px targets.
- Active tab: `#EAF2FF` fill, `#0A5FE0` icon and label. Inactive: `#5B6270`.
- Quick-add FAB: 56 px dark `#111318`, white plus, opens Search.
- Reserved bottom padding: nav height + action bar + safe area. No content underneath.
- Page transitions use the shared adapter. Tabs crossfade; details push.

## 1. Home, connected - `Main.dc.html`

**Route:** `/home`
**Purpose:** the command centre for the phone and the paired PC.

**Header:** 46 16 14, white on the full sky gradient. Nova mark 22 x 25, then left-aligned
"Good evening" 18/600 and "Friday, December 11" 12/400. Three 44 px white-alpha buttons:
notifications, pair a PC, settings. Unlike other screens, the header is left-aligned, not centred.

**Hero:** five-day strip Wed 9 / Thu 10 / Fri 11 / Sat 12 / Sun 13, with today raised and bolder.
Then `0/8` at 80/500, -0.05em, with `/8` at 70% opacity, and "tasks done today" 14/600. The strip
and number sit on the sky, not in a card.

**Cards and sections:**

1. **Screen sharing banner** - white card, blue dot, "Sharing your screen", "Tap, swipe and type
   from your PC", 104 px Stop button to Mirror.
2. **PC status card** - green dot "Connected, 36 ms", Disconnect action. Second line: "cavelinux"
   24/500 and a 73% battery pill. The disconnect action goes to the disconnected state, not a fake
   toggle.
3. **Screen, camera and input** - expandable section with a two-column grid: Control PC, Deck, Desk
   clock, Webcam, Mirror phone, Scan to PC.
4. **Quick transfer and clipboard** - Send files, Send a folder, Send clipboard, Browse PC files,
   Chat.
5. **Sound and media** - now playing "GTA 6 on 4050 6gb", "Woozie, playing on cavelinux", cover
   placeholder, pause. Speaker and microphone switches with 44 x 26 toggles. Volume slider. "Play
   phone sound on the PC".
6. **System and power** - Wi-Fi and Bluetooth pills, Record, Ring PC, Lock PC, Sleep, Hibernate,
   Shut down. Power rows are danger-styled and open Confirm.
7. **Permissions and setup** - "2 remaining", open. Clipboard history, Timeline.
8. **Transfers** - three completed image transfers with source/destination and time.

**Behaviour:** every tile is a real route or action. Expand/collapse uses the chevron rotation, not
a glyph swap. The section state persists per session. Live values update without shifting layout.
The screen must remain usable when the PC drops: show a reconnect banner and keep local actions.

**Motion:** hero number counts up once on first mount. Cards rise 8 px with 60 ms stagger, first
mount only. No repeated entrance when returning from a tab. Equaliser animates only while audio is
playing. Bell rings only for a new notification.

## 2. Home, no PC - `MainNoPC.dc.html`

**Route:** `/home/no-pc`
**Purpose:** prove the app is useful before a PC exists.

**Structure:** same header, date, and sky. First card: "Add a PC when you're ready", "Everything
below already works on this phone." Four quick actions: Save link, Ask, New task, Library. Then an
"Add a PC" card with three rows:
- Scan a QR code / Pair with your computer / Scan
- Enter a code / From the PC's connect screen / Enter
- Use a USB cable / No Wi-Fi needed / Start
Then "Today": Focus time (Now until 4:00 PM, 55%), Team sync (4:00 PM, Join), Hades II (Jump back in
from Library, Open). Then "Tips": share any link to Amethyst, ask about anything you saved
(Gemini 2.5 Flash). Bottom nav and FAB.

**Behaviour:** Save link uses the share sheet or a URL field; it creates a real Library item. New
task opens AddTask. The PC rows open Pair, Code, and USB setup. The "Join" action for Team sync is
real or absent; do not show a fake meeting. The tab bar works normally.

## 3. Library - `Library.dc.html`

**Route:** `/library`
**Purpose:** everything the user saved, in one calm index.

**Header:** sky, centred "Library", subtitle "Synced 11h ago" (real sync state). Back is absent
because this is a tab. Search, filter, and settings actions.

**Stats:** "Saved 384", "Collections 4", "All types" segmented or filter row.

**Jump back in:** two cards.
- Hades II: GAME, WISHLIST, Windows, Supergiant Games, Rs 1,300, Wishlist / Resume.
- Continue watching: "Dir. Blue, saved video", In progress, Resume.
Cards use real artwork or marked placeholders, 16:9 or square, with readable text over a scrim.

**Day groups:** "THU, DEC 10 - 2 saved", then video cards:
- "How to Claim the Free Steam Mystery Key", video, vap.core, Dec 10, "This guide details the exact
  pre-drop steps", `#instagram #reel`.
- "How to Use Azelaic Acid and Tretinoin Properly", video, elumiex, Dec 10, "Combining active
  ingredients like...", `#instagram #reel`.
- "Build Ideas For Your Minecraft World", video, instagram.com, Dec 9, by Nanocraft, 1,766 words,
  `#instagram #reel`.
- "Weather Glass", video, instagram.com, Dec 9, MarcTGamer.
Older groups continue the same grammar.

**Collections:** horizontal rail: New collection, Favorites (1 save), Wishlist and watch (36 saves),
X and Design (379 saves), plus a fourth. Each card has a count and a quiet empty state.

**Behaviour:** search opens Search. Filter opens a sheet for type, source, collection, and date.
Item opens Item. Sync badge reflects offline/queued state. Pull to refresh is optional; if added,
show a real sync, not a fake spinner. Infinite scroll must keep scroll position on back.

**Motion:** list entrance once, 60 ms stagger, max 5 steps. Thumbnail hover lift only on pointer
devices. Progress bars scaleX. No entrance on scroll.

## 4. Ask - `Ask.dc.html`

**Route:** `/ask`
**Purpose:** a personal AI workspace over the user's saved context.

**Header:** sky, title "Ask", model pill "Gemini 2.5 Flash", actions New chat, History, Models.

**Body:** four suggestion cards, each with an icon and one line:
- Plan my evening / Uses tasks and calendar
- Find a saved note / Searches the Library
- Summarize my clipboard / Latest copied text
- What's due today? / Reads Microsoft To Do
Then "Recent chats": Trip ideas (Yesterday, 6 messages), Library clean-up (Mon, 3 messages).

**Composer:** 44 px input, attach, mic, send. Bottom nav remains visible. The composer must not jump
when the keyboard opens.

**Behaviour:** a suggestion sends a real prompt with the stated context. The model uses Gemini by
default; the picker changes the provider. Streaming is token-by-token with a stable layout. A
failed request keeps the prompt and offers Retry. If no key is configured, show a setup card that
links to Gemini setup. A response that cites the Library or Tasks opens the source.

**States:** empty chat, typing, streaming, stopped, error, no key, rate limited, offline, long
answer, code block, attachment. Do not use a fake "thinking" delay.

**Motion:** message bubbles enter 150 ms; the send button presses to .94; no looping sparkle.

## 5. Tasks - `Tasks.dc.html`

**Route:** `/tasks`
**Purpose:** today's work, local or Microsoft To Do.

**Header:** sky, title "Tasks", subtitle "0 of 8 done today", add action.

**Tabs:** Today, Upcoming, Done. Track style, 38 px segments.

**Rows (sample):**
- Review pull requests / 2 of 3 passing / Today
- Prepare team sync / Slides and notes / 4:00 PM
- Send invoice / Finance / Today
- Book flights / Travel / Fri
- Review the Library / 36 unopened / Sat
- Reply to Asha / Messages / Today
- Back up photos / Files / Sun
- Renew passport / Personal / Next week
Each row has a checkbox, title 14/600, meta 12/400, and an optional project tag. Completed rows move
to Done with an undo toast.

**Behaviour:** checking is optimistic but reversible. Add opens AddTask. A task can open its source
(Messages, Library, Files) when one exists. If Microsoft To Do is connected, the list name and sync
state are visible; conflicts are explained. If not, the local list is clearly local.

**Motion:** check draw-on; 150 ms row settle; no bounce. Reduced motion: instant check and no move.

## 6. Search - missing, `Search.dc.html`

**Route:** `/library/search` (and `/search` as the FAB target)
**Purpose:** one search across everything.

**Structure:** full-screen search field at the top, focused on open, Cancel. Recent searches when
empty. Results grouped by Library, Tasks, Messages, Settings, Commands. Each group has a count and
at most 3 preview rows, then "See all". Empty query shows recent and suggested. No result shows the
query and a clear action.

**Behaviour:** debounce 200 ms; cancel stale requests; highlight the matched substring; keyboard
submit opens the first result. Search is high-frequency: no entrance animation, no stagger.
Selecting a result preserves the query when returning. Voice search is optional and must request
the microphone only on tap.

## 7. Item - missing, `Item.dc.html`

**Route:** `/library/item/:id`
**Purpose:** read or resume a saved item without leaving the app.

**Structure:** header with back, source mark, title, author/date, tags, then body or player. For
video/audio: poster, play, progress, transcript. For links/notes: readable body at 16-18 px with
1.5 leading. Actions: Save, Add to collection, Open original, Share. A collection picker is a sheet.

**Behaviour:** progress saves on pause and on leave. Offline items show a cached body and a queued
badge. Broken source links offer "Open original" and a copy action, not an error page. Do not put
the article inside a card that scrolls inside the page.

## 8. New collection - missing, `NewCollection.dc.html`

**Route:** `/library/collection/new`
**Purpose:** create a collection in one step.

**Structure:** sheet with title "New collection", name field, optional colour or icon row, Create and
Cancel. Name is focused on open. Duplicate names show inline help. Create is disabled until valid.

**Behaviour:** creates locally, syncs when online. Returns to Library with the new collection
visible. Reduced motion: no sheet travel.

## 9. Add task - missing, `AddTask.dc.html`

**Route:** `/tasks/new`
**Purpose:** capture a task quickly.

**Structure:** title field, note, list, due date, priority, Save. Title is focused. Save is disabled
until the title is non-empty. The target list shows "Local" when Microsoft To Do is not connected.

**Behaviour:** saves offline, appears immediately, syncs later. Due date uses the platform picker.
Cancel discards a draft only after confirmation if there is content. Return focus to the task list.

## 10. Confirm - `Confirm.dc.html`

**Route:** `/confirm/:action`
**Purpose:** one honest destructive confirmation for sleep, hibernate, restart, shut down,
disconnect, delete, and clear.

**Header:** back, title `Confirm power action`, subtitle `Desktop PC, cavelinux`. The subtitle names
the real device, not a hard-coded sample.

**Warning card:** `#FFF4E0`, radius 18 px, 20 px warning icon. Title names the action and device:
`Shut down cavelinux?` Body states the consequence: `Unsaved work on the PC may be lost.`

**Alternatives:** a quiet row `Sleep instead` / `Keeps the PC wakeable` with a `Sleep` action. Then
one row per remaining action, each with a one-line consequence:

- `Sleep` / `Keeps the PC wakeable`
- `Hibernate` / `Saves state and powers off`
- `Restart` / `Restarts the PC`

**Bottom bar:** `Cancel` secondary and `Shut down` danger, 46 px, equal width. The destructive
button repeats the verb. Cancel is the default focus.

**Behaviour:** no generic "Are you sure?". The screen cannot be dismissed by tapping outside for
shut down; Cancel and the named action are the only exits. The action returns a result and the
parent updates. If the PC is already offline, explain that the command cannot be delivered. The
copy and the chosen action change together; never show a stale verb.

**Motion:** the sheet content rises once, 300 ms. The danger button presses to .94. Reduced motion:
instant content, no rise.

## Cross-screen states

- First launch without a PC: Home without a PC.
- PC drops: Disconnected state with local actions still available.
- Library empty: share a link, not a blank page.
- No AI key: setup card in Ask.
- No tasks: "Nothing due today" with Add task.
- Search empty: recent and suggestions; no result: query + clear.
- Every list: loading skeleton, empty, error, offline, populated.
