# NectarLink PC-origin feature coverage

Acceptance reference for the pinned NectarLink CLI (the `nectarlink help` output available in this checkout). This documents commands a desktop CLI can issue toward a paired phone, not Amethyst's feature catalog or UI. Run `nectarlink help <command>` for authoritative argument order/options for the installed build; command synopsis below uses `<DEVICE>`, `<PATH>`, and similar placeholders where the global help does not publish positional detail. No claim here that Amethyst exposes every CLI command.

## PC-origin operations

| Operation | CLI command / grammar | Android-side prerequisite / boundary |
|---|---|---|
| Identify this CLI, pair, discover and manage devices | `id`; `pair`; `join <LINK>`; `nearby [DEVICE]`; `devices`; `connect <DEVICE>`; `unpair <DEVICE>`; `ring <DEVICE>` | Pairing approval on the phone; Bluetooth/Nearby Devices or network permissions as prompted by the Android build. `ring` requires notification/ring capability. |
| Inspect capabilities and change exposed permissions/settings | `caps <DEVICE>`; `toggle <DEVICE> [NAME] [on|off]`; `toggles <DEVICE>` | Grant the corresponding Android runtime permission and enable any required OS special access (for example notification listener, accessibility, or media projection) in the phone settings. Exact permission mapping is device/app-version dependent; inspect returned capabilities rather than assuming a grant. |
| Send files and clipboard content | `send <DEVICE> <FILES...> [--open]`; `clip <DEVICE> [TEXT] [--image ...]` | File receive/storage access required by the app and Android version; clipboard read/write is subject to Android foreground/background clipboard policy. One-shot CLI transfer is not automatic bidirectional clipboard synchronization. |
| Read/transfer photos and phone storage | `photos <DEVICE>`; `photo <DEVICE> ...`; `storage <DEVICE> ...` | Photo/media access (Android 13+ granular media permission or Android 14 selected-photo grant); storage access is constrained by scoped storage. No arbitrary filesystem access is implied. |
| Notifications and notification actions | `dismiss <DEVICE> <KEY>`; `act <DEVICE> <KEY> <ACTION>` | Notification access/listener permission; reply/action also depends on the notification exposing that action. |
| Phone/SMS/contacts | `sms <DEVICE> <COMMAND>` (list/show/send text or MMS); `calls <DEVICE> ...`; `call <DEVICE> ...`; `contacts <DEVICE> ...` | SMS and contacts runtime permissions as applicable. Call details/actions require the relevant phone/call-log permissions and may be restricted by Android role/default-dialer policy. `call` should not be read as a live call-control API. |
| Control the phone | `open <DEVICE> <URL>`; `input <DEVICE> <COMMAND>` (tap/swipe/scroll/key/type); `media <DEVICE> <ACTION>` (play/pause/next/previous/seek); `wake <DEVICE>`; `deck <DEVICE> ...`; `apps <DEVICE> ...` | Accessibility service must be enabled for remote input/UI automation; media and app operations are limited to capabilities the phone advertises. Android can deny or constrain background activity launches. |
| Links and connection state | `open <DEVICE> ...`; `connect <DEVICE>` | Link opening is constrained by Android intent resolution and URL policy; connection requires an active paired device and reachable transport. |
| Screen and media capture/streaming | `mirror <DEVICE> <OUT>`; `watch <DEVICE> <OUT>`; `mic <DEVICE>`; `screen ...`; `webcam <VIDEO>` | Phone screen/mic capture needs Android MediaProjection and microphone consent; camera needs camera permission and user consent. `mirror`/`mic` are phone-directed capture; `watch` and `webcam` are not phone-origin operations (see exclusions). CLI syntax does not establish that an Amethyst bounded feature supports streaming. |
| Agent integration | `mcp ...`; `do ...`; `actions ...` | These are CLI agent interfaces, not proof of an Amethyst UI/API operation. Pairing and the operation-specific capability/permissions still apply. |

The pinned help does not print further grammar for commands marked `...`; obtain their exact subcommand syntax with `nectarlink help <command>` on the installed version and do not infer it from the feature name. `power <DEVICE> <ACTION>` controls a paired PC (lock/sleep/hibernate/shut down), not the Android phone, and is excluded from phone operations. Global options include `--data-dir`, `--downloads-dir`, `--name`, `--port`, `--no-lan`, `--away`, `--storage-root`, `--localsend`, `--localsend-port`, `--usb-port`, `--adb-server`, and `--log`; `--as-phone` and its power/screen/battery/offer options configure a simulated phone, not a real target.

## Explicitly not PC-origin phone operations

- `screen` and `webcam <VIDEO>` inject/simulate phone-side screen or camera streams; they are test inputs, not commands that make the paired Android phone send a camera/webcam stream to the PC. There is no demonstrated `receive webcam from phone` operation in the CLI.
- `watch <DEVICE> <OUT>` records a PC media stream from a phone, rather than a phone camera capture. It is not a webcam receive/control feature.
- `remote`, `texts`, `demo`, `incoming-call`, `play`, `notify`, and `notify-when` are simulator/demo/test commands, not paired-phone user operations.
- The external desktop gateway/LocalSend path (`--localsend`, `--localsend-port`) is a separate desktop transfer integration, not a NectarLink operation targeting the paired phone.
- `run` is the CLI session runner, not a phone feature.

## Acceptance gaps for Amethyst integration

A CLI command existing is not evidence that the Amethyst feature catalog or phone UI exposes it. In particular, the CLI advertises calls/call, SMS, contacts, apps, dismiss/action, wake/deck, and streaming commands. Amethyst must intentionally decide which are supported as bounded PC-origin operations and provide concrete fixed argument schemas rather than forwarding arbitrary CLI syntax. Live call-session controls (answer/reject/hold/mute/DTMF), call recording, and automatic two-way clipboard sync are not established by the CLI help or current bounded catalog. Camera/webcam receive from Android is likewise not established. Do not describe these as implemented without a phone-side protocol/API and tests.

## Verification boundary and native tests

CLI help is the syntax evidence; it does not verify a paired Android device, runtime permissions, or end-to-end behavior. Test feature coverage in the repository's native/backend tests using the project-owned NectarLink fixture/fake executable: assert each catalog feature's fixed command and validated arguments, permission denial behavior, timeout/output limits, and unsupported-feature rejection. Keep CLI fixture ownership with the backend implementer. Device acceptance additionally requires an Android device/emulator with the app paired and each relevant runtime/special permission granted; explicitly test denial and revocation. Do not treat `--as-phone`, simulator commands, or a successful subprocess invocation as Android device verification.
