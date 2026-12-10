# Android Background Share with Toast & Progress Notification

**Date:** 2026-12-06  
**Status:** Proposed (Design Spec)  
**Platform:** Android Capacitor Companion (`frontend/android`, `frontend/src/mobile`)

---

## 1. Problem & Goal

Currently on Android, sharing a reel or link to Amethyst (`Intent.ACTION_SEND` with `text/*`) launches `MainActivity` directly (`AndroidManifest.xml`), bringing the entire 9MB React UI into the foreground and navigating to `/today` → `Library`. When saving reels while browsing Instagram, X, YouTube, or Chrome, this kicks the user out of their current app on every save.

**Goal:**
- Sharing any link, reel, or text post (`ACTION_SEND` `text/*`) to Amethyst keeps the user inside the source app with zero visible transition into Amethyst.
- Immediately show a native Android toast (`"Saving to Amethyst…"`), followed by a live Android notification bar progress indicator as the background pipeline executes (`Extracting…` → `Summarizing…` → `Syncing…` → `Saved`).
- When complete, update the notification to `"Saved: <title>"` (tappable to open that saved item in Amethyst) and show a short `"Saved to Amethyst"` toast.
- Image/file shares (`image/*`, `SEND_MULTIPLE`) and deep links (`amethyst://pair`) remain on `MainActivity` unchanged.

---

## 2. Architecture Overview

`com.getcapacitor.Bridge` requires an `AppCompatActivity` and cannot be hosted inside an Android `Service`. Instead, an Android `ForegroundService` (`ShareSaveService`, `foregroundServiceType="dataSync"`) hosts an offscreen `android.webkit.WebView` backed by `androidx.webkit.WebViewAssetLoader` serving `assets/public/` on `https://localhost/`.

Because it runs on the exact same origin (`https://localhost`) and in the same app UID/process as `MainActivity`:
1. It shares the **exact same `localStorage` and `IndexedDB`** (`amethyst.saved_items.v1`, `amethyst.share_queue.v1`, `amethyst.cached_library`, `amethyst.v2.bundle`, `amethyst_db`).
2. It runs a dedicated ultra-lightweight Vite entry (`share-worker.html` → `src/mobile/shareWorkerMain.js`) instead of the 9MB React UI, booting in milliseconds with minimal memory.
3. It reuses 100% of existing JS extractors and pipelines (`shareQueue.js`, `capturePipeline.js`, `instagramExtractor.js`, `socialExtractor.js`, `geminiPipeline.js`, `llmClient.js`, `driveSync.js`, `composioClient.js`).

```text
[Instagram / Browser Share Sheet]
        │ ACTION_SEND (text/*)
        ▼
[ShareReceiverActivity] (Theme.Translucent.NoTitleBar, noHistory, excludeFromRecents)
  ├─ Enqueues payload into SharedPreferences ("amethyst_bg_share_queue")
  ├─ Shows Toast("Saving to Amethyst…")
  ├─ ContextCompat.startForegroundService(ShareSaveService)
  └─ finish() immediately (<50ms)  ──► User stays in Instagram!
        │
        ▼
[ShareSaveService] (foregroundServiceType="dataSync")
  ├─ startForeground(PROGRESS_NOTIF_ID, progressNotification(10%))
  ├─ Boots offscreen WebView -> https://localhost/share-worker.html
  ├─ Exposes @JavascriptInterface AmethystWorkerBridge:
  │     ├─ consumePendingShares()
  │     ├─ httpRequest(json)        // CORS-free native HttpURLConnection
  │     ├─ getSecureKey(key)        // Reads WSSecureStorageSharedPreferences + AndroidKeyStore
  │     ├─ updateProgress(jobId, pct, stage, title)
  │     ├─ completeJob(jobId, itemJson)
  │     └─ failJob(jobId, errorMsg)
  └─ On queue empty:
        ├─ Posts completion notification (tap opens MainActivity?openItemId=...)
        ├─ Shows Toast("Saved to Amethyst") on main Looper
        └─ stopForeground(DETACH) + stopSelf()
```

---

## 3. Components & Responsibilities

### 3.1 Android Native Layer (`frontend/android/app/src/main/java/app/amethyst/companion/`)

1. **`AndroidManifest.xml`, `build.gradle` & `styles.xml`**
   - Add `implementation "androidx.webkit:webkit:$androidxWebkitVersion"` in `frontend/android/app/build.gradle` for `WebViewAssetLoader`.
   - Add permissions:
     - `android.permission.POST_NOTIFICATIONS`
     - `android.permission.FOREGROUND_SERVICE`
     - `android.permission.FOREGROUND_SERVICE_DATA_SYNC`
   - Move `<intent-filter>` for `ACTION_SEND` + `text/*` from `MainActivity` to `ShareReceiverActivity`:
     - `android:theme="@style/Theme.Amethyst.TranslucentShare"` (`windowIsTranslucent=true`, `windowBackground=@android:color/transparent`, `windowNoTitle=true`, `windowAnimationStyle=@null`)
     - `android:exported="true"`, `android:noHistory="true"`, `android:excludeFromRecents="true"`, `android:taskAffinity=""` (prevents bringing an existing `MainActivity` task to the foreground when sharing).
   - Register `ShareSaveService`:
     - `android:exported="false"`, `android:foregroundServiceType="dataSync"`.

