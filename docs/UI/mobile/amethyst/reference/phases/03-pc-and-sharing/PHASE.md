# Phase 03 - PC and sharing

> Depends on: Phase 00, Phase 01, Phase 02.
> Screens: 15 - `Disconnected`, `Clipboard`, `Files`, `FilesPC`, `Nearby`, `Photos`, `Alerts`,
> `Messages`, `Chat`, `Calls`, `Contacts`, `Dial`, `Recorder`, `Timeline`, `Guide`.
> Shared dependencies: `Confirm` from Phase 02, `Doctor` and `Settings` from Phase 05,
> `Permissions` from Phase 01. Provide working stubs until those phases land.

## Outcome

The phone and the PC behave like one system without pretending the connection is always there.
This phase owns recovery, file movement, clipboard, notification mirroring, messages, calls,
recording, activity history, and the feature guide. Every action either works, queues with an
honest state, or explains why it cannot run. No dead buttons and no fake progress.

The tone stays calm. This is not a social network or a gaming dashboard. It is the private layer
between two devices the user owns.

## Build order

1. Shared state layer and the connection-aware action wrapper.
2. `Disconnected`: the recovery surface every other screen depends on.
3. `Files`: one transfer engine, resumable queue, checksum verification.
3a. `FilesPC`: remote directory browser, breadcrumbs, multi-select, download queue.
3b. `Nearby`: opt-in local discovery, device list, send through the same transfer engine.
4. `Clipboard`: encrypted local history and the copy bridge.
5. `Photos`: permission, selection, and send-to-PC.
6. `Alerts`: notification access, mirroring, per-app filters, actions.
7. `Messages` then `Chat`: inbox, thread, offline queue, attachments.
8. `Calls`, `Contacts`, `Dial`: telephony session, audio route, recents, contacts, keypad.
9. `Recorder`: local capture, markers, send to PC, playback.
10. `Timeline`: local event store, search, filters, retention.
11. `Guide`: live feature and permission status.
12. Cross-screen states, privacy audit, reduced-motion pass, 60 fps pass.

Build recovery and transfers first because several later screens reuse their state machines.

## Shared state and action contract

One store per domain, shared by every screen:

- `connection`: connected, degraded, reconnecting, disconnected, asleep. Includes latency, last
  seen, battery, capabilities.
- `transfers`: one queue for phone to PC, PC to phone, and nearby. Each item has direction, bytes,
  rate, state, resume token, checksum, and error.
- `clips`: text, link, and image clips with source, direction, time, pin state, sensitivity.
- `notifications`: mirrored items with source app, actions, read state, and sensitivity.
- `conversations`: threads with channel adapter, messages, attachments, and send state.
- `call`: active call, direction, audio route, mute, hold, timer.
- `recording`: session, elapsed, markers, save and upload state.
- `timeline`: local events derived from the domains above, not a second source of truth.
- `permissions`: notification access, photos, contacts, phone, microphone, nearby devices.

Rules:

- Resolve every action through one wrapper before running it:
  - phone-only action: run immediately;
  - PC action while connected: run and show working state;
  - PC action while offline: queue only when the action is safe to replay, otherwise explain and
    offer recovery;
  - destructive action: open `Confirm` with the action and device named;
  - missing permission: explain the reason, then open the OS prompt or Settings.
- Every async action has `idle`, `working`, `success`, and `error`. Success is shown only after the
  peer confirms, not when the button is pressed.
- Undo is preferred over confirmation for reversible actions: delete clip, clear notification,
  delete marker, remove queued photo. Confirmation is for irreversible actions: clear all
  clipboard history, discard a recording, end a call with unsaved notes, forget a PC.
- Cross-screen events are one-way: transfers, calls, and recordings write timeline events. Timeline
  does not mutate the source domain.
- Preserve route, scroll position, draft text, and selection when the user moves between these
  screens and Home.
