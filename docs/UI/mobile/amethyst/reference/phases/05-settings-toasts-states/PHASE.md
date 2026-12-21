# Phase 05 - Settings, toasts and states

> Depends on: Phase 00, Phase 01, Phase 02, Phase 03, Phase 04.
> Screens: 5 - `Settings`, `Doctor`, `Toasts`, `States`, `Shortcuts`.
> This is the final phase and the release gate. It exposes system state that the earlier phases
> create. It does not invent a second product.

## Outcome

Finish the cross-cutting surfaces that make the app feel trustworthy:

- one settings index that reaches every real setting and no dead row;
- one connection doctor that measures instead of decorating;
- one message system for toasts and Android notifications;
- one state system for waiting, empty, offline, denied, and error;
- one shortcuts surface for Quick Settings tiles, home widgets, the share sheet, and selected text;
- a full release audit of routes, type, icons, motion, accessibility, performance, and copy.

The screens in this phase are mostly system surfaces. The bar is not visual novelty. The bar is
truth, recovery, and consistency. A green check must mean a check passed. A switch must change the
thing it names. A toast must not claim a transfer completed before the PC acknowledged it. An empty
state must offer the next action.

Build this phase last because its content depends on earlier state:

- Settings subtitles depend on live permission counts, provider status, and PC status.
- Connection doctor depends on the real transport, TLS session, battery policy, USB state, and relay.
- Toasts are emitted by pairing, transfers, clipboard, calls, recording, security, and settings.
- States are reused by every screen built in Phases 01-04.
- Shortcuts depend on real commands, transfer, media sessions, and pairing.
- The final QA needs the whole app present.

## Build order

1. Settings primitives: section heading, grouped card, row, trailing action, switch row, back
   behaviour, live subtitle source.
2. Supporting settings panels: account and keys, library, tasks, PC detail, appearance.
3. Settings index and its routing.
4. Connection doctor: check model, runner, result states, relay confirmation, USB help.
5. Toast host and notification channels: global host, actions, durations, permission, privacy.
6. State primitives: status banner, empty state, error state, loading skeleton, precedence rules.
7. Retrofit the state primitives into Phases 01-04. Do not leave a screen with a blank failure path.
8. Shortcuts: Quick Settings tiles, widgets, share target, selected text menu.
9. Full release audit and sign-off.

Do not build the Settings index first in isolation. It links to panels that must exist, and a row
that says `Open` with nowhere to go is worse than no row.

## Settings information architecture

The export has three authored sections. Keep them. They map cleanly to user intent.

| Section | Contains | Rule |
|---|---|---|
| App | Account and keys, Library, Tasks | Content and providers that work without a PC |
| PC | Paired PC, Permissions, Connection, Widgets, PC phone toggles, Banking pause | Device, trust, and OS integration |
| General | Appearance, Toasts and notifications, Help and states | App-wide preferences and support |

Principles:

- Settings is an index, not an editor. A row either navigates, toggles, or opens a confirmation.
- `Open` is a promise. It always navigates. A row without a destination does not show `Open`.
- The whole row is the target, not just the title. Minimum 44 px, 58 px row height.
- Back returns to the previous screen through history. Do not hardcode `Main` as the back target.
- Subtitles are live or absent. `7 of 12 allowed` is read from the permission model. `cavelinux` is
  read from the paired PC. `Gemini, Composio, models` reflects the configured providers.
- A switch row has no `Open` and no chevron. A navigation row has no switch.
- Destructive rows use the shared `Confirm` screen and name the object and consequence.
- A setting that cannot work on this OS or device is disabled with the reason visible, not hidden
  without explanation and not shown as if it works.
- A change applies immediately, persists, and is reflected everywhere. Do not require a restart for
  theme, text size, reduced motion, notification preference, or shortcut state.
- The Settings sheet is the only scrolling region. Header and bottom safe area stay fixed.

### Supporting panels

These panels are small settings routes, not new artboards. Build them with the Phase 00 primitives.
They exist because the export links to several rows that have no destination.

| Route | Title | Content | Reuses |
|---|---|---|---|
| `/settings/account` | Account and keys | Provider list, masked keys, test, replace, remove, default model | Phase 01 provider rows, TheSVG marks |
| `/settings/library` | Library | Auto sync, sync on cellular, sync now, collections, default view, storage, clear cache | Phase 02 Library |
| `/settings/tasks` | Tasks | Microsoft To Do connection, account, default list, two-way sync, disconnect | Phase 01 Todo |
| `/settings/pc` | Paired PC | PC name, platform, connection, latency, battery, capabilities, wake, unpair | Phase 03 connection model |
| `/settings/appearance` | Appearance | Theme, text size, reduced motion, language availability | Phase 00 tokens |

