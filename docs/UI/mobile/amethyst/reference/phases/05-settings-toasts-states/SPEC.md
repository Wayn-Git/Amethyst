# Phase 05 spec - screen by screen

All five screens are 390 x 844 portrait. Shared header, sheet, grouped rows, buttons, switches, and
type contract apply unless stated. Sample values are placeholders for real state.

The export calls two screens `Toasts` and `States`. In production they are the Notifications settings
screen and a Help article. The visual language stays; the information architecture becomes honest.

## Route map

| Screen | File | Route | Back target |
|---|---|---|---|
| Settings | `Settings.dc.html` | `/settings` | Previous screen, via history |
| Connection doctor | `Doctor.dc.html` | `/settings/doctor` | Settings |
| Toasts / Notifications | `Toasts.dc.html` | `/settings/notifications` | Settings |
| States / Help article | `States.dc.html` | `/help/states` | Help |
| Shortcuts | `Shortcuts.dc.html` | `/settings/shortcuts` | Settings |

Supporting settings routes, built with the same primitives:

| Route | Title | Back |
|---|---|---|
| `/settings/account` | Account and keys | Settings |
| `/settings/library` | Library | Settings |
| `/settings/tasks` | Tasks | Settings |
| `/settings/pc` | Paired PC | Settings |
| `/settings/appearance` | Appearance | Settings |

## Export links versus production routes

| Export link | Production route | Change |
|---|---|---|
| Settings -> `Setup.dc.html` | `/settings/account` | The row is account and keys, not onboarding |
| Settings -> `Todo.dc.html` | `/settings/tasks` | Provider management in a settings context |
| Settings -> `Main.dc.html` (Paired PC) | `/settings/pc` | The dashboard is not PC management |
| Settings -> `Permissions.dc.html` | `/permissions` | Keep |
| Settings -> `Doctor.dc.html` | `/settings/doctor` | Keep |
| Settings -> `Shortcuts.dc.html` | `/settings/shortcuts` | Keep, whole row |
| Settings -> `Banking.dc.html` | `/settings/banking` | Keep |
| Settings -> `Toasts.dc.html` | `/settings/notifications` | The gallery becomes real settings |
| Settings -> `States.dc.html` | `/help` then `/help/states` | A help article, not a settings page |
| Settings back -> `Main.dc.html` | history back | No hardcoded tab |
| Toasts -> `Banking.dc.html` | biometric confirmation | An unlock request is not a banking setting |
| Toasts -> `Disconnected.dc.html` | reconnect action, then `/pc/disconnected` | Retry first, explain on failure |
| Doctor back -> `Settings.dc.html` | history back | Keep the source |
| States back -> `Settings.dc.html` | `/help` | The article belongs to Help |

## 1. Settings - `Settings.dc.html`

**Route:** `/settings`
**Purpose:** one index for app, PC, and general preferences.

**Header:** sky gradient, `46px 16px 14px`. Left 44 px back button, `rgba(255,255,255,.2)`, 20 px
`lu-chevron-left`. Centre `Settings` 18/600 and `One place for everything` 12/400. Right 44 px
spacer. Back uses history.

**Sheet:** white, radius 24 px top corners, `14px 16px 20px`, column gap 12 px. It is the only
scrolling region.

**Section headings:** 16/600, `margin: 6px 2px -2px`.

**Grouped cards:** `#F5F7FB`, radius 20, padding `2px 14px`. Rows at least 58 px, gap 14 px, 1 px
`#E9EDF4` divider, none after the last row. Whole row is the target.

**Row anatomy:** 36 px white circle badge with an 18 px accent icon; title 14/600; subtitle 12/400
`#5B6270`, one line, ellipsis; trailing 13/600 `#0A5FE0` action or a 44 x 26 switch.

### App

| Row | Subtitle | Trailing | Action |
|---|---|---|---|
| Account and keys | Gemini, Composio, models | Open | `/settings/account` |
| Library | Sync, collections, view | Open | `/settings/library` |
| Tasks | Microsoft To Do | Open | `/settings/tasks` |

- `Account and keys` uses `lu-key-round`, not `lu-user`. The row is credentials, not a profile.
- The subtitle is a summary of configured providers, not a fixed string. If no provider is set,
  `No keys yet`.
- `Tasks` shows the provider state: `Microsoft To Do`, `Not connected`, or `Reconnect needed`.
  Use `lu-circle-check` in the row; the official `microsoft-todo` mark belongs in the panel.

### PC

| Row | Subtitle | Trailing | Action |
|---|---|---|---|
| Paired PC | cavelinux | Open | `/settings/pc` |
| Permissions | 7 of 12 allowed | Open | `/permissions` |
| Connection | Doctor, mobile data, USB | Open | `/settings/doctor` |
| Widgets and quick tiles | Add shortcuts | Open | `/settings/shortcuts` |
| Let the PC change phone toggles | DND, ringer, torch, brightness | Switch, on | Confirmation, then detail |
| Unlock and banking pause | Security | Open | `/settings/banking` |

- `Paired PC` shows the real PC name. No PC: `No PC paired`, `Pair` action -> `/pair`.
- `Permissions` count is `allowed of total`, read live. If a permission is restricted, the count
  still reflects the model. Tapping opens the permission list with the denied rows first.
