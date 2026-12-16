# NectarLink isolation reference

What NectarLink does outside the LAN, every constant that gives it a separate
protocol and local identity, and how Amethyst removes that exposure or replaces
it with an Amethyst-native fork.

Use this pack when an agent needs to remove the legacy NectarLink CLI surface, or
when Amethyst decides to own off-LAN connectivity itself.

## Status and baseline

- **Status:** reference plus proposed migration. Nothing here is implemented.
- **Track A (default):** retire Amethyst's legacy NectarLink CLI exposure. No
  upstream code changes.
- **Track B:** fork and rebrand the NectarLink Rust core. Apply the constants
  table as one complete change set; partial application leaves a protocol that
  can still collide with NectarLink.
- **Upstream:** `https://github.com/thtbee/nectarlink`.
- **Bundled pin:** `97e1d32ccbe39814514a5658be7ea4d748fd4c2c` in
  `scripts/build_nectarlink.py`. The bundled CLI is built from that commit.
- **Constants checked:** local checkout at `6f1643517`, 2026-12-16. Re-check the
  pin before editing; if the pin moves, symbol names are stable but line numbers
  and values can drift.
- **Licensing:** NectarLink desktop, Android, and CLI code is
  GPL-3.0-or-later with an upstream app-store exception; core libraries are
  MPL-2.0; documentation is CC BY 4.0. Amethyst is MIT. ADR-0025 records the
  owner's permission to reuse NectarLink code with attribution. A full fork
  needs its own ADR entry and preserved notices.

## 1. Current Amethyst exposure

Amethyst does not speak the NectarLink protocol itself. It runs the upstream CLI
as a subprocess and gates the old surface.

Backend:

- `backend/nectarlink/service.py` discovers the binary from
  `AMETHYST_NECTARLINK_BIN`, then `resources/bin/nectarlink`, then `PATH`.
  It stores CLI identity in `AMETHYST_HOME/nectarlink`.
- `NectarLinkService.status()` returns `{"available": False, "locked": True}`
  unless `AMETHYST_ALLOW_LEGACY_NECTARLINK=1` or `PYTEST_CURRENT_TEST` is set.
  This keeps status from constructing a node and opening a listener.
- `backend/nectarlink/session.py` owns `nectarlink run`. `start()` refuses with
  `403` under the same lock. The process is a bounded, sanitized event buffer.
- `backend/nectarlink/router.py` mounts `/api/nectarlink`. `require_loopback`
  rejects a non-loopback peer, a non-local `Host`, forwarded headers, a
  cross-origin `Origin`, and `Sec-Fetch-Site` values other than
  `same-origin`. State-changing routes require explicit consent through
  `ConfirmationService`.
- `backend/nectarlink/gateway.py` adds `/api/nectarlink/files`,
  `/features`, `/features/execute`, and `/session` routes on the same loopback
  router.
- `backend/api/main.py` imports the routers at lines 1102-1105 and shuts the
  service and session down at lines 817-818.
- `RemoteCallerGuard` at `backend/api/main.py:990` rejects any request whose
  `User-Agent` or `X-Client` contains `nectarlink`, any non-Amethyst
  `X-Amethyst-Client`, and any `client` query value outside the allowlist.
  `_ALLOWED_AMETHYST_CLIENTS` is `app.amethyst.companion`, `amethyst-web`,
  `amethyst-desktop`, `amethyst-link-v2`.
- The native companion uses `/api/phone/*` over `WS /api/phone/ws` and presents
  `X-Amethyst-Client: app.amethyst.companion`. It needs no CLI.

Frontend:

- `apps/web/src/mobile/liveBridge.js:39` `normalizeQrOrUri()` rejects
  `nectarlink://` links with `UNSUPPORTED_QR`, then accepts
  `amethyst://pair?id=&s=&a=` or a CONTRACT v2 QR payload.
- `apps/web/src/api.js:433-438` exposes `nectarlinkDevices`, `nectarlinkRing`,
  and `nectarlinkCancelPairing`.
