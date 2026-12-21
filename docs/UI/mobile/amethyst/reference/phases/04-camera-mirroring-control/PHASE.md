# Phase 04 - Camera, mirroring and control

> Depends on: Phase 00, Phase 02, Phase 03.
> Screens: 16 - `Camera`, `Scanner`, `Mirror`, `Remote`, `AirMouse`, `Present`, `PCScreen`, `Deck`,
> `DeckApps`, `DeckStream`, `DeckSystem`, `EditDeck`, `Gamepad`, `Desk`, `Banking`, `Apps`.
> Landscape screens: `PCScreen` and `Gamepad`, 844 x 390.

## Outcome

The phone becomes a real input and capture device for the PC: webcam, document scanner, screen
mirror, remote touchpad and keyboard, live PC view, control deck, gamepad, desk clock, banking
pause, app windows, air-mouse pointing, and presentation control.

This is the highest-risk phase for performance and trust. Video, audio, and pointer input must hold
60 fps, fail visibly, and never send input the user did not intend. A dropped frame is acceptable.
A stuck pointer or a false "connected" state is not.

## Build order

1. Shared real-time session layer: connection, capabilities, latency, quality, and permissions.
2. `Remote`, `AirMouse`, `Present`: pointer, scroll, click, keyboard, dictate, gyroscope pointing,
   and slide control. The input channel is the foundation.
3. `PCScreen`: live view, floating controls, input modes, power confirmation.
4. `Mirror`: screen capture, audio, quality, screenshot, recording, privacy.
5. `Camera`: webcam session, zoom, torch, flip, start and stop.
6. `Scanner`: capture, edge guide, crop, pages, send.
7. `Deck`, `DeckApps`, `DeckStream`, `DeckSystem`, and `EditDeck`: live metrics, shortcuts, media,
   streaming, system, and tile layout.
8. `Gamepad`: multitouch controller and haptics.
9. `Desk`: always-on clock and wake controls.
10. `Banking`: pause automation around chosen apps.
11. `Apps`: open and close phone app windows on the PC.
12. Performance, thermal, permission, and reduced-motion QA.

Build input before video. A working remote with a poor stream is usable; a beautiful stream with a
broken pointer is not.

## Real-time session contract

One session object per PC:

- `transport`: direct LAN, relay, USB, or unavailable;
- `latencyMs`, `fps`, `bitrate`, `packetLoss`, `quality`;
- `capabilities`: webcam, scanner, mirror, audio capture, remote input, gamepad, app windows,
  wake-on-LAN, fingerprint unlock;
- `state`: idle, connecting, live, degraded, reconnecting, ended, failed;
- `permission`: camera, microphone, screen capture, audio capture, nearby devices, notifications.

Rules:

- Show measured values. Never print `60 fps` unless the pipeline is actually delivering it. Use
  `Good signal` only when latency and loss are within budget.
- Degrade in this order: resolution, frame rate, audio bitrate, then pause video and keep input.
- A capability that the PC does not advertise is hidden or disabled with a reason. Do not show a
  control that cannot work.
- Changing quality restarts the encoder. Show `Applying` and keep the last frame; do not flash black.
- Reconnect automatically with capped backoff. Keep the route and the user's controls.
- Stop capture, camera, microphone, and gamepad rumble when the app backgrounds. Release wake locks.
- A session end releases every native resource: camera, mic, screen capture, foreground service,
  orientation lock, and wake lock.

## Input contract

- All pointer, keyboard, gamepad, and webcam commands go through one input channel with sequence
  numbers. The PC acknowledges the latest state, not every move.
- Pointer movement is coalesced per frame. Send the newest position, not a queue of stale moves.
- If the link drops, drop queued input. Never replay old clicks, keys, or sticks after reconnect.
- Touchpad: one-finger move, tap to click, two-finger scroll, two-finger tap for right click,
  three-finger gestures for overview and app switch. Show a short first-use hint, not a permanent
  tutorial.
- Air mouse: use the gyroscope only after an explicit enable. Provide recenter and sensitivity.
  Drift is corrected, not hidden.