- The PC name is data (`cavelinux` in the export). Never hard-code it into a second screen.

## Recovery contract

`Disconnected` is a state, not an error page.

- Show what still works offline: clipboard history, queued files, timeline, settings, local
  messages, recorder.
- Wake PC uses Wake-on-LAN only when the PC advertises the capability. Show `Waking cavelinux` while
  the magic packet is sent and a bounded wait begins. Do not navigate straight to `Connecting`.
- Reconnect retries the existing session with exponential backoff, capped. Show the attempt number
  and the last failure reason. Stop retrying when the screen is left.
- If the PC returns, replace the state in place and restore the user to the screen they were on,
  with one short confirmation. Do not replay the app entrance.
- If the PC stays offline, offer Connection doctor. Keep the offline actions visible.
- Never claim `Wake PC` succeeded when the device only sent a packet.

## Transfer contract

One engine powers `Files`, `Photos`, and recording upload.

- File picker uses the platform document picker. Folder access uses the system folder picker; no
  broad storage permission.
- A transfer can be paused, resumed, retried, cancelled, and opened. Resume uses a stored token, not
  a restart from zero.
- Progress is a `scaleX` transform on a track. The percentage uses tabular numbers and updates at a
  human rate, not every frame.
- Verify completed transfers with a checksum and label them `Sent, verified` only after the check.
- Offline sends enter the queue with `Send when reconnected`. They survive app restart.
- Duplicate names prompt for keep both, replace, or skip. Never silently overwrite.
- Errors name the cause: connection lost, storage full, file unavailable, permission denied,
  unsupported type. Each has a recovery action.
- `FilesPC` owns the remote browser. It lists real directories over the paired connection, supports
  multi-select, and sends downloads through the same queue. It does not request broad storage.
- `Nearby` has its own screen. Discovery is opt-in. If discovery or permission is unavailable, show
  an explainer with a setup action, not an empty list. Sending uses the same transfer engine.
- Open uses the platform viewer. If no viewer exists, offer share or save, not a broken preview.

## Clipboard contract

- History is encrypted at rest with an OS-keystore key. The header promise is literal:
  `Last 50 clips, encrypted on this phone`.
- Keep the 50 most recent unpinned clips. Pinned clips are exempt from the cap and shown first.
- Capture is opt-in per source. Do not capture from password managers, banking apps, or fields marked
  sensitive. Respect the Banking pause from Phase 04.
- Sync only over the paired encrypted channel. No clipboard content goes to a cloud service.
- Search is local and instant. No network call.
- Image clips copy as an image or URI where the platform supports it; otherwise offer share or save.
- Copy gives immediate tactile and visual feedback. Pin and delete are reversible; delete shows an
  undo toast.
- Clear history uses `Confirm`, names the number of clips, and states that pinned clips are also
  removed. It cannot be undone.
- Sensitive clips are not written to the timeline, logs, or crash reports.

## Notification and message contract

- Notification mirroring requires the OS notification-access grant. Explain why before sending the
  user to Settings, and show a useful screen when access is missing.
- Mirror only opted-in apps. Banking apps are excluded while the Banking pause is active.
- Group by app and time. Collapse duplicate updates for the same notification id.
- Actions map to real app intents or local actions: reply, copy code, call back, open, clear. If an
  action has no destination, open a detail sheet with source and time; do not present a dead button.
- Sensitive content is hidden on the lock screen and revealed only after unlock. Copying a one-time
  code is explicit and never automatic. Do not add sensitive codes to clipboard history by default.
- Messages use one thread model with a channel adapter. SMS, RCS, and supported app chats share the
  layout but keep their source label.
- Send is optimistic with visible `sending`, `sent`, `delivered`, `read`, and `failed` states. A
  failed send keeps the text and offers retry. Offline sends queue and say so.
