# Unified On-Device Updates Implementation Plan

> **For agentic workers:** Implement task by task. Keep the spec open at
> `docs/superpowers/specs/2026-12-10-unified-on-device-updates-design.md`.

**Goal:** Publish one signed GitHub Release on every push to `main` and let
installed Electron and Android apps update from inside the app.

**Architecture:** CI derives a monotonic version from `package.json`,
`run_number`, and `run_attempt`. Desktop artifacts and `latest*.yml` come from
`electron-builder`; Android produces a signed APK plus `latest-android.json`.
The desktop uses an explicit `electron-updater` state machine; the phone reads
GitHub metadata with `CapacitorHttp`, falls back to the paired desktop, verifies
the APK in native code, and opens the Android installer.

**Tech stack:** GitHub Actions, electron-builder, electron-updater, Capacitor 8,
Android Gradle, Java, FastAPI, React 19, Node `node:test`.

## Global constraints

- Never rewrite `package.json` in CI; inject the version with build arguments.
- Never publish a draft release until every desktop leg and Android build has
  uploaded its assets.
- Never accept an arbitrary Android APK URL.
- Keep the paired-desktop update route working.
- Do not hardcode the application version in the frontend.
- Existing comments in edited files stay intact unless the change requires
  changing them.

## File structure

- `scripts/release_version.py` — compute version, tag, and Android version code.
- `scripts/build_android_release.py` — validate Gradle metadata, copy the APK to a
  stable name, and write `latest-android.json`.
- `.github/workflows/desktop-release.yml` — single release workflow.
- `apps/web/android/app/build.gradle` — injected version and release signing.
- `apps/desktop/main.cjs` — update state machine and IPC.
- `apps/desktop/preload.cjs` — update bridge.
- `apps/web/src/store.jsx` — update state, version, GitHub fallback.
- `apps/web/src/views/Settings.jsx` — live version and one-click update UI.
- `apps/web/src/mobile/updates.js` — GitHub metadata fetch and validation.
- `apps/web/src/mobile/Companion.jsx` — banner check and install.
- `apps/web/src/mobile/Updates.jsx` — settings card check and install.
- `apps/web/android/.../AppUpdatesPlugin.java` — GitHub download support.
- `apps/backend/backend/api/main.py` — runtime version in health and config.
- `tests/test_mobile_updates.py`, `apps/web/tests/mobile-updates.mjs` — contracts.
- `docs/agent-context/...` — update the implementation map.

---

### Task 1: Deterministic release version

- [x] Add `scripts/release_version.py`.
- [x] Read the base version from root `package.json`.
- [x] Produce `version`, `tag`, `version_code`, and GitHub output lines.
- [x] Reject an invalid base version and keep versions semver-monotonic.

### Task 2: Release workflow on main

- [x] Rewrite `.github/workflows/desktop-release.yml` to run on `main` and
      manual dispatch.
- [x] Add a `prepare` job that creates a draft release.
- [x] Add the existing desktop matrix with injected version and
      `--publish never`.
- [x] Upload desktop files to the draft release.
- [x] Add an Android job that builds, signs, verifies, and uploads the APK and
      metadata.
- [x] Add a final job that publishes the release only after all uploads.
- [x] Keep `GITHUB_TOKEN` permissions at `contents: write` and serialize release
      runs with `concurrency`.

### Task 3: Android build metadata and signing

- [x] Read version name and code from Gradle properties with safe fallbacks.
- [x] Read signing values from Gradle properties or environment.
- [x] Configure the release signing config only when the keystore exists.
- [x] Add `scripts/build_android_release.py` with digest, size, metadata, and
      stable APK output.
- [x] Add tests for metadata generation and rejection paths.

### Task 4: Backend version surface

- [x] Add a single runtime version constant sourced from `AMETHYST_VERSION`,
      package metadata, or the fallback.
- [x] Return `version` from `/api/health`.
- [x] Use the constant in the generated config TOML.
- [x] Pass `AMETHYST_VERSION` from Electron when spawning the backend.

### Task 5: Desktop update state machine

- [x] Replace implicit updater calls with explicit state and broadcast events.
- [x] Handle `checking-for-update`, `update-available`, `download-progress`,
      `update-downloaded`, `update-not-available`, and `error`.
- [x] Add `desktop:get-update-state`, `desktop:download-update`, and
      `desktop:update-now`.
- [x] Make `desktop:check-updates` return plain serializable state.
- [x] Guard tray and initial checks when `electron-updater` is unavailable.
- [x] Expose the new methods and status subscription in `preload.cjs`.

### Task 6: Renderer update experience

- [x] Extend `updateInfo` with `downloading`, `progress`, `error`, and `source`.
- [x] Subscribe to `desktop:update-status`.
- [x] Keep the web fallback on `Wayn-Git/Amethyst`.
- [x] Use the runtime app version instead of `0.1.3-beta`.
- [x] Add `updateNow` and use it for the primary button.
- [x] Show download progress and disable actions while busy.

### Task 7: Android metadata and UI

- [x] Add canonical GitHub constants and metadata validation to
      `mobile/updates.js`.
- [x] Fetch GitHub metadata through `CapacitorHttp` with a timeout.
- [x] Fall back to the paired desktop route.
- [x] Validate the APK URL and keep the size limit.
- [x] Update `Companion.jsx` and `Updates.jsx` to use the shared resolver and the
      correct install URL/token.
- [x] Update JavaScript tests for GitHub URLs and invalid metadata.

### Task 8: Android native downloader

- [x] Accept canonical GitHub release URLs in addition to the paired path.
- [x] Follow redirects only when the initial URL is GitHub and validate the final
      host.
- [x] Keep the bearer token only for the paired path.
- [x] Raise the size limit enough for a Capacitor APK while staying bounded.
- [x] Verify the signing certificate with modern Android APIs where available.

### Task 9: Verification

- [x] Run Python update tests.
- [x] Run mobile update JavaScript tests.
- [x] Run frontend build.
- [x] Validate workflow YAML and release scripts locally.
- [x] Compile the Android release APK if the local SDK and a test keystore are
      available; otherwise record the missing prerequisite.

### Task 10: Documentation

- [x] Update `docs/agent-context/systems/desktop.md`.
- [x] Update `docs/agent-context/sections/remote-mobile.md`.
- [x] Update `docs/agent-context/sections/install.md` if it names versions or the
      repository.
- [x] Add an operator note for the required Android secrets and macOS signing.
- [x] Record the work and remaining limits in the spec.