- Present: next, previous, start and stop, pointer, and a black screen action. Keep controls large
  and reachable in one hand.
- Keyboard: use the real system keyboard in a dedicated sheet. Send text on change or on commit,
  never keylog outside the sheet. Provide Enter, Esc, Tab, arrows, and Ctrl shortcuts.
- Dictate: request microphone permission at use, show a live transcript, allow cancel, and insert
  only on confirm. Do not upload audio unless the platform speech service requires it; say which.
- Gamepad: multitouch, analog sticks, D-pad, face buttons, shoulders, triggers, Start, Back, and
  haptics. No text input. Lock landscape and suppress system gestures.
- Haptics are an enhancement, never the only feedback.
- Emergency or security-sensitive dialogs on the PC are not automated.

## Streaming and capture contract

- Mirroring requires the OS screen-capture consent every session. Explain the scope before the
  prompt. Show a persistent foreground notification while capture is active.
- Audio capture is a separate permission on modern Android. If denied, mirror video only and say so.
- `Darken phone screen` is an overlay, not a brightness hack. It must never cover the stop control
  or the system notification. It turns off when mirroring ends.
- `Keep awake` uses the platform wake lock and is released on stop, background, or error.
- Screenshot captures the PC screen, not the phone. Save on the PC and confirm with a toast. Never
  claim a file exists until the PC acknowledges it.
- Recording writes MP4 on the PC. Show a timer and a clear stop. If recording is active, stopping
  the mirror warns first.
- Camera: preview at the native aspect ratio, no upscaling. Zoom buttons are 0.6x, 1x, 2x only when
  the sensor supports them. Torch is available only when the active camera has one; otherwise
  disable with a reason. Flip restarts the preview; keep the last frame during the switch.
- Scanner: document frame, edge detection when supported, manual crop fallback. Capture, review,
  retake, add page, send. Do not auto-send. If edge detection is unavailable, say `Adjust the
  corners` instead of pretending.
- `Send to PC` uses the Phase 03 transfer engine and queues offline. Do not navigate to the Toasts
  reference screen after sending.

## Deck and EditDeck contract

- The Deck is a remote control surface, not a dashboard to admire. Every tile is a real command with
  a working, loading, success, and error state.
- Metrics: CPU, memory, GPU, battery, and network. Update at most once per second. Values are
  tabular; bars use `scaleX`. If a metric is unavailable, show `-`, not zero.
- Media: Play/Pause reflects the PC player state; Next skips; Mute and Mic are toggles. Volume uses
  a native range and commits with a short debounce.
- Apps: Editor, Browser, Terminal, Files are examples. Use the real installed app list and real
  icons when available. A generic glyph is better than a wrong brand mark.
- Capture: Record starts and stops PC recording with a timer; Screenshot captures the PC; Webcam
  opens Camera; Clip opens the clipboard sheet.
- System: Lock, Sleep, Restart, Shut down, Ring PC, and Wake. Sleep, Restart, and Shut down use
  `Confirm`. Ring is safe and gives one press animation.
- Tabs are four routes: `Deck` (Main), `DeckApps`, `DeckStream`, and `DeckSystem`. All four use the
  same command model. They do not duplicate four different dashboards.
- `DeckApps`: real installed apps in Work, Chat and mail, and Media groups. Opening focuses or opens
  a window. Long press offers open or close.
- `DeckStream`: scene selection, audio sources, Go live, Record, Mute, and Clip. `Starting` is a
  real pending state, never a fake scene. Recording shows a timer and stops cleanly.
- `DeckSystem`: power, sound, display, capture, and wake. Sleep, Restart, and Shut down use
  `Confirm`. Night toggles the PC display mode. Wake is safe and shows `Waking`.
- `EditDeck`: reorder, add, show, and hide tiles per PC and per deck page. Groups open a tile editor;
  `Done` commits; Reset lives in the group editor. Persist locally keyed by PC id. A hidden tile
  stays reachable from Search or the full command list; do not make a feature unreachable.