- `Widgets and quick tiles`: the whole row is a link. The export only wraps the title, which makes
  most of the row dead.
- `Let the PC change phone toggles` is not a normal preference. Tapping the row or switch opens the
  confirmation sheet. The switch does not flip until the user confirms.
- `Unlock and banking pause` groups two related security behaviours. Keep the label; the panel
  explains both.

#### PC toggles confirmation

Bottom sheet, radius 24 top, 16 px padding, 12 px gap.

- Title `Let the PC change phone toggles?` 18/600.
- Body: `The PC can change Do Not Disturb, ringer, torch, and brightness while connected. You can
  revoke any of these later.`
- Capability list with four rows and switches: Do Not Disturb, Ringer, Torch, Brightness.
- A note: `Some capabilities need a system permission. You will be asked when you first use them.`
- Buttons: `Cancel` secondary and `Allow` primary. `Allow` enables only the capabilities that are
  available; unavailable ones stay off with a reason.
- If the user denies the OS permission, keep the master switch off for that capability and show
  `Permission needed` with `Fix`.
- After enabling, show one toast `PC can change phone toggles` with `Manage`. Do not toast on every
  later change. Log changes in the detail sheet.

### General

| Row | Subtitle | Trailing | Action |
|---|---|---|---|
| Appearance | Theme and language | Open | `/settings/appearance` |
| Toasts and notifications | Preview | Open | `/settings/notifications` |
| Help and states | Empty, offline, errors | Open | `/help` |

- `Appearance` has no destination in the export. Build the panel.
- `Toasts and notifications` opens the Notifications settings screen. `Preview` is accurate because
  the screen contains live toast previews.
- `Help and states` opens the Help hub. The States article is linked from Help under
  `States you may see`. Do not expose a design gallery as a top-level setting.

### States and behaviour

- **Default:** live values, all rows enabled.
- **No PC:** Paired PC, Connection, and PC toggles show `No PC paired` and route to pairing or are
  disabled with a reason. Permissions, Appearance, Notifications, Help, and Banking remain.
- **Provider error:** Account and keys subtitle becomes `Action needed`, with a red dot if the row
  supports one. Do not turn the whole row red.
- **Offline:** rows still open. Settings must work offline.
- **Pressed:** scale .98, 120 ms. Switch thumb 250 ms spring.
- **Focus-visible:** 2 px `#0A5FE0`, 2 px offset, inside the row if the row is the target.
- **Disabled:** 0.4 opacity, no press, reason in the subtitle. Do not hide the row.

### Motion

- One 150 ms fade on first mount. No row cascade on every visit.
- A live subtitle change crossfades 160 ms without changing row height.
- The switch thumb moves; the row does not bounce.
- No hover glow. Hover on a fine pointer may change the row fill to `#F1F3F8`.
- Reduced motion: no fade, instant switch.

### Accessibility

- One `h1` (`Settings`), `h2` for App, PC, General.
- Rows are links or buttons, not `div` with a click handler. Switch rows are buttons with
  `role="switch"` on the control and an accessible name from the title.
- `Open` is not the accessible name. Use `Account and keys, Gemini, Composio, models`.
- The PC toggle confirmation traps focus, returns it to the switch, and explains the consequence.
- Do not use colour alone for provider error or permission state. Use text.

## 2. Connection doctor - `Doctor.dc.html`

**Route:** `/settings/doctor`
**Purpose:** measure the link and explain what to fix.

**Header:** back to Settings. Title `Connection doctor` 18/600. Subtitle is the real last-checked
state: `Last checked just now`, `Last checked 4 min ago`, `Checking connection`, or
`Check paused`. Right 44 px spacer.

**Body:** one grouped card, `#F5F7FB`, radius 20, padding `2px 14px`, starting at the top of the
sheet. No section heading. Rows 58 px, 14 px gap, divider.

**Row anatomy:** 36 px white badge, 18 px accent icon, title 14/600, detail 12/400 muted, trailing
status.

Status treatments:

- Pass: 20 px `lu-check`, `#0A7A3D`.
- Warning: 20 px `lu-triangle-alert`, `#8A5A00`.
- Fail: 20 px `lu-triangle-alert`, `#B42318`.
- Neutral: 12/600 muted word, for example `Off` or `Not plugged in`.
- Running: 18 px spinner, accent, plus `Checking` text for screen readers.
- Unknown: 12/600 muted `Unknown`.

### Checks

| Check | Pass detail | Warning | Fail | Action |
|---|---|---|---|---|
| Local network | Same network, direct | Relay, not local | Unreachable | `Reconnect` on fail |
| Encryption | TLS 1.3, certificate valid | TLS 1.2 | No TLS | `Details` |
| Battery restrictions | Unrestricted | Optimized | Restricted | `Fix` -> OS settings |
| USB cable | Connected, authorised | Connected, not authorised | Not plugged in | `Help` |
| Bluetooth fallback | Ready | Paired, off | Not available | `Pair` when supported |
| Mobile data relay | On, reachable | On, slow | Unavailable | Switch |