Do not create a second settings design language for these panels. Same header, sheet, grouped rows,
and buttons.

### PC phone toggles

The row `Let the PC change phone toggles` is security-sensitive. The PC can change Do Not Disturb,
ringer, torch, and brightness only when the phone grants the required capability.

- Show a confirmation before enabling. Name the four capabilities and say `Only while connected`.
- Request the OS permission for each capability when it is first used. Do not bundle four OS prompts.
- If Do Not Disturb policy access is denied, that capability alone is unavailable. Keep the others.
- Torch only works while the app can hold the camera or a foreground service. Brightness is
  app-scoped unless the OS grants system write access. Do not claim system-wide control without it.
- Provide a detail sheet with one switch per capability and a `Revoke all` action.
- Log the last five PC changes locally with time and capability. Offer `View recent changes`.
- Turning the master switch off revokes everything immediately.
- If the PC requests a change while the feature is off, drop it and show one toast on the PC, not a
  stream of phone notifications.

## Connection doctor

The doctor diagnoses the transport. It does not decorate a connection.

### Check model

`DiagnosticCheck`:

- `id`: localNetwork, encryption, battery, usb, bluetooth, relay
- `label`, `detail`, `status`: pass, warn, fail, neutral, unknown, running
- `action`: optional `{ label, route }`
- `measuredAt`

### Rules

- Run checks against the real system. Never print `TLS 1.3`, `Unrestricted`, or `Ready` as static
  copy. Read the negotiated protocol, the OS battery policy, the USB state, and the Bluetooth
  adapter state.
- A check that cannot be measured is `Unknown` with an action, not a green check.
- Run checks on entry only when the last result is older than 30 seconds. Otherwise show the cached
  result and its timestamp.
- `Run again` reruns every check. Disable it while running and change its label to `Checking`.
- Run checks in parallel with a per-check timeout of 3 seconds and a total budget of 8 seconds.
  A timed-out check is `Unknown`, not a hang.
- Update rows in place. Do not reorder rows, change row heights, or move the bottom bar.
- Announce the summary and the changed failures through a polite live region. Do not announce every
  spinner tick.
- Cancel the run when the app backgrounds. Keep the last complete result and label it
  `Check paused`.
- The header subtitle shows `Last checked just now`, `Last checked 4 min ago`, or
  `Checking connection`. Use a real `<time>` value.
- `USB cable / Not plugged in / Help`: `Help` must be a real 44 px action that opens the USB help
  article. It is not a label. The row itself is not a link.
- `Mobile data relay`: off by default. Enabling opens a confirmation that explains that traffic
  leaves the local network, may use carrier data, and is slower. If enabling fails, revert the
  switch and say why. If the relay is unavailable in the region or plan, disable the switch with the
  reason.
- Battery: `Unrestricted` is a pass. `Optimized` is a warning with `Fix` that opens the OS battery
  settings. `Restricted` is a failure. `Unknown` is neutral with `Open settings`.
- Encryption: verify the certificate and the negotiated TLS version. `TLS 1.3` only when the session
  actually negotiated it. A relay that terminates TLS at a lower version must not inherit the local
  result.
- Local network: `Same network, direct` is a pass. `Relay, not local` is a warning even when the
  connection works. `Unreachable` is a failure with `Reconnect`.
- Bluetooth fallback: show `Ready` only when the adapter is present, enabled, and the PC is paired
  for the fallback. Otherwise `Off`, `Not paired`, or `Not available`.
- Result summary: `All checks passed`, `1 item needs attention`, or `Connection unavailable`.
  Keep the summary factual.

## Message system

The export shows a gallery of toasts and notification rows. Production needs a real system behind
the gallery.

### Toast host

- One global host mounted above the navigation layer. Any screen can publish a toast.
- One toast visible at a time. A new toast replaces the current one. Do not stack a tower.
- Default duration 3 seconds. A toast with an action stays 6 seconds. An error stays 6 seconds or
  until dismissed. Pause the timer on hover, focus, or screen-reader focus.
- Enter from the bottom edge, 220 ms, ease-out. Exit 160 ms. Move 16 px and fade. Do not bounce.
- Centre with `inset-inline: 0; margin-inline: auto; width: fit-content` and animate `translateY`.
  Do not animate a transform that also performs the centring. The export mixes `translate:-50% 0`
  with the animation and loses the centring.
