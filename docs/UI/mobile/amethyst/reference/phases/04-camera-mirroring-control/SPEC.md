# Phase 04 spec - screen by screen

All screens are 390 x 844 portrait unless marked landscape (844 x 390). Sample values are
placeholders for real state.

## Route map

| Screen | File | Route | Back target |
|---|---|---|---|
| Camera | `Camera.dc.html` | `/pc/camera` | Home |
| Scanner | `Scanner.dc.html` | `/pc/scanner` | Camera |
| Mirror | `Mirror.dc.html` | `/pc/mirror` | Home |
| Remote | `Remote.dc.html` | `/pc/remote` | Home |
| Air mouse | `AirMouse.dc.html` | `/pc/remote/air-mouse` | Remote |
| Present | `Present.dc.html` | `/pc/remote/present` | Remote |
| PC screen | `PCScreen.dc.html` | `/pc/screen` | Home |
| Deck | `Deck.dc.html` | `/pc/deck` | Home |
| Deck, apps | `DeckApps.dc.html` | `/pc/deck/apps` | Deck |
| Deck, stream | `DeckStream.dc.html` | `/pc/deck/stream` | Deck |
| Deck, system | `DeckSystem.dc.html` | `/pc/deck/system` | Deck |
| Edit deck | `EditDeck.dc.html` | `/pc/deck/edit` | Deck |
| Gamepad | `Gamepad.dc.html` | `/pc/gamepad` | Home |
| Desk | `Desk.dc.html` | `/desk` | Home, via Exit |
| Banking | `Banking.dc.html` | `/settings/banking` | Settings |
| Apps | `Apps.dc.html` | `/pc/apps` | Mirror |

`PCScreen` and `Gamepad` are landscape. They enter from a deliberate full-screen action and return
to the previous portrait route. Do not rotate the app for any other screen.

## 1. Camera - `Camera.dc.html`

**Route:** `/pc/camera`
**Purpose:** use the phone as the PC webcam with visible, reachable controls.

**Header:** absolutely positioned 16 px inset, 44 px from the top. 40 px close button `lu-x` at
`rgba(255,255,255,.18)`, centred pill `Webcam, 1080p` 14/600 on `rgba(0,0,0,.45)`, 40 px help
button `lu-circle-question-mark` -> Help. Close returns to Home and stops the session.

**Preview:** full-bleed camera preview behind the controls. Dark vignette gradient at the bottom so
the panel stays readable. If the camera is unavailable, show a centred placeholder with the reason
and a settings action. Never show a fake camera image.

**Bottom panel:** 12 px inset, 16 px from the bottom, 16 px padding, radius 24 px,
`rgba(10,12,16,.72)`, 12 px gap, white text.

Row 1: four 48 px controls, equal width, radius 16 px, `rgba(255,255,255,.16)`.

- `0.6x`, `1x`, `2x` zoom. Only show values the sensor supports. Selected zoom uses
  `rgba(255,255,255,.30)` and an accent underline or border, not colour alone.
- `Torch` toggle. If the active camera has no flash, disable with a reason and a dimmed state.

Row 2: gallery, main action, flip.

- 40 px gallery button `lu-image` -> Photos.
- 72 px main action, white, 6 px `#8A93A6` ring, 36 px radius. The export labels it `Start` via
  `aria-label`. Use `Start webcam` when idle and `Stop webcam` when live. Icon or ring changes with
  state. A long press does not do anything.
- 40 px flip button `lu-refresh-cw` or the static switch-camera path from `ICON-MAP.md`. Flip
  restarts the preview and keeps the last frame during the switch.

Row 3: `Webcam` mode button selected, and `Scan document` white button -> Scanner.

**Behaviour:** request camera permission at first use with a reason. Request microphone only if
webcam audio is enabled. Starting the webcam begins a real session; show `Live on cavelinux` in the
header pill and a persistent privacy indicator. Stopping releases the camera and microphone. On
background, stop the session and tell the user on return. Temperature or battery warnings appear
once, not as a loop. Do not auto-start the camera on route entry.

**States:** idle, requesting permission, preview, starting, live, stopping, camera busy, no camera,
torch unavailable, microphone denied, PC offline, thermal warning, backgrounded.

**Motion:** controls stay visible, no auto-hide. Start and stop fade the status 160 ms. Zoom uses a
180 ms transform on the preview if digital zoom is used. Flip is a cut or a 160 ms crossfade. No
shutter flash. Reduced motion: instant zoom and flip.

**Accessibility:** every icon button has a label and state. The preview is decorative to the screen
reader; the session state is announced through a status region.

## 2. Scanner - `Scanner.dc.html`

**Route:** `/pc/scanner`
**Purpose:** capture a document with automatic edge guidance and send it to the PC.

**Header:** same dark treatment. Close -> Camera, no session end unless the user came from Camera.
Title pill `Scan document`, 14/600. Help -> Help.