- `Local network`: a relay is a warning even when it works. The user should know the traffic is not
  local.
- `Encryption`: read the negotiated protocol. Do not print `TLS 1.3` from a constant. A certificate
  failure is a fail, not a warning. `Details` opens a short sheet with protocol, cipher, and
  certificate issuer; never show a key or a token.
- `Battery restrictions`: read the OS optimisation state. `Unrestricted` passes. `Optimized` warns
  because background sync may be delayed. `Restricted` fails. `Fix` opens the app's battery page.
- `USB cable`: `Not plugged in` is neutral, not a failure. `Help` is a real 44 px action to the USB
  article. `Connected, not authorised` warns and offers `Authorise`.
- `Bluetooth fallback`: only show this row if the device has Bluetooth. `Ready` requires the adapter
  on and the PC paired for fallback. `Not available` is neutral with `Why?`.
- `Mobile data relay`: off by default. The switch is the only control in the card. On enable, open
  the confirmation sheet described below. On failure, revert and show an error toast.

### Run again

Fixed bottom bar: `10px 16px 20px`, white. One 46 px black button, radius 16, 14/600 `Run again`.
While running: `Checking`, disabled, with an 18 px spinner. The bar does not move.

Flow:

1. On entry, read cached results. If younger than 30 seconds, show them and do not run.
2. Otherwise run all checks in parallel with a 3 second per-check timeout and 8 second total budget.
3. Each row enters `Checking` in place. No row is removed or reordered.
4. Results replace `Checking` with a 160 ms crossfade. A pass check draws once.
5. Summary is announced politely and the subtitle updates to `Last checked just now`.
6. If a check times out, mark `Unknown` with `Try again`. Do not leave a spinner.
7. If the app backgrounds, cancel the run, keep the last complete results, set `Check paused`.
8. `Run again` is idempotent. It does not write settings or restart the PC session.

### Relay confirmation

Bottom sheet:

- Title `Use mobile data relay?` 18/600.
- Body: `Traffic will leave your local network and may use carrier data. It is slower and less
  private than a direct connection.`
- Facts: current carrier, estimated data per minute, relay region.
- Buttons: `Cancel` secondary, `Turn on relay` primary.
- On confirm, enable and re-run the relay check. Keep the sheet open with `Connecting` until the
  result. Close on success with a toast. On failure, keep the switch off and show the reason.
- If the relay is not available in the region or plan, disable the switch before the sheet with
  `Relay is not available on this network`.

### States

- **Checking:** spinner in each pending row, `Run again` disabled.
- **All pass:** six checks pass or neutral. Subtitle `All checks passed`.
- **Attention:** one warning or fail. Subtitle `1 item needs attention`. Do not use a red header.
- **Offline:** local network and relay fail. Encryption may be unknown. USB and Bluetooth can still
  pass. Keep the results.
- **No PC:** local network becomes `No PC paired` neutral; the rest still run for the phone.
- **Permission blocked:** battery or Bluetooth is `Unknown` with `Fix`.
- **Relay failed:** switch reverts, error toast, row shows `Unavailable`, not a green check.

### Motion

- Status icon crossfade 160 ms. Text changes in place.
- Spinner rotates only while running. It is a transform and stops under reduced motion; the word
  `Checking` remains.
- Pass check draws once over 240 ms. No loop.
- No row entrance stagger. No layout shift when a detail line wraps; reserve two lines if needed.
- Reduced motion: instant status, static spinner, check appears complete.

### Accessibility

- One `h1`. Rows are a definition-like list; each status has a text label, not icon only.
- The summary and each changed failure are announced through a polite live region. Do not announce
  every check start.
- `Help`, `Fix`, `Details`, and `Reconnect` are 44 px targets with labels that include the check.
- The relay switch has an accessible name and a described-by text for the cost warning.
- `Last checked` uses `<time datetime>`.

## 3. Notifications - `Toasts.dc.html`

**Route:** `/settings/notifications`
**Purpose:** control toasts and Android notifications, and preview the message system.

**Header:** back to Settings. Title `Notifications` 18/600, subtitle `Toasts and system alerts`
12/400. The export header `Messages to the user` is a design label, not production UI.

**Sheet:** same grammar. Sections: permission, preferences, toast previews, system notifications,
status card examples.

### Permission

If `POST_NOTIFICATIONS` is denied or not determined on Android 13+:

- Info card `#FFF4E0`, 18 px radius, 20 px `lu-bell`.
- Title `Notifications are off` 14/600.
- Body `Toasts still work. System alerts need permission.` 12/400.
- Action `Allow` 44 px -> OS prompt, or `Open settings` if permanently denied.
- Do not show a fake notification row while permission is denied.

If granted: no permission card. The preferences section is visible.

### Preferences

Grouped card with switches:

| Row | Subtitle | Default | Behaviour |
|---|---|---|---|
| Transfers and clipboard | Sent, received, failed | On | Transfer and clipboard notifications; failures always surface in-app |
| Connection status | Ongoing while connected | On | Ongoing notification; cannot be fully disabled during capture |
| Incoming calls | Answer or decline on PC | On | High-importance call notification |
| Security and unlock | Requests from the PC | On | High-importance; biometric required |
| Lock-screen previews | Hide sensitive content | On | Hides callers, messages, clipboard, and file names on the lock screen |