- Dark surface `#111318`, white text, radius 16 px, 12 x 18 px padding, 8 px gap, shadow
  `0 10px 30px rgba(0,0,0,.25)`. The tinted success and error cards in the export are in-flow status
  cards, not the floating toast. Keep both, and do not confuse them.
- Text 14/600, maximum two lines. The object name goes on the second line at 12/400 if needed.
- Action is a 44 px target, white 12/600, separated by an 8 px gap. The whole toast is not the
  action.
- Dismiss by swipe, tap on the toast body, or Escape. A screen reader can reach the action and
  dismiss without waiting for the timer.
- `role="status"` and `aria-live="polite"` for neutral and success. `role="alert"` and
  `aria-live="assertive"` for errors. Do not move focus to a toast.
- A toast is transient feedback, not the only record. Failures also appear in Alerts, Timeline, or
  the relevant queue so the user can recover after the toast disappears.
- Deduplicate by event id. Do not show the same failure twice in two seconds.
- Never announce success before the PC acknowledges the operation.

### Actions

- `Retry` repeats the exact failed operation with its idempotency key. It does not create a duplicate
  transfer or a second command.
- `Undo` is available only for a reversible action and only inside its undo window. Clipboard undo
  restores the previous clipboard content only if it is still available. If not, say `Can't undo`.
- `Open` deep-links to the object, not to a generic list.
- `Send` in the ongoing notification sends the current clipboard once, after an explicit tap.
- `Answer` and `Decline` for a call act on the PC call session where supported. Otherwise open Calls
  on the phone. Do not claim the call was answered until the PC acknowledges it.
- `Unlock` opens the biometric confirmation. It never approves from the notification without
  authentication.
- Preview actions on the Notifications settings screen use sample data and are labelled as previews.
  They never touch a real transfer, clipboard, or PC command.

### Android notifications

Use four channels:

| Channel | Importance | Content | Actions | Privacy |
|---|---|---|---|---|
| Connection | Low | Ongoing connection, PC name, latency | Send clipboard | No clipboard content on lock screen |
| Transfers | Default | Sent, received, failed, queued | Retry, Open | File name only, no preview |
| Calls | High | Incoming call, caller, device | Answer, Decline, Open | Hide caller on lock screen by default |
| Security | High | Unlock request, banking pause | Open, Dismiss | No content on lock screen; biometric required |

Rules:

- The ongoing connection notification is required while a foreground service is active. It can be
  minimised but not removed. Say so when the user tries to turn it off.
- Update the existing notification. Do not post a new one for every latency change.
- Group transfer notifications. Summarise three or more as `3 transfers`.
- Do not notify for every clipboard sync. Notify on explicit send, failure, or a user-requested
  confirmation.
- Respect Do Not Disturb. Security notifications may bypass only if the user explicitly enables it.
- Ask for `POST_NOTIFICATIONS` when the user first enables notifications, with a reason. If denied,
  in-app toasts still work; show the denied row with `Fix`.
- Lock-screen previews default to hidden for calls, messages, clipboard, and security. Provide
  `Show sensitive content` as an explicit choice.
- Notification channels are immutable after creation. Provide `Manage in system settings`.
- Cancel the connection notification when the session ends. Do not leave a ghost `Connected`.
- Banking pause suppresses transfer and clipboard notifications except security and calls. It must
  not suppress the foreground-service requirement of an active capture.

## State system

The export shows seven status cards. Production needs three reusable forms and a precedence order.

### Forms

| Form | Use | Anatomy |
|---|---|---|
| Status banner | In-flow state above content | 13 x 14 px padding, radius 18, 20 px icon, 14/600 title, 12/400 body at `#3D4450` |
| Empty state | A surface with no content | 44-56 px soft icon badge, 18/600 title, 14/400 body, one primary action, optional text action |
| Error state | A failed operation or blocked capability | Same as empty, plus what was not changed and a recovery action |

Tone fills:

- Info `#E6F0FF`
- Warning `#FFF4E0`
- Error `#FDECEC`
- Success `#DFF5E8`

The icon inherits the text colour unless the tone needs a semantic colour. Never rely on the fill
alone; the title and body carry the meaning.

### Precedence

When more than one condition is true, show one primary state:

1. Permission or capability denied, when it blocks the whole surface.
2. Error that prevented the last action.
3. Offline, with cached content still visible below the banner.
4. Loading, with a skeleton that preserves the final layout.
5. Empty, when the source is genuinely empty.
6. No results, when a query or filter produced zero matches.
7. Content.

