# Input and control

Input is the half that makes mirroring feel native. The contract is simple:
send normalized positions, let the phone resolve them against the display as it
is at injection time.

## Coordinate contract

- `x`, `y`: 0..1 of the current display, left/top to right/bottom.
- Never send pixels. Pixels break on rotation, resize, and different panels.
- The phone clamps at injection and converts:

```java
float px = clamp01(x) * (displayWidth - 1);
float py = clamp01(y) * (displayHeight - 1);
```

- Multi-touch uses pointer ids 0–9. The first finger is `ACTION_DOWN`, additional
  down is `ACTION_POINTER_DOWN`, lifting one is `ACTION_POINTER_UP`, last is
  `ACTION_UP`.

## Event schema

Keep NectarLink's shape; it is proven and compact.

```json
{"type":"screen_input","input":{"type":"touch","action":"down","x":0.42,"y":0.71,"pointer":0}}
{"type":"screen_input","input":{"type":"touch","action":"move","x":0.43,"y":0.72,"pointer":0}}
{"type":"screen_input","input":{"type":"touch","action":"up","x":0.43,"y":0.72,"pointer":0}}
{"type":"screen_input","input":{"type":"scroll","x":0.5,"y":0.5,"dx":0,"dy":1}}
{"type":"screen_input","input":{"type":"key","key":"back"}}
{"type":"screen_input","input":{"type":"text","text":"hello"}}
```

Rules:

- Send immediately. Do not batch moves waiting for an animation frame; the
  network and the encoder already batch.
- Cap text at 4 KiB.
- Drop unknown keys. Accept only a fixed vocabulary.
- Stop sending input when the session is not `streaming`.

## Path A: AccessibilityService (no root, ships in the app)

Android's `dispatchGesture` can play taps, long presses, and swipes. It cannot
hold a live drag while the user's finger is moving, because each gesture is
planned and then played. Upstream turns the down/move/up stream into one gesture
at finger-up.

### Gesture decisions (upstream constants)

| Constant | Value | Meaning |
|---|---|---|
| `TAP_SLOP_FRACTION` | 0.015 | Movement under 1.5% of screen width counts as stationary |
| `TAP_MS` | 40 | Tap duration |
| `LONG_PRESS_MS` | 520 | When a hold becomes a long press |
| `LONG_PRESS_DURATION_MS` | 550 | Long-press gesture duration |
| `SWIPE_MIN_MS` | 80 | Shortest swipe |
| `SWIPE_MAX_MS` | 600 | Longest swipe |
| `DRAG_MIN_STEP_PX` | 1.5 | Drop points closer than this before building the path |
| `SCROLL_GATHER_MS` | 24 | Collect wheel notches before one swipe |
| `SCROLL_STEP_FRACTION` | 0.12 | One notch moves 12% of the screen |
| `SCROLL_MS` | 75 | Scroll swipe duration |

Logic:

1. `down`: clear the stroke, record the start, start a 520 ms long-press timer.
2. `move`: append the point; if it travels past the slop, cancel the long-press
   timer.
3. Long-press timer fires: dispatch a stationary 550 ms gesture.
4. `up`: if stationary and no long press fired, dispatch a 40 ms tap; if
   stationary and the timer fired, do nothing; otherwise build a path and
   dispatch a swipe with duration `clamp(heldMs, 80, 600)`.

Scroll is the same idea: gather notches for 24 ms, then dispatch one 75 ms swipe
in the opposite direction of the wheel (wheel down means content moves up).

### Service skeleton

```java
public class AmethystInputService extends AccessibilityService {
    static volatile AmethystInputService instance;

    @Override public void onServiceConnected() { instance = this; }
    @Override public void onDestroy() { instance = null; }
    @Override public void onAccessibilityEvent(AccessibilityEvent e) {}
    @Override public void onInterrupt() {}

    static void tap(float nx, float ny) {
        Point p = toPixels(nx, ny);
        Path path = new Path();
        path.moveTo(p.x, p.y);
        dispatch(path, 40);
    }

    static void dispatch(Path path, long ms) {
        GestureDescription g = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, Math.max(1, ms)))
            .build();
        instance.dispatchGesture(g, null, null);
    }
}
```

Manifest:

```xml
<service
    android:name=".AmethystInputService"
    android:exported="true"
    android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
    <intent-filter>
        <action android:name="android.accessibilityservice.AccessibilityService" />
    </intent-filter>
    <meta-data
        android:name="android.accessibilityservice"
        android:resource="@xml/amesthyst_input_service" />
</service>
```

`amesthyst_input_service.xml` should request `canPerformGestures="true"` and the
minimum event types needed. Ask the user to enable it from Settings; show a
clear setup card when it is off.

AccessibilityService cannot see secure fields, and Android may stop the service.
Check `instance != null` before every injection; if it is gone, tell the viewer
input is unavailable instead of silently dropping events.

### Keys and text via accessibility

- `back`, `home`, `recents`, `notifications`: `performGlobalAction`.
- `enter`, `backspace`, `delete`: edit the focused editable node, or use
  `ACTION_IME_ENTER`.
- `copy`, `cut`, `select_all`: node actions.
- `text`: find the focused editable node, then `ACTION_SET_TEXT` with the new
  string and `ACTION_SET_SELECTION` to place the cursor. This works for Unicode;
  key events do not.
- If there is no focused field, ignore text or report `NO_FOCUS`.

Do not read or log field contents. Treat all text as ephemeral.

## Path B: Elevated injection (optional)

For live drag, independent multi-touch, and gamepad, the phone needs to inject
`MotionEvent`/`KeyEvent` as they arrive. That requires a shell-uid helper
(Shizuku, root, or ADB-started service) using
`InputManager.injectInputEvent(event, 0)`. Upstream implements this in
`elevated/InputServer.kt` and hides it behind an "Elevated" setup.

Amethyst should not require this. Make it a later opt-in, and keep Path A fully
functional for taps, swipes, scrolling, typing, and navigation.

If implemented, reuse the same `screen_input` messages; only the injector changes.
Do not invent a second input protocol.

## Browser input mapping

| Desktop action | Phone action |
|---|---|
| Left click / tap | `touch down` + `up` at the same point |
| Drag | `down`, `move` stream, `up` |
| Mouse wheel | `scroll` with notches |
| Right click | `back` |
| Middle click | `home` |
| Keyboard Backspace/Delete | `key` for the focused field |
| Ctrl+C / Ctrl+V | Copy/paste integration, not raw keys |
| Escape | Send `back` or close the mirror UI |

Capture pointer events on the canvas with `setPointerCapture`. Convert client
coordinates to normalized values using the canvas's rendered rectangle, not its
backing size:

```js
const rect = canvas.getBoundingClientRect();
const x = (event.clientX - rect.left) / rect.width;
const y = (event.clientY - rect.top) / rect.height;
```

Clamp to 0..1. Ignore events outside the rect. Throttle moves to one per
pointermove event; do not add an artificial timer.

## Multi-touch limitation to show in the UI

With Assist, only planned gestures are possible. A two-finger pinch works only if
the browser sends both fingers down and the service builds one gesture with two
strokes at the same start time. Free-form multi-touch games need Elevated. Say so
in the UI rather than letting users discover it as a bug.

## Safety

- Input is accepted only while the phone reports `streaming`.
- On stop, disconnect, or service loss, lift every finger. Never leave a synthetic
  finger holding the phone.
- Never send input to a different session than the one the viewer is watching.
- Never persist input events, text, or coordinates.
