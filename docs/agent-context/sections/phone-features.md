# NectarLink phone features

`frontend/src/views/PhoneFeatures.jsx` renders the fixed backend catalog from `backend/nectarlink/features.py`. It supports selecting a feature, choosing a paired device where applicable, entering schema-defined values, uploading approved files, reviewing/confirming execution, and inspecting bounded output. It also exposes nearby discovery/pairing, session start/stop and live events, plus safe previews/downloads for received files. Session status is polled while a session is active.

## Catalog coverage

The current catalog includes:

- **Device and phone controls:** capabilities, permission/settings toggles, clipboard text/image, open links, ring, connect/unpair, and supported paired-PC power controls.
- **Notifications and media:** notification dismissal/actions/replies and playback controls.
- **Photos and screen:** albums/media listing, thumbnails/full media, installed-app listing, and bounded screen recording.
- **Phone input and remote PC:** normalized touch/scroll/key/text input and supported PC pointer, typing, shortcut, presentation, laser-pointer, and deck operations.
- **Storage:** browse, transfer, create-folder, delete, move, and rename operations.
- **Communications:** SMS/MMS threads and sending, recent calls/call initiation, and contact search.

The catalog fixes each operation's accepted parameters; backend validation enforces types, bounds, allowed choices and managed-upload tokens before invoking the CLI. The CLI's broader command set is not automatically exposed: simulator/test commands and the separate desktop AI-agent gateway are excluded.

## Boundaries

- Available operations depend on phone capabilities, Android permissions, and paired-device state; this UI does not grant permissions or guarantee device support.
- Screen capture is a finite recording, not interactive screen mirroring. Live events can pause during a device command.
- Files are transferred only through explicit supported operations; there is no automatic two-way clipboard synchronization or always-on connection.
- Call operations do not establish live call-session controls or call recording. Android camera/webcam receive is not established.
- Gateway routes are loopback-only; uploads, feature execution, and session controls require explicit consent. Uploaded and downloaded file paths are managed rather than accepted as arbitrary command arguments.

The ASGI gateway was exercised with an isolated native paired peer: capability lookup, SMS-thread listing, contact search, storage listing, upload, and session start/stop passed. This is API/native-peer acceptance only; `adb devices` was empty. Physical Android identity presentation, permission prompts/denial/revocation, feature availability, pairing, transfers, and session behavior have not been verified. Do not claim complete Android support based on backend acceptance or a build.