- The first four map to notification channels. A channel blocked in system settings shows `Blocked`
  and `Manage` instead of a switch that lies.
- `Connection status` can be minimised but not removed while a foreground service is active. The
  row explains this in a detail line.
- `Lock-screen previews` is a privacy choice, not a channel. Default hidden.
- `Open system notification settings` text action at the bottom of the card.

### Toast previews

Section heading `Toasts`. Grouped card with the three exported rows:

| Row | Subtitle | Trailing | Preview |
|---|---|---|---|
| File sent to PC | Toast, 3 seconds | Open | Success toast with `Open` action |
| Transfer failed | Toast with Retry | Retry | Error toast with `Retry` action |
| Copied from PC | Toast with Undo | Undo | Neutral toast with `Undo` action |

- Tapping the row or the trailing action plays the toast at the bottom of the screen. The toast
  content and action match the row.
- Preview actions use sandbox data. `Open` may open the relevant screen; `Retry` and `Undo` announce
  `Preview only` and dismiss. They never touch a real transfer or clipboard.
- The trailing action is a 44 px target and its accessible name includes the row, for example
  `Preview Transfer failed toast`.
- Only one preview toast at a time. Starting another replaces it.
- Section helper text: `Previews use sample data.` 12/400 muted, below the card.

### System notifications

Section heading `Android notifications`. Grouped card with four rows:

| Row | Subtitle | Trailing | Action |
|---|---|---|---|
| Amethyst connected | Ongoing, Send clipboard action | Send | Sends the current clipboard once, after a preview |
| Incoming call, Asha | Answer or decline on PC | Open | Opens Calls, or answers on the PC when supported |
| PC disconnected | Reconnect or dismiss | Retry | Reconnects; on repeated failure opens `/pc/disconnected` |
| Unlock request from PC | Confirm with fingerprint | Open | Opens biometric confirmation |

- `Amethyst connected` is an example of the ongoing notification. The `Send` action opens a small
  clipboard confirmation, not a silent send.
- `Incoming call` shows a real caller or `Unknown caller`. Do not hardcode `Asha` in production.
- `PC disconnected` can be dismissed. Dismissal does not forget the PC. `Retry` reconnects.
- `Unlock request` expires after 60 seconds. The notification opens biometric confirmation; it does
  not approve from the lock screen. The export links to Banking, which is wrong.
- These rows are live examples when the state exists. When it does not, show the row disabled with
  `Not active` or hide the row. Do not fake an incoming call.

### Status card examples

Below the notification card, two in-flow examples matching the export:

1. Success card `#DFF5E8`, radius 18, padding `13px 14px`, 20 px `lu-check`. Title
   `Sent to Desktop PC` 14/600, body `design.zip` 12/400 `#3D4450`.
2. Error card `#FDECEC`, same geometry, 20 px `lu-triangle-alert`. Title `Couldn't send` 14/600,
   body `Connection lost. Tap Retry.` 12/400 `#3D4450`.

These are status cards, not floating toasts. They are used when a receipt should stay in the flow,
for example a transfer summary. The floating toast is dark `#111318`, per the design contract.

### Toast host contract

- Fixed 104 px from the bottom, above the navigation layer. Max width `calc(100% - 32px)`.
- Dark `#111318`, white, radius 16, padding `12px 18px`, 8 px gap, shadow
  `0 10px 30px rgba(0,0,0,.25)`.
- Icon 18 px; text 14/600; optional second line 12/400 at 80% opacity; action 12/600 white, 44 px
  target.
- One toast at a time. New replaces old. A replaced action toast does not leave a dead action.
- Duration 3 seconds; 6 seconds with an action; errors 6 seconds or until dismissed. Pause on hover,
  focus, and screen-reader focus.
- Enter 220 ms, 16 px up, fade. Exit 160 ms, 8 px down, fade. No bounce.
- Centre with `inset-inline: 0; margin-inline: auto; width: fit-content` and animate `translateY`.
  Do not use a `translate(-50%)` centring transform in the same property.
- Dismiss by swipe, tap on the body, or Escape. The action is separate.
- `role="status"` / `aria-live="polite"` for neutral and success. `role="alert"` /
  `aria-live="assertive"` for errors. Never move focus.
- Deduplicate by event id. A repeated same failure within 2 seconds updates the existing toast.

### Channels

| Channel id | Name | Importance | Sound | Lock screen |
|---|---|---|---|---|
| `connection` | Connection | Low | No | No clipboard content |
| `transfers` | Transfers | Default | Yes | File name only |
| `calls` | Calls | High | Yes | Caller hidden by default |
| `security` | Security | High | Yes | Hidden |

- Channel names and descriptions are user-visible. Use sentence case.
- Do not change importance after creation; open system settings instead.
- Group transfers of three or more into one summary.
- A foreground capture notification is mandatory. If the user disables the channel, explain that
  capture will stop rather than run without a visible notification.

### States