Do not stack three banners. If the surface can still show content, use one banner and keep the
content. If it cannot, use the full empty or error form.

### State catalogue

| State | Where | Tone | Action | Rule |
|---|---|---|---|---|
| `Syncing Library… / 12 of 384` | Library, sync panel | Info | `Sync now` when stalled | Counts are real and determinate. If the total is unknown, omit it. |
| `You're offline / Saves are kept and sync later.` | Global, Library, Files | Warning | `Retry` | Show queued count. Keep local content. Auto-retry on reconnect. |
| `Gemini key rejected / Update it in Settings.` | Ask, Setup, account panel | Error | `Update key` | Opens the account panel. Keep the user's draft. Test after save. |
| `Camera permission denied / Allow it to scan or use webcam.` | Scanner, Camera | Warning | `Open settings` | Offer the webcam or gallery fallback. Do not loop the OS prompt. |
| `Library is empty / Share a link to Amethyst to save it.` | Library | Info | `Share a link` | Optional `Search`. Never seed fake items. |
| `All tasks done / Nothing left for today.` | Tasks | Success | `Add task` | Only when the real list is empty. A filtered list says `No tasks match`. |
| `No results / Try a shorter search.` | Search, Library, Messages | Info | `Clear search` | Preserve the query until the user clears it. Show recents when empty. |

Additional required states, not drawn in the export:

- Loading: skeleton rows that match the final row height. No full-screen spinner on first load.
- Generic error: `Something went wrong` is not enough. Name the operation, say what was not changed,
  and offer `Retry`.
- PC offline: keep the layout, mark values stale, disable commands with a reason, offer `Reconnect`.
- No PC: local features stay available, with `Pair a PC` where the action needs one.
- Notification permission denied: in-app feedback still works; show `Fix` to the OS settings.
- Transfer failed: name the file, direction, and whether a partial file exists. Offer `Resume` or
  `Retry`, not both unless both are real.
- Sync conflict: show both versions and a choice. Do not silently overwrite.

Rules:

- Every state says what happened and what to do next.
- Every error says what was not changed.
- Preserve typed text, selections, and scroll position across a state change.
- A retry is idempotent. Do not duplicate a transfer or a command.
- Do not use celebration for a state that is merely filtered. `All tasks done` must be true.
- The States screen is a help article. It is reachable from Help and from relevant state cards.
  It is not a developer gallery in the production navigation.

## Shortcuts and OS integration

The export lists seven shortcuts. Each one needs a real platform integration and a fallback.

| Shortcut | Surface | Platform mechanism | Requirement | Fallback |
|---|---|---|---|---|
| Send clipboard | Quick Settings tile | TileService opens a small confirmation activity | Paired PC, clipboard readable in a focused activity | Open the app with the clipboard panel |
| USB only | Quick Settings tile | Transport policy toggle | USB connected, USB transport available | Disabled with reason |
| PC actions | Home widget | App widget with configurable actions | Paired PC | Widget shows `Pair a PC` |
| Now playing | Home widget | Media session via notification listener | Notification listener granted | Add disabled with `Grant access` |
| From PC | Home widget | App widget with recent received items | Paired PC | Empty widget with `Send from PC` hint |
| Share sheet | Android share target | `ACTION_SEND` / `ACTION_SEND_MULTIPLE` | None; pair to send | Queue and prompt to pair |
| Selected text menu | Text selection | `ACTION_PROCESS_TEXT` activity | None; pair to send | Hidden when the OS or app does not expose it |

### Add flow

- `Add` requests the system pin. On Android 13 and later, use the Quick Settings tile request API.
  For home widgets, use the launcher pin request.
- If the request succeeds, the row changes to `Added` with one check draw. The action becomes
  `Manage`, which opens the system surface or removes the shortcut.
- If the launcher or OEM does not support pinning, show step-by-step instructions. Do not fail
  silently.
- Disable `Add` when the shortcut is already present, unsupported, or missing a prerequisite. Show
  the reason in the subtitle.
- Reflect the actual OS state every time the screen resumes. Do not keep a local `Added` flag that
  disagrees with the system.

### Clipboard tile

Android 10 and later restricts clipboard reads to a focused app or the default input method. A
TileService does not have that focus.

- Tapping the tile opens a small confirmation activity with a preview of the current clipboard and
  one `Send` button.