- `apps/web/src/views/phoneHubClient.js` merges legacy NectarLink devices into
  the paired-device list when `nectarlinkStatus()` reports `available`.
- `apps/web/src/views/PhoneHub.jsx:151` tags the engine `nectarlink`;
  line 482 cancels legacy pairing on unmount.

Desktop and build:

- `apps/desktop/nectarlink.cjs` resolves the staged binary and sets
  `AMETHYST_NECTARLINK_BIN`.
- `scripts/build_nectarlink.py` downloads the pinned archive, builds
  `nectarlink-cli`, and stages it with `LICENSE`,
  `LICENSES/GPL-3.0-or-later.txt`, `LICENSES/APP-STORE-EXCEPTION.md`,
  `LICENSES/MPL-2.0.txt`, `TRADEMARKS.md`, `PROVENANCE.md`, and the source
  archive.
- `package.json:16,19,20` wires `build:nectarlink` into `package:desktop` and
  `build:all`.
- `apps/desktop/resources/nectarlink/README.md` documents the staged runtime.

Docs that describe the old surface:

- `docs/agent-context/sections/phone.md`
- `docs/agent-context/sections/remote-mobile.md`
- `docs/agent-context/BACKEND.md`
- `docs/agent-context/systems/desktop.md`
- `docs/architecture/decisions/0025-nectarlink-screen-mirroring-port.md`

Tests:

- `tests/test_nectarlink.py`
- `tests/test_nectarlink_session.py`
- `tests/test_nectarlink_gateway.py`
- `tests/test_nectarlink_features.py`
- `tests/test_nectarlink_files.py`
- `tests/test_build_nectarlink.py`
- `tests/test_phone_bridge.py`

## 2. Choose a track before editing

Track A, retire the exposure:

- Cheapest and already half done: the CLI is locked by default.
- Keeps Amethyst on its own `/api/phone/*` transport.
- Gives up off-LAN, Tailscale, USB, and BLE phone connectivity until Amethyst
  builds them.
- Still requires removing dead routes, UI calls, build steps, and docs.

Track B, fork and rebrand the core:

- Reuses NectarLink's relay, Pkarr, Tailscale, USB, and BLE work under an
  Amethyst namespace.
- Requires the constants table below in full.
- Requires a license decision and a data-directory decision.
- Can still ship through the existing Python wrapper while the fork stabilises.

Do not mix them. A half-renamed fork can still discover, pair with, or wake an
official NectarLink client.

## 3. Isolation invariants

An Amethyst build must satisfy all of these:

1. **QUIC:** it cannot complete a session or pairing handshake with NectarLink.
   Different ALPNs are the boundary.
2. **Discovery:** neither side sees the other over mDNS. The service name
   differs.
3. **BLE:** neither side recognises or wakes on the other's beacon. Magic and
   keyed-hash contexts differ.
4. **USB:** neither side opens, accepts, or auto-pairs over the other's USB
   tunnel. Magic, loopback port, provider authority, and wake intent differ.
5. **QR:** an Amethyst link does not launch NectarLink and vice versa. Scheme
   and host differ, with an explicit parser guard for the shared
   `amethyst://pair` namespace.
6. **Loopback:** local API, agent API, and USB listener ports do not collide
   when both apps run.
7. **State:** a shared data directory is an explicit migration, never an
   accident of app identity.

Shared `n0` relays, the `n0` Pkarr relay, and `n0` DNS are infrastructure, not
an application boundary. Renaming local strings does not stop Amethyst traffic
from reaching `n0`. Self-host all three if metadata separation matters.

## 4. Off-LAN behaviour worth knowing

Only Track B needs this section. It is upstream behaviour, not Amethyst
behaviour.

### Gate and lifecycle

- `internet_on() = away_mode && !usb_only`, in
  `core/nectarlink-core/src/node.rs`.
- The endpoint is always built with `RelayMode::Custom(relay_map)`, so relays
  can be enabled later without a restart.
