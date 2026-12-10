# Unified On-Device Updates for Desktop and Android

**Date:** 2026-12-10
**Status:** Accepted
**Platforms:** Electron desktop (Windows, macOS, Linux), Android Capacitor companion

## 1. Problem

Amethyst ships desktop binaries and an Android companion APK, but the two update
paths are disconnected:

- The desktop release workflow runs on `master`, while active development lands
  on `main`.
- The desktop package version is fixed in `package.json`, so two releases from
  different commits can carry the same version and `electron-updater` will not
  offer the second one.
- The renderer still reports `0.1.3-beta` and checks the wrong GitHub repository.
- The Android plugin only accepts an APK served by a paired desktop. There is no
  CI-built APK and no direct GitHub update path.
- The desktop update button can call `quitAndInstall()` before the download has
  finished.

The result is that a push to `main` does not reliably reach an installed app.

## 2. Goal

Every push to `main` produces one GitHub Release that contains:

- signed desktop installers and `electron-updater` manifests;
- a signed Android APK;
- `latest-android.json` metadata for the phone.

Installed apps must detect that release and update from inside the app:

- Desktop: click **Update now**, download, restart, and launch the new version.
- Android: tap **Install**, download in the app, verify the checksum and signing
  certificate, then hand the APK to the Android package installer.

## 3. Non-goals and platform limits

- **Android cannot install silently.** A sideloaded APK always requires the
  Android package installer confirmation unless the device is rooted or the app
  is a device owner. "In-app" means the download, checksum, and launch happen
  inside Amethyst; the OS confirmation remains.
- **macOS auto-update requires signing and notarization.** An unsigned build can
  download an update but Squirrel will reject it. The workflow builds the app;
  production macOS auto-update also needs the existing Apple signing secrets.
- **Android signing key continuity is mandatory.** Android refuses an update
  signed by a different key. Existing installs signed with another key need one
  reinstall of the first CI-signed build.
- **Web-only OTA without an APK is deferred.** The Capacitor shell bundles the
  web assets into the APK. A web-only live-update plugin would be a separate
  security and storage design. Every `main` build currently ships a full APK.
- **A workflow re-run is a new build.** `run_attempt` is part of the version, so
  re-running a failed workflow produces a newer version instead of overwriting a
  release clients may already have installed.

## 4. Version contract

The base version comes from the root `package.json`.

```text
base = 0.1.7-beta
version = 0.1.7-beta.<run_number>.<run_attempt>
tag = v0.1.7-beta.<run_number>.<run_attempt>
android versionCode = 100000 + run_number * 100 + run_attempt
```

- A prerelease base keeps its prerelease label and gains two numeric identifiers.
- A stable base gets the next patch prerelease, for example `0.2.0` becomes
  `0.2.1-beta.<run>.<attempt>`, so it is still greater than the installed stable
  version.
- `versionCode` starts above the historical `1.0.3` build code (`4`) so existing
  installs see the first CI build as newer.
- Version injection uses build arguments. CI never rewrites `package.json` or
  pushes a version commit to `main`.

## 5. Release pipeline

`.github/workflows/desktop-release.yml` becomes the single release workflow.

1. **Trigger:** push to `main`, `v*` tags, or manual dispatch.
2. **Prepare:** compute version, tag, and version code; create a draft GitHub
   Release targeting the pushed commit.
3. **Desktop matrix:** build frontend and standalone backend, then run
   `electron-builder --publish never` with the injected version. Upload installers,
   blockmaps, and `latest*.yml` to the draft release.
4. **Android:** build the web bundle, `cap sync android`, sign and assemble the
   release APK, verify the signature, generate `latest-android.json`, and upload
   both files.
5. **Publish:** flip the draft release to published. Until this step,
   `/releases/latest` does not change, so clients never see a half-uploaded
   release.

Stable asset names:

```text
Amethyst-Companion.apk
latest-android.json
```

`latest-android.json`:

```json
{
  "schema": 1,
  "version": "0.1.7-beta.12.1",
  "version_code": 1001201,
  "sha256": "<64 lowercase hex characters>",
  "size": 12345678,
  "apk_url": "https://github.com/Wayn-Git/Amethyst/releases/download/v0.1.7-beta.12.1/Amethyst-Companion.apk",
  "published_at": "2026-12-10T00:00:00Z"
}
```

## 6. Desktop update flow

`apps/desktop/main.cjs` owns an update state machine:

```text
idle -> checking -> available -> downloading -> downloaded -> installing
                                  \-> error
```

- Background checks run after launch and every two hours.
- `autoDownload` is controlled explicitly: an available update starts a download
  and reports `download-progress` percentages to the renderer.
- `desktop:check-updates` returns serializable state, never an Electron updater
  object.
- `desktop:update-now` checks, downloads, and sets a flag to call
  `quitAndInstall()` as soon as the download completes. This is the one-click
  path.
- `desktop:quit-and-install` remains available for an already-downloaded update.
- The renderer subscribes to `desktop:update-status`; Settings shows checking,
  downloading percentage, ready-to-restart, and error states.
- The displayed version comes from `app.getVersion()` in Electron and from
  `/api/health.version` in a browser. Hardcoded version strings are removed.
