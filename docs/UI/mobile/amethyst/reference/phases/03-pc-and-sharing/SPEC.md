# Phase 03 spec - screen by screen

All screens are 390 x 844 and use the shared header, sheet, grouped rows, segmented control, and
bottom action bar unless stated. Sample values from the export (`cavelinux`, 36 ms, 73%, 384 saved,
416 events) are placeholders until real data exists.

## Route map

| Screen | File | Route | Back target |
|---|---|---|---|
| Disconnected | `Disconnected.dc.html` | `/pc/disconnected` | Home, or the source screen |
| Clipboard | `Clipboard.dc.html` | `/pc/clipboard` | Home |
| Files | `Files.dc.html` | `/pc/files` | Home |
| PC files | `FilesPC.dc.html` | `/pc/files/pc` | Files |
| Nearby | `Nearby.dc.html` | `/pc/nearby` | Files |
| Photos | `Photos.dc.html` | `/pc/photos` | Home |
| Alerts | `Alerts.dc.html` | `/notifications` | Home |
| Messages | `Messages.dc.html` | `/messages` | Home |
| Chat | `Chat.dc.html` | `/messages/:id` | Messages or Alerts |
| Calls | `Calls.dc.html` | `/calls` | Home |
| Contacts | `Contacts.dc.html` | `/contacts` | Messages or Calls |
| Dial | `Dial.dc.html` | `/calls/dial` | Calls |
| Recorder | `Recorder.dc.html` | `/recorder` | Home |
| Timeline | `Timeline.dc.html` | `/timeline` | Home |
| Guide | `Guide.dc.html` | `/guide` | Home |

Source links are preserved as the intended flow. Where an action has no destination in the export,
this spec defines a local sheet or removes the action. Do not invent a second navigation system.

## Shared shell

- Header: `46px 16px 14px`, white on the sky gradient. 44 x 44 circular back button at
  `rgba(255,255,255,.2)`. Centred 18/600 title, 12/400 subtitle, 44 px right spacer or action.
- Sheet: white, top corners 24 px, `14px 16px 20px`, 12 px column gap. The sheet is the only
  scrolling region.
- Grouped rows: `#F5F7FB`, radius 20 px, `2px 14px`. Rows at least 58 px, 1 px `#E9EDF4` divider, no
  divider after the last row. 36 px white icon badge, 18 px accent icon, 14/600 title, 12/400 meta,
  12/600 trailing action.
- Segment: `#F1F3F8`, radius 16 px, 3 px padding, 4 px gap, 38 px segments, 12/600. Selected white
  with `0 3px 10px rgba(20,40,80,.09)`.
- Bottom bar: `10px 16px 20px`, white, 46 px actions, 16 px radius, 8 px gap.
- Offline is a state, not a toast-only event. Use the warning card and a stable banner where the
  whole screen depends on the PC.
- Every list needs loading, empty, error, offline, and populated states.

## 1. Disconnected - `Disconnected.dc.html`

**Route:** `/pc/disconnected`
**Purpose:** explain a lost PC, keep local work available, and recover without panic.

**Header:** back to Home. Title `Desktop PC`, subtitle `Disconnected, last seen 12 min ago`.

**Status card:** `#FFF4E0`, radius 18 px, 13 x 14 px, 20 px `lu-wifi-off` at `#111318`.
Title `PC isn’t reachable` 14/600. Body `It may be asleep or on another network.` 12/400 at
`#3D4450`.

**Actions:** equal-width 46 px buttons. `Wake PC` secondary, `Reconnect` primary.

- `Wake PC` sends Wake-on-LAN only when the PC advertises it. Show `Waking cavelinux` and a bounded
  wait. If unsupported, explain and offer Reconnect.
- `Reconnect` retries the session with visible progress. It does not open Home until the peer
  answers. On success, return to the previous screen with one confirmation.

**Offline list:** one grouped card with three rows.

1. `Clipboard history` / `Available offline` / `Open` -> Clipboard.
2. `2 files queued` / `Send when reconnected` / `View` -> Files.
3. `Connection doctor` / `Find the problem` / `Run` -> Doctor (Phase 05 stub until then).

**Behaviour:** auto-retry with capped backoff. Show the last attempt time and failure reason in
small text under the actions, not as a modal. Stop retrying on leave. If the PC returns, update the
state in place. Keep the local rows visible in every connection state. Do not dim the whole screen.

**States:** waking, reconnecting, wake unsupported, retry failed, still offline, returned, PC asleep.
If the PC is asleep rather than offline, say so when the state is known.

