package app.amethyst.companion;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.webkit.WebViewAssetLoader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * Foreground service hosting an offscreen WebView at https://localhost/share-worker.html
 * so shared links, reels, and notes save in the background without opening MainActivity.
 */
public class ShareSaveService extends Service {

    private static final String TAG = "ShareSaveService";

    static final String ACTION_PROCESS_SHARES = "app.amethyst.companion.action.PROCESS_SHARES";
    static final String CHANNEL_PROGRESS = "amethyst_share_progress";
    static final String CHANNEL_COMPLETE = "amethyst_share_complete";
    static final int PROGRESS_NOTIF_ID = 4101;
    static final int COMPLETE_NOTIF_BASE = 4200;
    private static final long WATCHDOG_TIMEOUT_MS = 90_000L;
    private static final long STOP_DELAY_MS = 600L;
    private static final int MAX_HTTP_REDIRECTS = 5;
    private static final int MAX_HTTP_BODY_BYTES = 4 * 1024 * 1024;
    private static final AtomicInteger COMPLETE_COUNTER = new AtomicInteger(COMPLETE_NOTIF_BASE);

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService httpExecutor = Executors.newFixedThreadPool(3);

    private static volatile boolean running = false;

    private WebView workerWebView;
    private volatile boolean pageLoaded = false;
    private volatile boolean destroyed = false;
    private String activeWatchdogJobId = null;
    private int lastStartId = -1;

    private final Runnable stopRunnable = () -> {
        if (destroyed) {
            return;
        }
        if (SharePendingStore.size(ShareSaveService.this) > 0) {
            resetWatchdog();
            triggerWorkerDrain();
            return;
        }
        stopServiceCleanly();
    };

    private final Runnable watchdogRunnable = () -> {
        if (destroyed) {
            return;
        }
        if (SharePendingStore.size(ShareSaveService.this) > 0) {
            Log.i(TAG, "Watchdog found pending shares; resetting watchdog and draining");
            cancelPendingStop();
            resetWatchdog();
            triggerWorkerDrain();
            return;
        }
        Log.w(TAG, "Watchdog timeout reached after 90s; stopping ShareSaveService");
        stopServiceCleanly();
    };

    public static boolean isRunning() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        destroyed = false;
        running = true;
        lastStartId = startId;
        cancelPendingStop();
        promoteToForeground(buildProgressNotification(10, "Saving link\u2026", ""));
        resetWatchdog();

        if (workerWebView == null) {
            initWorkerWebView();
        } else if (pageLoaded) {
            triggerWorkerDrain();
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        destroyed = true;
        running = false;
        mainHandler.removeCallbacksAndMessages(null);
        destroyWorkerWebView();
        httpExecutor.shutdownNow();
        super.onDestroy();
    }