- Away off: empty relay map, no Pkarr publish, no internet lookups, IP
  transports cleared unless USB ports are forced, portmapper disabled.
- `apply_internet_services` reconciles relays, stops mDNS in USB-only mode,
  rebuilds address lookups, calls `endpoint.network_change()`, and nudges
  reconnection when internet services turn on.
- Turning Away off closes non-LAN sessions and re-filters stored peer
  addresses. iroh can keep one idle home-relay connection until restart.
- `Node::check_relays` probes relays even while Away is off. That manual
  diagnostic is the only exception to the no-traffic rule.

### Relays and Pkarr

- Four `n0` presets by default: `default_na_east_relay()`,
  `default_na_west_relay()`, `default_eu_relay()`, `default_ap_relay()`.
- Up to 16 custom relays. `http` or `https` only, no credentials, path, query,
  or fragment. A missing scheme becomes `https`.
- `apply_relays` inserts desired configs into the live endpoint and removes
  ones no longer desired. Existing sessions and paths stay.
- `relays_to_check` can trim probing to the current home relay on a phone when
  fast discovery is off, pairing is not hosted, and every reconnecting paired
  device is local. `probe_scope` keeps the home relay only if it is still in
  the full map.
- Probe: ephemeral `SecretKey`, `ClientToRelayMsg::Ping(nonce)`, matching
  `RelayToClientMsg::Pong(nonce)`, 6-second timeout, 8 concurrent.
- Pkarr publisher (`core/nectarlink-core/src/pkarr.rs`) publishes relay URLs
  only. It drops IP addresses and user data and returns `None` when there is no
  relay URL, so an empty record never replaces a good one.
- Backoff: 5 seconds first retry, double per failure, 15-minute cap, ±20%
  jitter. Home-relay change settles for 2 seconds and waits at least 30 seconds
  after the previous attempt. One publish times out after 30 seconds.
- One publisher survives lookup rebuilds while Away is on, so backoff state
  survives. Dropping it stops its task.
- `add_internet_lookups` adds the custom publisher, `PkarrResolver::n0_dns()`,
  and `DnsAddressLookup::n0_dns()`.

### Tailscale and path admission

- `is_lan_ip` accepts private, link-local, and loopback addresses plus
  `100.64.0.0/10` and `fd7a:115c:a1e0::/48`.
- Tailscale is therefore a local path: Away is not required, and a tailnet
  address may appear in a pairing link.
- mDNS never runs on a Tailscale interface. `is_mdns_interface` rejects
  `is_tailnet_ip`.
- `is_unlock_local_ip` treats tailnet addresses as non-local for unlock.
- Carrier CGNAT shares `100.64.0.0/10`, so a direct CGNAT path is accepted too.
  The paired key is still required.
- `is_connection_allowed` allows any path in Away mode; otherwise a direct path
  must be verified USB, LAN/tailnet, an mDNS-announced address, an address on
  one of the device's own subnets, or the current default gateway for the
  hotspot case. Relay-only connections are refused after a 200 ms wait.
- Windows firewall: mark the Tailscale adapter Private instead of adding a
  Public rule for `100.64.0.0/10`.

### USB and BLE

- USB listener: `127.0.0.1:53319`, next three ports for other Android
  profiles. PC uses `adb forward tcp:0 tcp:53319`.
- `UsbHello` is `NLQU` magic plus length-prefixed JSON, then UDP datagrams
  bridged over TCP.
- Loopback is reachable by any phone app, so the PC asks the phone's
  `AdbProbeProvider` through `content query` for a one-time nonce bound to that
  PC. 16 random bytes as lowercase hex, 120-second TTL, at most 4 kept, one
  use, constant-time compare.
- Pairing without manual host mode requires a nonce for the named PC and a
  matching QUIC identity. Older apps use the wake broadcast nonce;
  `PROBE_SINCE_VERSION_CODE` separates the paths.