**Motion:** one status reveal, 200 ms. Reconnect spinner only during an attempt. No looping radar,
no pulsing background. Returned state resolves with a 180 ms fade, no full-page flash.

**Build note:** the export links `Wake PC` to `Connecting` and `Reconnect` to `Main`. Both are
wiring shortcuts; replace them with the real state transitions above.

## 2. Clipboard - `Clipboard.dc.html`

**Route:** `/pc/clipboard`
**Purpose:** the last 50 clips, encrypted on the phone, available across the paired devices.

**Header:** back to Home. Title `Clipboard history`, subtitle `Last 50 clips, encrypted on this
phone`.

**Search:** 48 px field, `#F1F3F8`, radius 16 px, placeholder `Search clipboard history`. Search is
local and debounced 120 ms. Clear action appears while typing.

**Image clip cards:** two cards in the export. White, radius 28 px, shadow
`0 6px 20px rgba(20,50,110,.07)`, 16 px padding.

- Meta `From cavelinux, yesterday` 12/400 muted.
- Preview slot 120 px (first) and 90 px (second), radius 16 px. Replace the blue block with the real
  image thumbnail or a marked placeholder. Do not draw a fake screenshot.
- Actions `Copy` primary, `Pin` and `Delete` secondary. Copy returns an image or URI where the
  platform supports it; otherwise offer Share or Save.
- Pinned clips sort first. Pin is a toggle and must show its state, not just a toast.

**Text rows:** grouped card after the image cards.

1. `Team sync moved to 4:00 PM` / `Text, from phone, 1 h` / `Copy`.
2. `https link` / `Link, from PC, 12 min` / `Copy`.

The clipped text itself is the row title when short. Long text uses two lines with ellipsis and a
detail sheet on tap. Do not expose a sensitive clip in the timeline.

**Bottom:** `Clear history` danger-soft `#FDECEC` / `#B42318`, and `Done` primary. Clear opens
`Confirm` with the count and states that pinned clips are also removed. Done returns to Home.

**Behaviour:** encrypt at rest with an OS-keystore key. Keep 50 unpinned clips, pinned exempt.
Capture is opt-in and paused for banking and password managers. Sync only over the paired encrypted
channel. Copy gives a check draw and a short toast. Delete is immediate with undo; do not confirm a
single delete. Search covers text and link rows; image search uses file name and source only.

**States:** no clips, no search results, locked encryption key, sync paused, PC offline, image
preview unavailable, clear in progress, cleared.

**Motion:** copy check draws once in 220 ms. Delete row exits with FLIP and an undo toast; no height
animation. Search results appear without stagger. Pin reorder uses FLIP. Reduced motion: instant
state change, no row travel.

## 3. Files - `Files.dc.html`

**Route:** `/pc/files`
**Purpose:** move files between phone, PC, and nearby devices with honest progress and recovery.

**Header:** back to Home. Title `Files`, subtitle `1 sending, 2 done`.

**Hero:** on the sky, centred. `68%` at 60/500, -0.05em, tabular, line-height 1. Below,
`design.zip, 12 MB/s` 14/600 white. The hero reflects the first active transfer. If none is active,
show the total queue or a calm idle line, not a fake percentage.

**Tabs:** `Transfers`, `PC files`, `Nearby`. Track 38 px, horizontally scrollable.

- `Transfers`: queue and history.
- `PC files`: opens `FilesPC`. This screen keeps only a short entry preview; the full browser lives
  on its own screen.
- `Nearby`: opens `Nearby`. This screen keeps only a short entry preview; the full device list lives
  on its own screen.

**Transfer rows:** grouped card.

1. `design.zip` / `68%, 12 MB/s, resumable` / `Pause`. Active row. Progress bar uses `scaleX`.
2. `video.mp4` / `Failed: connection lost` / `Retry`. Error icon, not a red row fill.
3. `holiday.jpg` / `Sent, verified` / `Open`. Check badge. Open uses the platform viewer.
4. `brief.pdf` / `Received from PC` / `Open`.
5. `Shared folders` / `2 visible on PC` / `Edit`. Opens the shared-folder sheet with add, remove,
   and permission state.

**Bottom:** `Send files` primary. Opens the document picker. A second entry for folder send lives in
the sheet or overflow, not in a second competing primary button.

**Behaviour:** one queue for all directions. Pause, resume, retry, cancel, open. Resume from stored
tokens. Verify with a checksum before `Sent, verified`. Queue offline sends with `Send when
reconnected`. Survive restart. Duplicate names prompt keep both, replace, or skip. Show bytes,
rate, and time remaining only when known. `Edit` on shared folders uses the system folder picker and
does not request broad storage access.