- Do not read the clipboard inside the TileService in the background.
- Do not send automatically on tile tap. The preview is the consent.
- If the OS blocks the read, show `Open Amethyst to send clipboard`.
- Never log clipboard content. Never show it on the lock screen. Respect Banking pause.
- On Android 13 and later, the system clipboard overlay is expected; do not duplicate it.

### USB only

- Define it as `Use USB for this PC and turn off Wi-Fi and relay transports`.
- Require an authorised USB connection. If the cable is removed, turn the tile off and restore the
  previous transport policy.
- Explain that USB saves battery and avoids local network exposure, but can be slower on some cables.
- If the platform or PC does not support USB transport, disable the tile with `USB transport is not
  available on this PC`.

### Widgets

- PC actions: configurable from the widget. Destructive actions such as Sleep or Shut down open the
  confirmation activity. Never execute a power action directly from a widget tap.
- Now playing: show the real media session, title, artist, and play state. Request notification
  listener access with a reason. Do not fake a track.
- From PC: show the last three received items, with a privacy-safe label. Tapping opens Files. If the
  PC is offline, show the last synced items marked `Last received`.
- Widgets update on real events, not a polling loop. Respect battery and background limits.

### Share sheet and selected text

- The share target accepts text, one image, and multiple files. Show the PC picker, then send through
  the Phase 03 transfer engine.
- Offline shares queue and show a progress notification. Never auto-send later without the user's
  original share action.
- Limit file size before upload and explain the limit before the user waits.
- `Selected text menu` sends the selected text to the PC clipboard. It is user-initiated, so it may
  send immediately after the tap, with a toast. Do not read the clipboard to enrich it.
- Banking pause blocks both entry points with a clear message. Do not silently drop the share.
- The share target is not a clipboard monitor. It only receives content the user shares.

## Icons

UI icons use AnimateIcons Lucide. Use exact ids from `ICON-MAP.md`.

- Settings: `lu-chevron-left`, `lu-user`, `lu-book-open`, `lu-circle-check`, `lu-monitor`,
  `lu-shield-check`, `lu-wifi`, `lu-layout-grid`, `lu-smartphone`, `lu-lock`, `lu-sun`, `lu-bell`,
  `lu-circle-question-mark`, `lu-chevron-right`.
- Doctor: `lu-wifi`, `lu-shield-check`, `lu-power`, `lu-usb`, `lu-bluetooth`, `lu-cloud`, `lu-check`,
  `lu-triangle-alert`, `lu-refresh-cw`.
- Notifications: `lu-check`, `lu-triangle-alert`, `lu-clipboard`, `lu-monitor`, `lu-phone`,
  `lu-wifi-off`, `lu-lock`, `lu-send`, `lu-x`.
- States: `lu-cloud`, `lu-wifi-off`, `lu-triangle-alert`, `lu-shield-check`, `lu-book-open`,
  `lu-circle-check`, `lu-search`.
- Shortcuts: `lu-clipboard`, `lu-usb`, `lu-layout-grid`, `lu-music`, `lu-file`, `lu-send`,
  `lu-message-square`.

Sizes: 18 px in 36 px row badges, 20 px in 44 px header actions, 20 px in status cards, 44 px
minimum target. Keep 1.8 px stroke, round caps, `currentColor`.

Brand marks from TheSVG:

- `microsoft-todo` in the Tasks settings panel and the provider row where Microsoft To Do is named.
- `gemini-google`, `composio`, `openai`, `claude`, `openrouter`, `groq` in the Account and keys panel.
- Do not use a brand mark for `Account and keys` itself. The row is a system setting, not a provider.
- Do not recolour a multi-colour mark. Do not use a brand mark as a decorative background.

No emoji. No icon font. No hand-drawn brand marks. If an AnimateIcons id is missing from the
installed version, use the exact static Lucide path and record the fallback. Do not substitute a
different metaphor.

## Font lock

Inter Tight only, weights 400, 500, 600, 700. No second family on any screen, panel, toast,
notification preview, or widget.

- Header title 18/600, subtitle 12/400.
- Section heading 16/600.
- Row title 14/600, subtitle 12/400, trailing action 13/600.
- Settings switch rows have no text on the switch. The label is the row title.
- Doctor row title 14/600, detail 12/400, status word 12/600 if used.
- Toast text 14/600, secondary line 12/400, action 12/600.
- State card title 14/600, body 12/400. Full empty state title 18/600, body 14/400.
- Shortcut row title 14/600, subtitle 12/400, `Add` 13/600.
- Timers, counts, percentages, and permission counts use tabular numerals.
- Inputs, switches, and system panels explicitly inherit Inter Tight. Do not let an OEM font leak in.
- Text size setting may scale the scale tokens, but it must not change the family or the weight set.
  Test the largest setting with the longest translated string; no clipping.
