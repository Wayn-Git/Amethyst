# Android Background Share with Toast & Progress Notification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Process Android `ACTION_SEND` (`text/*`) shares silently in a foreground service without opening Amethyst, showing a native `"Saving to Amethyst…"` → `"Saved to Amethyst"` toast and a live progress bar notification that opens the saved post on tap.

**Architecture:** `ShareReceiverActivity` (translucent, `noHistory`, `excludeFromRecents`, `taskAffinity=""`) intercepts `ACTION_SEND` `text/*`, persists the payload to `SharedPreferences` (`SharePendingStore`), pops `"Saving to Amethyst…"`, starts `ShareSaveService` (`foregroundServiceType="dataSync"`), and immediately `finish()`es. `ShareSaveService` mounts an offscreen `WebView` at `https://localhost/share-worker.html` via `WebViewAssetLoader` (sharing origin, `localStorage`, and `IndexedDB` with `MainActivity`), bridges HTTP/KeyStore/progress via `AmethystWorkerBridge`, updates the Android notification progress bar across pipeline stages, and posts completion notification + toast before stopping.

**Tech Stack:** Android Java (Capacitor 8, `androidx.webkit.WebViewAssetLoader` `1.14.0`, `NotificationCompat`, `AndroidKeyStore` AES-GCM), Vite 8 multi-page build, Node `node:test`, ADB on-device verification (`V2246`).

