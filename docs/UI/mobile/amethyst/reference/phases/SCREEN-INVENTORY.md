# Screen inventory and phase sort

`Viewport` is the exported artboard. `Links` are the destinations present in the export; missing
destinations are listed in the missing screens table. Route names are recommendations, not requirements.

Every file in the tables below now lives in the phase folder for the section it appears under. The
`File` column shows the filename only; prepend the phase folder to get the current path. For example,
`01-start-and-setup/SkySplash.dc.html`. `manifest.json` and `canvas.json` hold the full paths.

## Phase 00 - Foundation

No screens. Owns the shared demo assets in `00-foundation/`: `motion.css`, `motion.js`,
`anime.umd.min.js`, and `_runtime/`. The reference canvas (`canvas.json`) stays at the project root
and points into every phase folder. These files describe the demo motion language; they are not
production code and must not be edited.

## Phase 01 - Start and setup

| Screen | File | Viewport | Purpose | Links |
|---|---|---|---|---|
| Splash | `SkySplash.dc.html` | 390 x 844 | Brand load, transition into onboarding | none |
| Welcome | `SkyOnboarding.dc.html` | 390 x 844 | Choose PC pairing or phone-only setup | Pair, Setup |
| Pair | `Pair.dc.html` | 390 x 844 | QR camera scan with torch and code fallback | Code, Help, SkyOnboarding |
| Code | `Code.dc.html` | 390 x 844 | Confirm the six-digit code shown on the PC | Connecting, Pair, PairFail |
| Connecting | `Connecting.dc.html` | 390 x 844 | Import progress, cancel, continue | Code, Permissions, SkyOnboarding |
| Pair failed | `PairFail.dc.html` | 390 x 844 | Diagnose a failed pairing without losing state | Pair, Doctor, Setup |
| Setup | `Setup.dc.html` | 390 x 844 | Required and optional provider checklist | Gemini, Drive, Todo, Models, Help, Permissions, SkyOnboarding |
| Gemini key | `Gemini.dc.html` | 390 x 844 | Step 1 of 4, store a Gemini API key | Drive, Setup, Help |
| Google Drive | `Drive.dc.html` | 390 x 844 | Step 2 of 4, connect Drive through Composio | Todo, Gemini, Help |
| Microsoft To Do | `Todo.dc.html` | 390 x 844 | Step 3 of 4, optional task access | Models, Drive, Help |
| Chat models | `Models.dc.html` | 390 x 844 | Step 4 of 4, add model providers | Done, Todo, Help |
| Done | `Done.dc.html` | 390 x 844 | Confirm setup and open the app | Main, Models, Pair |
| Permissions | `Permissions.dc.html` | 390 x 844 | Explain and request 12 phone permissions | Main, Settings |
| Help | `Help.dc.html` | 390 x 844 | Setup answers and support entry | Pair, SkyOnboarding, MainNoPC, Doctor |

## Phase 02 - The four tabs

| Screen | File | Viewport | Purpose | Links |
|---|---|---|---|---|
| Home | `Main.dc.html` | 390 x 844 | Connected PC dashboard, all quick actions | 22 destinations, see note |
| Home, no PC | `MainNoPC.dc.html` | 390 x 844 | Offline-capable home before pairing | Main, Settings, Pair, Code, Library, Ask, Tasks, Search, NewCollection, AddTask |
| Library | `Library.dc.html` | 390 x 844 | Saved links, videos, games, collections | Search, Item, NewCollection, Settings, Main, Ask, Tasks |
| Ask | `Ask.dc.html` | 390 x 844 | Gemini chat over the user's saved context | Ask, Library, Tasks, Settings, Main |
| Tasks | `Tasks.dc.html` | 390 x 844 | Local and Microsoft To Do task list | AddTask, Ask, Library, Main |
| Confirm | `Confirm.dc.html` | 390 x 844 | Power-action confirmation with alternatives and consequences | Main |

`Main` links to: Alerts, Ask, Camera, Chat, Clipboard, Confirm, Deck, Desk, Disconnected, Files,
Library, Main, Mirror, Pair, Permissions, Recorder, Remote, Scanner, Search, Settings, Tasks,
Timeline.

## Phase 03 - PC and sharing

| Screen | File | Viewport | Purpose | Links |
|---|---|---|---|---|
| Disconnected | `Disconnected.dc.html` | 390 x 844 | Explain a lost PC and offer offline recovery | Clipboard, Files, Doctor, Connecting, Main |
| Clipboard | `Clipboard.dc.html` | 390 x 844 | Encrypted clipboard history across devices | Main |
| Files | `Files.dc.html` | 390 x 844 | Transfer queue, PC browsing entry, shared folders | Main, FilesPC, Nearby |
| PC files | `FilesPC.dc.html` | 390 x 844 | Browse and download files from the paired PC | Files, Main, Nearby |
| Nearby | `Nearby.dc.html` | 390 x 844 | Send files to nearby devices without pairing | Files, FilesPC, Main |
| Photos | `Photos.dc.html` | 390 x 844 | Select phone photos to show on the PC | Main |
| Alerts | `Alerts.dc.html` | 390 x 844 | Mirrored notifications with actions | Chat, Calls, Main |
| Messages | `Messages.dc.html` | 390 x 844 | Conversation list, unread filter | Chat, Contacts, Main |
| Chat | `Chat.dc.html` | 390 x 844 | One conversation with attachments and offline queue | Messages |
| Calls | `Calls.dc.html` | 390 x 844 | Active call audio on PC and recent calls | Contacts, Dial, Main |
| Contacts | `Contacts.dc.html` | 390 x 844 | Synced contacts with search and chat entry | Chat, Messages |
| Dial | `Dial.dc.html` | 390 x 844 | Dial pad for calls routed through the PC | Calls |
| Recorder | `Recorder.dc.html` | 390 x 844 | Voice notes, markers, send to PC | Main |
| Timeline | `Timeline.dc.html` | 390 x 844 | Searchable local activity history | Main |
| Guide | `Guide.dc.html` | 390 x 844 | Feature guide with permission badges | Main, Remote, Deck, Camera, Clipboard, Permissions, Banking |

