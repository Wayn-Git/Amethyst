# NectarLink screen mirroring protocol (verbatim reference)

> Source: `/home/wayne/Documents/GitHub/nectarlink/docs/protocol/mirror.md`
> Upstream commit: `6f1643517e0c73a621e0b989611f96c1487737ad` (2026-12-14)
> License: CC BY 4.0 (NectarLink documentation). Copied here as reference.
> The text below is unmodified except for this header.

---

# Screen mirroring (protocol v0)

> Status: **draft.** Builds on [protocol v0](v0.md); breaking changes are
> allowed until v1. License: CC BY 4.0.

A PC shows a phone's screen. The phone's user agrees each time (Android
asks); the phone then streams its screen as H.264 or, when both sides support
it, H.265 on a stream of its own,
and its sound, when the PC asks, on another (§5). The PC can also use the
phone with its mouse and keyboard (§4), and open the phone's apps in
windows of their own (§6).

## 1. Capabilities

| ID | Offered by | Meaning |
|---|---|---|
| `mirror.capture` | phone | Shares its screen when its user agrees |
| `mirror.view` | PC | Shows a phone's screen |
| `mirror.decode.hevc` | PC or phone | Decodes H.265 screen-mirroring streams |
| `mirror.pace` | PC or phone | Reports video packets as they arrive, and paces what it sends by those reports (§3) |
| `mirror.input` | phone | Takes the PC's mouse and keyboard while mirrored (Assist: an accessibility service the user turns on; Elevated: injected input) |
| `mirror.audio.playback` | phone | Shares the sound of apps that allow it while mirrored (Android 10+) |
| `mirror.audio` | phone | Shares all its sound while mirrored (planned, Elevated) |
| `mirror.sound` | phone | Shares its sound on its own, without the screen (`sound_only`, §5) |
| `mirror.virtual_display` | phone | Runs apps on displays of their own, shown in windows on the PC (Elevated, Android 11+) |
| `mirror.notification_link` | phone | Opens a notification's own screen in its app's window (`notification_key`, `mirror.open_notification`, §6; Elevated, Android 12+) |
| `mirror.apps.manage` | phone | Looks after its apps for a PC: App info, Force stop, Clear storage, Turn off and on (Elevated, the main user only; §6.1) |
| `mirror.apps.all` | phone | With `mirror.apps.manage`: lists every app of its main user when asked (`all`), and removes (keeping the data or not) and restores them (§6.1) |
| `mirror.touch.multi` | phone | Holds several of the PC's fingers down at once (`pointer` on `touch`, §4): Elevated through the shell helper, not the system service or Assist |
| `mirror.screen.pickup` | phone | Lights its own screen, turned off while mirroring, when it's touched (or a volume key is pressed), and says so with `mirror.notice` `screen_lit_here`: Elevated through the shell helper, where it can read the phone's touchscreen |
| `mirror.app_profiles` | phone and PC | Distinguishes owned secondary Android profile apps (`user_id`, `profile_kind`, and `app_user`) |
| `mirror.listen` | PC | Plays a mirrored phone's sound |
| `mirror.volume` | PC or phone | Plays the phone's sound at its own volume, and shares that volume both ways (`mirror.volume`) |
| `mirror.displays` | PC | Lists its screens and shares the one a phone picks (`display`) |
| `mirror.windows` | PC | Lists shareable app windows and streams the one a phone picks (`window`) |
| `mirror.capture.sound` | PC | Sends its sound with its screen to a phone that asks (`audio`) |
| `mirror.pointer` | phone or PC | Takes a PC's mouse over the edge of its screen (§4.1): a phone with Elevated, a PC on Windows or Linux |
| `mirror.pen` | PC | Takes the stylus of a phone viewing its screen as its pen tablet (§4.2): Windows, and Linux with uinput |

Both devices must allow it: the `mirroring` device toggle, on by default,
on each side.

## 2. Control messages

On the control stream.