- The backend child receives `AMETHYST_VERSION` from the Electron app, so the
  API and frontend agree with the packaged version.

The GitHub feed stays `Wayn-Git/Amethyst`. The renderer fallback uses the same
repository.

## 7. Android update flow

The phone checks GitHub first and falls back to the paired desktop:

1. Read
   `https://github.com/Wayn-Git/Amethyst/releases/latest/download/latest-android.json`.
   The native fetch uses `CapacitorHttp`, so the GitHub response is not blocked by
   WebView CORS.
2. Validate the schema, version code, checksum, size, and APK URL against the
   canonical repository.
3. If GitHub is unavailable, call the paired desktop's `/api/mobile/update` and
   use `/api/mobile/update/apk`.
4. Compare `version_code` with `App.getInfo().build`. Never offer a downgrade.
5. Download with `AppUpdates.install`.
6. The native plugin accepts either:
   - the paired-desktop path `/api/mobile/update/apk` with a bearer token, or
   - an HTTPS URL under `github.com/Wayn-Git/Amethyst/releases/`.
7. The plugin follows GitHub redirects only to allowlisted hosts, enforces a size
   limit, verifies SHA-256, verifies the package name, version code, and signing
   certificate, then opens the Android installer.

The automatic check runs at launch and every 15 minutes. The existing in-app
banner shows **Install** and the result stays on the same screen.

## 8. Security

- Release assets are published by GitHub Actions with `contents: write` and the
  repository-scoped `GITHUB_TOKEN`.
- Android downloads must be HTTPS and come from the canonical GitHub repository
  or the authenticated paired desktop. Arbitrary URLs, userinfo, and query
  strings are rejected for the paired path.
- SHA-256 is computed by CI and verified on the phone before the package manager
  sees the file.
- The Android signing certificate must match the installed app.
- The desktop updater trusts GitHub Releases over TLS and verifies artifact
  checksums from `latest*.yml` through `electron-updater`.
- No signing key or password is committed. CI reads them from repository
  secrets.

Required Android repository secrets:

```text
ANDROID_KEYSTORE_BASE64
ANDROID_KEYSTORE_PASSWORD
ANDROID_KEY_ALIAS
ANDROID_KEY_PASSWORD
```

The build fails with an explicit error when the keystore secrets are absent; it
must not publish an unsigned or debug-signed APK.

## 9. Failure handling

- If one desktop matrix leg fails, the draft release never publishes.
- If the Android build fails, the draft release never publishes.
- A failed check or download leaves the installed app untouched and surfaces the
  error in Settings or the mobile banner.
- A checksum, package, version, or signature mismatch aborts installation and
  deletes the partial download.
- The paired-desktop fallback remains available for LAN-only or offline GitHub
  situations.

## 10. Acceptance criteria

1. A push to `main` creates one published GitHub Release with desktop artifacts,
   `latest*.yml`, `Amethyst-Companion.apk`, and `latest-android.json`.
2. The release version increases on every push and re-run.
3. A packaged Electron build detects the next release, shows download progress,
   and completes **Update now** with a restart.
4. The About page reports the running version from the app, not a literal.
5. An Android build with a lower `versionCode` shows the update banner, downloads
   from GitHub, verifies SHA-256 and signature, and opens the installer.
6. The phone still updates from a paired desktop when GitHub is unreachable.
7. Existing backend, mobile metadata, and update tests pass.

## 11. Implementation status

Implemented on 2026-12-10 on `main`:

- `scripts/release_version.py` derives `version`, tag, and Android `versionCode`
  from `package.json`, `run_number`, and `run_attempt`.
- `.github/workflows/desktop-release.yml` creates a draft, builds the desktop
  matrix and a signed Android APK, uploads assets, verifies names, then
  publishes. It runs on pushes to `main` and manual dispatch.
- `apps/desktop/main.cjs` runs the explicit updater state machine, broadcast,
  download progress, and one-click restart/install. Bad versions no longer
  trigger a download because the check tests `isUpdateAvailable`.
- `apps/web/src/mobile/updates.js`, `Companion.jsx`, `Updates.jsx`,
  `AppUpdatesPlugin.java`, and `apps/web/android/app/build.gradle` implement the
  GitHub-first phone update with paired-desktop fallback and signature checks.
- Backend `/api/health` reports the runtime version; Electron passes
  `AMETHYST_VERSION`.
- Install page and installer scripts use `Wayn-Git/Amethyst`.

Verification performed locally:

- `10 passed` — `tests/test_release_artifacts.py`, `tests/test_mobile_updates.py`.
- `3 passed` — `apps/web/tests/mobile-updates.mjs`.
- `node --check` for `apps/desktop/main.cjs` and `preload.cjs`.
- `npm run build --prefix apps/web`.
- Release APK compiled with Gradle 8.14.3 / JDK 21 using a temporary keystore;
  `apksigner verify` passed and `build_android_release.py` produced
  `Amethyst-Companion.apk` plus `latest-android.json`.

Remaining operational limits:

- CI cannot publish until the four `ANDROID_*` repository secrets exist.
- macOS in-place updates need Apple signing and notarization.
- Existing Android installs signed with another key need one manual reinstall.
- Android still asks for the OS install confirmation.