- Offline: keep the last metrics marked `Stale`, disable commands with a reason, and offer reconnect.

## Desk contract

- Desk mode is an always-on surface. Clock and date are real; the PC state line is real.
- `Wake PC` runs a wake attempt. `Pause` toggles the PC player and becomes `Play`. `Dim` lowers the
  surface brightness and turns off on tap.
- Keep the screen awake while Desk mode is open, and release the wake lock on exit.
- Provide an exit path. The export has no back control: tap anywhere to reveal a 44 px Exit control,
  and keep the system back action working. Do not trap the user.
- No continuous animation. The clock updates once per minute without movement.
- Avoid burn-in: keep the layout stable and offer Dim. Do not add a drifting clock.

## Banking pause contract

- Banking pause is a fail-safe privacy mode. When a chosen app is foreground, pause clipboard sync,
  notification mirroring, screen automation, and the debugging bridge. Restore exactly what was
  paused when the app leaves.
- `Unlock PC with fingerprint` stays available: it is authentication, not automation.
- `Chosen apps`: searchable app picker with toggles and a count. Detect banking apps as a suggestion,
  but require the user to confirm.
- `Developer options and debugging`: label what the app can actually pause. Do not claim to toggle
  the OS developer settings. Pause the app's own ADB/automation bridge and say so.
- `Assist on demand`: assist only while the PC is actively typing, and never during banking.
- `Show a toast when paused`: one toast on enter and one on exit, with what changed. No repeated
  toasts while the app stays open.
- If the service restarts, restore the user's normal settings. Never leave automation paused forever
  after a crash.
- Persist the chosen apps locally. Do not upload the app list.

## Apps contract

- List only apps that exist and can open a window on the PC. Show `Open on PC`, `Not open`,
  `Opening`, `Closing`, and `Unavailable`.
- Open starts a real window; Close closes that window. Do not show `Close` when nothing is open.
- Respect a window limit and explain it. Offer to close another window instead of failing silently.
- If the PC or the integration does not support app windows, hide the screen entry and explain in
  Guide. Do not fake a window.
- Use generic glyphs for unnamed apps. Use TheSVG only when the actual product is named.
- Resource warning: multiple app windows cost CPU and battery. Show a quiet note, not a modal.

## Permissions

| Permission | Why | Denied path |
|---|---|---|
| Camera | Webcam and document scan | Explainer, open app settings, keep Remote usable |
| Microphone | Webcam audio, dictation, voice commands | Explainer, continue without audio |
| Screen capture | Mirror the phone to the PC | Explainer, cancel returns to the previous screen |
| Audio capture | Include phone sound in the mirror | Explainer, mirror video only |
| Nearby devices | Find the PC on the local network | Explainer, use the paired relay |
| Notifications | Foreground capture and recording status | Explainer, capture cannot start without it |
| Accessibility / automation | Remote input and assist where required | Explainer, disable automation features |

- Request at the moment of use. Never a permission batch on entry.
- The screen-capture consent is per session on modern OS versions. Do not cache it.
- Show why a capability is missing and what still works.

## Icons

UI icons use AnimateIcons Lucide:

`lu-x`, `lu-circle-question-mark`, `lu-refresh-cw`, `lu-image`, `lu-scan`, `lu-camera`, `lu-video`,
`lu-zap`, `lu-play`, `lu-pause`, `lu-square`, `lu-chevron-left`, `lu-chevron-right`, `lu-chevron-up`,
`lu-chevron-down`, `lu-grid-3x3`, `lu-layout-grid`, `lu-keyboard`, `lu-mic`, `lu-volume-2`,
`lu-monitor`, `lu-smartphone`, `lu-moon`, `lu-sun`, `lu-lock`, `lu-power`, `lu-bell-ring`,
`lu-settings`, `lu-pencil`, `lu-grip-vertical`, `lu-eye`, `lu-eye-off`, `lu-maximize`, `lu-minimize`,
`lu-wifi`, `lu-wifi-off`, `lu-battery`, `lu-cpu`, `lu-memory-stick`, `lu-gauge`, `lu-app-window`,
`lu-folder`, `lu-file`, `lu-terminal`, `lu-globe`, `lu-notebook`, `lu-music`, `lu-clipboard`,
`lu-trash-2`, `lu-check`.