```
t = "mirror.start"     id = n   b = { max_size: uint, fps: uint, bitrate: uint, ? audio: bool,
                                     ? session: uint, ? app: text, ? app_user: uint,
                                     ? stay_awake: bool, ? screen_off: bool, ? watch: text,
                                     ? sound_only: bool, ? display: uint, ? window: text,
                                     ? no_prompt: bool, ? notification_key: text }
t = "mirror.stop"      id = n   b = { ? session: uint, ? reason: text }
t = "mirror.power"              b = { ? stay_awake: bool, ? screen_off: bool }
t = "mirror.rotate"             b = { ? landscape: bool }
t = "mirror.keyframe"           b = { ? session: uint }
t = "mirror.resize"             b = { session: uint, width: uint, height: uint, ? zoom: uint }
t = "mirror.open_notification"  b = { session: uint, key: text }
t = "mirror.notice"             b = { ? session: uint, code: text }
t = "mirror.apps"      id = n   b = { ? off: bool, ? all: bool }
t = "mirror.apps"      re = n   b = { apps: [{ pkg: text, label: text, ? icon: bytes, ? user_id: uint, ? profile_kind: text,
                                                ? off: bool, ? system: bool, ? removed: bool, ? no_launcher: bool }] }
t = "mirror.apps.manage" id = n b = { pkg: text, action: text }
t = "mirror.displays"  id = n   b = { ? want_previews: bool }
t = "mirror.displays"  re = n   b = { displays: [{ id: uint, width: uint, height: uint,
                                                  ? primary: bool, ? preview: bytes }] }
t = "mirror.windows"   id = n   b = { ? want_previews: bool }
t = "mirror.windows"   re = n   b = { windows: [{ id: text, title: text, ? preview: bytes }] }
t = "ok"               re = n
```

Each mirroring is a **session** the PC numbers: 0 (the default) is the
phone's screen; any other is an app window (§6). A missing `session`
means 0, so PCs and phones that predate sessions work as before.

- `mirror.start` (PC → phone): show me your screen, its longer side at most
  `max_size` pixels, at most `fps` frames a second, aiming for `bitrate`
  bits a second, and with `audio` (default false), its sound too. For the
  phone's screen (`session` 0), `stay_awake` keeps the phone's screen from
  timing out while mirrored, and `screen_off` (Elevated) turns the phone's
  physical display panel off while the mirror keeps running. The
  phone answers `ok` once it has asked its user; video follows only if the
  user agrees, and sound only if the phone can (it may share the screen
  without it). Errors: `DENIED` (mirroring is off for the PC),
  `UNSUPPORTED` (no `mirror.capture`).
- `sound_only` (PC → phone, `session` 0 with `audio`, never with `app`,
  `watch`, `stay_awake` or `screen_off`): only the phone's sound, no video
  stream; the PC plays it without a window. Sent only to a phone that offers
  `mirror.sound`; one that doesn't answers `UNSUPPORTED`, so an older phone
  is never asked for its screen instead. `mirror.stop` (session 0) ends it.