**States:** no transfers, all complete, paused, failed, offline queued, storage full, permission
denied, folder removed, unsupported file, nearby unavailable.

**Motion:** progress `scaleX` only. Percentage text updates at most four times per second and is
tabular. Row insert and remove use FLIP. Success check draws once. Tab change crossfades 120 ms.
No shimmer, no looping gradient, no width animation.

**Build note:** the export shows only the Transfers tab. The other two tabs must open real screens
or be hidden. An empty tab is not acceptable.

## 3a. PC files - `FilesPC.dc.html`

**Route:** `/pc/files/pc`
**Purpose:** browse the paired PC and download files over the same transfer engine.

**Header:** back to Files. Title `PC files`, subtitle `cavelinux, Documents`. The path is real; do not
hard-code the sample folder.

**Tabs:** `Transfers`, `PC files`, `Nearby`, with `PC files` active. The other tabs open their
screens.

**Browse:** section heading `Browse`, then a grouped card.

- `Documents` / `Home folder` / `Open`
- `Downloads` / `12 items` / `Open`
- `Projects` / `3 items` / `Open`
- `project-brief.pdf` / `2.4 MB, today` / `Download`
- `notes.txt` / `8 KB, yesterday` / `Download`
- `screenshot.png` / `1.1 MB, yesterday` / `Download`

Folders show an `Open` action; files show `Download`. Item counts and sizes are real. Use the file
type for the glyph, not a brand mark.

**Bottom bar:** `Select several` secondary and `Download` primary. The primary is disabled until at
least one file is selected. In selection mode, the count updates in place and the action reads
`Download 3 files`.

**Behaviour:** the header subtitle is the current breadcrumb; tapping it or the back control walks up
one folder. Folder access uses the paired connection, not broad phone storage. Multi-select supports
select all in the current folder. Downloads enter the transfer queue and survive restart. Show a
skeleton while a directory loads, an empty folder state, and a permission or offline explainer with
Retry. Sort by name, date, or size; persist the choice per PC. Do not preview unsupported file types;
offer download or open on the PC instead.

**States:** loading, empty folder, offline, permission denied, selection, downloading, queued,
failed, folder removed.

**Motion:** list rows enter once with a 40 ms stagger, max 5 steps. Selection check scales in 120 ms.
Download progress uses `scaleX`. Reduced motion: no stagger, instant selection.

## 3b. Nearby - `Nearby.dc.html`

**Route:** `/pc/nearby`
**Purpose:** send files to a phone or PC on the same network without pairing.

**Header:** back to Files. Title `Nearby devices`, subtitle `LocalSend, no pairing needed`.

**Tabs:** `Transfers`, `PC files`, `Nearby`, with `Nearby` active.

**Found:** section heading `Found`, then a grouped card with one row per device.

- `Living room PC` / `Same Wi-Fi` / `Send`
- `Asha’s phone` / `Same Wi-Fi` / `Send`
- `Work laptop` / `Same Wi-Fi` / `Send`

Each row has a device glyph, the device name, and the transport line. `Send` opens the document
picker and sends through the transfer engine.

**Footnote:** `Only devices on your network can see you. Visibility can be turned off in Settings.`
The visibility control is a real setting, not a dead sentence.

**Bottom bar:** `Send files` primary. It opens the picker before choosing a device, then asks which
nearby device to use.

**Behaviour:** discovery is opt-in and needs the local-network permission where the platform
requires it. Show a setup explainer, not an empty list, when discovery is off or denied. Device names
come from the peer, not a hard-coded list. Sending is direct and encrypted where the transport
supports it; otherwise say so before sending. A device that disappears mid-send follows the normal
transfer recovery path. Never scan the network silently. Visibility state must match Settings.

**States:** discovery off, permission denied, scanning, no devices, device found, sending, queued,
failed, device left, unsupported platform.

**Motion:** scanning uses one subtle pulse on the status line, not a looping radar. Rows enter once.
Reduced motion: static status text, no pulse.

## 4. Photos - `Photos.dc.html`

**Route:** `/pc/photos`
**Purpose:** choose photos from the phone and make them visible on the PC.

**Header:** back to Home. Title `Photos`, subtitle `Visible on your PC`.

**Tabs:** `All`, `Camera`, `Screenshots`, `Videos`. Same segmented control.

**Grid:** 4 columns, 3 px gap, 86 px tiles, 6 px radius. The export uses 24 flat colour blocks. Replace
them with real thumbnails or marked placeholders. Use lazy loading and reserve the tile size to keep
CLS at zero. Videos show a small duration badge and a play glyph.