**Frame:** four corner brackets, 55 px from each side, top 130 px, bottom 560 px. 2 px white,
14 px arms, 10 px radius. 55% dim outside the frame. The frame is a guide, not a fake detection
result. A detected document draws the four corners once and holds them.

**Bottom panel:** 12 px inset, 16 px bottom, 16 px padding, radius 24 px,
`rgba(10,12,16,.72)`. Helper text `Hold steady. Edges are found automatically.` 12/400, centred.

Row 1: gallery `lu-image` -> Photos; 72 px capture button, white with a 6 px ring, `aria-label`
`Capture page`; flip camera. The export labels the main button `Start`; in scanner mode it must be
`Capture page`.

Row 2: `Retake` secondary on `rgba(255,255,255,.16)`, `Send to PC` white primary.

**Behaviour:** request camera permission. Detect edges when the platform supports it. If not, show
`Adjust the corners` and allow a manual crop. Capture produces a preview with crop, rotate, retake,
and add page. Multiple pages form one document. `Send to PC` uses the Phase 03 transfer engine:
choose PDF or images, show progress, queue offline, and confirm only after the PC acknowledges. The
export links `Send to PC` to `Toasts`; remove that shortcut. After send, offer `Scan another` and
`Done`. Do not auto-send. Do not upload pages to a cloud service.

**States:** permission, preview, detecting, edge found, edge not found, capturing, review, crop,
multi-page, sending, queued offline, failed, sent, camera busy.

**Motion:** static frame. Detection draw-on 240 ms. Capture press is a white button scale, no
full-screen flash. Review transition 220 ms. Send progress is a determinate bar, not a loop.
Reduced motion: instant corners, instant review.

## 3. Mirror - `Mirror.dc.html`

**Route:** `/pc/mirror`
**Purpose:** show the phone screen live on the PC and control the session.

**Header:** back to Home. Title `Mirroring`, subtitle `Live on Desktop PC, 12:04`. The time is the
current time, tabular.

**Hero:** on the sky, centred. `12:04` at 60/500, -0.05em, line-height 1. Below,
`Live on Desktop PC` 14/600 white. The big time updates once per minute. It is the current time, not
an elapsed timer; do not animate it.

**Status card:** `#DFF5E8`, radius 18 px, 13 x 14 px. 20 px check. Title
`Your screen is on the PC` 14/600. Body `60 fps, sound included, good signal` 12/400 at `#3D4450`.
Use measured values. If degraded, change the tint and copy: `30 fps, video only, weak signal` with a
warning icon. If connecting, `Starting the stream` with a spinner, not a success check.

**Quality segment:** `Quality: Auto`, `1080p`, `720p`. 38 px. Selecting a new quality shows
`Applying` and restarts the encoder without clearing the last frame. Auto is the default. Disable
options the PC cannot encode and explain.

**Rows:** grouped card.

1. `Phone sound on PC` / `System audio` / switch, on by default if audio permission is granted.
2. `Darken phone screen` / `Saves battery` / switch, on. Overlay must not block Stop.
3. `Keep awake` / `While mirroring` / switch, on. Uses a wake lock.
4. `Screenshot` / `Saved on PC` / `Take`. Captures the PC screen, not the phone.
5. `Record` / `MP4 on PC` / `Start`. Starts a PC recording; becomes `Stop` with a live timer.
6. `App windows` / `2 apps open` / `Manage` -> Apps.
7. `PC keyboard and mouse` / `Edge crossing` / switch, off. Enables pointer crossing when supported.

**Bottom:** `Stop mirroring` danger-soft `#FDECEC` / `#B42318`, full width. Stops immediately and
shows a toast. If a recording is active, open `Confirm` first: `Stop mirroring and end the
recording?`.

**Behaviour:** screen capture requires OS consent for each session. Audio capture is separate. Show
a foreground notification. `Screenshot` and `Record` require the PC to acknowledge; do not show
`Saved on PC` before it does. Quality changes are real. If the PC drops, stop the stream, keep the
route, and show a reconnect overlay; do not keep a stale `Live` label. Release capture, audio, wake
lock, and overlay on stop, background, or error. Do not mirror secure/DRM surfaces; show a black
frame and a note.

**States:** requesting capture, starting, live, degraded, audio denied, recording, screenshot in
progress, PC offline, reconnect, stopping, stopped, DRM block, thermal warning.

**Motion:** clock is static between minutes. Status changes fade 160 ms. Quality switch keeps the
frame. Stop fades the card and returns to Home. No pulsing `Live` dot. Reduced motion: instant
status change.

**Privacy:** the phone shows a persistent capture indicator. `Darken phone screen` must leave a way
to stop. Do not capture notifications or secure fields if the OS blocks them.

## 4. Remote - `Remote.dc.html`

**Route:** `/pc/remote`
**Purpose:** control the PC pointer, keyboard, and presentation from the phone.