- `no_prompt` (PC → phone, with `sound_only`): the sound is only nice to
  have (the PC asks for it with its app windows, §6). A phone that can't
  share it without asking its user (Android's screen-capture prompt, say
  when the Elevated helper can't record) goes without it: it answers an
  error, or ends the sound stream before any sound. A phone from before it
  ignores it and may still ask.
- `audio` (phone → PC, viewing the PC's screen: `session` 0, no `watch`):
  Sound on phone. The PC sends its sound too, as Play on phone and Phone
  speaker send it, until the view stops. Sent only to a PC that offers
  `mirror.capture.sound`; a phone drops it for any other, and a PC that
  doesn't offer it ignores it, so the screen comes as before. A PC may
  mute its own speakers meanwhile, as it does for Play on phone.
- `watch` (phone → PC, `session` 0 only, never with `app`): Play on phone.
  Show what this PC player plays instead of the PC's screen, after the PC
  offered it with `media.watch` ([media.md](media.md) §4).
- `mirror.stop` (either way): stop. The PC stops reading the video stream;
  the phone stops sharing, restores normal display power, and finishes it.
  A phone ending an app window (§6) may say why in `reason` (at most 300
  bytes), when its app couldn't start: Android's own words, such as
  `Error: Activity class {...} does not exist.` It sends this before it
  ends the video stream, and the PC shows it in the window instead of "the
  app closed". A PC never sends `reason`; one from before it ignores it.
- `mirror.sound` (PC → phone, `on`): stop sending the phone's sound to the PC
  so the phone plays it again, or start again. A phone from before this
  message answers `UNSUPPORTED`.
- `mirror.volume` (either way, `level` 0 to 100): how loud the PC plays the
  phone's sound, apart from the PC's own volume (#577). The PC sends it when
  its slider moves and when the sound starts; the phone sends it when its
  volume keys are pressed while its sound plays on the PC on its own. Only
  between devices that both offer `mirror.volume`, with `mirroring` on. Not
  answered.
- `mirror.power` (PC → phone): update `stay_awake` and `screen_off` while
  mirroring the phone's screen (`session` 0). Not answered.
- `mirror.rotate` (PC → phone): turn the mirrored screen to landscape, or back
  to portrait. The phone holds that rotation while it's mirrored (with
  Elevated; without it nothing happens) and lets its own rotation take over
  again when mirroring ends. Not answered; older phones ignore it.
- `mirror.keyframe` (PC → phone): the decoder lost its place; send a
  keyframe next. Not answered.
- `mirror.resize` (PC → phone): resize an app window's display (`session != 0`)
  to `width × height` pixels, the app drawing at `zoom` percent (50 to 200;
  100 when missing) of the display's usual density. Not answered; the phone sends a new `config`
  packet on the video stream once its encoder restarts at the new size.
- `mirror.listen.ask` (phone → PC): play my sound. Only to a PC offering
  `mirror.listen.ask`, with the phone's `mirroring` switch on there. The PC
  answers `ok` and starts a sound-only `mirror.start` as if its own user had,
  so the phone's consent works as usual; the phone ends it with `mirror.stop`.
- `mirror.notice` reports a mirroring status to the viewer. A phone sends
  `input_blocked` when it refuses the PC's taps and keys (Xiaomi, Redmi and
  POCO phones do until **USB debugging (Security settings)** is on). A PC
  sends `pc_capture_failed` for session 0 if it cannot start or continue
  sharing its screen, `pc_secure_screen` when Windows switches to its secure
  desktop (such as a UAC prompt or Ctrl+Alt+Del), `pc_locked` when the lock
  screen holds the secure desktop, and `pc_desktop_back` once the user's own
  desktop returns. A phone offering `mirror.screen.pickup` sends, for
  session 0, `screen_lit_here` when its own screen, turned off for this
  mirroring (`screen_off`), lit because someone touched the phone or pressed a
  volume key, or went to sleep while dark (its power button) and so wakes lit;
  and `screen_lit_alert` when it lit for a call or an alarm. The PC then shows
  the screen on for the rest of that mirroring, sends `mirror.power` with
  `screen_off: false` (an app window's `mirror.power` may have crossed the
  notice), and sends no `screen_off: true` for it unless its user turns it off
  again.
  Viewers ignore unknown codes and send no reply.
- `mirror.displays` (phone → PC): up to 16 screens available to this phone,
  default first. Only to a PC offering `mirror.displays` that shares its
  screen with this phone. The phone names one in `mirror.start`'s `display`
  for a session 0 view of that PC, or omits it for the default. Windows uses
  the main screen at stream start when `display` is omitted. If that screen
  or an explicitly selected screen disappears, the stream ends with
  `pc_capture_failed`. On Linux Wayland the list holds the monitors picked
  in the system's screen sharing dialog: it is empty until sharing starts,
  its IDs last only for that sharing, and a PC may reject an ID it doesn't
  know instead of sharing a different screen. Sizes there may be logical
  rather than physical; the stream's config gives the video size. Older PCs
  may ignore `display`.
- `mirror.windows` (phone → PC): at most 64 app windows on a PC that allows
  screen sharing for that phone. The phone can select a window ID in
  `mirror.start`'s `window` for a view-only session 0 stream. Closing the
  window ends the stream. Audio and input are available with entire-screen
  sharing, while a selected app window sends video only.
- `want_previews` requests PNG thumbnails up to 48 KiB each. Displays and
  windows can be listed without thumbnails when capture is unavailable.

## 3. The video stream

The phone opens a bidirectional stream with the header
`{ svc: "mirror", op: "video", v: 1 }` (v0 §4), then writes packets until
it stops. The PC finishes its side, or stops reading, to end the stream.
It writes nothing else, unless both devices offer `mirror.pace`: then it
writes one byte (any value) per packet it has read, config packets included,
and the phone keeps its video from getting more than 250 ms ahead of those
reports beyond a round trip. A device from before `mirror.pace` must not be
sent reports: it reads at most 64 bytes back, then takes the stream as ended.
A PC sharing its screen with a phone does the same, the other way round.

Each packet is:

```
u32 length (big-endian; counts everything after it)
u8  kind      // 0 config, 1 frame, 2 keyframe
u64 time      // capture time in microseconds, big-endian (only differences mean anything)
    data
```

- **config**: the stream's format, CBOR `{ codec: "h264" | "h265", width: uint,
  height: uint, ? session: uint, ? app_name: text, ? display: uint }`. First, and
  again whenever it changes (the phone turned). A PC sharing its screen puts in
  `display`, the screen it shows (an `id` from `mirror.displays`): after the
  phone asks for another screen, it drops frames whose format names a
  different one, even if that format came after it asked. Without `display`
  (an older PC) the phone takes the first format sent after it asked. Older
  phones ignore it.
- **frame**: one H.264 or H.265 access unit (Annex B) that depends on earlier ones.
- **keyframe**: an access unit that starts fresh (an IDR/IRAP picture), with
  the codec's parameter sets before it (SPS/PPS for H.264; VPS/SPS/PPS for H.265).

Packets are at most 8 MiB. Video is BT.709, limited range.

The PC can also send its screen to the phone using the same packet format.
It uses H.265 when the phone advertises `mirror.decode.hevc` and the PC's
HEVC encoder starts successfully; otherwise it uses H.264. If the codec changes
during a stream, the sender sends a new config packet.

## 4. Input

```
t = "mirror.input"   b = { type: "touch", action: "down" | "move" | "up", x: float, y: float, ? pointer: uint }
                   | { type: "scroll", x: float, y: float, dx: float, dy: float }
                   | { type: "key", key: text }
                   | { type: "text", text: text }
                   | { type: "gamepad", buttons: uint, lx: int, ly: int, rx: int, ry: int, lt: uint, rt: uint }