- Permission unknown, granted, denied, blocked.
- Channel blocked.
- DND active.
- Preview toast active.
- Action pending, action failed, action succeeded.
- Undo expired.
- Relay or PC offline.
- Banking pause active: suppress transfer and clipboard notifications, keep calls and security.

### Motion

- Toast enter and exit as above. No scale bounce.
- Preferences switch 250 ms. Row press .98.
- Status cards static. No shimmer and no pulsing icon.
- The preview toast replaces in place; no stack.
- Reduced motion: 120 ms fade, no travel, no scale.

### Accessibility

- One `h1`. Sections `h2`.
- Toast action and dismiss are reachable without waiting. The timer pauses on focus.
- Notification examples are not the only way to reach the underlying screen. Each has a text action.
- The lock-screen privacy switch has a clear description.
- Channel blocked rows say `Blocked in system settings` and link there.
- Do not use the word `Open` as the only accessible name.

## 4. States - `States.dc.html`

**Route:** `/help/states`
**Purpose:** a help article that explains the waiting, empty, offline, denied, and error states a
user may see.

**Header:** back to Help. Title `Waiting and empty` 18/600, subtitle `What the user sees` 12/400.

**Body:** a column of status cards, gap 12 px, starting at the top of the sheet. Cards use the shared
banner geometry: radius 18, padding `13px 14px`, gap 12, 20 px icon, title 14/600, body 12/400
`#3D4450`. No actions in the help article; each card explains the action available in the real
surface.

### The seven cards

1. **Syncing Library…**
   - Tone: info `#E6F0FF`. Icon `lu-cloud`.
   - Body: `12 of 384`.
   - Real use: Library and the sync panel. Counts are real and determinate. If the total is unknown,
     show `Syncing…` without a count. If stalled over 10 seconds, the library banner adds
     `Still syncing` and `Sync now`.
   - Do not block local content. The banner sits above it.

2. **You're offline**
   - Tone: warning `#FFF4E0`. Icon `lu-wifi-off`.
   - Body: `Saves are kept and sync later.`
   - Real use: global banner, Library, Files. Add the queued count: `3 saves waiting`.
   - Action: `Retry`. Auto-retry on reconnect. Keep local actions available.
   - Do not show a full-screen offline wall when cached content exists.

3. **Gemini key rejected**
   - Tone: error `#FDECEC`. Icon `lu-triangle-alert`.
   - Body: `Update it in Settings.`
   - Real use: Ask, Setup, account panel. Action: `Update key` -> `/settings/account`.
   - Keep the user's draft and conversation. Test the key after save. If the test fails, keep the
     error and show the provider response in plain language.

4. **Camera permission denied**
   - Tone: warning `#FFF4E0`. Icon `lu-shield-check`.
   - Body: `Allow it to scan or use webcam.`
   - Real use: Scanner and Camera. Actions: `Open settings` and, where available, `Use webcam` or
     `Choose from Photos`.
   - Explain what still works. Do not re-prompt the OS dialog in a loop.

5. **Library is empty**
   - Tone: info `#E6F0FF`. Icon `lu-book-open`.
   - Body: `Share a link to Amethyst to save it.`
   - Real use: Library with zero items. Action: `Share a link`. Optional `Search`.
   - Never seed demo items. Distinguish from `No results`, which is a query state.

6. **All tasks done**
   - Tone: success `#DFF5E8`. Icon `lu-circle-check`.
   - Body: `Nothing left for today.`
   - Real use: Tasks when every item for today is complete. Action: `Add task`.
   - Do not show this for a filtered list. Filtered empty is `No tasks match` with `Clear filter`.
   - No confetti. One check draw is enough, and only when the last task is completed.

7. **No results**
   - Tone: info `#E6F0FF`. Icon `lu-search`.
   - Body: `Try a shorter search.`
   - Real use: Search, Library, Messages, Contacts. Action: `Clear search`.
   - Preserve the query until the user clears it. Show recent searches when the field is empty.
   - Distinguish no results from offline: if the query could match remote content but the device is
     offline, show the offline banner instead.

### Additional states

The help article may mention, but the product must implement:

- Loading skeleton: same row height as the final content, 3-6 rows, opacity pulse only.
- Generic error: name the operation, say what was not changed, offer `Retry`.
- PC offline: keep the layout, mark values stale, disable commands with a reason.
- No PC: local features available, `Pair a PC` where needed.
- Notification permission denied: toasts still work, `Fix` opens settings.
- Transfer failed: file, direction, partial-file state, `Resume` or `Retry`.
- Sync conflict: both versions, explicit choice, no silent overwrite.

### Use in the product

- Status banner: in-flow, above content, one per surface.
- Empty state: centred or sheet-anchored, one primary action, optional text action.
- Error state: same as empty plus what was not changed.
- Do not use the help card as the production empty state. The production empty state has a larger
  icon, 18/600 title, and an action.

### Motion

- State swap: 180 ms fade and 4 px lift. Content below does not jump.
- Success check draws once over 720-1000 ms. No bounce, no loop.
- Skeleton opacity pulse 1200 ms, only while loading. No shimmer sweep.
- Reduced motion: instant swap, static skeleton, check appears complete.
- No entrance animation on the help article. It is a reading surface.