**Selection:** the export's `Send selected` action has no visible selection state. Build it:

- Tap toggles a tile. Selected tile shows a 24 px check in a white circle plus a 2 px accent border.
- Long press enters selection mode; a header count and `Select all` appear.
- The bottom button reads `Send selected` when empty and `Send 3 selected` when items are selected.
  It is disabled when the count is zero.
- Selection survives filter changes only for visible items; clearing selection is explicit.

**Bottom:** `Send selected` primary. Opens a short sheet with destination, count, and a `Remove
location data` switch (on by default). Confirm sends through the transfer engine. If the PC is
offline, either queue with `Send when reconnected` or disable with an explanation; do not pretend it
sent.

**Behaviour:** request photo permission at first use with a reason. Support limited-access mode.
Send originals unless the user chooses compressed. Do not delete from the phone. No cloud upload.
The PC receives them in a `Phone photos` destination or the shared folder chosen in the sheet.

**States:** permission not granted, limited access, empty library, filter empty, selecting, sending,
queued offline, failed, PC offline, video unsupported.

**Motion:** selection check scales in 120 ms. Grid does not reflow on selection. Filter change
crossfades 120 ms or cuts. Bottom count updates in place. Sending shows a count and progress, not a
full-screen spinner. Reduced motion: instant selection, no scale.

**Accessibility:** the grid is a `grid` with each tile labelled by date, type, and selection state.
Do not use colour alone for selection. The bottom count is announced politely.

## 5. Alerts - `Alerts.dc.html`

**Route:** `/notifications`
**Purpose:** mirror phone notifications to the PC and act on them from the phone.

**Header:** back to Home. Title `Notifications`, subtitle `3 new, mirrored to PC`.

**Tabs:** `All`, `Chats`, `Codes`, `System`.

**Now:** section heading 16/600. Grouped card.

1. `Asha, chat app` / `Are we still on for 4?` / `Reply` -> Chat. Generic chat glyph; do not use a
   brand mark because the app is unnamed.
2. `Bank, code 4821` / `Ready to paste on PC` / `Copy`. Shield glyph. The code is hidden on the lock
   screen. Copy is explicit and never automatic. Do not add it to clipboard history by default.
3. `Delivery` / `Arriving in 8 minutes` / `Track`. Bell glyph. Open the delivery app intent if it
   exists; otherwise show a detail sheet with source and time, or remove the action.
4. `Desktop PC` / `Battery limit reached` / `Clear`. Battery glyph.
5. `Command finished` / `Build passed on PC` / `View`. Check glyph. Open the PC result if the
   integration provides one; otherwise show the notification detail sheet, not a dead button.

**Earlier:** section heading. Grouped card.

1. `Gallery` / `3 photos backed up` / `Open` -> Photos. Generic image glyph.
2. `Missed call, Ravi` / `WhatsApp, 2:14 PM` / `Call` -> Calls. Use the TheSVG `whatsapp` mark at
   14-16 px in the badge or beside the source label.

**Behaviour:** require notification access. Explain before opening Settings. Mirror only opted-in
apps. Exclude banking apps while Banking pause is active. Deduplicate by notification id. Mark read
on open, but keep the row until cleared. Actions map to real intents or local actions. Group by time
and source. A new notification while the screen is open inserts at the top with FLIP. Do not replay
the whole list.

**States:** notification access missing, no notifications, all read, filtered empty, mirroring
paused, PC offline, sensitive content locked, action unavailable.

**Motion:** new row FLIP, 180 ms. Bell rings once. Opening the screen has no entrance. Clear row
fades and collapses with FLIP. Reduced motion: instant insert and removal.

**Security:** no notification body in logs or analytics. OTP copy is a deliberate tap. Lock-screen
previews hide codes and message bodies. Banking pause wins over the mirroring setting.

## 6. Messages - `Messages.dc.html`

**Route:** `/messages`
**Purpose:** one inbox for phone conversations, mirrored to the PC when connected.

**Header:** back to Home. Title `Messages`, subtitle `2 unread`. Right 40 px plus button to
`Contacts`, `aria-label="New message"`.

**Tabs:** `All`, `Unread`, `Contacts`.

- `All`: every thread.
- `Unread`: unread only, with a real count.
- `Contacts`: switches to the contact list or pushes Contacts; do not duplicate a second contact
  design inside the tab.

**Rows:** grouped card.