## Phase 04 - Camera, mirroring and control

| Screen | File | Viewport | Purpose | Links |
|---|---|---|---|---|
| Camera | `Camera.dc.html` | 390 x 844 | Phone as PC webcam, zoom, torch, scanner switch | Main, Help, Photos, Scanner |
| Scanner | `Scanner.dc.html` | 390 x 844 | Document capture with automatic edges | Camera, Photos, Help, Toasts |
| Mirror | `Mirror.dc.html` | 390 x 844 | Live phone screen on PC and capture controls | Main |
| Remote | `Remote.dc.html` | 390 x 844 | Touchpad, keyboard, dictate, air mouse and presenter entry | Main, AirMouse, Present, PCScreen |
| Air mouse | `AirMouse.dc.html` | 390 x 844 | Gyroscope pointer with speed, clicks, recenter, scroll | AirMouse, PCScreen, Present, Remote |
| Present | `Present.dc.html` | 390 x 844 | Slide control, speaker notes, laser, black screen, timer | AirMouse, Present, Remote |
| PC screen | `PCScreen.dc.html` | 844 x 390 | Full-screen live PC view with floating controls | Main |
| Deck | `Deck.dc.html` | 390 x 844 | PC control deck: metrics, media, capture, system | Main, DeckApps, DeckStream, DeckSystem, EditDeck |
| Deck, apps | `DeckApps.dc.html` | 390 x 844 | App launcher grouped by work, chat and mail, media | Deck, DeckStream, DeckSystem, EditDeck |
| Deck, stream | `DeckStream.dc.html` | 390 x 844 | Stream scenes, audio sources, live and recording controls | Deck, DeckApps, DeckSystem, EditDeck |
| Deck, system | `DeckSystem.dc.html` | 390 x 844 | Power, sound, display, capture and wake controls | Deck, DeckApps, DeckStream, EditDeck |
| Gamepad | `Gamepad.dc.html` | 844 x 390 | Landscape game controller surface | Main |
| Desk | `Desk.dc.html` | 390 x 844 | Always-on desk clock and wake control | none |
| Banking | `Banking.dc.html` | 390 x 844 | Pause automation around banking apps | Settings |
| Edit deck | `EditDeck.dc.html` | 390 x 844 | Reorder groups, add keys, toggle gauges and volume | Deck, DeckApps, DeckStream, DeckSystem |
| Apps | `Apps.dc.html` | 390 x 844 | Manage phone app windows on the PC | Mirror |

## Phase 05 - Settings, toasts and states

| Screen | File | Viewport | Purpose | Links |
|---|---|---|---|---|
| Settings | `Settings.dc.html` | 390 x 844 | App, PC, and general settings index | Setup, Todo, Main, Permissions, Doctor, Shortcuts, Banking, Toasts, States |
| Connection doctor | `Doctor.dc.html` | 390 x 844 | Diagnose network, encryption, battery, USB, relay | Settings |
| Toasts | `Toasts.dc.html` | 390 x 844 | Toast and Android notification reference | Settings, Banking, Disconnected |
| States | `States.dc.html` | 390 x 844 | Waiting, empty, denied, and error states | Settings |
| Shortcuts | `Shortcuts.dc.html` | 390 x 844 | Widgets, quick tiles, share sheet, selected text | Settings |

Production route changes for this phase are listed in `05-settings-toasts-states/SPEC.md`:
`Toasts` becomes notification settings, `States` becomes a Help article, and Settings rows without
a destination get real settings panels.

## Missing screens

| Missing file | Phase | Required behaviour |
|---|---|---|
| `Search.dc.html` | 02 | Universal search across Library, Tasks, Messages, Settings, and commands. Recent searches, grouped results, empty and no-result states. |
| `Item.dc.html` | 02 | Saved item reader. Title, source, author, date, tags, body or transcript, save/collection actions, open original, resume progress. |
| `NewCollection.dc.html` | 02 | Name, optional colour or icon, create, cancel. Used from Library and no-PC home. |
| `AddTask.dc.html` | 02 | Title, note, list, due date, priority, save. Works locally when Microsoft To Do is not connected. |

## Source characteristics worth preserving

- The canvas groups screens into five authored sections. The phase order follows that grouping,
  with a foundation phase inserted before it.
- 54 screens are portrait 390 x 844. `PCScreen` and `Gamepad` are landscape 844 x 390.
- All 56 screens use Inter Tight 400/500/600/700.
- All 56 screens use the same header and sheet grammar, except the camera, scanner, pair, desk,
  splash, and landscape screens.
- The export uses sample identity `cavelinux`, sample battery 73%, sample latency 36 ms, sample
  counts 384 saved and 416 timeline events. Keep them as sample data until real data exists.
- The export uses coloured blocks and gradients for photos and thumbnails. Replace them with real
  images or clearly marked placeholders in the implementation.