    private void promoteToForeground(Notification notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                PROGRESS_NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        } else {
            startForeground(PROGRESS_NOTIF_ID, notification);
        }
    }

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }

        NotificationChannel progressChannel = new NotificationChannel(
            CHANNEL_PROGRESS,
            "Background Saving",
            NotificationManager.IMPORTANCE_LOW
        );
        progressChannel.setDescription("Progress notifications while saving shared links");
        progressChannel.setSound(null, null);
        progressChannel.enableVibration(false);
        progressChannel.setShowBadge(false);
        manager.createNotificationChannel(progressChannel);

        NotificationChannel completeChannel = new NotificationChannel(
            CHANNEL_COMPLETE,
            "Saved Shares",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        completeChannel.setDescription("Notifications when background saves finish or need attention");
        manager.createNotificationChannel(completeChannel);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void initWorkerWebView() {
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        final WebViewAssetLoader.AssetsPathHandler assetsHandler =
            new WebViewAssetLoader.AssetsPathHandler(this);
        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
            .setDomain("localhost")
            .setHttpAllowed(false)
            .addPathHandler("/", path -> {
                String normalized = (path == null || path.isEmpty() || "/".equals(path))
                    ? "index.html"
                    : (path.startsWith("/") ? path.substring(1) : path);
                if (normalized.contains("..")) {
                    return null;
                }
                WebResourceResponse response = assetsHandler.handle("public/" + normalized);
                if (response != null
                    && (normalized.endsWith(".js") || normalized.endsWith(".mjs"))
                    && (response.getMimeType() == null
                        || !response.getMimeType().toLowerCase(Locale.ROOT).contains("javascript"))) {
                    response.setMimeType("application/javascript");
                }
                return response;
            })
            .build();

        WebView webView = new WebView(getApplicationContext());
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);

        webView.addJavascriptInterface(new AmethystWorkerBridge(), "AmethystWorkerBridge");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                if (consoleMessage != null) {
                    Log.d(
                        TAG,
                        "[WorkerJS:" + consoleMessage.messageLevel() + "] " + consoleMessage.message()
                    );
                }
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) {
                    return null;
                }
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoaded = true;
                triggerWorkerDrain();
            }

            @Override
            public void onReceivedError(
                WebView view,
                WebResourceRequest request,
                WebResourceError error
            ) {
                if (request != null && request.isForMainFrame()) {
                    Log.e(
                        TAG,
                        "Failed loading share-worker.html: "
                            + (error != null ? error.getDescription() : "unknown error")
                    );
                    stopServiceCleanly();
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.e(TAG, "Worker WebView render process gone; stopping service");
                workerWebView = null;
                pageLoaded = false;
                stopServiceCleanly();
                return true;
            }
        });

        workerWebView = webView;
        pageLoaded = false;
        webView.loadUrl("https://localhost/share-worker.html");
    }

    private void triggerWorkerDrain() {
        mainHandler.post(() -> {
            cancelPendingStop();
            if (!destroyed && workerWebView != null) {
                workerWebView.evaluateJavascript(
                    "window.__drainPendingShares && window.__drainPendingShares()",
                    null
                );
            }
        });
    }

    private void cancelPendingStop() {
        mainHandler.removeCallbacks(stopRunnable);
    }

    private void destroyWorkerWebView() {
        WebView view = workerWebView;
        workerWebView = null;
        pageLoaded = false;
        if (view != null) {
            try {
                view.removeJavascriptInterface("AmethystWorkerBridge");
                view.stopLoading();
                view.loadUrl("about:blank");
                view.clearHistory();
                view.removeAllViews();
                view.destroy();
            } catch (Exception e) {
                Log.w(TAG, "Error destroying worker WebView", e);
            }
        }
    }

    private void resetWatchdog() {
        mainHandler.removeCallbacks(watchdogRunnable);
        mainHandler.postDelayed(watchdogRunnable, WATCHDOG_TIMEOUT_MS);
    }

    private void stopServiceCleanly() {
        if (destroyed) {
            running = false;
            return;
        }
        running = false;
        cancelPendingStop();
        mainHandler.removeCallbacks(watchdogRunnable);
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        if (lastStartId >= 0) {
            stopSelf(lastStartId);
        } else {
            stopSelf();
        }
    }

    private boolean canPostNotifications() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void safeNotify(int id, Notification notification) {
        if (!canPostNotifications() || notification == null) {
            return;
        }
        try {
            NotificationManagerCompat.from(this).notify(id, notification);
        } catch (SecurityException se) {
            Log.w(TAG, "POST_NOTIFICATIONS denied; skipping notify(" + id + ")", se);
        }
    }

    private Notification buildProgressNotification(int pct, String stage, String title) {
        int clampedPct = clampPercent(pct);
        String contentTitle = buildProgressTitle(title);
        String contentText = (stage != null && !stage.trim().isEmpty())
            ? stage.trim()
            : "Saving link\u2026";

        return new NotificationCompat.Builder(this, CHANNEL_PROGRESS)
            .setSmallIcon(R.drawable.amethyst_mark)
            .setContentTitle(contentTitle)
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setProgress(100, clampedPct, false)
            .build();
    }

    private Notification buildCompletionNotification(
        String contentTitle,
        String contentText,
        String openItemId,
        int requestCode
    ) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setAction("app.amethyst.companion.OPEN_LIBRARY_ITEM");
        openIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        if (openItemId != null && !openItemId.trim().isEmpty()) {
            openIntent.putExtra(ShareTargetPlugin.EXTRA_OPEN_ITEM_ID, openItemId.trim());
        }

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent contentIntent = PendingIntent.getActivity(this, requestCode, openIntent, piFlags);

        return new NotificationCompat.Builder(this, CHANNEL_COMPLETE)
            .setSmallIcon(R.drawable.amethyst_mark)
            .setContentTitle(contentTitle)
            .setContentText(contentText)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(contentIntent)
            .build();
    }

    private void executeHttpRequest(String requestId, String reqJson) {
        if (requestId == null || requestId.isEmpty()) {
            return;
        }
        String payloadJson;
        try {
            JSONObject req = new JSONObject(reqJson != null ? reqJson : "{}");
            String method = req.optString("method", "GET").trim().toUpperCase(Locale.ROOT);
            if (method.isEmpty()) {
                method = "GET";
            }
            String urlStr = req.optString("url", "").trim();
            if (!isAllowedHttpUrl(urlStr)) {
                throw new IllegalArgumentException("Unsupported URL scheme");
            }
            int rawTimeout = req.optInt("timeout", 25_000);
            int timeoutMs = Math.max(1_000, Math.min(rawTimeout, 60_000));
            JSONObject headersObj = req.optJSONObject("headers");
            Object dataObj = req.has("data") && !req.isNull("data") ? req.opt("data") : null;

            payloadJson = performHttpCall(method, urlStr, headersObj, dataObj, timeoutMs);
        } catch (Exception e) {
            payloadJson = buildHttpErrorPayload(e.getMessage());
        }

        final String jsCall = "window.__onWorkerHttpResult && window.__onWorkerHttpResult("
            + quoteJsString(requestId)
            + ", "
            + quoteJsString(payloadJson)
            + ")";

        mainHandler.post(() -> {
            if (!destroyed && workerWebView != null) {
                workerWebView.evaluateJavascript(jsCall, null);
            }
        });
    }

    private String performHttpCall(
        String method,
        String initialUrl,
        JSONObject headersObj,
        Object dataObj,
        int timeoutMs
    ) throws Exception {
        String currentUrl = initialUrl;

        for (int redirect = 0; redirect <= MAX_HTTP_REDIRECTS; redirect++) {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(currentUrl);
                boolean sameOrigin = isSameOrigin(initialUrl, currentUrl);

                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod(method);
                conn.setConnectTimeout(timeoutMs);
                conn.setReadTimeout(timeoutMs);

                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String val = headersObj.optString(key, "");
                        if (key != null && !key.isEmpty()) {
                            if (shouldStripHeaderOnRedirect(sameOrigin, key)) {
                                continue;
                            }
                            conn.setRequestProperty(key, val);
                        }
                    }
                }

                if (dataObj != null && !"GET".equals(method) && !"HEAD".equals(method)) {
                    byte[] bodyBytes = (dataObj instanceof String
                        ? (String) dataObj
                        : dataObj.toString()).getBytes(StandardCharsets.UTF_8);
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(bodyBytes.length);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(bodyBytes);
                        os.flush();
                    }
                }

                int status = conn.getResponseCode();
                if (shouldFollowRedirect(method, status)) {
                    String location = conn.getHeaderField("Location");
                    if (location != null && !location.trim().isEmpty()) {
                        URL next = new URL(url, location.trim());
                        if (isAllowedHttpUrl(next.toString())) {
                            currentUrl = next.toString();
                            continue;
                        }
                    }
                }

                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String rawBody = readUtf8Stream(stream, MAX_HTTP_BODY_BYTES);

                JSONObject responseHeaders = new JSONObject();
                String contentType = conn.getContentType() != null ? conn.getContentType() : "";
                Map<String, List<String>> headerFields = conn.getHeaderFields();
                if (headerFields != null) {
                    for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                        String headerKey = entry.getKey();
                        List<String> values = entry.getValue();
                        if (headerKey == null || values == null || values.isEmpty()) {
                            continue;
                        }
                        String lowerKey = headerKey.toLowerCase(Locale.ROOT);
                        String joined = String.join(", ", values);
                        responseHeaders.put(lowerKey, joined);
                        if ("content-type".equals(lowerKey) && contentType.isEmpty()) {
                            contentType = joined;
                        }
                    }
                }

                JSONObject result = new JSONObject();
                result.put("status", status);
                result.put("headers", responseHeaders);
                result.put("url", conn.getURL() != null ? conn.getURL().toString() : currentUrl);
                if (isJsonContentType(contentType) && !rawBody.trim().isEmpty()) {
                    try {
                        Object parsed = new JSONTokener(rawBody).nextValue();
                        result.put("data", parsed);
                    } catch (Exception ignored) {
                        result.put("data", rawBody);
                    }
                } else {
                    result.put("data", rawBody);
                }
                return result.toString();
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }
        throw new IOException("Too many redirects");
    }

    private static String buildHttpErrorPayload(String message) {
        try {
            JSONObject err = new JSONObject();
            err.put("error", message != null && !message.trim().isEmpty() ? message : "HTTP request failed");
            return err.toString();
        } catch (Exception ignored) {
            return "{\"error\":\"HTTP request failed\"}";
        }
    }

    private static boolean isRedirectStatus(int status) {
        return status == HttpURLConnection.HTTP_MOVED_PERM
            || status == HttpURLConnection.HTTP_MOVED_TEMP
            || status == HttpURLConnection.HTTP_SEE_OTHER
            || status == 307
            || status == 308;
    }

    static boolean isAllowedHttpUrl(String urlStr) {
        if (urlStr == null) {
            return false;
        }
        String lower = urlStr.trim().toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://");
    }

    static boolean shouldFollowRedirect(String method, int status) {
        return ("GET".equals(method) || "HEAD".equals(method)) && isRedirectStatus(status);
    }

    static boolean isSameOrigin(String initialUrl, String currentUrl) {
        if (initialUrl == null || currentUrl == null) {
            return false;
        }
        try {
            URL a = new URL(initialUrl);
            URL b = new URL(currentUrl);
            int portA = a.getPort() != -1 ? a.getPort() : a.getDefaultPort();
            int portB = b.getPort() != -1 ? b.getPort() : b.getDefaultPort();
            return a.getProtocol().equalsIgnoreCase(b.getProtocol())
                && a.getHost().equalsIgnoreCase(b.getHost())
                && portA == portB;
        } catch (Exception ignored) {
            return false;
        }
    }

    static boolean shouldStripHeaderOnRedirect(boolean sameOrigin, String headerName) {
        if (sameOrigin || headerName == null) {
            return false;
        }
        String lower = headerName.toLowerCase(Locale.ROOT);
        return "authorization".equals(lower) || "cookie".equals(lower);
    }

    private static String readUtf8Stream(InputStream stream, int maxBytes) throws IOException {
        if (stream == null) {
            return "";
        }
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int read;
            while ((read = in.read(buf)) != -1) {
                int allowed = Math.min(read, maxBytes - total);
                if (allowed > 0) {
                    out.write(buf, 0, allowed);
                    total += allowed;
                }
                if (total >= maxBytes) {
                    break;
                }
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    static int clampPercent(int pct) {
        return Math.max(0, Math.min(100, pct));
    }

    static String buildProgressTitle(String title) {
        if (title != null && !title.trim().isEmpty()) {
            return "Saving: " + title.trim();
        }
        return "Saving to Amethyst\u2026";
    }

    static String buildCompletionTitle(String title) {
        if (title != null && !title.trim().isEmpty()) {
            return "Saved: " + title.trim();
        }
        return "Saved to Amethyst";
    }

    static boolean isOfflineError(String errorMsg) {
        if (errorMsg == null) {
            return false;
        }
        String lower = errorMsg.toLowerCase(Locale.ROOT);
        return lower.contains("offline")
            || lower.contains("network")
            || lower.contains("timeout")
            || lower.contains("timed out")
            || lower.contains("unreachable")
            || lower.contains("unable to resolve host")
            || lower.contains("failed to connect")
            || lower.contains("econnrefused");
    }

    static boolean isAuthError(String errorMsg) {
        if (errorMsg == null) {
            return false;
        }
        String lower = errorMsg.toLowerCase(Locale.ROOT);
        return lower.contains("auth")
            || lower.contains("401")
            || lower.contains("re-scan")
            || lower.contains("rescan");
    }

    static String buildFailToastMessage(String errorMsg) {
        if (isAuthError(errorMsg)) {
            return "Save failed \u2014 re-scan QR on PC";
        }
        return "Save failed \u2014 saved offline";
    }

    static boolean isJsonContentType(String contentType) {
        if (contentType == null) {
            return false;
        }
        String lower = contentType.toLowerCase(Locale.ROOT);
        return lower.contains("application/json") || lower.contains("+json");
    }

    static String quoteJsString(String s) {
        if (s == null) {
            return "null";
        }
        StringBuilder sb = new StringBuilder(s.length() + 16);
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"':
                    sb.append("\\\"");
                    break;
                case '\\':
                    sb.append("\\\\");
                    break;
                case '\b':
                    sb.append("\\b");
                    break;
                case '\f':
                    sb.append("\\f");
                    break;
                case '\n':
                    sb.append("\\n");
                    break;
                case '\r':
                    sb.append("\\r");
                    break;
                case '\t':
                    sb.append("\\t");
                    break;
                case '<':
                    sb.append("\\u003c");
                    break;
                case '\u2028':
                    sb.append("\\u2028");
                    break;
                case '\u2029':
                    sb.append("\\u2029");
                    break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                    break;
            }
        }
        sb.append('"');
        return sb.toString();
    }

    /**
     * Bridge exposed to https://localhost/share-worker.html inside the offscreen WebView.
     */
    public final class AmethystWorkerBridge {

        @JavascriptInterface
        public String consumePendingShares() {
            return SharePendingStore.drainAll(ShareSaveService.this);
        }

        @JavascriptInterface
        public void httpRequest(String requestId, String reqJson) {
            if (destroyed || httpExecutor.isShutdown()) {
                return;
            }
            httpExecutor.execute(() -> executeHttpRequest(requestId, reqJson));
        }

        @JavascriptInterface
        public String getSecureKey(String key) {
            return AmethystSecureStore.getSecureKey(ShareSaveService.this, key);
        }

        @JavascriptInterface
        public void updateProgress(String jobId, int pct, String stage, String title) {
            mainHandler.post(() -> {
                if (destroyed) {
                    return;
                }
                if (jobId != null && !jobId.equals(activeWatchdogJobId)) {
                    activeWatchdogJobId = jobId;
                    resetWatchdog();
                }
                safeNotify(PROGRESS_NOTIF_ID, buildProgressNotification(pct, stage, title));
            });
        }

        @JavascriptInterface
        public void completeJob(String jobId, String itemId, String title) {
            mainHandler.post(() -> {
                if (destroyed) {
                    return;
                }
                SharePendingStore.markCompleted(ShareSaveService.this);
                int notifId = COMPLETE_COUNTER.getAndIncrement();
                Notification notification = buildCompletionNotification(
                    buildCompletionTitle(title),
                    "Tap to view in Amethyst Library",
                    itemId,
                    notifId
                );
                safeNotify(notifId, notification);
                Toast.makeText(getApplicationContext(), "Saved to Amethyst", Toast.LENGTH_SHORT).show();
            });
        }

        @JavascriptInterface
        public void failJob(String jobId, String errorMsg) {
            mainHandler.post(() -> {
                if (destroyed) {
                    return;
                }
                boolean offline = isOfflineError(errorMsg);
                String notifTitle = offline ? "Saved offline" : "Save needs attention";
                String notifBody = offline
                    ? "Will finish syncing in Amethyst"
                    : ((errorMsg != null && !errorMsg.trim().isEmpty())
                        ? errorMsg.trim()
                        : "Saved locally — open Amethyst to retry");
                int notifId = COMPLETE_COUNTER.getAndIncrement();
                Notification notification = buildCompletionNotification(
                    notifTitle,
                    notifBody,
                    null,
                    notifId
                );
                safeNotify(notifId, notification);
                Toast.makeText(
                    getApplicationContext(),
                    buildFailToastMessage(errorMsg),
                    Toast.LENGTH_SHORT
                ).show();
            });
        }

        @JavascriptInterface
        public void onQueueDrained() {
            mainHandler.post(() -> {
                if (destroyed) {
                    return;
                }
                cancelPendingStop();
                if (SharePendingStore.size(ShareSaveService.this) > 0) {
                    resetWatchdog();
                    triggerWorkerDrain();
                    return;
                }
                mainHandler.postDelayed(stopRunnable, STOP_DELAY_MS);
            });
        }
    }
}