1. `Asha` / `See you at four` / `2m` -> Chat.
2. `Ravi` / `Photo attached` / `18m` -> Chat. Image glyph.
3. `Meera` / `Can you send the brief?` / `1h` -> Chat.
4. `Bank` / `Statement is ready` / `3h` -> Chat. Shield glyph.
5. `Dad` / `Call me when free` / `Tue` -> Chat.
6. `Courier` / `Parcel at the gate` / `Mon` -> Chat.

Unread rows use a small accent dot or a 600-weight preview, not a coloured row background. The
timestamp is 12/400 muted and tabular. A source label appears only when the channel is known and
adds real information.

**Behaviour:** unified thread model with a channel adapter. Unread counts come from the store. Row
tap opens Chat at the last read position. Long press offers mark read, pin, mute, or delete with
undo. Search is available from the global Search route if not added here; do not add a second
search pattern that conflicts with it. Offline shows cached threads and a sync note.

**States:** no messages, no unread, permission denied for SMS, offline, sync error, empty filter.

**Motion:** no entrance on tab change. Unread dot fades 150 ms. Opening a thread uses the page push.
Mark-read does not move the row. Reduced motion: instant state change.

## 7. Chat - `Chat.dc.html`

**Route:** `/messages/:id`
**Purpose:** one conversation with honest send states, attachments, and offline queueing.

**Header:** gradient `linear-gradient(180deg,#1766CF,#3F8AE6)`, `44px 16px 14px`, back to Messages,
title `Asha` 18/600. Optional source label and call action only when the channel supports them.

**Thread:** bottom-aligned, 12 px padding, 8 px gap. Bubbles max 76%, radius 18 px, 10 x 14 px,
14/400.

- Left, white: `Here is the brief`.
- Left, white: `project-brief.pdf` with a file glyph and open action.
- Right, accent `#0A5FE0`, white: `Got it, sending photos now`.
- Left, white: `Are we still on for 4?`.
- Right, meta only: `3 photos queued until online` 12/400 muted.

Group consecutive messages by sender. Show a time or state on tap, not on every bubble. A date
separator appears when the day changes.

**Composer:** white bar, 8 x 10 px padding, 8 px gap. 44 px attach button, 44 px input prefilled
`Yes, see you`, 44 px send button with accent-soft fill. Attach opens photo, file, or location.
Send is disabled when the input is empty and no attachment is queued.

**Keyboard:** the export draws a fake keyboard. Remove it. Use the real system keyboard, keep the
composer above it, and preserve the thread scroll position. Do not fake key presses.

**Behaviour:** load around the last read message. Sending is optimistic with `sending`, `sent`,
`delivered`, `read`, and `failed`. A failed message keeps its content and offers retry or delete.
Offline messages queue and say `Queued until online`. Attachments queue with a removable chip.
Opening a PDF or image uses the platform viewer. Do not show a typing indicator unless the channel
provides one. Do not claim delivered without a receipt.

**States:** empty thread, loading, offline queued, failed send, attachment too large, blocked
contact, permission denied, channel unavailable, message deleted.

**Motion:** outgoing bubble enters 150 ms with 4 px lift; incoming 120 ms. New messages use FLIP if
the list shifts. No per-character text animation. Keyboard opening is platform-driven; the composer
must not jump. Reduced motion: fade only.

**Accessibility:** the message list is a polite live region for incoming messages. Each bubble has
sender and time in its accessible name. The attach and send buttons have labels.

## 8. Calls - `Calls.dc.html`

**Route:** `/calls`
**Purpose:** see the active call, route its audio, and call back from recents.

**Header:** back to Home. Title `Calls`, subtitle `1 missed`.

**Active call card:** `#E6F0FF`, radius 18 px, 13 x 14 px. 20 px phone glyph. Title
`Asha, 02:14` 14/600, subtitle `Ongoing, audio on PC` 12/400 at `#3D4450`. The timer is live and
tabular. If audio is on the phone, say `Audio on this phone`; do not leave a stale `PC` label.

**Actions:** four equal 46 px buttons, 8 px gap.

- `Mute` toggle, pressed state accent-soft.
- `Speaker` toggle that switches the audio route between PC and phone speaker. Label reflects the
  current route or the action; pick one and keep it consistent.
- `Hold` toggle with a clear held state and timer pause.
- `End` danger-soft `#FDECEC` / `#B42318`. Immediate, no confirmation, then show `Call ended`.

**Recent:** section heading. Grouped card.

1. `Ravi` / `Missed, WhatsApp, 2:14 PM` / `Call`. Use `whatsapp` brand mark.
2. `Meera` / `Outgoing, 4 min` / `Call`.
3. `Dad` / `Incoming, 12 min` / `Call`.
4. `Contacts` / `Search by name` / `Open` -> Contacts.
5. `Dial pad` / `Call any number` / `Open` -> Dial.