**Header:** back to Home. Title `Touchpad`, subtitle `Desktop PC`. The subtitle shows the real
connection and latency, for example `cavelinux, 24 ms`; use `Reconnecting` when stale. Air mouse and
Present are separate screens with their own headers.

**Tabs:** `Touchpad`, `Air mouse`, `Present`. Each tab is a route: this screen, `AirMouse`, and
`Present`. The active tab is shown on all three.

**Touchpad surface:** dark `#1A1D25`, radius 22 px, flexible height, minimum 340 px. The entire
surface is the target. Add a faint one-time hint: `Move, tap, two-finger scroll`. No permanent
instructions.

- One finger moves the pointer.
- Tap clicks. Two-finger tap right-clicks.
- Two-finger drag scrolls.
- Three-finger swipe up shows overview, left/right switches apps, down shows desktop, where the PC
  supports it.
- Pinch zooms where the app supports it.
- Haptic tick on click, not on every move.

**Action rows:**

- `Left click`, `Right click` 46 px secondary buttons.
- `Keyboard` opens a keyboard sheet with a real text field and special keys.
- `Dictate` opens the dictation sheet with mic permission, live transcript, Cancel, Insert.
- `Full screen` primary -> PCScreen. Locks landscape and hides system bars.

**Air mouse:** see section 4a. The touchpad remains the fallback when motion is unavailable.

**Present:** see section 4b. Presentation controls are a dedicated screen, not a sheet.

**Keyboard sheet:** real system keyboard, text field, Send, and keys for Enter, Esc, Tab, arrows,
Backspace, and Ctrl. Send only the text the user typed in the sheet. Close clears the buffer. No
keylogging outside the sheet. Never store typed text.

**Dictate sheet:** mic permission, live transcript, Cancel, Insert. If the platform speech service
uploads audio, say so before starting. Insert on confirm only.

**Behaviour:** one input channel, coalesced pointer moves, sequence numbers. Drop queued input when
the link drops; never replay old clicks or keys. Show input latency. If the connection is lost,
overlay `Connection lost` with Reconnect and Exit. Disable the surface until reconnected. Release
orientation and wake locks on exit.

**States:** connected, degraded, reconnecting, lost, no PC, permission for mic, dictation
unavailable, gyroscope unavailable, keyboard open, presenting, full-screen transition.

**Motion:** pointer follows without trailing lag. Press ripple is optional and immediate. Mode
change crossfades 150 ms. Full screen fades to landscape, no rotation animation. Reduced motion:
instant mode change, no ripple.

**Accessibility:** the touchpad is not usable by screen reader; provide the click buttons and
keyboard as alternatives with labels. Announce connection changes politely. Do not trap focus in the
keyboard sheet.

## 4a. Air mouse - `AirMouse.dc.html`

**Route:** `/pc/remote/air-mouse`
**Purpose:** point and click on the PC by moving the phone, with a touch fallback.

**Header:** back to Remote. Title `Air mouse`, subtitle `Move your phone to move the cursor`. Right
action: full screen, 44 px.

**Tabs:** `Touchpad`, `Air mouse`, `Present`, with `Air mouse` active.

**Pointer surface:** dark `#1A1D25`, radius 22 px, flexible height, minimum 340 px. Centre control
`Hold to move` 56 px. The pointer moves only while the control is held, so the phone can be lowered
without moving the cursor. Release stops input immediately.

**Speed:** slider labelled `Speed`, native range, 44 px row. The value is gain, not hidden
acceleration. Persist per user, not per PC.

**Actions:** `Left click`, `Right click`, `Recenter`, `Scroll up`, `Scroll down`. Buttons are 46 px
minimum, two columns where space allows. `Recenter` zeroes drift and confirms with a short toast.

**Behaviour:** request motion access only when the user first holds `Hold to move`; explain why. If
the sensor is unavailable, disable the control with a reason and keep the touchpad tab usable. Do
not enable the gyroscope silently. Coalesce motion per frame, send the newest orientation, and drop
stale samples on reconnect. Show the real connection state; disable input while lost. Release the
sensor and any wake lock on background or exit.

**States:** ready, holding, recentered, motion unavailable, permission denied, connection lost,
reconnecting.

**Motion:** pointer follows without added easing or trailing. No idle animation on the surface.
Reduced motion has no effect on direct pointer tracking; remove only decorative transitions.

**Accessibility:** motion pointing is not usable by everyone. Keep the click buttons, recenter, and
the touchpad route visible. Announce connection changes politely.

## 4b. Present - `Present.dc.html`

**Route:** `/pc/remote/present`
**Purpose:** run a slide deck on the PC from the phone, with notes and pointer control.

**Header:** back to Remote. Title `Present`, subtitle `Slides on cavelinux, 12:30 elapsed`. The
device, elapsed time, slide number, and total are real presentation state or clearly marked
placeholders.

**Tabs:** `Touchpad`, `Air mouse`, `Present`, with `Present` active.