- USB-only also stops mDNS, relays, internet lookups, and LocalSend.
- BLE beacon: `NCTR\x02` plus 8 bytes of keyed BLAKE3 over the current
  15-minute window, 13-byte frame, context `nectarlink-beacon-v2`. Key arrives
  over the encrypted session as `pc.beacon_key`. Phones check the previous,
  current, and next window.
- Macs broadcast the tag as a 128-bit UUID with context
  `nectarlink-beacon-uuid-v2` and UUIDv4 version/variant bits.
- Removing a phone rotates the key. The legacy `NCTR\x01` plus first 8 bytes
  of the device ID is still filtered for one release.

## 5. Constants to replace

One table. Every row is required for Track B. Rows marked **keep** preserve
security or compatibility behaviour. Desktop rows apply only if the Qt desktop
is forked; Amethyst's web client does not use them.

If the fork ships inside the existing Capacitor app, the app id is already
`app.amethyst.companion`. Replace every proposed `app.amethyst` with
`app.amethyst.companion` and keep the existing package name. A standalone
rebrand uses `app.amethyst`.

| Surface | Upstream path / symbol | NectarLink value | Amethyst replacement |
|---|---|---|---|
| Wire | `core/nectarlink-protocol/src/lib.rs` `ALPN_SESSION` | `b"nectarlink/0"` | `b"amethyst/0"` |
| Wire | `core/nectarlink-protocol/src/lib.rs` `ALPN_PAIR` | `b"nectarlink-pair/0"` | `b"amethyst-pair/0"` |
| Wire | `core/nectarlink-protocol/src/lib.rs` `PROTOCOL_VERSION`, `MIN_PROTOCOL_VERSION` | `0`, `0` | keep `0`; the ALPN is the boundary |
| Pairing | `core/nectarlink-protocol/src/pairing.rs` `PairingUri::to_uri`, `parse` | `nectarlink://pair?v=0&...` | `amethyst://pair?v=0&...`; reject links without `v` (see risks) |
| Pairing | `core/nectarlink-protocol/src/pairing.rs` `PROOF_LABEL` | `b"nectarlink-pair-v0"` | `b"amethyst-pair-v0"` |
| Pairing | `core/nectarlink-protocol/src/pairing.rs` `SAS_LABEL` | `b"nectarlink-sas-v0"` | `b"amethyst-sas-v0"` |
| Pairing | `core/nectarlink-protocol/src/pairing.rs` `SECRET_LEN`, `NONCE_LEN` | 16 bytes each | keep |
| Pairing | `core/nectarlink-core/src/pairing.rs` `PAIRING_TTL`, `MAX_FAILED_ATTEMPTS`, `MAX_TOTAL_FAILED_ATTEMPTS` | 300 s, 5, 10 | keep |
| Discovery | `core/nectarlink-core/src/node.rs` `install_mdns_locked` | `service_name("nectarlink")` | `service_name("amethyst")` |
| Transport | `core/nectarlink-core/src/node.rs` endpoint builder | `alpns(vec![ALPN_SESSION, ALPN_PAIR])` | the new ALPNs |
| Relay | `core/nectarlink-core/src/relays.rs` `presets()` | 4 `n0` relays, provider `"n0"` | 4 Amethyst relays with provider `"amethyst"`, or an empty map |
| Relay | `core/nectarlink-core/src/relays.rs` `MAX_CUSTOM_RELAYS`, `PROBE_TIMEOUT` | 16, 6 s | keep |
| Relay | `core/nectarlink-core/src/pkarr.rs` `Publisher::new` | `N0_DNS_PKARR_RELAY_PROD`, `N0_DNS_PKARR_RELAY_STAGING` | Amethyst Pkarr relay URLs |
| Relay | `core/nectarlink-core/src/pkarr.rs` `RETRY_FIRST`, `RETRY_MAX`, `JITTER`, `SETTLE`, `MIN_GAP`, `PUBLISH_TIMEOUT` | 5 s, 15 min, 0.2, 2 s, 30 s, 30 s | keep |
| Relay | `core/nectarlink-core/src/pkarr.rs` `published_data` | relay URLs only | keep the filter |
| Relay | `core/nectarlink-core/src/node.rs` `add_internet_lookups` | `PkarrResolver::n0_dns()`, `DnsAddressLookup::n0_dns()` | Amethyst DNS origin |
| Relay | `core/nectarlink-core/src/direct_network.rs` relay proxy credentials | `nectarlink:<32 hex>` | `amethyst:<32 hex>` |
| Direct | `core/nectarlink-core/src/session.rs` `is_lan_ip`, `is_tailnet_ip` | `100.64.0.0/10`, `fd7a:115c:a1e0::/48` | keep |
| USB | `core/nectarlink-core/src/usb.rs` `DEFAULT_USB_PORT` | 53319 | 54319 |
| USB | `core/nectarlink-core/src/usb.rs` `USB_PORT_COUNT` | 4 | keep |
| USB | `core/nectarlink-core/src/usb.rs` `MAGIC` | `b"NLQU"` | `b"AMQU"` |
| USB | `core/nectarlink-core/src/usb.rs` nonce constants | `"nonce"`, 16 B, 120 s, 4 | keep |
| USB | `core/nectarlink-core/src/usb.rs` `PROBE_AUTHORITY` | `app.nectarlink.adbprobe` | `app.amethyst.adbprobe` |
| USB | `core/nectarlink-core/src/usb.rs` `PROBE_COLUMN`, `PROBE_SINCE_VERSION_CODE` | `phone`, `107_000` | keep the column; reset the floor to the fork's first version code |
| USB | `core/nectarlink-core/src/usb.rs` wake package, action, receiver, service | `app.nectarlink`, `app.nectarlink.action.USB_WAKE`, `app.nectarlink.android.service.UsbWakeReceiver`, `app.nectarlink.android.service.ConnectionService` | replace the prefix with `app.amethyst` |
| USB | `android/app/src/main/AndroidManifest.xml` provider authority | `${applicationId}.adbprobe` | resolves to `app.amethyst.adbprobe`; the Rust constant must match |
| USB | `android/app/src/main/kotlin/app/nectarlink/android/core/Core.kt` `usbPort` | `53319u` | `54319u` |
| USB | `core/nectarlink-ffi/src/lib.rs` default `usb_port` | `Some(53319)` | `Some(54319)` |
| BLE | `core/nectarlink-core/src/beacon.rs` `MAGIC` | `b"NCTR\x02"` | `b"AMTH\x02"` |
| BLE | `android/app/src/main/kotlin/app/nectarlink/android/companion/PcCompanion.kt` `BEACON_MAGIC` | `NCTR\x01` | `AMTH\x01`, or remove the legacy filter |
| BLE | `core/nectarlink-core/src/beacon.rs` `CONTEXT`, `UUID_CONTEXT` | `nectarlink-beacon-v2`, `nectarlink-beacon-uuid-v2` | `amethyst-beacon-v2`, `amethyst-beacon-uuid-v2` |
| BLE | `core/nectarlink-core/src/beacon.rs` `FRAME_LEN`, `WINDOW_SECS`, `UUID_LEN` | 13, 900 s, 16 | keep |
| BLE | `core/nectarlink-core/src/beacon.rs` `KEY_MSG` | `pc.beacon_key` | keep; the ALPN already isolates sessions |
| Android | `android/app/src/main/AndroidManifest.xml` pairing intent filter | scheme `nectarlink`, host `pair` | scheme `amethyst`, host `pair` |
| Android | `android/app/src/main/kotlin/app/nectarlink/android/ui/MainActivity.kt` URI prefix | `nectarlink://pair?` | `amethyst://pair?` |
| Desktop | `desktop/app/src/qr.rs` QR test literal | `nectarlink://pair?...` | update the literal |
| Desktop | `desktop/app/src/settings.rs` `DEFAULT_LOCAL_API_PORT`, `desktop/app/src/local_api.rs` `DEFAULT_PORT` | 53320 | 54320 |
| Desktop | `desktop/app/src/agents.rs` `DEFAULT_PORT` | 53321 | 54321 |
| Protocol | `core/nectarlink-protocol/src/messages.rs` Linux unlock domain | `b"nectarlink/linux-unlock/v1\0"` | `b"amethyst/linux-unlock/v1\0"` |
| Protocol | `core/nectarlink-protocol/src/messages.rs` elevated helper package and class | `app.nectarlink`, `app.nectarlink.android.elevated.InputServer` | `app.amethyst`, `app.amethyst.android.elevated.InputServer` |
| FFI | `core/nectarlink-ffi/src/lib.rs` JNI symbol | `Java_app_nectarlink_android_core_AndroidContext_nativeInstall` | regenerate after the package rename |
| Storage | `core/nectarlink-core/src/storage.rs` `REMOTE_FILES_TOGGLE` and four `ConnectionPath::Relay` checks | `remote_files`; relay access blocked unless enabled | keep the semantics; rename only with a data migration |
| Mirror | `desktop/app/src/mirror.rs` `screen_options`, `app_options`, `with_frame_rate`, `OPTIONS` | relay forces Balanced: 1920 px, 60 fps, 8 Mbps; fps capped at 60 | keep; not an isolation constant |