**Behaviour:** calls run on the phone network. Audio routes to the PC when connected and falls back
to the phone with a visible route change. The call survives PC loss. Mute and hold are real toggles.
The active card appears only for a real call. Recents come from the call log with permission.
Tapping `Call` starts a real call or opens the native dialer. A WhatsApp row opens the WhatsApp call
intent when installed; otherwise explain that WhatsApp is missing. Do not place a fake call.

**States:** no active call, incoming ringing, ongoing, held, muted, audio on phone, audio on PC,
ended, SIM absent, permission denied, WhatsApp unavailable.

**Motion:** equaliser only while active and unmuted, pause when held or ended. Incoming ring
animation only while ringing. Timer is not animated. End fades the card out 180 ms. No looping pulse
behind the whole screen. Reduced motion: static equaliser, instant route change.

**Safety:** emergency numbers always hand off to the native dialer. Never route emergency calls
through the PC or the app.

## 9. Contacts - `Contacts.dc.html`

**Route:** `/contacts`
**Purpose:** find a person and start a chat, with the PC sharing the same contact view.

**Header:** back to the source (Messages or Calls). Title `Contacts`, subtitle `Synced to your PC`.

**Search:** 48 px field, `#F1F3F8`, radius 16 px, placeholder `Search contacts`. Search by name and
number, debounced 120 ms, local. Clear action.

**Recent:** section heading. Grouped card.

1. `Asha` / `Mobile, +91 98765 43210` / `Chat`.
2. `Dad` / `Mobile` / `Chat`.
3. `Meera` / `Work` / `Chat`.
4. `Ravi` / `Mobile` / `Chat`.
5. `Courier` / `Mobile` / `Chat`.

Each row uses a 36 px white badge with `lu-user`. The trailing `Chat` opens or creates the thread.
Tapping the row opens a contact detail sheet with call, message, and share actions. Do not make the
whole row open a chat while the trailing action says the same thing.

**Behaviour:** request contacts permission at first use with a reason. Read-only sync to the PC;
editing stays in the system contacts app unless a real editor exists. Deduplicate by normalized
number. If permission is denied, allow manual number entry through Dial. Do not upload contacts to
an AI provider.

**States:** permission denied, no contacts, search empty, sync offline, duplicate merged, contact
deleted.

**Motion:** no entrance on search. Rows press to .98. Detail sheet rises 300 ms. Reduced motion:
no sheet travel.

## 10. Dial - `Dial.dc.html`

**Route:** `/calls/dial`
**Purpose:** place a call from the phone, with audio on the PC when connected.

**Header:** back to Calls. Title `Dial pad`, subtitle `Calls from this phone, audio on your PC`.

**Number display:** `+91 98765 43210` at 28/500, 0.04em, centred, 8 px vertical padding. As the user
types, format by locale. The display is tabular.

**Keypad:** 3 columns, 8 px gap, 64 px keys, radius 20 px, `#F5F7FB`, digits 24/500. `1` to `9`,
`*`, `0`, `#`. Add a backspace key and a clear-on-long-press affordance; the export omits backspace.
Long-press `0` inserts `+`. Optional DTMF tones respect the silent mode and can be disabled.

**Bottom:** `Call` primary, full width. Disabled until the number is valid. Opens the native call
flow with the audio route set to the PC when connected. If the PC is offline, call on the phone and
say so. Emergency numbers bypass the app and open the native dialer immediately.

**Behaviour:** support paste, edit, and delete. Validate length and country code without blocking
international numbers. Request phone permission on first call. Do not store the number in history
until the call starts. A failed call returns to Dial with the number intact.

**States:** empty number, invalid number, ready, calling, permission denied, no SIM, airplane mode,
PC offline, emergency handoff.

**Motion:** key press scale .94, 100 ms, optional haptic. No keypad entrance. No digit animation.
Reduced motion: no press scale, keep the haptic if enabled.

## 11. Recorder - `Recorder.dc.html`

**Route:** `/recorder`
**Purpose:** capture a voice note, mark it, and send it to the PC without losing the file.

**Header:** back to Home. Title `Voice recorder`, subtitle `Recording, 00:42`. The timer is live and
tabular. If paused, say `Paused, 00:42`.

**Current session:** grouped card.

1. `New voice note` / `Sends to PC when stopped` / `00:42`. Mic glyph with a level pulse only while
   recording.
2. `Marker 1` / `00:12` / `Rename`.
3. `Marker 2` / `00:31` / `Rename`.