**Slide card:** large `4 / 18` counter, tabular, with `Slide` label. Show a real slide preview when
the presentation app exposes one; otherwise use a marked placeholder. Do not draw a fake slide.

**Speaker notes:** card with the current note. The export sample is presenter copy, not product
copy. Long notes scroll inside the card, not the page.

**Controls:** `Previous slide` and `Next slide` 46 px buttons. A secondary row: `Laser`, `Black
screen`, `Timer`, `End`. `Laser` toggles a pointer overlay on the PC. `Black screen` toggles the PC
display. `Timer` starts, pauses, and resets the elapsed timer. `End` confirms before ending the
presentation.

**Behaviour:** controls are one-hand reachable. Slide changes are acknowledged by the PC before the
counter updates; show a pending state if the command is slow. Disable Next on the last slide and
Previous on the first. Notes never leave the paired channel. If the presentation app is not
running, explain and offer to open it; do not invent a deck. Connection loss keeps the last slide
visible, disables input, and offers Reconnect and Exit.

**States:** presenting, pending command, first slide, last slide, laser on, black screen on, timer
running, paused, app not running, connection lost, ended.

**Motion:** slide change crossfades 150 ms; no slide travel that implies a fake animation. Laser and
black screen respond immediately. Reduced motion: instant counter and note change.

## 5. PC screen - `PCScreen.dc.html` (844 x 390)

**Route:** `/pc/screen`
**Purpose:** a live, full-screen view of the PC with the minimum controls needed to operate it.

**Layout:** black `#101114`. Stream area from left 76 px, right 16 px, top 12 px, bottom 12 px,
radius 16 px. The export uses a blue gradient placeholder; use the real stream or a marked
placeholder. No fake desktop artwork.

**Control rail:** left 14 px, 12 px top and bottom, 48 px buttons, radius 24 px,
`rgba(255,255,255,.14)`, 22 px icons, vertical space-between.

1. `Exit full screen` `lu-chevron-left` -> Home.
2. `Keyboard` `lu-keyboard`. Opens the keyboard sheet.
3. `Touch input` `lu-tablet`. Toggles direct touch vs trackpad mode. Show the active state.
4. `Sound` `lu-volume-2`. Opens the audio route and volume sheet.
5. `Power` `lu-power`. Opens `Confirm` with Lock, Sleep, or Shut down; never powers off immediately.

**Stream:** adaptive quality, measured latency, and a small status pill at the top centre:
`24 ms`, `Reconnecting`, or `Good`. Hide the pill after 3 seconds if stable; keep it for degraded
states. If the stream drops, dim the last frame and show a centred `Connection lost` card with
Reconnect and Exit. Do not show a stale screen as live.

**Input:** direct touch maps to PC coordinates with the correct aspect ratio. Trackpad mode uses
relative movement. Two-finger scroll. Long press right-click. Keyboard sends only while the sheet is
open. A visible cursor is optional; if the PC draws one, do not draw a second.

**System:** lock landscape, hide status and navigation bars, use immersive mode, respect cutouts,
and keep the screen awake while the stream is live. On back, exit full screen first; do not leave the
route silently. On background, pause the stream and release capture.

**States:** connecting, live, degraded, reconnecting, lost, landscape permission denied, audio route
unavailable, keyboard open, power confirm.

**Motion:** one fade on entry and exit, 180 ms. No rotation animation. Status pill fades. Cursor and
touch feedback are immediate, no easing. Reduced motion: instant entry and exit.

## 6. Deck - `Deck.dc.html`

**Route:** `/pc/deck`
**Purpose:** the fastest control surface for the PC: live health, media, apps, capture, and system.

**Header:** back to Home. Title `Deck`, subtitle `cavelinux, connected, 73%`. The subtitle is real:
name, state, battery. 44 px gear button -> EditDeck.

**Tabs:** `Main`, `Apps`, `Stream`, `System`. Each is a route. This screen is `Main`; the other
three are `DeckApps`, `DeckStream`, and `DeckSystem`. All four must have content.

**Metrics:** three white cards, 18 px radius, 12 px padding, shadow
`0 3px 12px rgba(20,50,110,.08)`. Label 12/400 muted, value 24/500, 6 px track `#E6ECF6`, fill
`#0A5FE0` at 12% / 48% / 31% in the sample.

- `CPU` `12%`
- `Memory` `48%`
- `GPU` `31%`

Values are real and tabular. Bars are `scaleX`. If a metric is unavailable, show `-` and an empty
track. Add battery and network as compact chips if the header lacks space; do not invent a fourth
card if the data is not available.

**Media:** section label 12/600 muted. Four 90 px tiles, 6 px gap, 18 px radius.

- `Play` dark `#111318`, white icon. Becomes `Pause` when playing.
- `Next` white, accent icon.
- `Mute` white, accent icon. Toggle state.
- `Mic` white, accent icon. PC microphone mute toggle; show muted state. Not push-to-talk.

