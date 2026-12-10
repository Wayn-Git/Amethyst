# Native phone hub

`/today` is Amethyst's default landing page and renders
`frontend/src/views/PhoneHub.jsx`. The previous widget dashboard remains at
`/dashboard`, with unchanged widget providers, layout storage and editing.
See [widget dashboard](today.md).

## Integration boundary

Amethyst renders its own React interface and invokes the separately built
NectarLink CLI as a native subprocess. It does not embed Qt, reuse NectarLink's
branding, download executables on launch, or synthesize phone data.

- UI: `frontend/src/views/PhoneHub.jsx`, `frontend/src/views/phone-hub.css`.
- API client: `frontend/src/api.js`.
- Backend: `backend/nectarlink/service.py` and `backend/nectarlink/router.py`,
  registered in `backend/api/main.py` with process cleanup on shutdown.
- Desktop executable discovery: `electron/nectarlink.cjs`.
- Reproducible build and redistribution materials: `scripts/build_nectarlink.py`
  and `resources/nectarlink/README.md`.

The initial surface covers engine availability, pairing, paired-device discovery
and ringing a phone. Device discovery is an explicit action: it starts a short-lived
native session, so connection labels describe that observation, not a continuously
maintained link. Pairing runs with an expiring QR/link and requires the user to
compare the six-digit safety code before approval. Controls and pairing secrets
are restricted to local, same-origin desktop requests; remote web previews cannot
control the host phone engine. Messages, live notifications, clipboard synchronization,
file transfer, calls, and interactive screen mirroring are **not implemented in
Amethyst's phone hub**. Existing Amethyst mobile/sync pairing is separate and is
not migrated or overwritten by this integration.

## Build and operation

Run `npm run build:nectarlink` on the target desktop platform with a Rust toolchain
and that platform's native compiler installed. The helper pins and verifies the
upstream source archive, builds the CLI using its lockfile, and stages the native
binary and redistribution materials in `resources/bin/`. Desktop packaging
checks these prerequisites rather than silently omitting the engine.

`AMETHYST_NECTARLINK_BIN` selects an explicit executable. The Electron launcher
sets it to the bundled executable when present; backend development can use a
locally built executable or a PATH installation. Phone identity and pairing
state are separate from the standalone NectarLink application's identity, under
`AMETHYST_HOME/nectarlink`.

Install the upstream Android companion on a physical phone. Pairing and ringing
require explicit user action; permission prompts on the phone remain authoritative.
No real phone was available in the coding sandbox, so successful physical pairing,
phone permission flows, and ringing need hardware acceptance testing. Native
compilation on one platform does not verify Windows/macOS packaging.

NectarLink's CLI uses GPL-3.0-or-later with its upstream additional permission;
core libraries use MPL-2.0. Preserve the staged source and license notices when
redistributing. Source licenses do not grant rights to the NectarLink name/logo;
review distribution obligations before release.