Markers are added at the current elapsed time. Rename uses an inline sheet with the old name and a
Save action. Marker times are read-only and tabular. Do not fabricate a waveform.

**Earlier:** section heading. Grouped card.

1. `Meeting recap` / `3:10, on PC` / `Play`.
2. `Idea` / `0:48, queued` / `Play`.

Playback opens a small player with seek, pause, and a real duration. `on PC` means the file is
available on the paired device; it does not mean the local copy is gone.

**Bottom:** `Mark` secondary, `Stop and send` primary. The export styles the send as danger-soft;
that is wrong for a non-destructive action. Use primary. If the user chooses discard instead, that
action uses danger and `Confirm`.

**Behaviour:** record with microphone permission. Save locally first, then queue upload. If the PC
is offline, show `queued` and keep the local file. Background recording uses the platform foreground
service with a visible notification. A call or another audio session interrupts recording; keep the
partial file and explain. Renaming a marker is local. Deleting a marker is undoable. Do not record
calls. Do not upload without a user action.

**States:** permission denied, recording, paused, marker added, saving, queued offline, uploading,
on PC, failed upload, playback, storage low, interrupted by call.

**Motion:** mic level pulse while recording only. Marker add gives one 120 ms ring. Stop transitions
once. Player progress is `scaleX`. No fake waveform, no looping bars. Reduced motion: static mic
icon and a text `Recording` state.

## 12. Timeline - `Timeline.dc.html`

**Route:** `/timeline`
**Purpose:** a local, searchable record of what the phone and PC did together.

**Header:** back to Home. Title `Timeline`, subtitle `416 events, searchable on this phone`. The count
is real; use the sample only in the reference.

**Search:** add the field the export promises but does not draw. 48 px, `#F1F3F8`, radius 16 px,
placeholder `Search timeline`. Debounce 120 ms, local only. Clear action.

**Tabs:** `All`, `Files`, `Clipboard`, `Calls`.

**Events:** section heading `Today and earlier`. Grouped card.

1. `Screen mirroring` / `Sent to cavelinux` / `Now`. Video glyph.
2. `IMG_20261211_155506.jpg` / `Sent to cavelinux` / `1h`. File glyph.
3. `Copied link` / `From cavelinux` / `2h`. Clipboard glyph.
4. `Call with Asha` / `Audio routed to PC` / `3h`. Phone glyph.
5. `Screenshot.png` / `Received from PC` / `Yesterday`. Image glyph.
6. `Note` / `Typed on PC, saved here` / `Yesterday`. Message glyph.

Rows are read-only events. Tapping opens the related transfer, clip, call, or file if it still
exists; otherwise open a detail sheet with time and device. Do not show a dead chevron. Date groups
use `Today`, `Yesterday`, then a short date. Times are tabular.

**Behaviour:** local event store, not a second copy of the domains. Store metadata only: type,
title, device, time, and a reference id. Do not store full clipboard text or message bodies. Search
across title and detail. Filters update instantly. Retention is explicit, default 30 days, with a
clear action. `416` becomes the real count; zero shows an empty state.

**States:** empty, no results, filter empty, storage error, event source unavailable, cleared.

**Motion:** filter change instant or 120 ms crossfade. No list stagger on filter or search. No
infinite spinner; paginate or load in batches with a stable footer. Reduced motion: instant.

**Privacy:** local only. No analytics event includes the title or detail. Clearing timeline does not
delete the underlying files. Say that in the confirm copy.

## 13. Guide - `Guide.dc.html`

**Route:** `/guide`
**Purpose:** explain every feature and show the real permission state, not a marketing checklist.

**Header:** back to Home. Title `Features guide`, subtitle `Every feature, with live permission
badges`.

**Rows:** one grouped card, in this order.

1. `Control PC` / `Touchpad, air mouse, present, gamepad` / granted check -> Remote.
2. `Deck` / `Shortcuts and live PC info` / granted check -> Deck.
3. `Webcam and scanner` / `Phone as PC camera` / `Allow` -> Camera, with a camera permission
   prompt. After grant, replace with a check and keep the row linked.
4. `Sound` / `Phone as speaker or mic` / granted check. The export has no route; open an audio
   routing sheet or keep it informational with a status.
5. `Calls and SMS` / `Answer and reply on PC` / `Allow` -> Permissions. After grant, check.
6. `Clipboard and files` / `Send, receive, resume` / granted check -> Clipboard.
7. `Unlock PC` / `Fingerprint on this phone` / granted check -> unlock/security setup. The export
   links this row to `Banking`; fix the destination. Banking pause stays in Settings.