- 40 px header buttons on dark camera screens, 20 px icons.
- 48 px floating controls on landscape screens, 22 px icons.
- 26 px icons in 90 px Deck tiles.
- 22 px icons in 84 px Desk tiles.
- Gamepad labels use Inter Tight 16/700, not icons.
- No brand marks are required in this phase. If the PC is explicitly identified as Windows, use
  `microsoft-windows`; if an app is explicitly named, use its TheSVG slug. Do not brand a generic
  `Chat app`, `Gallery`, `Music`, `Notes`, or `Browser` tile.

## Motion

Required skills:

- `60fps-animation`: mirror, camera preview, remote pointer, gamepad sticks, Deck meters, live
  quality changes. Transform and opacity only.
- `svg-animation`: connection pulse, scanner edge success, recording indicator, fingerprint success.
- `page-transition-animation`: portrait to landscape for PCScreen, Gamepad entry and exit, Deck to
  EditDeck, Camera to Scanner.
- `find-animation-opportunities`: audit before adding motion. Input surfaces get feedback, not
  decoration.
- `awwwards`: landscape composition, control hierarchy, contrast on dark surfaces, and one-hand
  reachability.

Rules:

- Remote pointer: smooth at 60 fps with coalesced input. No trailing animation that makes the pointer
  feel late. A press ripple is optional and must not delay the click.
- PCScreen: controls stay at 14% white; no pulsing. Stream reconnect uses one overlay fade. The
  orientation change is a fade, not a rotating animation.
- Mirror: the big clock updates per minute and never animates. Status changes fade 160 ms. Quality
  switch shows `Applying` without moving the layout.
- Camera: controls do not auto-hide in the export; keep them visible. Zoom change is a 180 ms
  transform on the preview only if the camera supports digital zoom. Torch and flip give immediate
  state, no flash.
- Scanner: edge guide is static. A successful detection draws the four corners once. Capture uses a
  white shutter press, not a full-screen flash. Review transition is 220 ms.
- Deck: meter bars use `scaleX`; number changes do not animate. Tile press scale .94. Recording
  indicator pulses only while recording. No idle icon loops.
- Gamepad: stick nubs follow the finger with a transform; triggers fill with a clip-path or scaleY;
  buttons scale .94. No idle glow, no vibration loop.
- Desk: no entrance, no clock animation, no idle motion. Dim fades 300 ms.
- Banking: switches only. The pause toast enters and exits; no continuous shield pulse.
- Apps: row state changes in place. Opening a window may show a small progress indicator; closing
  fades the status.
- Reduced motion: no zoom animation, no scanner draw, no pulse, no gamepad haptics tied to motion,
  no page slide. Keep all state visible.

Hard rules: no animated width, height, top, left, margin, box-shadow, filter, or background-size.
No infinite shimmer. One clock. Pause all rendering when the app backgrounds.

## Orientation and layout

- `PCScreen` and `Gamepad` are 844 x 390. Lock landscape, hide system bars, respect display cutouts,
  and reserve `env(safe-area-inset-left/right)`.
- `PCScreen` stream area: 76 px from the left, 16 px from the right, 12 px from top and bottom. The
  48 px control rail sits at 14 px from the left, 12 px top and bottom.
- `Gamepad` uses absolute positions from the export. Keep every control at least 48 x 48 px and
  inside the safe area. Recompute positions for 844 x 390 and for wider 20:9 landscape.
- Prevent pull-to-refresh, text selection, context menus, and browser zoom on input surfaces.
- Portrait screens must not rotate. Only enter landscape through a deliberate full-screen action.
- On exit, restore the previous orientation and the previous route.

## Font lock

Inter Tight only, weights 400, 500, 600, 700.

- Camera/scanner header pill 14/600. Controls 14/600.
- Mirror clock 60/500, -0.05em, tabular. Desk clock 108/500 on 390 px, clamped to 72-108 on smaller
  heights, tabular. Do not use a second display face.