**Apps:** four 90 px tiles: `Editor`, `Browser`, `Terminal`, `Files`. These are sample labels. Map to
real installed apps and real icons where available; otherwise use a generic glyph and the real name.
Tapping opens or focuses the app window on the PC. A long press offers `Open window` or `Close`.

**Capture:** four tiles: `Record`, `Screenshot`, `Webcam`, `Clip`.

- `Record` starts/stops PC recording and shows a timer. The tile becomes `Stop`.
- `Screenshot` captures the PC and confirms after the PC acknowledges.
- `Webcam` -> Camera.
- `Clip` opens a clipboard quick sheet with recent clips and `Send clipboard`.

**System:** four tiles: `Lock`, `Sleep`, `Ring PC`, `Wake`.

- `Lock` locks the PC immediately, with a confirmation toast.
- `Sleep` opens `Confirm` naming the PC.
- `Ring PC` plays a sound on the PC. One press animation.
- `Wake` sends Wake-on-LAN when supported. Show `Waking`.

**Volume:** white card, 16 px radius, `Volume` label 12/600 and a native range at 56. Commit after a
150 ms debounce. Show the value while dragging; do not animate the track width.

**Bottom:** `Edit deck` secondary, full width -> EditDeck.

**Tab contents:**

- `Main`: metrics, media, apps, capture, system, volume. This screen.
- `Apps`: the app launcher, grouped by Work, Chat and mail, and Media. See 6a.
- `Stream`: scenes, audio sources, Go live, Record, Mute, Clip. See 6b.
- `System`: power, sound, display, capture, wake. See 6c.

Do not duplicate the same tile twice on one tab. The tabs filter the same command model.

**Behaviour:** every command has working, success, and error. Keep the last values marked `Stale`
when offline, disable commands with a reason, and offer Reconnect. Do not show a live battery if it
is stale. Confirm destructive power actions. Release recording and wake locks on leave.

**States:** connected, degraded, offline, command pending, command failed, metric unavailable,
recording, muted, volume dragging, EditDeck saved.

**Motion:** bars `scaleX`; values change in place, tabular; tile press .94; recording timer updates
once per second; no idle icon loops; tab switch crossfade 120 ms. Reduced motion: instant tabs,
static bars at their values.

## 6a. Deck, apps - `DeckApps.dc.html`

**Route:** `/pc/deck/apps`
**Purpose:** open or focus a PC app from the phone.

**Header:** back to Deck. Title `Deck, apps`, subtitle `cavelinux, connected, 73%`. 44 px gear
button -> EditDeck.

**Tabs:** `Main`, `Apps`, `Stream`, `System`, with `Apps` active.

**Groups:** three sections, each a four-column grid of 90 px tiles.

- `Work`: Editor, Browser, Terminal, Files.
- `Chat and mail`: Chat, Mail, Calendar, Notes.
- `Media`: Music, Video, Photos, Games.

The labels are samples. Map them to real installed apps and real icons where available; otherwise
use a generic glyph and the real name.

**Behaviour:** tapping opens or focuses that app window on the PC. Long press offers `Open window`
or `Close`. Reflect real window state: `Open`, `Opening`, `Not open`, `Closing`, `Unavailable`. Do
not show `Close` for a closed app. Respect the window limit and explain it. If the PC does not
support app windows, hide this screen and say so in Guide.

**States:** connected, offline, opening, closing, unavailable, window limit reached.

**Motion:** tile press .94. Opening shows a pending state in place. No idle icon loops. Reduced
motion: no press scale, instant state text.

## 6b. Deck, stream - `DeckStream.dc.html`

**Route:** `/pc/deck/stream`
**Purpose:** control what the PC streams, records, and monitors.

**Header:** back to Deck. Title `Deck, stream`, subtitle `cavelinux, connected, 73%`. Gear ->
EditDeck.

**Tabs:** `Main`, `Apps`, `Stream`, `System`, with `Stream` active.

**Scenes:** four 90 px tiles: `Camera`, `Screen`, `Both`, `Starting`. `Starting` is a real pending
state, not a selectable scene. The active scene is visibly selected.

**Audio sources:** three switch rows: `Desktop audio`, `Mic`, `Music`. Each shows its real state.
`Mic` is the PC microphone, not the phone microphone. Do not unmute a source the user muted.

**Controls:** four tiles: `Go live`, `Record`, `Mute`, `Clip`.

- `Go live` starts the configured stream. It becomes `Stop live`; confirm only if a recording is
  active.
- `Record` starts and stops PC recording with a timer.
- `Mute` mutes the stream output, not the PC system volume.
- `Clip` opens the clipboard quick sheet.

**Behaviour:** every command is acknowledged by the PC before the state changes. If the stream
destination is missing, explain and offer setup. Offline keeps the last state marked `Stale` and
disables commands. Release encoder and recording resources on stop, background, or exit.

**States:** connected, offline, starting, live, recording, muted, destination missing, command
failed.