- Language support is limited to scripts that Inter Tight covers. Do not add a language that
  requires a second family until that family is licensed and the type contract is revised.

## Motion

Required skills:

- `find-animation-opportunities`: audit before adding motion. Settings is a frequently used surface;
  most rows get no entrance animation at all.
- `60fps-animation`: toast host, doctor status changes, switches, Add to Added, state transitions.
  Transform and opacity only.
- `svg-animation`: the success check in `Added`, the doctor pass check, and the sync state. Draw
  once, keep the final frame, no loop.
- `page-transition-animation`: Settings index to panel, panel back, Help to States, notification
  action to its destination. No hard cut and no flashed outgoing content.
- `awwwards`: final composition, hierarchy, spacing, contrast, and state quality across all screens.

Keep:

- Row press: scale .98, 120 ms. Switch thumb: translate 250 ms, spring ease. Toast enter and exit.
- Doctor status crossfade 160 ms when a result changes. Spinner rotates only while a check is
  running and stops under reduced motion.
- `Add` to `Added`: check draws once over 240 ms, label changes in place. No scale bounce on the row.
- Status banner swap: fade and 4 px lift, 180 ms. Content below does not jump.
- Page transition: 250-300 ms enter, 180-220 ms exit. Settings panels share the detail transition.

Add only where it carries meaning:

- A check draw confirms a real passed check.
- A toast move confirms a message arrived from the bottom edge.
- A switch thumb confirms the state changed.
- A skeleton may pulse opacity while loading. No shimmer sweep, no gradient movement.

Reject:

- No entrance stagger on every visit to Settings. First mount may use one 150 ms fade, no row cascade.
- No looping icons in rows, headers, or status cards.
- No pulsing warning or error icons.
- No confetti for `All tasks done`.
- No animated numbers for permission counts or toggles.
- No hover glow, tilt, or shadow animation on rows.
- No animated `height`, `width`, `top`, `left`, `margin`, `box-shadow`, `filter`, or
  `background-size`. The export animates the sky with `background-size`; do not port that.
- No second clock. Use one animation driver.

Hard rules:

- Use `transform` and `opacity` only, plus `clip-path` where a shape reveal is required.
- Use one global toast host, not one per screen.
- Pause toast timers on hover and focus. Stop all motion when the app backgrounds.
- Reduced motion: toast fades with no travel, status changes instantly, check appears complete,
  spinner is static with text `Checking`, page transition is a short fade, switch snaps. All state
  remains visible.
- Test at 390 x 844 and 844 x 390. Settings and Doctor are portrait only; no rotation.

## Final release gate

This phase owns the final pass. Run it on a production build, not the dev server.

### 1. Route and link crawl

- Every one of the 56 exported screens has a route and is reachable through a real action.
- Every link in every source file has a destination or a deliberate stub. No `href="#"`, no empty
  handler, no dead `Open`.
- The four missing screens are built: Search, Item, NewCollection, AddTask. `Confirm` and `EditDeck` are exported references and must be wired to their real actions.
- Back always returns to the previous screen through history. No hardcoded `Main`.
- Deep links open the same route. A cold deep link to a detail screen has a valid back stack.
- 404 and error boundaries use the state system, not a blank screen.

### 2. Type audit

- Computed font-family is Inter Tight on every visible text node. No fallback on Latin text.
- Only weights 400, 500, 600, 700 are loaded and used. `font-synthesis: none`.
- No size drift outside the contract. No italic, condensed, expanded, or outlined text.
- Buttons, inputs, selects, text areas, and toasts explicitly inherit Inter Tight.
- Text size setting and 200% browser zoom do not clip a label or hide an action.
- Tabular numerals on counts, timers, latency, percentages, and storage.

### 3. Icon audit

- No raw exported inline `<svg class="i-*">` remains in the application tree. The export files keep
  theirs; the implementation does not.
- Every UI icon resolves to an AnimateIcons Lucide id or a documented static fallback.
- Every brand mark is a TheSVG asset, unmodified, with the correct viewBox and colours.
- No emoji, no icon font, no mixed families.
- Icon-only controls have an accessible name. Decorative icons are `aria-hidden`.
- Sizes follow the 18/20/22/26 table. Stroke is 1.8.

### 4. Motion audit

- Search the implementation for animated `width`, `height`, `top`, `left`, `right`, `bottom`,
  `margin`, `padding`, `box-shadow`, `filter`, and `background-size`. Zero hits in app code.