- Attachments use the platform picker. Queued photos show a count and remain removable.
- Do not show a typing indicator unless the channel provides one. Do not fake delivery.
- The chat screen uses the real system keyboard. The exported keyboard drawing is reference only.

## Call contract

- Calls run on the phone network. Audio routes to the PC when connected and falls back to the phone
  with a visible route change. The call never drops because the PC did.
- Mute and hold are toggles with pressed state, not one-shot buttons. End is immediate and shows an
  ended state.
- The active timer uses tabular numbers and does not shift the layout.
- Emergency numbers always hand off to the native phone dialer. Never route an emergency call
  through the PC or the app.
- The dial pad needs a backspace control, long-press 0 for `+`, locale formatting, and a disabled
  Call button until the number is valid.
- Do not record calls. Do not imply recording.
- A WhatsApp row opens WhatsApp's call intent when installed; otherwise explain that the app is
  missing. Do not place a fake call.

## Capture and history contract

- Recording is local first. The timer and marker times are real. A call or another audio session can
  interrupt recording; handle the interruption and keep the partial file.
- `Stop and send` saves, then queues the upload. If the PC is offline, the note stays local and
  shows `queued`. Do not use danger styling for a non-destructive send.
- Playback has a real position, duration, and pause. Do not animate a fake waveform.
- Timeline is local to the phone. Search and filters run on device. The event count is the real
  stored count, not the sample `416`.
- Timeline stores metadata, not full clipboard or message bodies. If a preview is shown, it is
  redacted and the source can clear it.
- Retention is explicit. Settings owns the default; this phase provides the empty, filtered, and
  cleared states.

## Guide contract

- The guide is a live capability index, not a marketing page.
- Each row reads the real permission and pairing state. `Allow` opens the OS prompt; denied rows say
  `Open settings` and link there.
- A green check means granted and verified. Do not show a check for an unknown state.
- `Unlock PC` must open the unlock/security setup. The export links it to `Banking`; that is a
  wiring bug, not the intended destination.
- Every linked row opens the feature it names. `Sound` has no route in the export; open an audio
  routing sheet or keep it informational with a status, never a dead row.
- Permission state changes update in place with a short draw-on, not a full page reload.

## Permissions and privacy

| Permission | Why it is needed | Denied path |
|---|---|---|
| Notification access | Mirror notifications and actions to the PC | Explainer, open notification settings |
| Photos and videos | Select and send media to the PC | Explainer, open app settings, limited-access support |
| Contacts | Search contacts and start a chat or call | Explainer, open app settings, manual number entry |
| Phone | Place and receive calls, read the call state | Explainer, keep messaging and dial pad disabled |
| Microphone | Record voice notes and route call audio | Explainer, open app settings |
| Nearby devices | Discover a PC or phone on the local network | Explainer, fall back to paired PC only |

- Request permission at the moment of use, after a short reason. Never on first launch in a batch.
- Never log clipboard text, message bodies, notification text, phone numbers, or recording audio.
- Store secrets and encryption keys in the OS keystore.
- Strip photo location metadata by default when sending to the PC. State it in the send sheet.
- Provide a clear "pause mirroring" path. Banking pause must be visible when active.
- Emergency calling must remain available even when permissions or the PC connection fail.

## Icons

UI icons use AnimateIcons Lucide. Sizes: 18 px in 36 px row badges, 20 px in 44 px header buttons,
22 px in 48-56 px controls.

Core set for this phase: `lu-chevron-left`, `lu-wifi-off`, `lu-clipboard`, `lu-file`, `lu-folder`,
`lu-folder-open`, `lu-image`, `lu-upload`, `lu-download`, `lu-pause`, `lu-play`, `lu-refresh-cw`,
`lu-check`, `lu-bell`, `lu-bell-ring`, `lu-message-square`, `lu-phone`, `lu-phone-off`, `lu-mic`,
`lu-square`, `lu-trash-2`, `lu-pin`, `lu-copy`, `lu-search`, `lu-shield-check`, `lu-battery`,
`lu-monitor`, `lu-clock`, `lu-list-filter`, `lu-chevron-right`, `lu-delete`, `lu-user`,
`lu-volume-2`, `lu-lock`, `lu-usb`, `lu-keyboard`, `lu-send`, `lu-paperclip`, `lu-x`.