**Motion:** live dot pulses only while live; recording timer updates once per second. Tile press
.94. Reduced motion: static live dot, no pulse, timer text only.

## 6c. Deck, system - `DeckSystem.dc.html`

**Route:** `/pc/deck/system`
**Purpose:** power, sound, display, and capture controls for the PC.

**Header:** back to Deck. Title `Deck, system`, subtitle `cavelinux, connected, 73%`. Gear ->
EditDeck.

**Tabs:** `Main`, `Apps`, `Stream`, `System`, with `System` active.

**Power:** `Lock`, `Sleep`, `Restart`, `Shut down`. Lock is immediate with a toast. Sleep, Restart,
and Shut down open `Confirm` naming the PC and action.

**Sound:** `Mute`, `Vol down`, `Vol up`, `Ring PC`. Mute toggles the PC output; volume steps are
repeatable with press-and-hold; Ring plays a locator sound and animates once.

**Display and capture:** `Screenshot`, `Record`, `Night`, `Wake`. Screenshot captures the PC and
confirms after acknowledgement. Record shows a timer. Night toggles the PC night-light mode. Wake
sends Wake-on-LAN when supported and shows `Waking`.

**Behaviour:** do not claim success before the PC acknowledges. If a capability is missing, disable
the tile with a reason. Offline keeps the last values visible as stale and disables commands. Do not
show a live battery or network value when stale.

**States:** connected, offline, command pending, command failed, recording, night on, waking,
unsupported.

**Motion:** tile press .94; recording timer once per second; Ring animates once. No idle loops.
Reduced motion: no ring animation, instant state text.

## 7. Edit deck - `EditDeck.dc.html`

**Route:** `/pc/deck/edit`
**Purpose:** make each Deck tab fit the user's PC and habits.

**Header:** back to Deck. Title `Edit deck`, subtitle `Drag keys, choose actions`.

**Tabs:** `Main`, `Apps`, `Stream`, `System`. The tab selects which Deck page is being edited. The
same layout model is used on all four.

**Groups:** section heading `Groups`, then a grouped card.

- `Media keys` / `4 keys` / `Edit`
- `Apps` / `4 keys` / `Edit`
- `Capture` / `4 keys` / `Edit`
- `System` / `4 keys` / `Edit`

Each group opens a sheet with its tiles. Drag to reorder, tap a tile to change its action, and use a
show/hide control per tile. A group must keep at least one visible tile, or the group explains why
it cannot be emptied.

**Add a key:** card `Add a key` / `Run a command or open an app` / `Add`. The picker lists real
commands from the current PC plus installed apps. A new key lands at the end of the active group.

**Live PC gauges:** card `Live PC gauges` / `CPU, memory, GPU` / `Show on the deck` switch. Off hides
the metric row on the Deck; it does not disable data collection for other screens.

**Volume slider:** card `Volume slider` / `Show on the deck` switch. Off hides the slider but keeps
the PC volume controllable from System.

**Footer:** `Done` primary, full width. Changes apply to the active tab and persist per PC id.

**Behaviour:** dragging uses FLIP and a clear insertion line. Keyboard reordering is available from
the tile sheet. Hiding a tile does not remove the command from Search or the full command list. The
export has no separate Save: `Done` commits, and back asks once if a change is still pending. Reset
to default lives in the group sheet and uses `Confirm`. Offline editing is allowed; commands that
cannot run are marked and disabled on the Deck, not silently removed.

**States:** clean, dirty, dragging, group sheet open, all tiles hidden in a group, offline,
unsupported command, saved, save failed.

**Motion:** drag follows the finger 1:1; other tiles move with FLIP 180 ms; Done confirms with a
short toast. Reduced motion: no FLIP, keep the insertion line and instant reorder.

**Accessibility:** each tile has Move up, Move down, Change action, and Show/Hide actions in the
sheet. The drag handle has a label. Focus order follows reading order.

## 8. Gamepad - `Gamepad.dc.html` (844 x 390)

**Route:** `/pc/gamepad`
**Purpose:** a low-latency landscape controller for PC games.

**Layout:** black `#101114`, no scroll, no text selection, `touch-action: none`. Controls are
absolute at the exported positions, adjusted for safe areas and wider 20:9 screens.

- Top left: `LT` 64 px at 24/20, `LB` 64 px at 100/20.
- Top right: `RB` 64 px at 680/20, `RT` 64 px at 756/20.
- Left stick: 150 px at 70/150, label `L`. Add a 64 px nub that follows the finger and returns to
  centre with a 120 ms spring.
- D-pad: 56 px buttons at up 270/190, down 270/312, left 208/251, right 332/251. Use arrow glyphs,
  not text triangles if the font renders inconsistently.
- Face buttons: `Y` 64 px at 680/130, `X` 64 px at 610/200, `B` 64 px at 750/200, `A` 64 px at
  680/270.