- One animation clock. No independent `requestAnimationFrame` loop alongside GSAP or WAAPI.
- Every animation has a reduced-motion branch. Verify with the OS setting and the in-app setting.
- Toast timer pauses on hover and focus. Toast does not steal focus.
- No animation replays on tab return or route back. Entrance motion is first mount only.
- 60 fps on a mid-range Android profile for Settings scroll, Doctor run, toast in/out, switch,
  shortcut add, and state transitions.
- No layout shift when a toast appears, a check completes, or a status banner replaces content.

### 5. State audit

- Loading, empty, no-results, offline, permission-denied, error, success, and stale states exist on
  every surface that can produce them.
- No blank screen. No infinite spinner without a timeout and a message.
- Every retry is idempotent. Every failure names what was not changed.
- Every permission denial has a path to Settings and an explanation of what still works.
- Empty vs filtered-empty vs no-results are visually and verbally distinct.
- State changes preserve typed text, selection, and scroll position.

### 6. Accessibility

- One `h1` per screen. Header title is the `h1`. Section headings are ordered.
- Landmarks: header, main, nav where present. `lang` on the root.
- Visible focus on every interactive element. Focus ring 2 px `#0A5FE0`, 2 px offset.
- All tap targets at least 44 x 44 px. Switch rows are fully tappable.
- Contrast 4.5:1 for body, 3:1 for large text and UI boundaries. Check muted text on `#F5F7FB`,
  white on the sky, and toast action on `#111318`.
- Switches use `role="switch"` and `aria-checked`. Segmented controls use tab semantics. Tabs use
  tab semantics.
- Toasts and async status use live regions. Errors use `role="alert"` without moving focus.
- No keyboard trap. Sheets return focus to the trigger.
- Reduced motion, 200% zoom, large text, and screen reader navigation all keep every action reachable.
- Run axe on every route. Fix serious and critical findings.

### 7. Performance

- Lighthouse mobile: FCP under 1.5 s, LCP under 2.5 s, CLS under 0.05.
- Initial route JS under 200 KB gzipped. Icons imported per file, not barrel imports.
- No layout thrash on scroll. No long task over 50 ms in the Settings or Doctor flow.
- Images lazy below the fold. Fonts self-hosted or `display=swap` with no invisible text flash.
- Doctor checks do not block the main thread. Use async work with timeouts.
- Toast host does not re-render the screen tree.

### 8. Content and copy

- Exported copy preserved where it is product copy. No lorem ipsum, no placeholder names in the
  shipped UI.
- Sentence case. No exclamation marks. No em dashes or en dashes in visible copy.
- No filler verbs: elevate, seamless, unleash, cutting-edge, revolutionise.
- Every number is real or clearly marked as sample. Sample `384`, `416`, `36 ms`, `73%` are not
  presented as live when the PC is disconnected.
- Every error says what was not changed and how to recover.
- Every empty state says what happened and what to do next.
- Toast text names the object and the outcome. `Sent` means acknowledged by the PC.

### 9. Reference integrity

- All 56 exported `.dc.html` files are present exactly once in their phase folders.
- `motion.css`, `motion.js`, `anime.umd.min.js`, and `_runtime/` are in `phases/00-foundation/`.
- `canvas.json` stays at the project root and points to every moved screen.
- Screen markup, inline styles, and visible copy are unchanged from the flat export. Only local
  `href` and `src` values were rebased for the phase layout.
- If a reference screen changed beyond those path attributes, stop and restore it before sign-off.
  Never edit the export to make the implementation easier.

### 10. Device checks

- 390 x 844 portrait on a mid-range Android phone.
- 844 x 390 landscape for PCScreen and Gamepad only.
- Android 13+ notification permission granted and denied.
- Android 10+ clipboard restriction path for the Quick Settings tile.
- Launcher that supports widget pinning and one that does not.
- USB connected, disconnected, and unauthorised.
- Local network, relay, and offline.
- Reduced motion on and off.
- Large text and 200% zoom.
- Light and dark system bars. The app itself remains the light design unless a verified dark theme
  exists.

## Corrections to the export

1. `Settings`: `Library` and `Appearance` show `Open` but have no destination. Add the real panels.
2. `Settings`: `Widgets and quick tiles` only links the title, not the row. Make the whole row a link.
3. `Settings`: `Paired PC` links to `Main`. It must open the PC detail panel, not the dashboard.
4. `Settings`: `Tasks` links to the onboarding `Todo` screen. Use the settings tasks panel in the
   same flow.