## 6. Execution plan

### Phase 0: decide

1. Track A or Track B.
2. Fork shape for Track B: wire identity only, or full code and package rename.
3. Data directory: import `AMETHYST_HOME/nectarlink`, or start fresh and
   re-pair. Never point both binaries at one directory.
4. Infrastructure: self-host relay, Pkarr relay, and DNS, or accept `n0`
   traffic.
5. Ports: 54319-54321 are not reserved. Keep runtime bind checks and fallback.
6. Licensing: add an ADR entry before copying or forking code; preserve
   `LICENSES/`, `TRADEMARKS.md`, `PROVENANCE.md`, and source archive.

### Track A steps

1. Decide whether the CLI stays for local diagnostics. If it goes, delete
   `backend/nectarlink/`, the two router mounts and shutdown calls in
   `backend/api/main.py`, `apps/web/src/api.js` legacy methods, the
   `phoneHubClient.js` merge, the `PhoneHub.jsx` engine branch, the build
   script, the Electron resolver and staged resources, and the three
   `package.json` script references.
2. If it stays, remove every network operation: `run`, `pair`, `nearby`,
   `devices` discovery, and `ring`. Keep status side-effect free. Remove the
   `AMETHYST_ALLOW_LEGACY_NECTARLINK` escape hatch or keep it as a hard
   development-only switch that cannot be set in packaged builds.