- Right stick: 130 px at 470/220, label `R`, 56 px nub.
- `Start` 56 px at 440/100, `Back` 56 px at 350/100.
- Top centre: 48 px exit button at 398/16 -> Home, and a small connection pill `24 ms` or
  `Reconnecting`.

**Behaviour:** multitouch, analog values, triggers as 0-100%, D-pad and face buttons with press
states. Map to the PC gamepad API. Haptics on supported devices for hits and triggers; never a
continuous vibration. No text input. If the link drops, release all buttons and sticks immediately
and show `Connection lost`; do not keep the last input held. Lock landscape, hide system bars, keep
the screen awake, and block pull-to-refresh and context menus. On exit, release every control.

**States:** connected, degraded, reconnecting, lost, no PC, controller unsupported, orientation
denied, gamepad focus lost.

**Motion:** stick nubs follow with a transform, no lag; triggers fill with `scaleY` or `clip-path`;
buttons scale .94; no idle glow or pulse. Reduced motion: keep immediate press states, remove the
nub return spring.

**Accessibility:** each control has an `aria-label` and pressed state. The layout is visual; provide
a note that Remote is the accessible alternative. Haptics are not the only feedback.

## 9. Desk - `Desk.dc.html`

**Route:** `/desk`
**Purpose:** turn the phone into a calm always-on clock and PC wake control.

**Layout:** `#101114`, 55 px x 20 px padding, 24 px gap, white text.

- `Desk mode` 16/400 centred at the top.
- Clock 108/500, -0.05em, tabular, centred, 110 px top margin. Use the real time. Clamp to 72-108 px
  for smaller heights; do not use a second family.
- Date 16/400 `#B4B9C4`, centred, real date. The export sample `Thursday, December 10` must not
  override the actual date.
- PC state 16/400 `#8CC2FF`, centred, 28 px top margin: `Desktop PC asleep`, `Connected`,
  `Waking cavelinux`, `Offline`.

**Tiles:** 3-column grid, 10 px gap, 100 px top margin, 84 px tall, radius 22 px, `#1F2026`.

1. `Wake PC` with `lu-monitor`. Runs a wake attempt and shows `Waking`.
2. `Pause` with `lu-music`. Toggles the PC player; becomes `Play`.
3. `Dim` with `lu-moon`. Lowers the surface brightness; tap again or tap the clock to restore.

**Exit:** tap anywhere reveals a 44 px Exit control in the top right for 4 seconds. System back also
exits. Do not trap the user in an always-on surface.

**Behaviour:** keep the screen awake while Desk mode is open, release on exit. Clock updates once
per minute. PC state is real. Wake uses Wake-on-LAN when supported; if not, explain. Pause requires a
real media session. Dim is an overlay, not a system brightness change. No notification badges, no
ads, no idle motion. If the battery is low, show a quiet line and offer exit.

**States:** asleep, waking, connected, offline, playing, paused, dimmed, low battery, exit hint.

**Motion:** none at rest. Dim fades 300 ms. Tile press .94. Clock changes without animation.
Reduced motion: instant dim.

## 10. Banking - `Banking.dc.html`

**Route:** `/settings/banking`
**Purpose:** pause automation and sharing around banking apps, then restore exactly.

**Header:** back to Settings. Title `Banking pause`, subtitle `On, 2 apps` or `Off`. The subtitle is
live.

**Rows:** grouped card.

1. `Unlock PC with fingerprint` / `Biometric, this phone only` / switch on. Authentication, not
   automation; remains available during pause.
2. `Pause for banking apps` / `Restores settings afterwards` / switch on. Master switch.
3. `Chosen apps` / `2 selected` / `Edit`. Opens an app picker with search, checkboxes, and a count.
4. `Developer options and debugging` / `Paused while banking` / switch on. Labels the app's own
   automation/ADB bridge. Do not claim to toggle OS developer settings.
5. `Assist on demand` / `Only while the PC types` / switch on. Assist is disabled during banking.
6. `Show a toast when paused` / `Know what changed` / switch on.

**Behaviour:** when a chosen app is foreground, pause clipboard sync, notification mirroring, screen
automation, and the debugging bridge. Keep fingerprint unlock. Restore exactly the previous state on
exit. One toast on pause and one on resume, naming what changed. If the service restarts or crashes,
restore normal settings; never leave automation paused. Persist chosen apps locally. Do not upload
the app list. Detect banking apps as suggestions, but require confirmation. If the OS blocks
foreground detection, say the feature is unavailable and disable it.

**States:** off, on, paused, restoring, app picker, no apps selected, detection unavailable, service
restart, fingerprint unavailable.

**Motion:** switches; toast enters and exits; no shield pulse or continuous scanning animation.
Reduced motion: instant switch and toast fade.

**Security:** this screen must not imply that banking apps are endorsed. Explain that pause reduces
automation, not that it makes the phone or PC secure. Keep the copy factual.

## 11. Apps - `Apps.dc.html`

**Route:** `/pc/apps`
**Purpose:** manage phone apps running in windows on the PC.