2. **`ShareReceiverActivity.java`**
   - Extracts `EXTRA_TEXT`, `EXTRA_SUBJECT`, `EXTRA_TITLE` (or `intent.getDataString()` fallback).
   - If empty, calls `finish()` quietly.
   - Enqueues `{ id, text, subject, title, timestamp }` into `SharePendingStore` (`SharedPreferences` JSON array, synchronized).
   - Displays `Toast.makeText(getApplicationContext(), "Saving to Amethyst…", Toast.LENGTH_SHORT).show()`.
   - Starts `ShareSaveService` via `ContextCompat.startForegroundService(this, intent)`.
   - Calls `finish()` and `overridePendingTransition(0, 0)`.

3. **`SharePendingStore.java`**
   - Thread-safe `SharedPreferences` helper managing:
     - Pending shares queued natively by `ShareReceiverActivity` (`enqueue`, `drainAll`).
     - A monotonic `lastCompletedAt` timestamp so `MainActivity` knows on `onResume` to reload `IndexedDB`/`localStorage`.

4. **`ShareSaveService.java`**
   - Manages two Android `NotificationChannel`s (created idempotently on `Build.VERSION_CODES.O+`):
     - `amethyst_share_progress` (`IMPORTANCE_LOW`, silent ongoing progress bar, `setOnlyAlertOnce(true)`).
     - `amethyst_share_complete` (`IMPORTANCE_DEFAULT`, dismissible `"Saved: <title>"` or `"Save needs attention"`).
   - Creates an offscreen `WebView(this)` configured with:
     - `WebViewAssetLoader` mapping `https://localhost/` → `assets/public/`.
     - `javaScriptEnabled = true`, `domStorageEnabled = true`, `databaseEnabled = true`, `mixedContentMode = MIXED_CONTENT_ALWAYS_ALLOW`.
     - `@JavascriptInterface` `AmethystWorkerBridge` + `ShareWorkerHttp` async callback pattern (`evaluateJavascript("window.__onWorkerHttpResult(...)")`).
   - **Native SecureStorage reader:** Reads `WSSecureStorageSharedPreferences` (`amethyst_<key>`) and decrypts AES-GCM via `AndroidKeyStore`, matching `@aparajita/capacitor-secure-storage` verbatim so Gemini/Composio/Drive keys work without `MainActivity`.
   - **Lifecycle & Safety:**
     - If `startService` is called again while already running (rapid back-to-back shares), notifies the active worker WebView via `window.__drainPendingShares && window.__drainPendingShares()` so items process sequentially without spawning duplicate WebViews.
     - Enforces a 90-second per-job watchdog timeout so a stalled network call cannot leave the foreground service pinned indefinitely.
     - When no pending jobs remain, detaches/clears the ongoing progress notification, posts the completion notification (with `PendingIntent` targeting `MainActivity` carrying `openItemId`), posts `"Saved to Amethyst"` `Toast` on `Handler(Looper.getMainLooper())`, destroys the `WebView`, and calls `stopSelf()`.

5. **`MainActivity.java` & `ShareTargetPlugin.java`**
   - `ShareTargetPlugin.java` reads `"openItemId"` intent extra (on `load()` and `handleOnNewIntent()`) so tapping a completion notification opens that specific post in `MobileLibraryItem`.
   - Requests `POST_NOTIFICATIONS` runtime permission on Android 13+ (`API >= 33`) via `ShareTargetPlugin.ensureNotificationPermission()` when the user enters Library/onboarding (gracefully degrading to Toast-only if denied).

### 3.2 Frontend Headless Worker (`frontend/`)

1. **`frontend/share-worker.html` + `frontend/src/mobile/shareWorkerMain.js`**
   - Vite multi-page entry (`vite.config.js` `build.rolldownOptions.input` / `rollupOptions.input` including `main` and `share-worker`).
   - Initializes minimal polyfills/listeners and exposes:
     - `window.__AMETHYST_SHARE_WORKER = true`
     - `window.__drainPendingShares()` — reads `AmethystWorkerBridge.consumePendingShares()`, converts each via `buildSharedPayload()`, calls `enqueueShare()` + `processQueue({ onProgress })`, and reports stage progress back to `AmethystWorkerBridge`.
2. **`frontend/src/mobile/nativeHttp.js` & `frontend/src/mobile/secureStorage.js`**
   - When `window.AmethystWorkerBridge` is present:
     - `httpGet` / `httpPost` route through `AmethystWorkerBridge.httpRequest(...)` (native `HttpURLConnection`, returning `{ status, data, headers }`).
     - `getSecureKey` reads via `AmethystWorkerBridge.getSecureKey(key)` before falling back to `cryptoStorage`.