### Accessibility

- One `h1`, each state title is `h2`.
- Status cards use `role="status"` for info and success, `role="alert"` for error when inserted
  live. The help article itself is static text, so no live region is needed.
- Icons are decorative and `aria-hidden`; the title carries the meaning.
- Body text meets 4.5:1 on each tint. Check `#3D4450` on `#FFF4E0` and `#DFF5E8`.
- Actions in the real surfaces are 44 px. Do not put a fake action in the help article.

## 5. Shortcuts - `Shortcuts.dc.html`

**Route:** `/settings/shortcuts`
**Purpose:** add OS-level entry points that reach the PC faster.

**Header:** back to Settings. Title `Widgets and tiles` 18/600, subtitle `Reach your PC faster`
12/400.

**Body:** one grouped card, same row geometry. All rows are 58 px.

| Row | Subtitle | Trailing | Behaviour |
|---|---|---|---|
| Send clipboard | Quick Settings tile | Add | Request tile pin, or open the clipboard panel |
| USB only | Quick Settings tile | Add | Request tile pin; transport policy |
| PC actions | Home widget | Add | Request widget pin |
| Now playing | Home widget | Add | Request widget pin after listener access |
| From PC | Home widget | Add | Request widget pin |
| Share sheet | Send to PC from any app | Switch, on | Enable the share target component |
| Selected text menu | Send to PC | Switch, on | Enable the process-text activity |

**Trailing action:** 13/600 `#0A5FE0`, minimum 44 px target. After adding, it becomes `Added` with a
single 20 px `lu-check` draw, then `Manage` on the next visit. If unsupported, it becomes
`Unavailable` 12/600 muted with a reason in the subtitle.

### Add flow

1. Check the prerequisite: paired PC, USB, notification listener, launcher support.
2. Request the system pin:
   - Quick Settings: `requestAddTileService` on Android 13+.
   - Widget: `requestPinAppWidget` where the launcher supports it.
3. On success, update the row to `Added` and persist nothing beyond the system state. Re-read the
   system state on resume.
4. On rejection or unsupported launcher, open an instruction sheet with the exact steps for the
   device. Do not claim success.
5. On Android 12 and older, the Quick Settings request API does not exist. Open the Quick Settings
   edit instructions. Do not fake a tile.

### Row behaviour

**Send clipboard**

- Tile tap opens a small confirmation activity, not a background clipboard read. Android 10+ blocks
  clipboard access from a non-focused TileService.
- The activity shows a preview, `Send to cavelinux`, and `Cancel`. Sending uses the Phase 03
  clipboard channel. Confirm after the PC acknowledges.
- On Android 13+, the system clipboard overlay is expected. Do not duplicate it.
- If the clipboard is empty or unreadable, show `Nothing to send` or `Open Amethyst`.
- Never log or persist clipboard content. Respect Banking pause.

**USB only**

- Toggle means `Use USB for this PC and turn off Wi-Fi and relay transports`.
- Require an authorised USB connection. If unplugged, the tile turns off and the previous transport
  policy returns.
- The tile's active state is visible. Long-press opens the connection panel.
- If USB transport is unavailable, the tile is disabled with a reason. Do not offer a dead toggle.

**PC actions**

- Widget with configurable actions: Lock, Ring, Screenshot, Wake, Sleep. Default: Lock, Ring,
  Screenshot, Wake.
- Sleep and any power-off action open the confirmation activity. A widget tap never sleeps the PC
  directly.
- Show the PC name and connection state. Offline: disabled with `Offline`.
- Use the real command model from Phase 04. Do not duplicate command code in the widget.

**Now playing**

- Requires notification listener access. Before granting, `Add` is disabled with `Grant access`.
- Shows the real media session: title, artist, play/pause, next. No fake track.
- If the session disappears, show `Nothing playing`.
- Do not poll. Subscribe to media session callbacks and update the widget on change.
- Respect the lock-screen privacy setting. Do not show album art with sensitive text if hidden.

**From PC**

- Shows the last three received items: file, clipboard, or link. Privacy-safe labels.
- Tapping an item opens Files or Clipboard. Empty: `Nothing received yet` and `Send from PC`.
- Offline: show the last synced items marked `Last received`.
- Do not show a notification badge on the widget. No ads, no promotional content.

**Share sheet**

- Registers `ACTION_SEND` and `ACTION_SEND_MULTIPLE` for text, images, and files.
- Shows a PC picker if more than one PC is paired. Then sends through the Phase 03 transfer engine.
- Offline: queue and show a progress notification. The share is not silently dropped.
- File size limit is checked before the transfer starts. Explain the limit in the sheet.
- Banking pause blocks the share with a clear message, not a silent failure.
- The share target only handles content the user shares. It never reads the clipboard.

**Selected text menu**

- Registers `ACTION_PROCESS_TEXT`. The menu label is `Send to PC`.
- Sends the selected text to the PC clipboard. The action is user-initiated, so it may send
  immediately, followed by a toast `Sent to PC` with `Undo` only if the PC clipboard can be restored.
- Do not read the clipboard to enrich the text. Do not store the text.
- On OS versions or apps that do not expose the process-text menu, disable the row with a reason.
- Respect Banking pause.