Brand marks from TheSVG only where the source names the product: `whatsapp` for the missed Ravi
call in `Alerts` and `Calls`. Do not add Instagram, Steam, or Google marks to this phase without a
named source. A generic chat, gallery, bank, or courier row keeps a Lucide glyph.

Fallbacks from `ICON-MAP.md` apply: `i-clipx` uses the static Lucide clipboard-x path, `i-off` uses
`lu-wifi-off` where available or the static path. Do not substitute a different metaphor.

## Motion

Required skills:

- `60fps-animation`: transfer progress, photo grid selection, recorder timer, call state. Only
  transform and opacity; no layout or paint per frame.
- `svg-animation`: copy check, success check, permission badge draw-on, Nova connection pulse.
- `page-transition-animation`: push into these detail screens, back to Home, nested Chat and Dial.
- `find-animation-opportunities`: audit before adding motion. High-frequency lists get none.
- `awwwards`: static composition, hierarchy, density, and state quality at 390 x 844.

Screen rules:

- Route push: 280-320 ms slide plus fade. Back: 220-280 ms, reverse. Reduced motion: 100 ms fade.
- First mount only: 60 ms row stagger, maximum five steps. Returning from a child screen does not
  replay it.
- `Disconnected`: one status reveal, no looping radar. The reconnect spinner runs only during an
  attempt. A returned connection resolves the state without a full-screen flash.
- `Files`: progress bars use `scaleX`; percentage text updates at most four times per second and is
  tabular. Row insert and removal use FLIP, not height animation. Success check draws once.
- `Clipboard`: copy feedback is a check draw plus a short toast. Delete uses FLIP and undo. Search
  results appear without stagger.
- `Photos`: selection check scales in 120 ms. The grid does not reflow on selection. Filter changes
  crossfade in 120 ms or cut instantly. Sending shows a progress count in the bottom bar.
- `Alerts`: new rows insert with FLIP. The bell rings once on a new notification. Opening the screen
  is not an entrance animation.
- `Messages`: rows settle 150 ms when a thread updates. Unread dots fade. No stagger on filter.
- `Chat`: outgoing bubble enters 150 ms, incoming 120 ms. No per-character text animation. The
  composer must not jump when the keyboard opens.
- `Calls`: equaliser only while the call is active and unmuted. Incoming ring animation only while
  ringing. Timer is tabular and not animated.
- `Dial`: digit press scale .94 plus optional haptic. No keypad entrance.
- `Recorder`: mic pulse only while recording. Marker add gives a single 120 ms ring. Stop and send
  transitions once. No fake waveform.
- `Timeline`: filter changes are instant or a 120 ms crossfade. No list stagger on filter or search.
- `Guide`: permission badge draws on state change. Icons animate on press, not at rest.

Hard rules: no animated width, height, top, left, margin, box-shadow, or background-size. No
infinite shimmer. One motion clock. Pause off-screen work. Reduced motion keeps all content and
removes travel, stagger, loops, and count-ups.

## Page transitions and navigation

- These are detail routes over the tab shell. Keep the back target visible; do not rely on edge
  swipe alone.
- `Chat` pushes from `Messages` and from an `Alerts` reply. Back returns to the exact source and
  scroll position.
- `Contacts` pushes from `Messages` (new message) and `Calls`. Back returns to that parent, not
  always to Home.
- `Dial` pushes from `Calls`; a completed call returns to `Calls` with the new recent entry.
- `Guide` is a cross-links hub. Each row pushes its feature; back returns to the guide.
- `Disconnected` may replace the Home state rather than stack. If the user came from Home, back
  returns to Home; if it was opened from a notification, back returns to the inbox.