5. `Settings`: the PC phone-toggle switch has no explanation, permission, or per-capability control.
   Add the confirmation and the detail sheet.
6. `Settings`: `Account and keys` uses a person glyph and points to `Setup`. Use a key or provider
   glyph and open the account panel. `Setup` remains the onboarding route.
7. `Settings`: back is hardcoded to `Main`. Use history so a deep link and a Settings entry from a
   panel both return correctly.
8. `Doctor`: `Last checked just now` is static. Use a real timestamp and a real run.
9. `Doctor`: `Run again` has no behaviour. Implement the check runner, progress, timeout, and result
   states.
10. `Doctor`: `TLS 1.3`, `Unrestricted`, and `Ready` are printed as facts. Measure them. Unknown is a
    valid result.
11. `Doctor`: `USB cable / Help` is a text span. Make it a 44 px action that opens the USB article.
12. `Doctor`: the mobile data relay switch has no consent, cost, or privacy explanation. Add the
    confirmation and the revert path.
13. `Toasts`: the screen is a design reference exposed as a settings destination. Turn it into the
    Notifications settings screen, with the preview gallery and real preferences.
14. `Toasts`: the exported toast animation mixes centring and travel in one `translate`. Fix the host
    geometry. Keep the tinted cards as in-flow status cards.
15. `Toasts`: `Open`, `Retry`, and `Undo` are labels, not working actions. Wire real operations or
    label the rows as previews.
16. `Toasts`: no notification permission, channel, lock-screen, or DND behaviour is defined. Add it.
17. `States`: the gallery is a spec sheet, not a product state. Build the three reusable forms and
    apply them. The screen becomes a help article.
18. `States`: `All tasks done` must not fire for a filtered list. Add `No tasks match` as a separate
    state.
19. `Shortcuts`: every `Add` button is inert. Wire the tile and widget pin requests with fallbacks.
20. `Shortcuts`: a Quick Settings tile cannot read the clipboard in the background on Android 10+.
    Open a focused confirmation activity instead.
21. `Shortcuts`: `USB only` is undefined. Define the transport policy, the USB requirement, and the
    auto-off on unplug.
22. `Shortcuts`: `Now playing` needs notification listener access. Gate `Add` on the grant.
23. `Shortcuts`: `Share sheet` and `Selected text menu` need real OS components, not only switches.
    If the component is unavailable, disable the row with a reason.
24. `Shortcuts`: toggles must reflect the OS state on resume. Do not keep a local optimistic state.

## Acceptance

- [ ] Settings has three sections and every row navigates, toggles, or confirms. No dead `Open`.
- [ ] Account, Library, Tasks, PC, and Appearance settings panels exist and persist their values.
- [ ] `Permissions` count, PC name, provider summary, and connection status are live.
- [ ] PC phone toggles require confirmation, request per-capability access, and can be revoked.
- [ ] Connection doctor measures local network, TLS, battery, USB, Bluetooth, and relay.
- [ ] Doctor `Run again` completes within budget, times out unknown checks, and updates the timestamp.
- [ ] Relay enable explains cost and privacy, and reverts on failure.
- [ ] Toast host shows one toast, pauses on focus, supports actions, and never steals focus.
- [ ] Toast centring and travel are separate; reduced motion removes travel.
- [ ] Notifications settings exposes real preferences, permission state, channels, and lock-screen privacy.
- [ ] Notification actions are real: send, retry, undo, open, answer, decline, unlock.
- [ ] The three state forms are reusable and applied across Phases 01-04.
- [ ] All seven exported states have a real trigger, action, and recovery path.
- [ ] Empty, filtered-empty, and no-results are distinct.
- [ ] Shortcut `Add` pins a tile or widget, or shows instructions. State survives resume.
- [ ] Clipboard tile respects Android 10+ clipboard restrictions.
- [ ] USB only has a defined transport policy and turns off on unplug.
- [ ] Share sheet and selected text menu send through the transfer engine, queue offline, and respect
      Banking pause.
- [ ] Inter Tight 400/500/600/700 is the only family on all five screens and all settings panels.
- [ ] All icons are AnimateIcons or TheSVG. No raw export glyphs in the app.
- [ ] Reduced motion, large text, 200% zoom, and screen reader paths are complete.
- [ ] Route crawl, axe, Lighthouse, and the 60 fps checks pass.
- [ ] Layout check passes: 56 screens under `phases/`, every local link resolves or points to a
      planned missing screen, and only path attributes differ from the flat export.