### States

- Added, not added, unsupported, prerequisite missing, permission denied, request pending, request
  failed, launcher unsupported, tile present but disabled, widget removed outside the app.
- Re-read OS state on resume. A local boolean is not enough.
- When the PC is unpaired, all PC-dependent shortcuts show `Pair a PC` and remain visible so the
  user understands what is available.

### Motion

- Add press .98. On success, check draw once over 240 ms, label `Added` in place.
- Switch thumb 250 ms. No confetti, no row bounce, no looping tile preview.
- The instruction sheet uses the shared detail transition.
- Reduced motion: instant label change, check appears complete, no draw.

### Accessibility

- `Add` and `Manage` include the shortcut name in the accessible label.
- Switch rows use `role="switch"` and `aria-checked`. The row title is the name.
- The instruction sheet is readable by screen reader and does not rely on a screenshot.
- System settings deep links have a text fallback with the path.
- Widgets and tiles are enhancements. Every action remains reachable in the app.

## Supporting settings panels

### Account and keys - `/settings/account`

- Header `Account and keys`, subtitle `Stored on this phone`.
- Provider rows: Gemini, Composio, OpenAI, Claude, OpenRouter, Groq. Each has a 36 px badge with the
  official TheSVG mark, name 14/600, state `Connected`, `Needs key`, `Rejected`, or `Not set`.
- Detail: masked key `•••• 4F2A`, last verified, `Test`, `Replace`, `Remove`. Never reveal the full
  key after save. Remove uses `Confirm`.
- Default chat model picker. Model lists come from the configured providers; do not invent models.
- Keys live in the OS keystore. Never log, sync, or send them to a third party. The screen says so.
- Empty: `No keys yet`, `Add a key`, and a link to Setup.
- Error: `Key rejected`, `Update key`, keep the rest of the providers usable.

### Library - `/settings/library`

- Rows: Auto sync switch, Sync on cellular switch, Sync now, Collections `Manage`, Default view
  `List` or `Grid`, Storage used, Clear cache.
- `Sync now` shows real progress, disables while running, and reports the result.
- `Clear cache` does not delete saved items. Name the cache size. Confirm only if the size is large.
- Offline: `Sync now` disabled with `Offline`; local items remain.
- No fake storage numbers. Read the real cache and library size.

### Tasks - `/settings/tasks`

- Provider row: Microsoft To Do, account email, state. `Connect`, `Reconnect`, or `Disconnect`.
- Default list picker, two-way sync switch, `Sync now`.
- Disconnect keeps local tasks and explains that remote tasks are no longer updated.
- Reuse the Phase 01 Todo components and the `microsoft-todo` brand mark.
- Empty: local tasks still work; show `Use local tasks` and `Connect Microsoft To Do`.
- Error: token expired -> `Reconnect`, keep local tasks editable.

### Paired PC - `/settings/pc`

- Card: PC name `cavelinux`, platform, connection state, latency, battery, last seen.
- Capabilities list: mirror, webcam, remote input, gamepad, app windows, wake-on-LAN, fingerprint
  unlock. Unsupported capabilities are shown as unavailable, not hidden.
- Actions: `Wake PC`, `Rename`, `Unpair`.
- `Unpair` uses `Confirm`: `Unpair cavelinux? Clipboard, notifications, and remote control will stop.
  This phone keeps its local library.` Unpair removes keys and active sessions. Do not leave a ghost
  connection.
- If multiple PCs are supported, list them and mark the default. The current screen is single-PC.
- No PC: `No PC paired`, `Pair a PC`.

### Appearance - `/settings/appearance`

- Theme: `System`, `Light`, `Dark`. Only offer `Dark` if a verified dark token set exists. Otherwise
  show `Light` and `System` with a note that dark is not available yet. Do not ship a broken theme.
- Text size: `Standard`, `Large`. Scales the type tokens by 1.0 and 1.15. Layout reflows; no clipping.
- Reduced motion: `System`, `On`, `Off`. The in-app setting overrides the OS only when the user asks.
- Language: `English` at launch. Do not show a language picker that would force a second font family.
  Add languages only when Inter Tight covers the script or the type contract is revised.
- Changes apply immediately and persist locally. Preview uses real UI, not a fake mock.
- Contrast check on every theme option before shipping. Focus ring remains visible.

## Cross-screen rules

- **Live propagation:** a change in Settings applies to open screens without a reload. Theme, text
  size, reduced motion, notification preference, and shortcut state are observable.
- **PC offline:** keep the layout, mark values stale, disable PC commands with a reason, and offer
  `Reconnect`. Settings local panels remain usable.
- **Permission denied:** explain what is unavailable, keep what still works, and link to the exact
  OS settings page. Never loop the OS prompt.
- **Reduced motion:** every screen renders fully. No travel, loops, springs, or decorative draws.
- **Back:** history, not a hardcoded tab. A deep link has a valid back stack.
- **No dead ends:** every row, action, notification, and state has a destination or a deliberate
  disabled reason.