- Deck metric value 24/500; label 12/400; tile label 12/600.
- PCScreen has no text except accessible labels; controls are icon-only with labels.
- Gamepad labels 16/700.
- Banking and Apps rows use 14/600 + 12/400.
- Timers, latency, fps, percentages, and volume are tabular.
- Inputs, sliders, and buttons explicitly inherit Inter Tight.

## Corrections to the export

1. `Scanner`: the main button says `Start`; it should say `Capture` in scanner mode. `Send to PC`
   must send through the transfer engine, not link to the `Toasts` reference screen.
2. `Camera`: the main button says `Start`; define it as start/stop webcam streaming and change the
   label/icon with state. Torch must disable when the active camera has no flash.
3. `Remote`: only the Touchpad tab has content. Air mouse and Present now have exported screens;
   wire each tab to its screen. Keyboard and Dictate remain sheets.
4. `PCScreen`: the screen area is a gradient placeholder. Use a real stream or a marked placeholder.
   The keyboard control uses a grid glyph; use `lu-keyboard`.
5. `Deck`: Apps, Stream, and System now have exported screens. Keep the Deck on Main and wire each
   tab to its screen. `Wake` is a power action but does not open Confirm; keep Wake safe, and route
   Sleep, Restart, and Shut down through Confirm.
6. `Desk`: no exit control exists. Add a reveal-on-tap Exit and keep system back working.
7. `Banking`: do not claim to toggle OS developer options. Pause the app's automation bridge and
   label it honestly.
8. `Apps`: `Open on PC` and `Close` must reflect real window state. Do not show `Close` for a closed
   app.
9. `Gamepad`: the source shows empty circles and labels only. Add stick nubs, press states, and a
   connection indicator without changing the layout.
10. `Deck`: `Mic` is ambiguous. Define it as the PC microphone mute toggle, not push-to-talk, and
    show its state.
11. `AirMouse`: `Hold to move` must explain the motion permission and provide a touchpad fallback.
    The speed slider changes gain, not pointer acceleration silently.
12. `Present`: the slide count, elapsed timer, and speaker notes must be real presentation data or
    clearly marked placeholders. Do not invent a deck.

## Acceptance

- [ ] Remote pointer, scroll, click, keyboard, and dictate work with low latency and no stuck input.
- [ ] Air mouse enables motion only on request, recenters, and falls back to touch.
- [ ] Present shows real slide state, notes, timer, laser, black screen, and a safe end action.
- [ ] PCScreen shows a real stream, floating controls, reconnect overlay, and power confirmation.
- [ ] Mirror captures screen and optional audio, shows real quality, and stops cleanly.
- [ ] Camera starts and stops, flips, zooms, and handles missing torch and permissions.
- [ ] Scanner captures, reviews, retakes, adds pages, and sends through the transfer engine.
- [ ] Deck metrics and commands are real; unavailable metrics show `-`; all four tabs open complete
      screens.
- [ ] EditDeck reorders, adds, shows, and hides tiles, toggles gauges and volume, commits with Done,
      and resets per PC.
- [ ] Gamepad supports multitouch, sticks, D-pad, triggers, face buttons, and haptics.
- [ ] Desk shows the real time, wakes the PC, controls media, dims, and can always be exited.
- [ ] Banking pause activates and restores correctly, survives restart, and never leaves automation
      paused after a crash.
- [ ] Apps opens and closes real windows, respects limits, and hides unsupported entries.
- [ ] Landscape screens fit 844 x 390 and wider without clipping or unsafe-area overlap.
- [ ] All capture and input resources release on background, stop, error, and route exit.
- [ ] All live surfaces hold 60 fps on a mid-range phone; degraded states are visible.
- [ ] Reduced motion removes zoom, draw, pulse, and page travel without hiding state.
- [ ] Inter Tight 400/500/600/700 is the only family on all 16 screens.
- [ ] Every screen in this phase is in the phase folder and all local links resolve.