- Deep links resolve to the same route and preserve the parent stack where possible.
- Do not animate the header separately from the sheet. The route moves as one surface.

## Font lock

Inter Tight only, weights 400, 500, 600, 700. No second family, no icon font, no synthetic bold.

- Header title 18/600; subtitle 12/400.
- Section heading 16/600.
- Row title 14/600; row meta 12/400; row action 12/600.
- Body and chat 14/400, 1.45-1.6 leading.
- File hero `68%` is 60/500, -0.05em, tabular. Do not use the 80 px Home hero here.
- Dial number 28/500, 0.04em, tabular. Keypad digits 24/500.
- Call and recorder timers use tabular numbers. Latency, sizes, and counts too.
- Inputs, buttons, and textareas explicitly inherit Inter Tight.
- Keep the exported sentence case and curly apostrophes in copy.

## Corrections to the export

These are deliberate implementation fixes, not edits to the reference files:

1. `Disconnected`: `Wake PC` must run a wake attempt, not link to `Connecting`. `Reconnect` must
   retry and resolve, not simply open `Main`.
2. `Photos`: the export shows `Send selected` but no selection state. Add selection, count, select
   all, and disabled-when-empty.
3. `Chat`: remove the drawn keyboard. Use the real system keyboard and safe area.
4. `Dial`: add backspace, long-press 0 for `+`, and native handoff for emergency numbers.
5. `Timeline`: the subtitle says searchable but the export has no field. Add search and a no-result
   state.
6. `Guide`: `Unlock PC` points at `Banking`. Wire it to unlock/security setup; keep Banking under
   Settings.
7. `Recorder`: `Stop and send` is styled as destructive. Use primary styling unless the action also
   discards the recording.
8. `Alerts`: `Track` and `View` have no destinations in the export. Resolve them to a real app
   intent or a local detail sheet; remove the action if neither exists.
9. `Files`: the `PC files` and `Nearby` tabs now open dedicated exported screens. Wire them to
   those routes and keep the transfer queue on `Files`; do not duplicate a browser or device list.
10. `Clipboard`: pin state is not shown. Add a pinned section and a visible pin toggle.

## Acceptance

- [ ] Every phase screen exists at its route and is reachable from Home and its parent.
- [ ] Wake, reconnect, offline, degraded, and returned states are real and reversible.
- [ ] Transfers pause, resume, retry, verify, and survive restart; progress is smooth at 60 fps.
- [ ] PC files browses real directories, selects several items, and downloads through the queue.
- [ ] Nearby discovers real devices, explains visibility, and sends without pairing.
- [ ] Clipboard is encrypted, capped at 50 unpinned, searchable, and clears only through Confirm.
- [ ] Photos selection works, sends through the transfer engine, and handles denied permission.
- [ ] Notification mirroring has an access explainer, per-app control, and sensitive-content rules.
- [ ] Messages and Chat queue offline, show honest send states, and use the real keyboard.
- [ ] Calls route audio correctly, survive PC loss, and never route emergency calls through the app.
- [ ] Dial has backspace, formatting, validation, and a disabled empty state.
- [ ] Recorder captures, marks, plays, and queues without data loss.
- [ ] Timeline searches and filters locally; counts are real; clear and empty states exist.
- [ ] Guide badges reflect real permissions and every row has a correct destination.
- [ ] WhatsApp is the only brand mark added in this phase, and only on the named rows.
- [ ] Every tap target is at least 44 x 44 px; no horizontal overflow at 390 px.
- [ ] Reduced motion removes travel, stagger, loops, and count-ups without hiding content.
- [ ] Inter Tight 400/500/600/700 is the only family on all 15 screens.
- [ ] Loading, empty, error, offline, denied, and success states exist for each list.
- [ ] Every screen in this phase is in the phase folder and all local links resolve.