3. **`frontend/src/mobile/shareQueue.js`**
   - Emit structured progress callbacks (`onJobProgress(jobId, { pct, stage, title })`) at clean stage boundaries:
     - Enqueued (`15%`, `"Saving link…"`)
     - Platform metadata / Reel extraction (`40%`, `"Extracting reel & media…"`)
     - AI summary / Gemini analysis (`70%`, `"Summarizing with AI…"`)
     - Drive / PC backend sync (`90%`, `"Syncing to library…"`)
     - Completed (`100%`, `"Saved"`, `itemId`)
   - Ensures offline / network failures still persist the optimistic/retryable item in `IndexedDB` + `localStorage` and emit `failJob` with clear user-facing copy (`"Saved offline — will finish syncing in Amethyst"` vs `"Could not save link"`).
4. **`frontend/src/mobile/views/MobileLibrary.jsx` & `frontend/src/mobile/Companion.jsx`**
   - On `appStateChange` (`isActive: true`) / `visibilitychange`, reload `loadSavedItemsFromDb()` + `loadCachedLibraryFromDb()` so any items saved by `ShareSaveService` appear immediately in the list.
   - Listen for `openItemId` from `ShareTarget` notification tap to switch to `library` tab and open `MobileLibraryItem` for that item.
   - Request notification permission once via `ShareTarget.ensureNotificationPermission?.()` on mobile setup/Library entry.

---

## 4. Data Flow & Concurrency

1. **Rapid back-to-back shares:**
   - User shares Reel 1 → `ShareReceiverActivity` writes Reel 1 to `SharePendingStore`, shows `"Saving to Amethyst…"`, starts `ShareSaveService`, finishes.
   - 2 seconds later, user shares Reel 2 → `ShareReceiverActivity` appends Reel 2 to `SharePendingStore`, shows `"Saving to Amethyst…"`, calls `startForegroundService` (`onStartCommand` runs on existing `ShareSaveService`), finishes.
   - Active worker finishes Reel 1, checks `consumePendingShares()`, finds Reel 2, updates notification to `"Saving next reel (2/2)…"` (`15%`), and processes Reel 2 before stopping.
2. **MainActivity open in background:**
   - If `MainActivity` is paused in background while `ShareSaveService` runs, Android pauses `MainActivity`'s WebView, while `ShareSaveService`'s foreground WebView writes to `IndexedDB` (`amethyst_db`) and `localStorage` (`amethyst.saved_items.v1`, `amethyst.share_queue.v1`).
   - Avoid dual-processing: `MainActivity`'s `initShareQueue` periodic retry timer only processes jobs not currently locked by `ShareSaveService`, and `MainActivity` re-hydrates items from `IndexedDB` whenever `isActive` returns `true`.
   - If the user actively opens `MainActivity` *while* `ShareSaveService` is mid-save, `MainActivity` displays the progress via `SavingBanners` and syncs once `ShareSaveService` emits completion broadcast.

---

## 5. Error Handling & Edge Cases

- **Notification permission denied (Android 13+):** `ShareSaveService` still calls `startForeground(...)` (allowed by Android for foreground services even if user hid notifications, though shaded UI won't display); native `Toast` (`"Saving to Amethyst…"` / `"Saved to Amethyst"`) still shows and background save completes normally.
- **No network / offline:** `shareQueue.js` saves the partial/queued item locally to `IndexedDB`/`localStorage`, posts notification `"Saved offline — will enrich when online"`, and stops the service cleanly.
- **Malformed or non-URL share text:** `buildSharedPayload` + `routeJob` routes plain text notes directly to Library (`note`) and finishes in <1s.
- **Stuck request / watchdog:** Each job has HTTP timeouts (`12s`–`40s`) plus a `90s` native service watchdog per queued job batch so the foreground service can never hang indefinitely.

---

## 6. Verification Plan

1. **JS Unit & Integration Tests (`frontend/tests/`):**
   - Test `shareWorkerMain` bridge flow with mock `AmethystWorkerBridge`: `consumePendingShares` → `shareQueue` progress stage emissions (`15% → 40% → 70% → 90% → 100%`) → `completeJob` / `failJob`.
   - Test `nativeHttp.js` and `secureStorage.js` delegation to `window.AmethystWorkerBridge`.
   - Test `MobileLibrary` refresh from `IndexedDB` on `appStateChange` and deep-opening `openItemId`.
2. **Android Build & Live ADB Device Test (`V2246`):**
   - `npm run build && npx cap sync android && JAVA_HOME=/usr/lib/jvm/java-21-openjdk ./gradlew assembleDebug`
   - Dispatch `ACTION_SEND` (`text/plain`, Instagram Reel URL) via `adb shell am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "https://www.instagram.com/reel/..." -n app.amethyst.companion/.ShareReceiverActivity` while another app is foregrounded.
   - Verify via `adb shell dumpsys activity activities` that the foreground app remains on top (`MainActivity` does NOT take focus).
   - Verify via `adb shell dumpsys notification` that progress notification appears, advances, and settles to completion, and verify via `adb logcat` + WebView storage that the item is saved in Library.