```

Sent by the PC, not answered (input is only worth it right away), and
only to phones that offer `mirror.input`. Positions are fractions of the
screen as the phone shows it now (0 at the left or top, 1 at the right or
bottom), so they hold at any size and rotation.

- `touch`: one finger. At Elevated, the phone injects each down, move and
  up as it comes, so dragging is live. At Assist, Android plays a gesture
  whole, so the phone turns each down and up into a tap (barely moved), a long
  press (held 450 ms or more) or a swipe along the way it went, when it
  comes up.
- `pointer` (0 to 9, left out for 0): which finger, for several down at
  once, as key mapping in games holds them (#739). Each finger has its own
  down, moves and up. A PC sends fingers other than 0 only to a phone that
  offers `mirror.touch.multi`; phones from before it would read them all as
  one finger, and both sides drop a `pointer` above 9. The phone injects one
  gesture: the first finger down is `ACTION_DOWN`, more are
  `ACTION_POINTER_DOWN`, every move carries every finger, one of several
  lifting is `ACTION_POINTER_UP` and the last `ACTION_UP`. A finger held
  sends nothing until it moves or lifts, so the phone never lifts one for
  being quiet; it lifts every finger still down when that mirroring ends
  (`mirror.stop`, or the link dropping) and when its helper's connection
  closes.
- `scroll`: the mouse wheel at a point, in notches (positive: down or
  right); the phone swipes the other way.
- `key`: `back`, `home`, `recents`, `notifications`, `lock`, `enter`, `backspace`,
  `delete`, `left`, `right`, `up`, `down`, `tab`, `copy`, `cut`,
  `select_all`, `send`, `keyboard_on` or `keyboard_off`. Others are dropped (so
  phones from before `copy`, `cut` and `select_all` ignore them). `copy`,
  `cut` and `select_all` act on the focused text field. `send` presses the focused field's action through the
  accessibility service, or is a plain `enter` without it. `keyboard_on` and `keyboard_off` mark
  when a PC starts or stops typing on the phone (`session` 0) without
  opening a video stream; the phone shows a banner with a button to stop it
  (which sends `mirror.stop` for `session` 0 back to the PC).
- `text`: typed text (at most 4 KiB), into the focused text field. When the
  accessibility service (`InputService`) is running, non-ASCII / Unicode
  text is inserted directly into the focused editable node; at Elevated
  without the accessibility service, ASCII/Latin text is typed as key events
  and non-ASCII text is pasted via the phone's clipboard (`KEYCODE_PASTE`).
- `gamepad`: controller state forwarded from the PC's connected gamepad
  (e.g. XInput). `buttons` is a 16-bit XInput-compatible button bitmask
  (D-pad up/down/left/right, Start, Back, L3, R3, LB, RB, Guide, A, B, X, Y);
  `lx`, `ly`, `rx`, `ry` are signed 16-bit thumbstick axes (`-32768..=32767`);
  `lt` and `rt` are unsigned 8-bit trigger axes (`0..=255`). At Elevated,
  the phone injects matching `KeyEvent` (`SOURCE_GAMEPAD`) and `MotionEvent`
  (`SOURCE_JOYSTICK`) inputs on the target display.

The Windows app maps the left button to a finger, right-click to Back,
middle-click to Home, Ctrl+C to syncing the phone's clipboard back to the PC,
and Ctrl+V to syncing the PC's clipboard (`clip.set`) and pasting/typing into
the phone. Dragging and dropping files onto the mirror canvas sends them to
the phone via the `files` service (`files.offer`). The app also offers a
**Type on phone** bar on Home (and in the Command Palette) to type on the
phone with the PC keyboard without mirroring its screen.

### 4.1 A PC's mouse over the edge of its screen (`pointer.*`)

A PC moves its mouse onto a device beside it (#107, D432): a phone that
offers `mirror.pointer` (with Elevated, which adds a pointer of its own), or
another PC that offers it (Windows and Linux).

```
t = "pointer.enter"  id = n  b = { edge: "left" | "right", y: float32 }   ; y: 0..=1 down that edge
t = "pointer.enter"  re = n  b = { width: uint, height: uint, scale: float32 } ; pixels, and pixels per count
t = "pointer.move"           b = { dx: int, dy: int, buttons?: uint8, wheel?: int8 } ; no reply
t = "pointer.where"  id = n  b = {}
t = "pointer.where"  re = n  b = { x: float32, y: float32 }          ; pixels of that screen
t = "pointer.leave"          b = {}
```

- `edge` is the receiver's edge facing the PC: the pointer comes in there,
  `y` of the way down, and goes back when it's pushed against it again. The
  PC counts where the pointer is from the moves (`dx`, `dy` in counts, at
  most 4096 each) and asks `pointer.where` only when it seems to be back at
  that edge.
- The receiver answers `pointer.enter` once its pointer is on that edge, `y`
  of the way down (`y` × (`height` − 1) pixels), and checked there where it
  can say: the PC counts from that point, so a pointer left anywhere else is
  off from the first move. A PC splits a longer move than 4096 counts rather
  than dropping the rest, and the PC's cursor comes back at the same height
  on its own edge.
- `buttons` is the buttons held (1 left, 2 right, 4 middle); `wheel` is whole
  notches, positive forward.
- A phone takes it while `mirroring` is on for that PC. A PC takes another
  PC's mouse only while `remote_input` is on for it: the first
  `pointer.enter` while it's off is `DENIED` and asks the user once, like
  `remote.check`. Keys to a PC go as `remote.input` ([remote.md](remote.md));
  to a phone, as `mirror.input` `key` and `text`.
- A PC places its cursor rather than nudging it (`scale` 1), so its pointer
  speed doesn't change the distances counted, and lets go of any held button
  on `pointer.leave` or when the session ends.

### 4.2 A phone's stylus as the PC's pen (`mirror.pen`)

A phone or tablet viewing a PC's screen (`session` 0, no `watch` or
`window`) draws on it with its stylus as the PC's pen tablet: pressure,
tilt, hovering, the eraser end and the side buttons. Fingers keep sending
`mirror.input` as before.

Pen reports travel only in QUIC datagrams, after the one-byte channel tag
`0x02` (`remote.*` input is `0x01`), at most 1 KiB of CBOR:

```
report = { seq: uint32, samples: [1*8 sample] }      ; the last sample is number seq
sample = { x: float32, y: float32,                   ; 0..=1 of the screen shown
           contact: "away" | "hover" | "touch",
           ? tool: "pen" | "eraser",                 ; left out for pen
           ? pressure: float32,                      ; 0..=1, 0 unless touching
           ? tilt_x: float32, ? tilt_y: float32,     ; degrees, -90..=90
           ? buttons: uint8,                         ; 1 nearer the tip, 2 the other
           time_us: uint64 }                         ; when measured, phone's steady clock