3. Keep `normalizeQrOrUri()` rejecting `nectarlink://` permanently.
4. Keep `RemoteCallerGuard` and `_ALLOWED_AMETHYST_CLIENTS`. They defend the
   native companion even after the CLI is gone.
5. Delete or rewrite the NectarLink sections in the agent-context docs and the
   build notices.
6. Verify: no route, no UI call, no binary, no build step, no env var in
   packaged code.

### Track B phases

Phase 1, protocol crate:

- Change `ALPN_SESSION`, `ALPN_PAIR`, `PROOF_LABEL`, `SAS_LABEL`, the pairing
  URI, the Linux unlock domain, and the elevated helper package/class.
- Update tests that assert the old literals, especially `pairing.rs` URI tests.
- Keep `PROTOCOL_VERSION = 0`; do not rely on version negotiation.

Phase 2, core:

- Change the mDNS service name and endpoint ALPN registration in `node.rs`.
- Replace relay presets and Pkarr relay/resolver endpoints in `relays.rs`,
  `pkarr.rs`, and `node.rs`.
- Change BLE magic and contexts in `beacon.rs`.
- Change USB magic, port, provider authority, and wake package/action in
  `usb.rs`; keep the nonce flow and constant-time checks.
- Update targeted tests in `relays.rs`, `pkarr.rs`, `beacon.rs`, `usb.rs`, and
  any test that asserts a port or magic value.