8. `Elevated control` / `Per-app windows, call audio` / `Set up` -> Permissions or the elevated
   setup sheet.

**Behaviour:** each row reads live state. `Allow` opens the OS prompt, then updates the badge in
place. Denied rows say `Open settings` and link there. A check is shown only for a verified grant.
`Set up` opens the required setup flow. Do not use a fake toggle. If the PC is offline, feature
rows still explain what the feature does; permission rows still work locally.

**States:** all granted, partial, denied, restricted, PC offline, unsupported on this device,
permission prompt in progress.

**Motion:** badge draw-on once on state change, 220 ms. Icons animate on press only, not at rest. No
entrance stagger. Reduced motion: static badge, no draw.

## Cross-screen states

- **PC drops:** every PC-dependent screen keeps local content, shows the offline state, and offers
  Disconnected. Do not replace the whole screen with an error.
- **PC returns:** update in place and preserve the route and scroll. One confirmation, no entrance
  replay.
- **Permission denied:** explain what is unavailable, keep the rest of the screen usable, and link
  to Settings. Never loop the OS prompt.
- **Empty:** say what is empty and the next action. Clipboard: copy something. Files: send a file.
  Photos: take or select a photo. Notifications: enable access. Messages: start a chat. Timeline:
  use the phone and PC. Guide: nothing is empty; show states.
- **Loading:** skeleton rows in the sheet, header stays. No white flash, no layout shift.
- **Error:** name the failed action and keep the user's input. Retry where safe.
- **Offline queue:** every queued item is visible, removable, and survives restart.
- **Sensitive data:** never in logs, analytics, timeline bodies, or lock-screen previews.

## Accessibility

- One `h1` per screen: the header title. Section headings are `h2` in order.
- Landmarks: `header`, `main`, and the bottom bar as `contentinfo` or a labelled region.
- Visible focus on every control. Focus returns to the trigger when a sheet closes.
- Tap targets at least 44 x 44 px. Text actions have 44 px minimum height even when the visible
  label is small.
- Segmented controls use `tablist`/`tab` or a radio group with arrow-key behaviour. Switches use
  `role="switch"` and `aria-checked`.
- The photo grid, keypad, and message list have explicit roles and labels. Do not make a grid of
  divs without semantics.
- Timers and live call state use `aria-live="off"` for the ticking value and a separate polite
  announcement for state changes, so screen readers are not flooded every second.
- Toasts use `role="status"`; errors use `role="alert"`. Only one toast at a time.
- Contrast: 4.5:1 for body, 3:1 for large text and UI boundaries. Check white on the sky at the
  actual gradient stop and muted text on `#F5F7FB`.
- Reduced motion is a complete state, not a disabled animation layer: all content remains visible
  and all actions remain available.

## Copy lock

Keep the exported copy exactly, including sentence case and curly apostrophes:

- `PC isn’t reachable`
- `Last 50 clips, encrypted on this phone`
- `1 sending, 2 done`
- `Send when reconnected`
- `3 new, mirrored to PC`
- `Are we still on for 4?`
- `3 photos queued until online`
- `Ongoing, audio on PC`
- `Calls from this phone, audio on your PC`
- `Recording, 00:42`
- `416 events, searchable on this phone`
- `Every feature, with live permission badges`
- `PC files`
- `LocalSend, no pairing needed`
- `Only devices on your network can see you.`
- `Select several`

Replace sample values with real data when available. Do not add exclamation marks, em dashes, or
filler marketing verbs.

## Data notes

- `Clip`: id, type (text, link, image), preview, full value or URI, source device, direction, time,
  pinned, sensitive.
- `Transfer`: id, file name, mime, bytes, transferred, rate, direction, state, resume token,
  checksum, error.
- `Notification`: id, app, package, title, body, time, actions, read, sensitive.
- `Conversation`: id, contact, channel, unread count, last message, updatedAt.
- `Message`: id, conversationId, direction, body, attachments, state, sentAt, readAt.
- `Call`: id, contact, number, direction, state, route (PC or phone), startedAt, muted, held.
- `Recording`: id, file, duration, markers, state (recording, saved, queued, uploaded), createdAt.
- `TimelineEvent`: id, type, title, detail, device, time, refId.
- `NearbyDevice`: id, name, transport, addressHash, lastSeen, state.
- `PcEntry`: path, name, type, bytes, modifiedAt, selectable.
- All lists have deterministic ordering. Do not reorder on every render.
- Real counts replace the sample 384/416/68%/73%/36 ms values. Never present sample data as live.
