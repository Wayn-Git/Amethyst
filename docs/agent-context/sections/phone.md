# Native phone hub

- `/today` renders `frontend/src/views/PhoneHub.jsx`; `/dashboard` remains the widget dashboard.
- The desktop UI invokes the separately built NectarLink CLI through a local Electron bridge and the backend gateway. It does not embed Qt, fetch binaries at runtime, or fabricate phone data.
- The hub exposes engine readiness, QR/nearby pairing, paired-device discovery, ringing, and the bounded phone-feature catalog described in [phone-features.md](phone-features.md). Discovery is an explicit short-lived session, not a persistent connection.
- Pairing secrets and QR/link contents are private. Nearby pairing requires comparing the six-digit safety code. Gateway controls and pairing secrets are restricted to same-origin loopback requests; state-changing operations require consent.
- This is not Amethyst's existing mobile/sync pairing. It does not imply a continuously connected phone or automatic synchronization.

## Build and verification

- Build the native CLI with `npm run build:nectarlink` from the repository root on the target platform with Rust and its native compiler available. `AMETHYST_NECTARLINK_BIN` selects an executable; packaged builds use the Electron launcher. CLI identity and pairing state are stored under `AMETHYST_HOME/nectarlink`.
- The implementation has Linux build/staging and backend test coverage, but pairing and device-dependent behavior still require Android hardware and applicable permissions. Do not treat a successful build or simulated peer test as physical-device verification.
- NectarLink CLI is GPL-3.0-or-later with an upstream additional permission; core libraries use MPL-2.0. Preserve source/license notices and review redistribution obligations and NectarLink name/logo rights.