Phase 3, platform:

- Android: manifest scheme/host and provider authority, `Core.kt` USB port,
  `PcCompanion.kt` legacy magic, `MainActivity.kt` URI prefix.
- Desktop, only if forked: local API port in `settings.rs` and `local_api.rs`,
  agent port in `agents.rs`, QR literal in `qr.rs`.
- FFI: regenerate or rename the JNI symbol when the Kotlin package or app id
  changes.
- Amethyst wrapper: replace `AMETHYST_NECTARLINK_BIN` and the staged binary
  with the fork, move the data directory off `AMETHYST_HOME/nectarlink`, and
  remove the legacy lock once the binary is Amethyst-native.
- Docs: update the upstream protocol and security docs wherever old ALPNs,
  ports, or package ids appear.

Phase 4, verify:

- Run the table's grep gate. Every remaining old literal must be intentional:
  crate names, historical docs, or a deliberate compatibility shim.
- Run the Rust and Android tests for the fork.
- Run Amethyst's wrapper tests after swapping the binary.
- Run the manual matrix in section 7.

## 7. Verification

Grep gate for Track B; run from the fork root:

```bash
rg -n 'nectarlink/0|nectarlink-pair/0|nectarlink://pair|nectarlink-pair-v0|nectarlink-sas-v0|nectarlink-beacon-v2|nectarlink-beacon-uuid-v2|nectarlink/linux-unlock' .
rg -n 'NCTR|NLQU|53319|53320|53321|app\.nectarlink' .
rg -n 'N0_DNS_PKARR_RELAY|n0_dns|default_na_east_relay|default_na_west_relay|default_eu_relay|default_ap_relay' .
```

Amethyst gate for Track A:

```bash
rg -n 'nectarlinkDevices|nectarlinkRing|nectarlinkCancelPairing|AMETHYST_ALLOW_LEGACY_NECTARLINK|/api/nectarlink|build:nectarlink' backend apps/web/src apps/desktop scripts package.json
```

Expected Track A result: no hits in packaged paths. `normalizeQrOrUri()` may
still contain the literal `nectarlink://` as a rejection guard; keep it.

Backend tests for Track A:

```bash
python -m pytest tests/test_nectarlink.py tests/test_nectarlink_session.py \
  tests/test_nectarlink_gateway.py tests/test_nectarlink_features.py \
  tests/test_nectarlink_files.py tests/test_build_nectarlink.py \
  tests/test_phone_bridge.py -q
```

Rust and Android tests for Track B:

```bash
cargo test -p nectarlink-protocol
cargo test -p nectarlink-core --lib
cargo test -p nectarlink-ffi
cargo test -p nectarlink-desktop
./gradlew compileGithubDebugKotlin testGithubDebugUnitTest
```

Manual checks:

- Both apps installed on the same LAN: no mutual mDNS discovery, no pairing.
- NectarLink QR scanned by Amethyst: rejected; Amethyst QR scanned by
  NectarLink: rejected.
- Both apps advertise BLE: neither recognises the other's beacon.
- Both apps run on one phone and one PC: USB listeners and local APIs bind
  independent ports.
- Away off: no Pkarr publish, no relay selection, no internet lookups; manual
  relay check is the only probe.
- Tailscale on, Away off: a direct session over the tailnet succeeds.
- Away on: a relay session succeeds; the Pkarr record contains a relay URL
  only.
- Relay-only session: the `storage` and `remote_files` gate still applies.
- `AMETHYST_ALLOW_LEGACY_NECTARLINK` unset: `/api/nectarlink/status` reports
  locked and `session/start` returns `403`.

## 8. Risks and open decisions

- **`amethyst://pair` collision.** Amethyst's own companion already uses
  `amethyst://pair?id=&s=&a=`. A forked NectarLink client that reuses the same
  scheme and host must reject links without `v=0`, and the Amethyst parser must
  reject links without `id` and `s`. If both flows cannot be made
  unambiguous, use `amethyst-link://pair` for the fork. This is the one
  proposed value that can conflict with shipped Amethyst code.