**Header:** back to Mirror. Title `App windows`, subtitle `Phone apps on your PC`.

**Rows:** grouped card.

1. `Chat app` / `Open on PC` / `Close`. Generic message glyph.
2. `Gallery` / `Open on PC` / `Close`. Image glyph.
3. `Music` / `Not open` / `Open`. Music glyph.
4. `Notes` / `Not open` / `Open`. File or notebook glyph.
5. `Browser` / `Not open` / `Open`. Globe or search glyph.

The first two sample rows are open; the rest are closed. Replace `Chat app`, `Gallery`, `Music`,
`Notes`, and `Browser` with real app names only when the app is known. Do not use a brand mark for a
generic app.

**Behaviour:** list only apps that exist and can open a window on the PC. Open starts a real window;
Close closes it. Show `Opening`, `Closing`, `Failed`, and `Unavailable`. Respect the window limit;
offer to close another window instead of failing silently. If the PC does not support app windows,
hide the entry and explain in Guide. A closed app never shows `Close`. Long press offers `Open on
phone` and `Window settings` if supported. Resource use is shown as a quiet note, not a modal.

**States:** loading, no apps, open, opening, closing, failed, limit reached, PC offline, unsupported,
app uninstalled.

**Motion:** row state changes in place; opening may show a small inline progress indicator; closing
fades the status. No entrance stagger. Reduced motion: instant status.

## Cross-screen states

- **PC offline:** every PC-dependent screen keeps its layout, marks values stale, disables commands
  with a reason, and offers Reconnect. Do not show a fake live badge.
- **Permission denied:** explain what is unavailable, keep local controls, and link to Settings.
- **Degraded link:** reduce quality before reducing control. Input stays responsive.
- **Background:** stop camera, mic, screen capture, gamepad, and wake locks. On return, show what
  stopped and offer resume.
- **Resource pressure:** lower stream quality first, then pause video. Keep input.
- **Privacy:** no screen content, camera frames, audio, or typed text in logs or analytics.
- **Orientation:** only PCScreen and Gamepad are landscape. All others stay portrait.
- **Reduced motion:** all live state remains visible; remove travel, pulses, springs, and zooms.

## Accessibility

- One `h1` per screen. Landscape screens use a visually hidden `h1`.
- Icon-only controls have labels and state. Gamepad buttons have pressed states.
- Focus-visible ring 2 px `#0A5FE0`, 2 px offset. On dark screens use `#8CC2FF` if the accent fails
  contrast.
- Touch targets at least 44 x 44 px; gamepad controls at least 48 x 48 px.
- The camera preview is not the only way to know the session state; announce it in text.
- The touchpad surface is not screen-reader accessible; provide click buttons and keyboard.
- The clock and live timer use `aria-live="off"`; state changes use a polite region.
- Do not trap focus in landscape or in the keyboard sheet. System back always exits full screen.
- Contrast on dark surfaces: white text at 4.5:1, secondary at 3:1. Check `#B4B9C4` on `#101114`.

## Copy lock

Keep the exported copy exactly:

- `Webcam, 1080p`
- `Hold steady. Edges are found automatically.`
- `Live on Desktop PC`
- `Your screen is on the PC`
- `60 fps, sound included, good signal`
- `Phone sound on PC`
- `Darken phone screen`
- `Keep awake`
- `PC keyboard and mouse`
- `Stop mirroring`
- `cavelinux, connected, 73%`
- `Desk mode`
- `Desktop PC asleep`
- `Banking pause`
- `Restores settings afterwards`
- `Phone apps on your PC`
- `Move your phone to move the cursor`
- `Hold to move`
- `Slides on cavelinux, 12:30 elapsed`
- `Deck, apps`
- `Deck, stream`
- `Deck, system`
- `Go live`
- `Drag keys, choose actions`
- `Run a command or open an app`
- `Show on the deck`

Use real values when available. Do not add exclamation marks or marketing verbs.

## Data notes

- `CaptureSession`: id, type (mirror, camera, scanner, record), state, permission, startedAt,
  quality, audio.
- `InputEvent`: sequence, type (move, click, scroll, key, gamepad), values, timestamp. Coalesce
  moves; drop stale events on reconnect.
- `DeckTile`: id, section, label, command, visible, pinned, order.
- `DeckMetric`: cpu, memory, gpu, battery, network, sampledAt.
- `DeckPage`: main, apps, stream, system; groups, tiles, visible, order, per PC.
- `Presentation`: deckId, slideIndex, slideCount, notes, elapsed, laser, blackScreen, state.
- `BankingRule`: package, label, enabled, suggested.
- `AppWindow`: package, label, state, windowId, lastOpened.
- `Queue`: transfer queue from Phase 03 for scans and recordings.
- All live values carry `sampledAt`; stale values are visibly stale.
- Sample 12% / 48% / 31% / 73% / 60 fps are placeholders. Never present them as live if the PC is
  disconnected.