```

- Every sample is the whole pen, never a change. `tilt_x` and `tilt_y` are a
  W3C `PointerEvent`'s `tiltX` and `tiltY`: positive when the pen's top leans
  right, and towards the user; both 0 when the pen can't tell.
- `time_us` is when the phone measured the sample, in microseconds of its
  own steady clock (Android: the `MotionEvent`'s event time), from any
  start. The PC plays each sample back at that pace rather than as it
  arrives: it matches the two clocks by the quickest samples have come over
  the last 2 s, and holds every sample for the jitter that 99% of them have
  had on top of that (at least 2 ms, at most 30 ms). A stroke on the PC is
  then the stroke on the phone, later by that delay, with its spacing kept.
  Within a stroke the delay moves gradually (the pen's time stretched by at
  most 25% or squeezed by 5%); during a pause of 40 ms or more it moves at
  once. A sample later than its time goes out as it comes, in order. A
  sample timed up to 100 ms before the one ahead of it counts as measured
  with it; a clock that steps back further, or jumps 10 s or more (a
  restart), is matched again.
- Samples are numbered one after another (wrapping at 2³²), and each report
  carries the new samples with up to 3 sent just before, so one lost report
  costs nothing. A receiver applies only the samples newer than the newest it
  has, and starts over when the numbers jump far back (the phone's app
  restarted).
- While the pen is near (`hover` or `touch`), the phone repeats its newest
  report every 50 ms even when the pen is still, and sends `away` twice more
  after it leaves. A PC that hears nothing from a near pen for 300 ms lifts it,
  so a phone that drops off never leaves the pen pressed.
- The phone sends reports only to a PC that offers `mirror.pen`. The PC takes
  them from a phone it shares its screen with, while that phone views the
  whole screen, under the same `remote_input` toggle as
  [remote input](remote.md): while it's off, reports are dropped and the user
  is asked once, when the pen first comes near. Their samples still count as
  seen, so none of them is played once the toggle is on. It drops reports
  beyond a burst of 250 and 1000 a second.
- A phone with a stylus sends one `away` sample once the PC's screen shows,
  before the pen comes near: the PC readies its pen then, so the first
  stroke isn't lost while the system takes in a new device.
- The PC lifts the pen and lets its device go when that screen's viewing
  ends. On Linux it places
  it with a virtual tablet (`uinput`, absolute axes the screen's shape) that
  libinput hands to apps as a real pen: a touch counts from a little
  pressure, so the lightest stroke still draws. On Windows it's a synthetic
  pen (`CreateSyntheticPointerDevice`) on the screen shown, in its physical
  pixels, that apps get through Windows Ink: pressure 1 to 1024 while
  touching, tilt in whole degrees, either button as the barrel button, the
  eraser as the pen inverted. A tip lifting into hover stays in range on its
  up frame, so apps keep the brush outline. Windows may drop a pen it hasn't
  heard about for a while, so the PC shows a pen held still again every
  50 ms. The pen lasts for the viewing session (up to a minute without a
  word from the phone), and on Windows' secure desktop it's lifted at once.

## 5. Sound

When the PC asked for it, the phone opens a second stream with the header
`{ svc: "mirror", op: "audio", v: 1 }`, with packets as in §3:

- **config**: the sound's format, CBOR `{ codec: "pcm_s16le", rate: uint,
  channels: uint }`: 16-bit little-endian PCM, channels interleaved, 8 to
  96 kHz, mono or stereo. First, and again if it changes.
- **frame**: a few milliseconds of sound (Android sends 10 ms of 48 kHz
  stereo, 1,920 bytes), whole sample frames only.

To a PC that offers `mirror.audio.opus` (since 0.1.7, #1043), the phone may
send Opus instead: the config is `{ codec: "opus", rate: 48000, channels:
1 or 2 }`, and each frame is one Opus packet (RFC 6716, no Ogg framing).
Android encodes 20 ms packets at 128 kbit/s, about 16 KB/s against PCM's
190 KB/s, with its own Opus encoder (Android 10 and later). A phone without
one, and any PC that doesn't offer `mirror.audio.opus`, keeps PCM. Each
packet's time is when its first sample was captured, as with PCM, so the
silences the phone leaves out still show as gaps. The PC decodes Opus with
libopus and plays it like PCM; a packet it can't decode is skipped. A PC that
gets an Opus config without offering `mirror.audio.opus` ends the stream. The
microphone and calls always stay PCM.

A PC that doesn't offer `mirror.listen` resets the stream. The stream ends
with the video: when either side stops mirroring, or the connection drops.
With `sound_only` there's no video: the sound stream is all there is, and
it ends when either side stops or the connection drops.

On Android, the sound is what apps play (media, games, and apps that don't
say otherwise), captured with the screen share's consent and the
permission to record audio, which the phone asks for the first time a PC
wants the sound. Apps that don't allow playback capture, and calls, aren't
heard. Sharing all sound (`mirror.audio`) is planned for Elevated.

While mirroring, the phone's own speaker keeps playing with playback
capture, and the PC can mute its copy. Through Elevated the sound comes
from the remote submix, which takes it off the speaker. With only the sound
(`sound_only`), the phone turns its media volume to 0 for playback capture
and gives it back afterwards: a loopback capture is fixed volume, so the PC
still gets it at full level.

## 6. App windows

With `mirror.virtual_display`, a PC can open one of the phone's apps in a
window of its own, beside whatever the phone's screen shows:

- `mirror.apps` (PC → phone) lists the apps that can open: launchable ones,
  by name, each with its package name, optional Android secondary profile
  `user_id` (1 to 100,000 for owned unlocked work, clone, or OEM twin apps;
  omitted for the main user 0) and `profile_kind` (`"work"` or `"clone"`),
  and a small PNG icon (at most 8 KiB; at most 500 apps, and icons may be left
  out to keep the answer small). Since 0.1.7 the phone keeps all the icons
  under 768 KiB by drawing the biggest ones smaller, so every app keeps one;
  before, the apps at the end of a long list went without. Secondary
  profiles are sent only when both sides offer `mirror.app_profiles`, and
  exclude Private Space, quiet-mode or locked profiles, Guests, and other
  device users. The whole answer always
  fits in one frame: past 1 MiB less 16 KiB, the phone leaves out icons, from
  the end of the list, then apps. Errors: `DENIED`, `UNSUPPORTED` (neither
  `mirror.virtual_display` nor `mirror.apps.manage`).
- `mirror.start` with `app` (a package name), optional `app_user` (for a
  listed secondary profile when both sides offer `mirror.app_profiles`), and a `session` other than 0
  runs that app on a display of its own and streams it like the screen,
  with no prompt (Elevated was the user's consent). Its video stream's
  config packets carry `session` (the config's CBOR gains `? session:
  uint`). Sound isn't sent for app windows. `BAD_MESSAGE` when `app`,
  `app_user`, and `session` don't go together; `UNSUPPORTED` if `app_user`
  is set without `mirror.app_profiles`.
- `mirror.input` gains `? session: uint`: input for an app window goes to
  its display. App windows take input whenever the phone offers
  `mirror.virtual_display`; the screen still needs `mirror.input`.
- `mirror.resize` with `session`, `width` and `height` resizes that window's
  virtual display (clamped to even dimensions within encoder limits, keeping
  density sensible) and restarts its H.264 encoder, sending a new `config`
  packet and keyframe so the app re-lays out at the new aspect ratio.
- `notification_key` on `mirror.start` with `app` (at most 256 bytes; only
  to a phone offering `mirror.notification_link`, which others ignore): the
  window opens because its user clicked this notification (Android's
  `StatusBarNotification.key`) on the PC. Once the app is on its display,
  the phone sends the notification's content intent to that display, so
  the window shows the conversation or screen it's about, and clears the
  notification if a tap would have. It does this only for an activity
  intent of the window's own app and user, on Android 12+, and never on the
  phone's own screen. When it can't (the notification is gone, or Android
  refuses), the app stays as it started.
- `mirror.open_notification` (PC → phone, only to a phone offering
  `mirror.notification_link`): the same for a window `session` that's
  already open. Not answered; ignored for a window that isn't open.
- `mirror.stop` and `mirror.keyframe` with a `session` are about that
  window; stopping one closes the app's display (the app closes with it).
  When the app closes its last activity on the phone, the phone finishes
  that session's video stream. When the app never started, it first sends
  `mirror.stop` with the `reason` Android gave (§2).

On Android, the Elevated helper (running as the shell user) makes a
virtual display for each window with its display IME policy set to hide the
soft keyboard, attaches an H.264 encoder drawing from it, and starts the app
there; the phone shows a notification while any app window is open, with a
button to close them all.

### 6.1 Looking after the phone's apps

With `mirror.apps.manage`, a PC can do what the phone's App info screen does
to one of its apps. A phone offers it only with Elevated and only to its main
user (Android user 0), even when it can't open apps in windows (Android Go):
it then answers `mirror.apps` for this alone.

- `mirror.apps` with `off: true` (PC → phone, only to a phone offering
  `mirror.apps.manage`) also lists launchable apps of the main user that are
  turned off, each with `off: true`, so the PC can offer to turn them on. A
  phone sends them only when asked, and a PC never opens one. Without
  `off`, or from a phone that predates it, the answer is as before. Turned-off
  apps of other profiles are never listed.
- `mirror.apps` with `all: true` (PC → phone, only to a phone offering
  `mirror.apps.all`) lists every app of the main user instead: preinstalled
  ones and ones without a home screen icon too, turned off and removed ones,
  at most 2000, without icons (the usual list has them). Each is marked:
  `system` (it came with the phone), `removed` (removed for the user: a
  preinstalled app the phone keeps a copy of, or an app uninstalled with its
  data kept), `off` and `no_launcher` (no home screen icon, so it doesn't
  open in a window). The PC sends `off: true` with it, so a phone that
  ignores `all` still answers a list the PC can use. The marks travel only
  when set; older PCs ignore them, and get none, since they never ask.
- `mirror.apps.manage` (PC → phone) does `action` to the app `pkg` of the
  main user. Actions:

  | `action` | What the phone does | Needs the switch |
  |---|---|---|
  | `info` | Opens the app's App info screen on the phone | No |
  | `force_stop` | Stops the app | No |
  | `clear_data` | Clears the app's storage: its accounts, settings and files | Yes |
  | `off` | Turns the app off (`pm disable-user`) | Yes |
  | `on` | Turns it on again | Yes |
  | `remove` | Removes the app for the main user, data and all (`pm uninstall --user 0`); a preinstalled app stays on the phone to restore. Only with `mirror.apps.all` | Yes |
  | `remove_keep_data` | The same, keeping the app's data (`pm uninstall -k --user 0`): installing the app again (or restoring a preinstalled one) brings it back as it was. Only with `mirror.apps.all` | Yes |
  | `restore` | Puts back a preinstalled app removed for the main user (`cmd package install-existing --user 0`). Only with `mirror.apps.all` | Yes |

  The switch is **Manage apps from this PC**, in the phone's settings for
  that PC, off by default. The phone answers `ok` once Android confirms the
  change, which the PC waits up to 20 seconds for. Errors: `DENIED`
  (`mirroring` is off for the PC), `UNSUPPORTED` (no `mirror.apps.manage`,
  an action the phone doesn't know, or `remove`, `remove_keep_data` or
  `restore` without `mirror.apps.all`), `BAD_MESSAGE` (`pkg` isn't a package
  name), `APP_PROTECTED` (an app the phone and NectarLink need; see below),
  `APP_MANAGE_OFF` (the switch is off for this PC) and `INTERNAL` (Android
  refused or the command failed). A phone answers `APP_PROTECTED` before
  `APP_MANAGE_OFF`, since turning the switch on wouldn't help.

Some apps are never stopped, cleared, turned off or removed: Android itself, System
UI, Settings, the shell (Elevated runs as it), the phone app, the settings
storage, the permission controller, WebView, the package installer,
NectarLink, and, as the phone reads them for each request, the home screen,
keyboard, SMS and phone apps in use. `info` opens for any app, since it
changes nothing, and `restore` works for any, since it only puts back what
Android shipped.

A PC offers **Uninstall** (`mirror.apps.uninstall`) only for apps that
didn't come with the phone: for a preinstalled app Android would only take
its updates away. Those get `remove` instead.

On Android, the Elevated helper runs each request on a connection of its own
as one fixed command for user 0, never as a general shell command, and checks
the package name and the protected list again before it runs.

## 7. Latency over completeness

The stream is reliable, so a slow network would otherwise build up delay.
Instead, the phone keeps only a few packets waiting to go out: when that's
full it drops the picture and every one after it until a keyframe, and asks
its encoder for one. The PC likewise decodes everything it gets but shows
only the newest picture when it's behind, and asks for a keyframe when a
picture doesn't decode.

That queue fills only once QUIC stops taking data, and QUIC takes many
seconds of video on a slow link. So with `mirror.pace` (§3) the phone also
stops writing when it gets too far ahead of the PC's reports, until all that's
on its way has arrived; that wait also measures what the link carries, which
sets the encoder's bitrate. A frame with a keyframe queued behind it is
skipped.

Sound works the same way without keyframes: a packet that doesn't fit is
dropped on its own. The PC plays from a short buffer (about 40 ms),
plays silence and refills it when the network stalls, and drops the oldest
sound when more than 200 ms piles up, so sound stays in step with the
picture.

## 8. Privacy

The screen and sound are never recorded or logged by either side. Android shows that
the screen is being shared (in the status bar), and the user can stop it
there, from the phone's notification, or from the PC.

The phone's app list goes only to a PC that asks for it, with `mirroring`
on. Turned-off apps, and the full list (`all`), go only to a PC that may
look after them (§6.1), only when it asks, and the PC never saves them. Neither side logs package names
for `mirror.apps.manage`, only the action, the answer and how many apps were
listed.