- **App id mismatch.** Amethyst's companion is `app.amethyst.companion`, not
  `app.amethyst`. Pick one package identity and apply it to the Rust constants,
  manifest, JNI symbol, adb authority, and wake intent together.
- **Shared `n0` infrastructure.** ALPN prevents cross-protocol sessions, but
  `n0` still sees Amethyst metadata. Self-host if that matters.
- **CGNAT ambiguity.** `100.64.0.0/10` cannot distinguish Tailscale from
  carrier CGNAT. Keep the paired-key requirement; do not weaken path
  admission.
- **Port collisions.** 54319-54321 are outside Amethyst's current `8000`
  backend port but are not reserved. Keep bind checks and fallback.
- **Data migration.** A new app id changes the data directory, token files,
  and peer database. Write an import or accept re-pairing.
- **Legacy beacon filter.** Removing `NCTR\x01` immediately is cleaner. Keeping
  it for one release preserves old-PC wake behaviour but weakens isolation.
- **License and notices.** A fork must keep the GPL/MPL/CC BY notices and the
  NectarLink trademark carve-out. Record the basis in an ADR before copying.
- **Two daemons, one directory.** New ports and app id mean new token files.
  Never point both apps at the same data directory.

## 9. Read map

Use this list instead of scanning UI or OS-integration code.

Amethyst:

- Wrapper: `backend/nectarlink/service.py`, `session.py`, `router.py`,
  `gateway.py`, `features.py`, `files.py`.
- Mount and guard: `backend/api/main.py` lines 817-818 and 990-1105.
- UI: `apps/web/src/mobile/liveBridge.js`, `apps/web/src/api.js`,
  `apps/web/src/views/phoneHubClient.js`, `apps/web/src/views/PhoneHub.jsx`.
- Build: `apps/desktop/nectarlink.cjs`, `scripts/build_nectarlink.py`,
  `apps/desktop/resources/nectarlink/README.md`, `package.json`.
- Native companion: `apps/web/src/lib/phone/native.js`,
  `apps/web/android/app/src/main/java/app/amethyst/companion/AmethystPhoneSocket.java`.
- Docs: `docs/agent-context/sections/phone.md`, `sections/remote-mobile.md`,
  `BACKEND.md`, `systems/desktop.md`, ADR-0025.

Upstream, for Track B:

- Protocol: `core/nectarlink-protocol/src/lib.rs`, `pairing.rs`, `messages.rs`.
- Core transport: `core/nectarlink-core/src/node.rs` (`away_mode`,
  `apply_internet_services`, `relays_to_check`, `apply_relays`,
  `is_connection_allowed`, `install_mdns_locked`, `add_internet_lookups`,
  `restore_internet_lookups`).
- Relays: `core/nectarlink-core/src/relays.rs`, `pkarr.rs`,
  `direct_network.rs`.
- Local paths: `core/nectarlink-core/src/usb.rs`, `beacon.rs`, `storage.rs`.
- Platform: `android/app/src/main/AndroidManifest.xml`,
  `android/.../companion/PcCompanion.kt`, `android/.../core/Core.kt`,
  `android/.../ui/MainActivity.kt`, `desktop/app/src/local_api.rs`,
  `settings.rs`, `agents.rs`, `mirror.rs`, `qr.rs`,
  `core/nectarlink-ffi/src/lib.rs`.
- Background docs: `docs/adr/0003-iroh-transport.md`,
  `docs/technical/tailscale.md`, `docs/technical/security-model.md`,
  `docs/protocol/v0.md`.

## Licensing note for agents

Do not copy NectarLink Kotlin, Java, Rust, C++, or QML source into Amethyst
until the ADR records the basis. Protocol facts are not copyrightable. The
protocol documents under `docs/reference/screen-mirroring/protocol/` remain
CC BY 4.0 with attribution. Never use NectarLink's name or logo to describe an
Amethyst feature.