- **One toast host:** no screen-local toast. The host survives route changes.
- **One state system:** no bespoke empty or error card in a screen if the shared form fits.
- **Privacy:** clipboard, keys, callers, messages, and file names never appear in logs or analytics.
  Lock-screen previews default to hidden for sensitive content.

## Accessibility

- One `h1` per screen. Header title is the `h1`.
- Landmarks: header, main. Settings panels use the same.
- Focus-visible: 2 px `#0A5FE0`, 2 px offset. On dark toast, use white or `#8CC2FF` if needed.
- All targets at least 44 x 44. Rows are fully tappable. Switch rows use `role="switch"`.
- Contrast: body 4.5:1, large text and boundaries 3:1. Check muted text on `#F5F7FB`, white on sky,
  and `#3D4450` on every tinted card.
- Toasts: `role="status"` / `role="alert"`, pause on focus, no focus steal, action accessible.
- Doctor: text status, not icon only. Live region for summary and changed failures.
- Shortcuts: `Add` labels include the item. Instruction sheets are text, not images.
- Settings: section headings in order. Switch labels from the row title. No `Open` as the only name.
- Reduced motion, large text, 200% zoom, and screen reader navigation keep every action reachable.

## Copy lock

Keep these exported strings:

Settings:

- `Settings`
- `One place for everything`
- `App`, `PC`, `General`
- `Account and keys`
- `Gemini, Composio, models`
- `Library`
- `Sync, collections, view`
- `Tasks`
- `Microsoft To Do`
- `Paired PC`
- `cavelinux`
- `Permissions`
- `7 of 12 allowed` (pattern, with real values)
- `Connection`
- `Doctor, mobile data, USB`
- `Widgets and quick tiles`
- `Add shortcuts`
- `Let the PC change phone toggles`
- `DND, ringer, torch, brightness`
- `Unlock and banking pause`
- `Security`
- `Appearance`
- `Theme and language`
- `Toasts and notifications`
- `Preview`
- `Help and states`
- `Empty, offline, errors`
- `Open`

Doctor:

- `Connection doctor`
- `Last checked just now`
- `Local network`
- `Same network, direct`
- `Encryption`
- `TLS 1.3`
- `Battery restrictions`
- `Unrestricted`
- `USB cable`
- `Not plugged in`
- `Help`
- `Bluetooth fallback`
- `Ready`
- `Mobile data relay`
- `Off`
- `Run again`

Notifications:

- `Toasts`
- `File sent to PC`
- `Toast, 3 seconds`
- `Transfer failed`
- `Toast with Retry`
- `Copied from PC`
- `Toast with Undo`
- `Android notifications`
- `Amethyst connected`
- `Ongoing, Send clipboard action`
- `Incoming call, Asha` (sample caller)
- `Answer or decline on PC`
- `PC disconnected`
- `Reconnect or dismiss`
- `Unlock request from PC`
- `Confirm with fingerprint`
- `Sent to Desktop PC`
- `design.zip`
- `Couldn't send`
- `Connection lost. Tap Retry.`

States:

- `Waiting and empty`
- `What the user sees`
- `Syncing Library…`
- `12 of 384`
- `You're offline`
- `Saves are kept and sync later.`
- `Gemini key rejected`
- `Update it in Settings.`
- `Camera permission denied`
- `Allow it to scan or use webcam.`
- `Library is empty`
- `Share a link to Amethyst to save it.`
- `All tasks done`
- `Nothing left for today.`
- `No results`
- `Try a shorter search.`

Shortcuts:

- `Widgets and tiles`
- `Reach your PC faster`
- `Send clipboard`
- `Quick Settings tile`
- `Add`
- `USB only`
- `PC actions`
- `Home widget`
- `Now playing`
- `From PC`
- `Share sheet`
- `Send to PC from any app`
- `Selected text menu`
- `Send to PC`

Use real values when available. Do not present sample `12 of 384`, `36 ms`, or `73%` as live when
the source is disconnected. Do not add exclamation marks, em dashes, or marketing verbs.

## Data notes

- `Settings`: section order, row visibility, local values, last opened panel.
- `DiagnosticCheck`: id, label, detail, status, measuredAt, action.
- `DiagnosticRun`: startedAt, finishedAt, results, cancelled.
- `Toast`: id, eventId, tone, title, detail, action, duration, createdAt.
- `NotificationPreference`: channel, enabled, lockScreen, permission.
- `NotificationEvent`: id, channel, title, body, actions, sensitive, createdAt.
- `EmptyState`: kind, tone, title, body, primaryAction, secondaryAction, context.
- `Shortcut`: kind, installed, supported, prerequisite, lastCheckedAt.
- `ClipboardSend`: source, preview, sentAt, acknowledgedAt, error.
- `WidgetConfig`: actions, pcId, privacy.
- `ShareIntent`: mime, uris, text, state, transferId.
- `ProcessText`: text length, sentAt, error. Never store the text body.

Sample values:

- PC `cavelinux`, 36 ms, 73% battery, 384 saved, 416 timeline events.
- Permissions `7 of 12`.
- Sync `12 of 384`.
- Caller `Asha`, file `design.zip`.

All sample values are placeholders. Replace with live state or mark them as sample. Never show a live
badge on stale data.