**Spec:** [2026-12-06-android-background-share-design.md](file:///home/wayne/Documents/GitHub/amethyst/docs/superpowers/specs/2026-12-06-android-background-share-design.md)

## Global Constraints

- `ACTION_SEND` (`text/*`) must never bring `MainActivity` to the foreground or switch away from the user's current app; `image/*`, `SEND_MULTIPLE`, and `amethyst://pair` stay on `MainActivity`.
- `targetSdk` is `36` (`compileSdk 36`, `minSdk 24`): `ShareSaveService` must declare `android:foregroundServiceType="dataSync"`, declare `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, and `FOREGROUND_SERVICE_DATA_SYNC`, and call `startForeground(...)` immediately on `onStartCommand`.
- Headless worker WebView must share `https://localhost/` origin via `WebViewAssetLoader` (`assets/public/`) so `localStorage` and `IndexedDB` (`amethyst_db`) match `MainActivity`.
- `ShareSaveService` must decrypt keys from `WSSecureStorageSharedPreferences` (`amethyst_<key>`) using `AndroidKeyStore` AES-GCM matching `@aparajita/capacitor-secure-storage` without weakening key storage.
- Android Gradle build must use `JAVA_HOME=/usr/lib/jvm/java-21-openjdk` (`java-27-openjdk` fails `jlink` `JdkImageTransform`).
- Existing `mobile-share-target.mjs` & `mobile-social-extractor.test.mjs` contracts must keep passing.

## Review Focus

- **Rapid back-to-back shares during an active job:** Sharing Reel B while Reel A is mid-AI-summary must append Reel B to `SharePendingStore` and drain sequentially inside the active `ShareSaveService` without spawning a second WebView or losing Reel B (pinned in Task 3 + Task 5).
- **Empty / malformed / plain-text share intents:** Sharing whitespace or non-URL plain text must not crash or hang `ShareReceiverActivity` / `ShareSaveService`; whitespace exits quietly and plain text saves as a `note` and finishes cleanly (pinned in Task 1 + Task 3 + Task 5).
- **Offline / network error / rate-limit failure:** Failing `httpRequest` or missing LLM key must persist the item locally, report failure/offline state via `failJob` / completion notification, and release the foreground service instead of hanging (pinned in Task 1 + Task 2 + Task 3).
- **Android 13+ `POST_NOTIFICATIONS` permission denied:** Denied permission must not throw `SecurityException` or crash `ShareSaveService`; background save and native `Toast` must still complete (pinned in Task 4 + Task 5).
- **Concurrent `MainActivity` resume / tap notification deep-open:** Resuming `MainActivity` after background save must re-hydrate `IndexedDB` (`loadSavedItemsFromDb`) without overwriting background-saved items, and tapping the completion notification must open `MobileLibraryItem` for `openItemId` (pinned in Task 4).

---

## File Structure

- `frontend/src/mobile/shareQueue.js` — add `percent` + `itemId` to job progress notifications (`subscribeQueue` / `processQueue({ onProgress })`).
- `frontend/src/mobile/nativeHttp.js` — add async callback adapter delegating to `window.AmethystWorkerBridge.httpRequest` when present.
- `frontend/src/mobile/secureStorage.js` — read via `window.AmethystWorkerBridge.getSecureKey` when present.
- `frontend/share-worker.html` + `frontend/src/mobile/shareWorkerMain.js` + `frontend/vite.config.js` — lightweight headless worker bundle draining `AmethystWorkerBridge.consumePendingShares()` sequentially and reporting progress/completion/errors.
- `frontend/src/mobile/shareTarget.js` + `frontend/src/mobile/Companion.jsx` + `frontend/src/mobile/views/MobileLibrary.jsx` — `openItemId` handling, `ensureNotificationPermission()` trigger, and `appStateChange` IDB re-hydration.
- `frontend/android/app/build.gradle`, `AndroidManifest.xml`, `res/values/styles.xml`, `SharePendingStore.java`, `AmethystSecureStore.java`, `ShareReceiverActivity.java`, `ShareSaveService.java`, `ShareTargetPlugin.java`, `MainActivity.java` — native translucent receiver, foreground service, offscreen `WebViewAssetLoader` + `AmethystWorkerBridge`, progress/completion notifications, and toasts.
- `frontend/tests/mobile-share-worker.test.mjs`, `frontend/tests/mobile-worker-bridge.test.mjs` — unit/integration tests for worker queue, bridge HTTP/keystore, progress stages, and error paths.

---

### Task 1: Structured Progress Percentages & Item IDs in `shareQueue.js`

**Files:**
- Modify: `frontend/src/mobile/shareQueue.js:155-205, 860-1410`
- Test: `frontend/tests/mobile-share-worker.test.mjs`

**Interfaces:**
- Consumes: existing `enqueueShare`, `processQueue`, `subscribeQueue`, `markJobCompleted`, `updateJobProgress`.
- Produces:
  - `updateJobProgress(jobId, progress, percent = null, extra = {})` updating `job.percent`, `job.itemId` (if provided), and invoking active `onProgress` listener with `{ id, percent, progress, title, itemId, state, error }`.
  - `markJobCompleted(job, progress, itemId = null)` setting `job.percent = 100`, `job.itemId = itemId`, firing `onProgress` with `state: 'completed'` before pruning.
  - `markJobFailed(job, errorMsg)` (inside `processJob` error handler) firing `onProgress` with `state: 'failed'` and `error: errorMsg`.

- [ ] **Step 1: Write the failing test in `frontend/tests/mobile-share-worker.test.mjs`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { enqueueShare, processQueue, clearQueue } from '../src/mobile/shareQueue.js'

test('processQueue emits percent stages and itemId for plain-text note', async () => {
  await clearQueue?.()
  const events = []
  enqueueShare({ text: 'Buy oat milk', title: '', url: '' })
  await processQueue({ onProgress: (ev) => events.push(ev) })

  assert.ok(events.length >= 2)
  assert.equal(events.at(-1).percent, 100)
  assert.equal(events.at(-1).state, 'completed')
  assert.ok(events.at(-1).itemId)
})

test('processQueue emits monotonic percentages for URL share', async () => {
  await clearQueue?.()
  const events = []
  enqueueShare({ text: 'https://x.com/alice/status/123', title: '', url: 'https://x.com/alice/status/123' })
  await processQueue({ onProgress: (ev) => events.push(ev) })

  const percents = events.map((e) => e.percent).filter((p) => typeof p === 'number')
  assert.ok(percents.length >= 2)
  assert.equal(percents.at(-1), 100)
  for (let i = 1; i < percents.length; i++) {
    assert.ok(percents[i] >= percents[i - 1], `non-monotonic percent ${percents[i]} < ${percents[i - 1]}`)
  }
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && node --test tests/mobile-share-worker.test.mjs`
Expected: FAIL because `onProgress` / `percent` / `itemId` are not emitted yet.

- [ ] **Step 3: Implement `percent`, `itemId`, and `onProgress` hook in `frontend/src/mobile/shareQueue.js`**

- Track `let activeProgressListener = null` during `processQueue(options = {})` (cleared in `finally`).
- Update `updateJobProgress(jobId, progressText, percent = null, extra = {})` to store `job.percent` (when number), `job.itemId` (when provided in `extra`), and invoke `activeProgressListener?.({ id: job.id, percent: job.percent ?? null, progress: job.progress, title: job.title || '', itemId: job.itemId || null, state: job.state, error: job.lastError || null })`.
- Update `markJobCompleted(job, progress, itemId = null)` to set `job.percent = 100`, `job.itemId = itemId || job.itemId || null`, and `job.state = 'completed'` before invoking `activeProgressListener`. Also fire `activeProgressListener` with `state: 'failed'` and `error` whenever `processJob` transitions a job to `'failed'`.
- Emit stage percentages in `processJob` across `note` (`20` → `100`), `instagram` (`15` → `40` → `70` → `90` → `100`), `inbox` (`15` → `40` → `70` → `90` → `100`), and `summary` (`15` → `40` → `70` → `90` → `100`), passing the saved item's ID to `markJobCompleted`.
- Also export `setExternalProcessingGuard(fn)` so `MainActivity` periodic tick skips jobs owned by `ShareSaveService` if desired.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && node --test tests/mobile-share-worker.test.mjs tests/mobile-social-extractor.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/mobile/shareQueue.js frontend/tests/mobile-share-worker.test.mjs
git commit -m "feat(mobile): emit structured progress percentages and itemId from shareQueue"
```

---

### Task 2: Worker Native HTTP & SecureStorage Bridge Adapters

**Files:**
- Modify: `frontend/src/mobile/nativeHttp.js:1-126`
- Modify: `frontend/src/mobile/secureStorage.js:1-66`
- Test: `frontend/tests/mobile-worker-bridge.test.mjs`

**Interfaces:**
- Consumes: `window.AmethystWorkerBridge` methods:
  - `httpRequest(requestId: string, reqJson: string): void` (resolves via `window.__onWorkerHttpResult(requestId, responseJson)`)
  - `getSecureKey(key: string): string` (synchronous `@JavascriptInterface` returning decrypted string or `""`)
- Produces:
  - `httpGet` / `httpPost` transparently routing through `AmethystWorkerBridge` when `typeof window !== 'undefined' && window.AmethystWorkerBridge` is present (and `customHttpHandler` is not set).
  - `getSecureKey(key)` returning `window.AmethystWorkerBridge.getSecureKey(key)` when `window.AmethystWorkerBridge?.getSecureKey` exists before falling back to `cryptoStorage`.

- [ ] **Step 1: Write the failing test in `frontend/tests/mobile-worker-bridge.test.mjs`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { httpGet, httpPost, setCustomHttpHandler } from '../src/mobile/nativeHttp.js'
import { getSecureKey } from '../src/mobile/secureStorage.js'

test('httpGet/httpPost delegate to window.AmethystWorkerBridge when present', async () => {
  setCustomHttpHandler(null)
  const calls = []
  globalThis.window = {
    AmethystWorkerBridge: {
      httpRequest(requestId, reqJson) {
        const req = JSON.parse(reqJson)
        calls.push(req)
        queueMicrotask(() => {
          globalThis.window.__onWorkerHttpResult(
            requestId,
            JSON.stringify({ status: 200, data: { ok: true, method: req.method }, headers: {} })
          )
        })
      },
      getSecureKey(key) {
        return key === 'GEMINI_API_KEY' ? JSON.stringify('AIza-test-key') : ''
      },
    },
  }

  const res = await httpPost('https://example.com/api', { hello: 'world' })
  assert.equal(res.status, 200)
  assert.equal(calls[0].method, 'POST')

  const apiKey = await getSecureKey('GEMINI_API_KEY')
  assert.equal(apiKey, 'AIza-test-key')
  delete globalThis.window
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && node --test tests/mobile-worker-bridge.test.mjs`
Expected: FAIL because `AmethystWorkerBridge` adapter does not exist yet.

- [ ] **Step 3: Implement `AmethystWorkerBridge` adapter in `nativeHttp.js` and `secureStorage.js`**

- In `nativeHttp.js`, add helper `workerHttpRequest({ method, url, headers, data, timeout })` serializing `{ method, url, headers, data, timeout }` to `AmethystWorkerBridge.httpRequest(requestId, reqJson)`, storing `{ resolve, reject, timer }` in `pendingWorkerRequests` `Map`, and handling `window.__onWorkerHttpResult(requestId, payloadJson)` (rejects on `{ error }`, otherwise resolves `{ status, data, headers, url }`, plus `timeout + 2000` ms timer cleanup).
- Route `httpGet` and `httpPost` to `workerHttpRequest` when `typeof window !== 'undefined' && window.AmethystWorkerBridge?.httpRequest` is defined (outside `customHttpHandler`).
- In `secureStorage.js`, check `typeof window !== 'undefined' && typeof window.AmethystWorkerBridge?.getSecureKey === 'function'` inside `getSecureKey(key)` and safely unwrap JSON (`try { return JSON.parse(raw) } catch { return raw }`) when non-empty before falling back to `cryptoStorage`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && node --test tests/mobile-worker-bridge.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/mobile/nativeHttp.js frontend/src/mobile/secureStorage.js frontend/tests/mobile-worker-bridge.test.mjs
git commit -m "feat(mobile): add AmethystWorkerBridge adapters to nativeHttp and secureStorage"
```

---

### Task 3: Headless Share Worker Entry & Multi-Page Vite Build

**Files:**
- Create: `frontend/share-worker.html`
- Create: `frontend/src/mobile/shareWorkerMain.js`
- Modify: `frontend/vite.config.js:1-37`
- Test: `frontend/tests/mobile-share-worker.test.mjs`

**Interfaces:**
- Consumes: `AmethystWorkerBridge` (`consumePendingShares(): string` returning JSON `Array<{ text?: string, title?: string, subject?: string, url?: string }>`, `updateProgress(jobId, pct, stage, title)`, `completeJob(jobId, itemId, title)`, `failJob(jobId, errorMsg)`, `onQueueDrained()`), `buildSharedPayload`, `enqueueShare`, `processQueue`, `initCapturePipeline`.
- Produces:
  - `startShareWorker({ bridge })` exported from `shareWorkerMain.js` (also auto-invoked in browser when `window.AmethystWorkerBridge` exists)
  - `window.__drainPendingShares()` re-entrant drain function callable by Android when back-to-back shares arrive.

- [ ] **Step 1: Write the failing test in `frontend/tests/mobile-share-worker.test.mjs`**

```js
import { startShareWorker } from '../src/mobile/shareWorkerMain.js'

test('startShareWorker drains rapid back-to-back shares sequentially and calls completeJob + onQueueDrained', async () => {
  const queue = [
    [{ text: 'First quick note', title: '', url: '' }],
    [{ text: 'Second quick note', title: '', url: '' }],
  ]
  const progressCalls = []
  const completedCalls = []
  let drainedCount = 0

  const bridge = {
    consumePendingShares: () => JSON.stringify(queue.shift() || []),
    updateProgress: (jobId, pct, stage, title) => {
      progressCalls.push({ jobId, pct, stage, title })
      if (completedCalls.length === 0 && queue.length === 1) {
        globalThis.window.__drainPendingShares?.()
      }
    },
    completeJob: (jobId, itemId, title) => completedCalls.push({ jobId, itemId, title }),
    failJob: () => assert.fail('unexpected failJob'),
    onQueueDrained: () => { drainedCount += 1 },
  }

  await startShareWorker({ bridge })
  assert.equal(completedCalls.length, 2)
  assert.ok(progressCalls.length >= 2)
  assert.equal(drainedCount, 1)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && node --test tests/mobile-share-worker.test.mjs`
Expected: FAIL with module not found (`shareWorkerMain.js`).

- [ ] **Step 3: Create `share-worker.html`, `shareWorkerMain.js`, and configure `vite.config.js`**

- `frontend/share-worker.html`: minimal HTML5 shell loading `/src/mobile/shareWorkerMain.js` (no React, no CSS stylesheets).
- `frontend/src/mobile/shareWorkerMain.js`: implements `drainPendingShares({ bridge })` with a re-entrant `draining` + `pendingRescan` loop so rapid shares queued mid-run are never missed, sets `window.__AMETHYST_SHARE_WORKER = true` and `window.__drainPendingShares`, and wires `onProgress` to `bridge.updateProgress` / `bridge.completeJob` / `bridge.failJob` / `bridge.onQueueDrained`.
- `frontend/vite.config.js`: add `build.rolldownOptions.input` (or `rollupOptions.input` — verify `npm run build` outputs both `dist/index.html` and `dist/share-worker.html`!).

- [ ] **Step 4: Run test & Vite build to verify**

Run: `cd frontend && node --test tests/mobile-share-worker.test.mjs && npm run build && ls -la dist/share-worker.html`
Expected: All tests PASS and `dist/share-worker.html` is emitted.

- [ ] **Step 5: Commit**

```bash
git add frontend/share-worker.html frontend/src/mobile/shareWorkerMain.js frontend/vite.config.js frontend/tests/mobile-share-worker.test.mjs
git commit -m "feat(mobile): add headless share-worker Vite entry and drain loop"
```

---

### Task 4: `MainActivity`, `ShareTarget`, `Companion`, and `MobileLibrary` Sync & Notification Deep-Open

**Files:**
- Modify: `frontend/src/mobile/shareTarget.js:1-85`
- Modify: `frontend/src/mobile/tabNav.js:1-15`
- Modify: `frontend/src/mobile/Companion.jsx:70-120, 680-760`
- Modify: `frontend/src/mobile/views/MobileLibrary.jsx:275-305`
- Test: `frontend/tests/mobile-share-worker.test.mjs`

**Interfaces:**
- Consumes: `ShareTarget.getOpenItemId()`, `ShareTarget.clearOpenItemId()`, `ShareTarget.ensureNotificationPermission()`, and `appStateChange` (`isActive`).
- Produces:
  - `checkOpenItemTarget()` in `shareTarget.js` dispatching `requestTabSwitch('library', { openItemId })` or `amethyst:library:open_item`.
  - `MobileLibrary.jsx` reloading `loadSavedItemsFromDb()` + `loadCachedLibraryFromDb()` + `loadSavedItems()` when `appStateChange` / `visibilitychange` fires (`visible`), so background-saved items appear immediately.
  - `Companion.jsx` opening `MobileLibraryItem` directly when `openItemId` matches an item in `IndexedDB`/`localStorage`.

- [ ] **Step 1: Write the failing test in `frontend/tests/mobile-share-worker.test.mjs`**

```js
import { checkOpenItemTarget } from '../src/mobile/shareTarget.js'
import { requestTabSwitch, consumePendingTab } from '../src/mobile/tabNav.js'

test('requestTabSwitch preserves openItemId and checkOpenItemTarget clears native openItemId', async () => {
  requestTabSwitch('library', { openItemId: 'item-42' })
  const pending = consumePendingTab()
  assert.equal(pending.tab, 'library')
  assert.equal(pending.options.openItemId, 'item-42')

  let cleared = false
  const dispatched = []
  globalThis.window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        ShareTarget: {
          getOpenItemId: async () => ({ itemId: 'item-99' }),
          clearOpenItemId: async () => { cleared = true },
        },
      },
    },
    dispatchEvent: (ev) => dispatched.push(ev),
  }

  await checkOpenItemTarget()
  assert.equal(cleared, true)
  const consumed = consumePendingTab()
  assert.equal(consumed.options.openItemId, 'item-99')
  delete globalThis.window
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && node --test tests/mobile-share-worker.test.mjs`
Expected: FAIL (`checkOpenItemTarget` not defined).

- [ ] **Step 3: Implement `checkOpenItemTarget`, `ensureNotificationPermission` hook, and IDB re-hydration on resume**

- In `shareTarget.js`: add `checkOpenItemTarget()` and `requestNotificationPermissionIfNeeded()` (calls `ShareTarget.ensureNotificationPermission()` once per session), trigger `checkOpenItemTarget()` on `initShareTarget()`, `openItemRequested` listener, and `appStateChange` (`isActive`).
- In `MobileLibrary.jsx`: add `visibilitychange` (`document.visibilityState === 'visible'`) / `amethyst:library:refresh` handler calling `hydrateFromLocalAndDb()` (using `loadSavedItems()`, `loadSavedItemsFromDb()`, `loadCachedLibraryFromDb()`) so background-saved items show up immediately.
- In `Companion.jsx`: when `amethyst:switch_tab` / `consumePendingTab()` carries `openItemId`, resolve the item from `loadSavedItems()` / `amethyst.cached_library` / `loadSavedItemsFromDb()` and call `handleSelectLibraryItem(found)`. Call `requestNotificationPermissionIfNeeded()` when entering Library.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && node --test tests/mobile-share-worker.test.mjs tests/mobile-share-target.mjs || true` and `node --test tests/mobile-share-worker.test.mjs`
Expected: `mobile-share-worker.test.mjs` PASSES (note: `mobile-share-target.mjs` has 2 pre-existing unrelated failures noted previously; verify no new failure introduced).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/mobile/shareTarget.js frontend/src/mobile/tabNav.js frontend/src/mobile/Companion.jsx frontend/src/mobile/views/MobileLibrary.jsx frontend/tests/mobile-share-worker.test.mjs
git commit -m "feat(mobile): sync background-saved items on resume and deep-open notification targets"
```

---

### Task 5: Native Android `ShareReceiverActivity`, `ShareSaveService`, Notifications & Live Device Test

**Files:**
- Modify: `frontend/android/app/build.gradle:33-43`
- Modify: `frontend/android/app/src/main/AndroidManifest.xml:14-77`
- Modify: `frontend/android/app/src/main/res/values/styles.xml:1-41`
- Create: `frontend/android/app/src/main/java/app/amethyst/companion/SharePendingStore.java`
- Create: `frontend/android/app/src/main/java/app/amethyst/companion/AmethystSecureStore.java`
- Create: `frontend/android/app/src/main/java/app/amethyst/companion/ShareReceiverActivity.java`
- Create: `frontend/android/app/src/main/java/app/amethyst/companion/ShareSaveService.java`
- Modify: `frontend/android/app/src/main/java/app/amethyst/companion/ShareTargetPlugin.java:1-109`
- Modify: `frontend/android/app/src/main/java/app/amethyst/companion/MainActivity.java:79-157`

**Interfaces:**
- Consumes: `dist/share-worker.html` synced to `android/app/src/main/assets/public/`, `WSSecureStorageSharedPreferences` (`amethyst_<key>`).
- Produces:
  - `ShareReceiverActivity` handling `ACTION_SEND` `text/*` without opening `MainActivity`.
  - `ShareSaveService` foreground service posting progress & completion notifications, `"Saving to Amethyst…"` / `"Saved to Amethyst"` toasts, and `AmethystWorkerBridge` JS interface.
  - `ShareTargetPlugin` methods: `getOpenItemId()`, `clearOpenItemId()`, `ensureNotificationPermission()`.

- [ ] **Step 1: Add `androidx.webkit` dependency, permissions, translucent theme, and manifest entries**

- `frontend/android/app/build.gradle`: add `implementation "androidx.webkit:webkit:$androidxWebkitVersion"`.
- `res/values/styles.xml`: add `Theme.Amethyst.TranslucentShare` (`windowIsTranslucent=true`, `windowBackground=@android:color/transparent`, `windowNoTitle=true`, `windowAnimationStyle=@null`, `windowDisablePreview=true`).
- `AndroidManifest.xml`: add `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`; move `ACTION_SEND` `text/*` filter from `MainActivity` to `ShareReceiverActivity`; register `ShareSaveService` with `android:foregroundServiceType="dataSync"`.

- [ ] **Step 2: Implement `SharePendingStore.java` and `AmethystSecureStore.java`**

- `SharePendingStore.java`: synchronized `SharedPreferences("amethyst_bg_share_queue", MODE_PRIVATE)` queue (`enqueue(Context, text, title, url)`, `drainAll(Context)` returning JSON array string `[{"text":...,"title":...,"url":...}]`, `size(Context)`).
- `AmethystSecureStore.java`: reads `WSSecureStorageSharedPreferences`, splits ciphertext/IV by `@aparajita` delimiter (verify exact `DATA_IV_SEPARATOR` & `BASE64_FLAGS` in `SecureStorage.java` lines 30-55 before writing!), and decrypts via `AndroidKeyStore` (`AES/GCM/NoPadding`).

- [ ] **Step 3: Implement `ShareReceiverActivity.java` and `ShareSaveService.java`**

- `ShareReceiverActivity`: extracts `EXTRA_TEXT` / `EXTRA_SUBJECT` / `EXTRA_TITLE` / `getDataString()`; if empty/whitespace, silently calls `finish()` + `overridePendingTransition(0, 0)` without toast or service launch; if non-empty, calls `SharePendingStore.enqueue(...)`, shows `Toast.makeText(getApplicationContext(), "Saving to Amethyst…", Toast.LENGTH_SHORT).show()`, starts `ShareSaveService` via `ContextCompat.startForegroundService`, calls `finish()` + `overridePendingTransition(0, 0)`.
- `ShareSaveService`:
  - Creates notification channels `amethyst_share_progress` (`IMPORTANCE_LOW`) and `amethyst_share_complete` (`IMPORTANCE_DEFAULT`).
  - Uses `PROGRESS_NOTIF_ID = 4101` for foreground progress and `COMPLETE_NOTIF_BASE = 4200` (+ incrementing counter) for completion/failure notifications so `stopForeground(STOP_FOREGROUND_REMOVE)` dismisses only the progress bar while keeping `"Saved: <title>"` in the notification shade. Also wraps all `NotificationManagerCompat.notify` calls in `Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PERMISSION_GRANTED` / `try-catch SecurityException` (`startForeground` remains valid for the service lifecycle even when notification display is suppressed).
  - `onStartCommand`: calls `startForeground(PROGRESS_NOTIF_ID, buildProgressNotification(10, "Saving link…", ""))`; if worker WebView already loaded, invokes `window.__drainPendingShares && window.__drainPendingShares()`, otherwise creates offscreen `WebView` with `WebViewAssetLoader` serving `https://localhost/` and loads `https://localhost/share-worker.html`.
  - `AmethystWorkerBridge`:
    - `@JavascriptInterface String consumePendingShares()`
    - `@JavascriptInterface void httpRequest(String requestId, String reqJson)` (executes `HttpURLConnection` on single/bounded `ExecutorService`, posts `{ status, data, headers, url }` or `{ error }` JSON back via `webView.post(() -> webView.evaluateJavascript("window.__onWorkerHttpResult(...)", null))`)
    - `@JavascriptInterface String getSecureKey(String key)`
    - `@JavascriptInterface void updateProgress(String jobId, int pct, String stage, String title)` (updates `PROGRESS_NOTIF_ID` with `setProgress(100, pct, false)`)
    - `@JavascriptInterface void completeJob(String jobId, String itemId, String title)` (posts completion notification `COMPLETE_NOTIF_BASE + nextId` with `PendingIntent` carrying `openItemId` to `MainActivity`, shows `"Saved to Amethyst"` `Toast` on main Looper)
    - `@JavascriptInterface void failJob(String jobId, String errorMsg)` (posts failure/offline notification `COMPLETE_NOTIF_BASE + nextId` & `"Save failed — saved offline"` / error toast)
    - `@JavascriptInterface void onQueueDrained()` (cancels watchdog, `stopForeground(STOP_FOREGROUND_REMOVE)`, `stopSelf()`).
  - 90s watchdog timer (`Handler`) ensures `stopSelf()` if worker ever stalls.

- [ ] **Step 4: Update `ShareTargetPlugin.java` and `MainActivity.java` for `openItemId` & `POST_NOTIFICATIONS`**

- `ShareTargetPlugin`: add `@Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")`, extract `"openItemId"` from intent extras (`load()` and `handleOnNewIntent()`), notify `"openItemRequested"` listener, expose `getOpenItemId`, `clearOpenItemId`, and `ensureNotificationPermission` (resolving `{ granted: true }` on API < 33 or when already granted, otherwise calling `requestPermissionForAlias("notifications", call, "notificationsPermsCallback")`).
- `MainActivity`: keep `ACTION_SEND` `image/*` + `SEND_MULTIPLE` + `amethyst://pair` handling unchanged.

- [ ] **Step 5: Sync, build debug APK, install on connected phone (`V2246`), and verify live over ADB**

Run:
```bash
cd frontend && npm run mobile:sync
cd android && JAVA_HOME=/usr/lib/jvm/java-21-openjdk ./gradlew assembleDebug -Dorg.gradle.java.home=/usr/lib/jvm/java-21-openjdk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```
Then verify on-device while Settings or another app is foregrounded:
```bash
adb shell am start -n com.android.settings/.Settings
sleep 1
adb shell am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "https://x.com/example/status/123" -n app.amethyst.companion/.ShareReceiverActivity
sleep 1
adb shell dumpsys activity activities | grep -iE "ResumedActivity"
adb shell dumpsys notification --noredact | grep -A 12 "app.amethyst.companion"
```
Expected:
- `ResumedActivity` remains `com.android.settings` (Amethyst `MainActivity` did NOT take foreground).
- Notification bar shows `app.amethyst.companion` progress notification advancing and settling to `"Saved: ..."`.
- After completion, `ShareSaveService` stops cleanly (`adb shell dumpsys activity services app.amethyst.companion` shows no stuck foreground service).

- [ ] **Step 6: Commit**

```bash
git add frontend/android/
git commit -m "feat(android): process text/reel shares in background service with toast and notification progress"
```
