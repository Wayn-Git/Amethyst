package app.amethyst.companion;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.ContentObserver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.media.projection.MediaProjectionManager;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.os.SystemClock;
import android.provider.CallLog;
import android.provider.ContactsContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.provider.Telephony;
import android.telephony.SmsManager;
import android.util.Base64;
import android.util.Log;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Native phone operations for the Amethyst companion.
 *
 * The desktop never talks to the phone directly: it queues an operation on the
 * backend, the phone claims it, this plugin runs it, and the result goes back on
 * the same row. That keeps one transport (the existing LAN pairing and device
 * token) and means a missed operation expires instead of firing an hour later.
 */
@CapacitorPlugin(name = "NativePhone")
public class NativePhonePlugin extends Plugin {

    private static final String TAG = "AmethystNativePhone";
    private static final String PERM_CHANNEL_ID = "amethyst_permissions";
    private static final int MAX_TEXT = 4000;
    private static final int MAX_FILE_BYTES = 64 * 1024 * 1024;
    private static final long POLL_INTERVAL_MS = 1000;
    private static final long ERROR_BACKOFF_MS = 1500;
    private static final long EVENT_INTERVAL_MS = 15000;
    private static final int AUDIO_SAMPLE_RATE = 24000;
    private static final Object EVENT_LOCK = new Object();
    private static final List<JSONObject> QUEUED_EVENTS = new ArrayList<>();
    private static volatile boolean eventsDirty = false;
    private static volatile boolean snapshotDirty = false;
    private static volatile boolean playPhoneSoundOnPc = true;
    private static volatile WeakReference<NativePhonePlugin> activeInstance = new WeakReference<>(null);
    private static volatile String pendingNotificationRoute = "";
    private static final ExecutorService STATIC_MEDIA_EXEC = Executors.newCachedThreadPool();

    private String hostUrl = "";
    private String token = "";
    private volatile boolean running = false;
    private volatile int sessionGen = 0;
    private Thread poller;
    private Thread eventPusher;
    private Thread phoneWsThread;
    private volatile AmethystPhoneSocket phoneWs;
    private volatile boolean phoneWsConnected = false;
    private volatile long lastPhonePongMs = 0L;
    private final List<String> candidateHosts = new ArrayList<>();
    private int hostIndex = 0;
    private final ExecutorService wsExec = Executors.newCachedThreadPool();
    private final Object wsWakeLock = new Object();
    private volatile boolean forceImmediateReconnect = false;
    private ConnectivityManager.NetworkCallback networkCallback;
    private volatile String lastTransportSig = "";
    private Ringtone ringtone;
    private volatile boolean executing = false;
    private volatile String lastPcClipboardText = "";
    private volatile String lastObservedClipboardText = "";
    private volatile String lastPermissionSnapshot = "";
    private volatile String lastJsPermissionSnapshot = "";
    private volatile String lastControlsSnapshot = "";
    private volatile boolean flashEnabled = false;
    private final Map<String, Long> lastPermNotifyMs = new HashMap<>();
    private ClipboardManager.OnPrimaryClipChangedListener clipListener;
    private BroadcastReceiver stateReceiver;
    private ContentObserver brightnessObserver;
    private CameraManager.TorchCallback torchCallback;

    // Native low-latency audio streaming over /api/remote/ws
    private volatile AmethystPhoneSocket audioWs;
    private volatile boolean speakerStreamActive = false;
    private volatile boolean micStreamActive = false;
    private AudioTrack speakerTrack;
    private AudioRecord micRecord;
    private Thread micCaptureThread;

    public static boolean isPlayPhoneSoundOnPc() {
        return playPhoneSoundOnPc;
    }

    @PluginMethod
    public void setPlayPhoneSoundOnPc(PluginCall call) {
        playPhoneSoundOnPc = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        try {
            getContext().getSharedPreferences(SendToDeviceActivity.PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean("playPhoneSoundOnPc", playPhoneSoundOnPc)
                .apply();
        } catch (Exception ignored) {}
        JSObject res = new JSObject();
        res.put("enabled", playPhoneSoundOnPc);
        call.resolve(res);
    }

    public static void notifyEventsAvailable() {
        synchronized (EVENT_LOCK) {
            eventsDirty = true;
            EVENT_LOCK.notifyAll();
        }
    }

    public static void notifyPermissionsUpdated() {
        NativePhonePlugin inst = activeInstance.get();
        if (inst != null) {
            inst.emitPermissionsChangedIfAny(true);
        }
        notifyEventsAvailable();
    }

    public static void notifySnapshotNeeded() {
        snapshotDirty = true;
        NativePhonePlugin inst = activeInstance.get();
        if (inst != null) {
            inst.emitPermissionsChangedIfAny(true);
        }
        notifyEventsAvailable();
    }

    private void emitPermissionsChangedIfAny(boolean forceEmit) {
        wsExec.execute(() -> {
            try {
                JSObject perms = permissionsSummary();
                String encoded = perms.toString();
                boolean changed = forceEmit || !encoded.equals(lastJsPermissionSnapshot);
                if (!changed) return;
                lastJsPermissionSnapshot = encoded;
                notifyListeners("permissionsChanged", perms);
                enqueueLocalEvent("permissions", new JSONObject(encoded));
            } catch (Exception ignored) {
            }
        });
    }

    private void triggerImmediateReconnect(String reason) {
        if (!running) return;
        Log.d(TAG, "triggerImmediateReconnect: " + reason);
        forceImmediateReconnect = true;
        closePhoneSocket();
        synchronized (wsWakeLock) {
            wsWakeLock.notifyAll();
        }
        notifyEventsAvailable();
    }

    private void registerNetworkCallback() {
        if (networkCallback != null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    if (running) {
                        triggerImmediateReconnect("network_available");
                    }
                }

                @Override
                public void onLost(Network network) {
                    lastTransportSig = "";
                    if (running) {
                        triggerImmediateReconnect("network_lost");
                    }
                }

                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                    if (caps == null) return;
                    String sig = network.toString()
                        + ":w=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        + ":c=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                        + ":e=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                        + ":v=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
                    if (sig.equals(lastTransportSig)) return;
                    lastTransportSig = sig;
                    if (running) {
                        triggerImmediateReconnect("network_capabilities");
                    }
                }
            };
            cm.registerNetworkCallback(new NetworkRequest.Builder().build(), networkCallback);
        } catch (Exception err) {
            Log.w(TAG, "Could not register NetworkCallback: " + err.getMessage());
        }
    }

    private void unregisterNetworkCallback() {
        if (networkCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(networkCallback);
            }
        } catch (Exception ignored) {
        }
        networkCallback = null;
        lastTransportSig = "";
    }

    private static void enqueueLocalEvent(String kind, JSONObject payload) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("kind", kind);
            ev.put("payload", payload != null ? payload : new JSONObject());
            synchronized (EVENT_LOCK) {
                QUEUED_EVENTS.add(ev);
                if (QUEUED_EVENTS.size() > 64) {
                    QUEUED_EVENTS.remove(0);
                }
                eventsDirty = true;
                EVENT_LOCK.notifyAll();
            }
        } catch (Exception ignored) {
            // Best-effort event enqueue.
        }
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String nextHost = trimSlash(call.getString("hostUrl", ""));
        String tunnelHost = trimSlash(call.getString("tunnelUrl", ""));
        if (tunnelHost.isEmpty()) {
            tunnelHost = trimSlash(AmethystLinkPlugin.getActiveTunnelUrl());
        }
        token = call.getString("token", "");
        if (nextHost.isEmpty() && !tunnelHost.isEmpty()) {
            nextHost = tunnelHost;
        }
        if (nextHost.isEmpty() || token.isEmpty()) {
            call.reject("hostUrl and token are required", "BAD_PARAMETERS");
            return;
        }
        synchronized (candidateHosts) {
            candidateHosts.clear();
            candidateHosts.add(nextHost);
            JSArray hostsArr = call.getArray("hosts");
            if (hostsArr != null) {
                for (int i = 0; i < hostsArr.length(); i++) {
                    String h = trimSlash(hostsArr.optString(i, ""));
                    if (!h.isEmpty() && !candidateHosts.contains(h)) {
                        candidateHosts.add(h);
                    }
                }
            }
            if (!tunnelHost.isEmpty() && !candidateHosts.contains(tunnelHost)) {
                candidateHosts.add(tunnelHost);
            }
            hostIndex = 0;
        }
        boolean hostChanged = !nextHost.equals(hostUrl);
        hostUrl = nextHost;
        try {
            getContext().getSharedPreferences(SendToDeviceActivity.PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString("hostUrl", hostUrl)
                .putString("token", token)
                .apply();
        } catch (Exception ignored) {}
        if (hostChanged && running) {
            closePhoneSocket();
        }
        JSObject result = new JSObject();
        result.put("polling", running);
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (running) {
            notifyEventsAvailable();
            call.resolve();
            return;
        }
        if (hostUrl.isEmpty() || token.isEmpty()) {
            call.reject("Call configure before start", "NOT_CONFIGURED");
            return;
        }
        ensurePermissionNotificationChannel();
        try {
            playPhoneSoundOnPc = getContext()
                .getSharedPreferences(SendToDeviceActivity.PREFS, Context.MODE_PRIVATE)
                .getBoolean("playPhoneSoundOnPc", true);
        } catch (Exception ignored) {}
        registerClipboardMonitor();
        registerStateBroadcastReceiver();
        registerNetworkCallback();
        PhoneBridgeService.start(getContext());
        final int gen = ++sessionGen;
        running = true;
        forceImmediateReconnect = false;
        phoneWsThread = new Thread(() -> phoneWsLoop(gen), "amethyst-phone-ws");
        phoneWsThread.setDaemon(true);
        phoneWsThread.start();
        poller = new Thread(() -> pollLoop(gen), "amethyst-phone-poll");
        poller.setDaemon(true);
        poller.start();
        eventPusher = new Thread(() -> eventLoop(gen), "amethyst-phone-events");
        eventPusher.setDaemon(true);
        eventPusher.start();
        emitPermissionsChangedIfAny(false);
        notifyEventsAvailable();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        running = false;
        sessionGen++;
        boolean clearConfig = call != null && call.getBoolean("clearConfig", false);
        AmethystPhoneSocket activeWs = phoneWs;
        if (activeWs != null && activeWs.isOpen()) {
            try {
                activeWs.sendText("{\"type\":\"client_disconnect\"}");
            } catch (Exception ignored) {}
        }
        if (clearConfig) {
            hostUrl = "";
            token = "";
            synchronized (candidateHosts) {
                candidateHosts.clear();
                hostIndex = 0;
            }
            try {
                getContext().getSharedPreferences(SendToDeviceActivity.PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .clear()
                    .apply();
            } catch (Exception ignored) {}
        }
        unregisterClipboardMonitor();
        unregisterStateBroadcastReceiver();
        unregisterNetworkCallback();
        PhoneBridgeService.stop(getContext());
        closePhoneSocket();
        stopNativeAudioInternal();
        synchronized (wsWakeLock) {
            wsWakeLock.notifyAll();
        }
        if (phoneWsThread != null) {
            phoneWsThread.interrupt();
            phoneWsThread = null;
        }
        if (poller != null) {
            poller.interrupt();
            poller = null;
        }
        if (eventPusher != null) {
            eventPusher.interrupt();
            eventPusher = null;
        }
        synchronized (EVENT_LOCK) {
            EVENT_LOCK.notifyAll();
        }
        stopRinging();
        call.resolve();
    }

    @PluginMethod
    public void getCapabilities(PluginCall call) {
        JSObject perms = permissionsSummary();
        JSObject result = new JSObject();
        result.put("native", true);
        result.put("notifications", perms.optBoolean("notificationAccess", false));
        result.put("notificationListenerConnected", perms.optBoolean("notificationListenerConnected", false));
        result.put("dnd", perms.optBoolean("dndAccess", false));
        result.put("writeSettings", perms.optBoolean("writeSettings", false));
        result.put("permissions", perms);
        result.put("flashlight", hasFlash());
        result.put("hostUrl", hostUrl);
        result.put("polling", running);
        result.put("android", Build.VERSION.RELEASE);
        result.put("model", Build.MODEL);
        result.put("manufacturer", Build.MANUFACTURER);
        result.put("deviceName", PairingPlugin.resolveDeviceName(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void requestFeaturePermissions(PluginCall call) {
        String which = call.getString("which", "all");
        String reason = call.getString("reason", "");
        JSObject result = requestPermissionOrNotify(which, reason);
        call.resolve(result);
    }

    @PluginMethod
    public void openPermission(PluginCall call) {
        String which = call.getString("which", "");
        Intent intent;
        switch (which) {
            case "notifications":
            case "notification_access":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
                } else {
                    intent = new Intent(Settings.ACTION_SETTINGS);
                }
                break;
            case "dnd":
                intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
                break;
            case "write":
                intent = new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                break;
            case "camera":
            case "microphone":
            case "post_notifications":
            case "media":
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                break;
            case "wifi":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    intent = new Intent(Settings.Panel.ACTION_WIFI);
                } else {
                    intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
                }
                break;
            case "bluetooth":
                intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                break;
            case "battery":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                } else {
                    intent = new Intent(Settings.ACTION_SETTINGS);
                }
                break;
            case "usage_access":
                intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
                break;
            case "accessibility":
                intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                break;
            case "wireless":
                intent = new Intent(
                    isDeveloperOptionsEnabled()
                        ? Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS
                        : Settings.ACTION_DEVICE_INFO_SETTINGS
                );
                break;
            case "files":
            case "all_files":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                } else {
                    intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                }
                break;
            default:
                call.reject("Unknown permission request", "BAD_PARAMETERS");
                return;
        }
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open settings: " + error.getMessage(), "UNAVAILABLE");
        }
    }

    @PluginMethod
    public void execute(PluginCall call) {
        String op = call.getString("op", "");
        JSObject payload = call.getObject("payload", new JSObject());
        try {
            JSObject result = perform(op, payload);
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), "EXECUTE_FAILED");
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            call.resolve(perform("status.get", new JSObject()));
        } catch (Exception error) {
            call.reject(error.getMessage(), "EXECUTE_FAILED");
        }
    }

    // ------------------------------------------------------------------
    // Relay loop

    private void phoneWsLoop(int gen) {
        long backoff = 500;
        while (running && sessionGen == gen) {
            if (hostUrl.isEmpty() || token.isEmpty()) {
                try { Thread.sleep(1000); } catch (InterruptedException e) { return; }
                continue;
            }
            try {
                String wsUrl = buildWsEndpoint("/api/phone/ws");
                Map<String, String> hdrs = new HashMap<>();
                hdrs.put("Authorization", "Bearer " + token);
                hdrs.put("X-Amethyst-Device-Token", token);
                hdrs.put("X-Amethyst-Client", "app.amethyst.companion");
                hdrs.put("X-Amethyst-Protocol", "amethyst-link/2");

                final Object closeWait = new Object();
                final boolean[] socketClosed = new boolean[]{false};
                final AmethystPhoneSocket[] sockHolder = new AmethystPhoneSocket[1];
                AmethystPhoneSocket sock = new AmethystPhoneSocket(wsUrl, hdrs, new AmethystPhoneSocket.Listener() {
                    @Override
                    public void onOpen() {
                        if (!running || sessionGen != gen) {
                            AmethystPhoneSocket stale = sockHolder[0];
                            if (stale != null) stale.close();
                            return;
                        }
                        phoneWsConnected = true;
                        lastPhonePongMs = System.currentTimeMillis();
                        PhoneBridgeService.updateConnection(getContext(), true, null, describeActiveTransport());
                        wsExec.execute(() -> {
                            try {
                                JSONObject devPayload = new JSONObject();
                                devPayload.put("name", PairingPlugin.resolveDeviceName(getContext()));
                                devPayload.put("model", Build.MODEL != null ? Build.MODEL : "");
                                devPayload.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
                                JSONObject ev = new JSONObject();
                                ev.put("kind", "device");
                                ev.put("payload", devPayload);
                                JSONArray arr = new JSONArray();
                                arr.put(ev);
                                JSONObject activeMsg = new JSONObject();
                                activeMsg.put("type", "events");
                                activeMsg.put("events", arr);
                                AmethystPhoneSocket active = sockHolder[0];
                                if (active != null && active.isOpen()) {
                                    active.sendText(activeMsg.toString());
                                    active.sendText("{\"type\":\"media_subscribe\"}");
                                }
                            } catch (Exception ignored) {}
                        });
                        notifyEventsAvailable();
                    }

                    @Override
                    public void onText(String text) {
                        if (!running || sessionGen != gen) return;
                        wsExec.execute(() -> handleWsMessage(text));
                    }

                    @Override
                    public void onBinary(byte[] data) {}

                    @Override
                    public void onClose(int code, String reason) {
                        if (sessionGen == gen) {
                            phoneWsConnected = false;
                            PhoneBridgeService.updateConnection(getContext(), false, null, "Reconnecting");
                        }
                        synchronized (closeWait) {
                            socketClosed[0] = true;
                            closeWait.notifyAll();
                        }
                    }

                    @Override
                    public void onError(Exception error) {
                        Log.w(TAG, "phone ws error: " + error.getMessage());
                    }
                });
                sockHolder[0] = sock;
                phoneWs = sock;
                sock.connect();
                backoff = 500;
                synchronized (closeWait) {
                    while (running && sessionGen == gen && !socketClosed[0] && sock.isOpen()) {
                        closeWait.wait(12000);
                        if (!running || sessionGen != gen || socketClosed[0] || !sock.isOpen()) break;
                        long sentAt = System.currentTimeMillis();
                        if (!sock.sendText("{\"type\":\"ping\",\"time\":" + sentAt + "}")) {
                            break;
                        }
                        closeWait.wait(8000);
                        if (running && sessionGen == gen && !socketClosed[0] && lastPhonePongMs < sentAt) {
                            Log.w(TAG, "phone ws pong timeout; closing stale socket");
                            break;
                        }
                    }
                }
            } catch (InterruptedException interrupted) {
                return;
            } catch (Exception err) {
                if (sessionGen == gen) {
                    phoneWsConnected = false;
                    Log.w(TAG, "phone ws connect failed: " + err.getMessage());
                    rotateCandidateHostOnFailure();
                }
            }
            if (sessionGen == gen) {
                closePhoneSocket();
            }
            if (!running || sessionGen != gen) return;
            try {
                if (forceImmediateReconnect) {
                    forceImmediateReconnect = false;
                    backoff = 500;
                    synchronized (candidateHosts) {
                        hostIndex = 0;
                        if (!candidateHosts.isEmpty()) {
                            hostUrl = candidateHosts.get(0);
                        }
                    }
                }
                // Only apply exponential backoff after trying a full cycle of candidates.
                long delay = 100;
                synchronized (candidateHosts) {
                    if (candidateHosts.size() <= 1 || hostIndex == 0) {
                        delay = backoff;
                        backoff = Math.min(8000, backoff * 2);
                    }
                }
                synchronized (wsWakeLock) {
                    if (!forceImmediateReconnect && running && sessionGen == gen) {
                        wsWakeLock.wait(delay);
                    }
                }
            } catch (InterruptedException interrupted) {
                return;
            }
        }
    }

    private void closePhoneSocket() {
        phoneWsConnected = false;
        AmethystPhoneSocket sock = phoneWs;
        phoneWs = null;
        if (sock != null) {
            sock.close();
        }
    }

    private void handleWsMessage(String text) {
        try {
            JSONObject msg = new JSONObject(text);
            String type = msg.optString("type");
            if ("pong".equals(type)) {
                lastPhonePongMs = System.currentTimeMillis();
                return;
            }
            if ("pc_media".equals(type)) {
                PhoneBridgeService.updatePcMedia(
                    getContext(),
                    msg.optJSONObject("media"),
                    msg.optString("pc_name", ""),
                    msg.optBoolean("enabled", true)
                );
                return;
            }
            if ("permissions_updated".equals(type)) {
                emitPermissionsChangedIfAny(true);
                JSObject ev = new JSObject();
                ev.put("permissions", jsObject(msg.optJSONObject("permissions")));
                notifyListeners("permissionsUpdated", ev);
                return;
            }
            if ("host_disconnect".equals(type)) {
                String reason = msg.optString("reason", "host_disconnect");
                running = false;
                sessionGen++;
                if ("revoked".equals(reason)) {
                    hostUrl = "";
                    token = "";
                    synchronized (candidateHosts) {
                        candidateHosts.clear();
                        hostIndex = 0;
                    }
                }
                closePhoneSocket();
                stopNativeAudioInternal();
                if (poller != null) {
                    poller.interrupt();
                    poller = null;
                }
                if (eventPusher != null) {
                    eventPusher.interrupt();
                    eventPusher = null;
                }
                JSObject ev = new JSObject();
                ev.put("reason", reason);
                notifyListeners("hostDisconnect", ev);
                return;
            }
            if ("screen_start".equals(type)) {
                handleScreenStartFromWs(msg);
                return;
            }
            if ("screen_stop".equals(type)) {
                ScreenCaptureService.stopActive(getContext(), msg.optString("reason", "viewer_stopped"));
                return;
            }
            if ("screen_keyframe".equals(type)) {
                NativeScreenController ctrl = ScreenCaptureService.getActiveController();
                if (ctrl != null) ctrl.requestKeyframe();
                return;
            }
            if ("screen_ack".equals(type)) {
                NativeScreenController ctrl = ScreenCaptureService.getActiveController();
                if (ctrl != null) ctrl.onAck(msg.optLong("bytes", 0L));
                return;
            }
            if (!"command".equals(type)) return;
            JSONObject command = msg.optJSONObject("command");
            if (command == null) return;
            String id = command.optString("id");
            String op = command.optString("op");
            JSONObject payload = command.optJSONObject("payload");
            JSONObject reply = new JSONObject();
            reply.put("type", "command_result");
            reply.put("id", id);
            try {
                JSObject result = perform(op, jsObject(payload));
                reply.put("result", new JSONObject(result.toString()));
            } catch (Exception error) {
                reply.put("error", trim(error.getMessage(), 2000));
            }
            AmethystPhoneSocket sock = phoneWs;
            if (sock != null && sock.isOpen()) {
                sock.sendText(reply.toString());
            } else {
                JSONObject restReply = new JSONObject();
                if (reply.has("result")) restReply.put("result", reply.get("result"));
                if (reply.has("error")) restReply.put("error", reply.get("error"));
                request("POST", "/api/phone/commands/" + id + "/result", restReply.toString());
            }
        } catch (Exception err) {
            Log.w(TAG, "handleWsMessage failed: " + err.getMessage());
        }
    }

    private String buildWsEndpoint(String path) throws Exception {
        String wsBase = hostUrl.replaceFirst("(?i)^http://", "ws://").replaceFirst("(?i)^https://", "wss://");
        return wsBase + path + "?client=app.amethyst.companion&token=" + URLEncoder.encode(token, "UTF-8");
    }

    private void pollLoop(int gen) {
        while (running && sessionGen == gen) {
            if (phoneWsConnected) {
                try {
                    Thread.sleep(2000);
                } catch (InterruptedException interrupted) {
                    return;
                }
                continue;
            }
            boolean hadCommand = false;
            boolean hadError = false;
            try {
                hadCommand = pollOnce();
            } catch (Exception error) {
                hadError = true;
                Log.w(TAG, "poll failed: " + error.getMessage());
            }
            if (!running || sessionGen != gen) return;
            if (hadCommand) {
                continue;
            }
            try {
                Thread.sleep(hadError ? ERROR_BACKOFF_MS : POLL_INTERVAL_MS);
            } catch (InterruptedException interrupted) {
                return;
            }
        }
    }

    private void eventLoop(int gen) {
        while (running && sessionGen == gen) {
            try {
                flushEvents();
            } catch (Exception error) {
                Log.w(TAG, "events failed: " + error.getMessage());
            }
            synchronized (EVENT_LOCK) {
                if (!running || sessionGen != gen) return;
                if (!eventsDirty) {
                    try {
                        EVENT_LOCK.wait(EVENT_INTERVAL_MS);
                    } catch (InterruptedException interrupted) {
                        return;
                    }
                }
                eventsDirty = false;
            }
        }
    }

    private boolean pollOnce() throws Exception {
        if (executing) return false;
        String body = request("GET", "/api/phone/commands/next?wait=8", null);
        JSONObject command = new JSONObject(body).optJSONObject("command");
        if (command == null) return false;
        executing = true;
        String id = command.optString("id");
        String op = command.optString("op");
        JSONObject payload = command.optJSONObject("payload");
        JSONObject answer = new JSONObject();
        try {
            JSObject result = perform(op, jsObject(payload));
            answer.put("result", new JSONObject(result.toString()));
        } catch (Exception error) {
            answer.put("error", trim(error.getMessage(), 2000));
        } finally {
            executing = false;
        }
        request("POST", "/api/phone/commands/" + id + "/result", answer.toString());
        return true;
    }

    private void flushEvents() throws Exception {
        List<JSONObject> events = new ArrayList<>();
        synchronized (EVENT_LOCK) {
            if (!QUEUED_EVENTS.isEmpty()) {
                events.addAll(QUEUED_EVENTS);
                QUEUED_EVENTS.clear();
            }
        }
        boolean forceSnapshot = snapshotDirty;
        snapshotDirty = false;
        if (forceSnapshot && NotificationRelayService.connected()) {
            JSONArray snapItems = new JSONArray();
            for (JSONObject record : NotificationRelayService.snapshot(50)) {
                snapItems.put(record);
            }
            JSONObject snapPayload = new JSONObject();
            snapPayload.put("items", snapItems);
            snapPayload.put("listenerConnected", true);
            events.add(new JSONObject().put("kind", "notifications_snapshot").put("payload", snapPayload));
        }
        events.addAll(NotificationRelayService.drainEvents());
        JSONObject status = new JSONObject(perform("status.get", new JSObject()).toString());
        JSONObject battery = status.optJSONObject("battery");
        JSONObject connectivity = status.optJSONObject("connectivity");
        JSONObject perms = status.optJSONObject("permissions");
        events.add(new JSONObject().put("kind", "battery").put("payload", battery != null ? battery : new JSONObject()));
        events.add(new JSONObject().put("kind", "connectivity").put("payload", connectivity != null ? connectivity : new JSONObject()));
        if (perms != null) {
            String encoded = perms.toString();
            if (forceSnapshot || !encoded.equals(lastPermissionSnapshot)) {
                lastPermissionSnapshot = encoded;
                events.add(new JSONObject().put("kind", "permissions").put("payload", perms));
            }
        }
        try {
            JSONObject ctrl = new JSONObject(controls().toString());
            String encodedCtrl = ctrl.toString();
            if (!encodedCtrl.equals(lastControlsSnapshot)) {
                lastControlsSnapshot = encodedCtrl;
                events.add(new JSONObject().put("kind", "controls").put("payload", ctrl));
            }
        } catch (Exception ignored) {
            // Keep event flushing resilient if a platform sensor read throws.
        }
        if (events.isEmpty()) return;
        JSONArray batch = new JSONArray();
        for (JSONObject event : events) {
            batch.put(event);
        }
        AmethystPhoneSocket sock = phoneWs;
        if (sock != null && sock.isOpen()) {
            JSONObject wsMsg = new JSONObject();
            wsMsg.put("type", "events");
            wsMsg.put("events", batch);
            if (sock.sendText(wsMsg.toString())) {
                return;
            }
        }
        request("POST", "/api/phone/events", new JSONObject().put("events", batch).toString());
    }

    // ------------------------------------------------------------------
    // Operations

    private JSObject perform(String op, JSObject payload) throws Exception {
        switch (op) {
            case "status.get":
                return status();
            case "ring":
                return ring(payload);
            case "clipboard.get":
                return getClipboard();
            case "clipboard.set":
                return setClipboard(payload);
            case "notifications.list": {
                Integer limit = payload.getInteger("limit", 20);
                return listNotifications(limit == null ? 20 : limit);
            }
            case "notification.dismiss": {
                JSObject result = new JSObject();
                result.put("ok", NotificationRelayService.dismiss(payload.getString("key", "")));
                return result;
            }
            case "notification.reply": {
                JSObject result = new JSObject();
                result.put("ok", NotificationRelayService.reply(payload.getString("key", ""), payload.getString("text", "")));
                return result;
            }
            case "notification.action": {
                JSObject result = new JSObject();
                int actionIndex = payload.getInteger("index", 0);
                result.put("ok", NotificationRelayService.invokeAction(payload.getString("key", ""), actionIndex));
                return result;
            }
            case "files.list":
                return listFiles(payload.getString("path", ""), payload.getInteger("limit", 50));
            case "files.download":
                return downloadFile(payload.getString("uri", ""));
            case "files.pull":
                return pullFileFromPc(
                    payload.getString("url", ""),
                    payload.getString("name", ""),
                    payload.getString("mime", ""),
                    payload.optBoolean("overwrite", true)
                );
            case "files.uploadShared":
                return uploadLocalSharedFileToPc(
                    payload.getString("uri", ""),
                    payload.getString("path", ""),
                    payload.getString("name", ""),
                    payload.optBoolean("replace", true)
                );
            case "files.saveLocal":
                return saveLocalSharedFile(
                    payload.getString("name", "amethyst-file"),
                    payload.getString("mime", "application/octet-stream"),
                    payload.getString("base64", "")
                );
            case "files.listLocal":
                return listLocalSharedFiles(payload.getInteger("limit", 60));
            case "files.openLocal":
                return openLocalSharedFile(
                    payload.getString("uri", ""),
                    payload.getString("name", ""),
                    payload.getString("mime", "")
                );
            case "files.openSharedFolder":
                return openLocalSharedFolder();
            case "system.openUrl":
                return openExternalUrlOp(payload.getString("url", ""));
            case "control.get":
                return controls();
            case "control.set":
                return setControl(payload.getString("name", ""), payload.get("value"));
            case "perm.check":
                return permissionsSummary();
            case "perm.ask":
                return requestPermissionOrNotify(payload.getString("permission", "all"), payload.getString("reason", ""));
            case "apps.list":
                return listApps(payload.getInteger("limit", 600));
            case "apps.icons":
                return listAppIcons(payload.getString("packages", ""));
            case "apps.launch":
                return launchApp(payload.getString("package", ""));
            case "photos.list":
                return listPhotos(
                    payload.getInteger("limit", 120),
                    payload.getInteger("offset", 0),
                    payload.getString("album", "")
                );
            case "photos.thumbnail":
                return photoThumbnail(payload.getString("id", ""), payload.getInteger("size", 240));
            case "photos.read":
                return readPhotoBytes(payload.getString("id", ""));
            case "sms.threads":
                return listSmsThreads(payload.getInteger("limit", 100), payload.getInteger("offset", 0));
            case "sms.messages":
                return listSmsMessages(payload.getString("thread_id", ""), payload.getInteger("limit", 150), payload.getInteger("offset", 0));
            case "sms.send":
                return sendSmsMessage(payload.getString("address", ""), payload.getString("text", ""));
            case "contacts.list":
                return listContacts(payload.getInteger("limit", 120));
            case "calls.recents":
                return listRecentCalls(payload.getInteger("limit", 30));
            case "calls.dial":
                return dialCall(payload.getString("number", ""));
            case "audio.speaker":
                return setSpeakerRemote(toBool(payload.get("on")));
            case "audio.mic":
                return setMicRemote(toBool(payload.get("on")));
            case "system.share":
                return shareContent(payload);
            case "network.discoverPc": {
                Integer p = payload.getInteger("port", 8000);
                return discoverPc(p == null ? 8000 : p);
            }
            case "screen.orientation":
                return setScreenOrientation(payload.getString("mode", "auto"));
            case "screen.touch": {
                JSObject touchRes = new JSObject();
                touchRes.put("ok", false);
                touchRes.put("requiresUsb", true);
                touchRes.put("message", "Connect USB ADB for remote touch control");
                return touchRes;
            }
            default:
                throw new Exception("Unknown phone operation: " + op);
        }
    }

    private String checkAmethystHost(String origin, boolean requireActivePairing) {
        HttpURLConnection conn = null;
        try {
            String path = requireActivePairing ? "/api/pairing/v2/status" : "/api/ping";
            conn = (HttpURLConnection) new URL(origin + path).openConnection();
            conn.setConnectTimeout(450);
            conn.setReadTimeout(500);
            conn.setRequestMethod("GET");
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (InputStream in = conn.getInputStream()) {
                    byte[] buf = new byte[1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                String body = out.toString(StandardCharsets.UTF_8);
                if (requireActivePairing) {
                    if (body.contains("waiting_for_phone") || body.contains("pending_approval")) {
                        return origin;
                    }
                    return null;
                }
                if (body.contains("\"ok\"") || body.contains("amethyst")) {
                    return origin;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
    }

    private JSObject discoverPc(int port) {
        JSObject result = new JSObject();
        String loopback = "http://127.0.0.1:" + port;
        if (checkAmethystHost(loopback, true) != null) {
            result.put("ok", true);
            result.put("host", loopback);
            return result;
        }
        List<String> prefixes = new ArrayList<>();
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && addr.isSiteLocalAddress()) {
                        String hostAddr = addr.getHostAddress();
                        int lastDot = hostAddr.lastIndexOf('.');
                        if (lastDot > 0) {
                            String prefix = hostAddr.substring(0, lastDot + 1);
                            if (!prefixes.contains(prefix)) prefixes.add(prefix);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}

        AtomicReference<String> foundPairing = new AtomicReference<>(null);
        AtomicReference<String> foundPing = new AtomicReference<>(null);
        if (!prefixes.isEmpty()) {
            ExecutorService pool = Executors.newFixedThreadPool(64);
            List<Future<?>> futures = new ArrayList<>();
            for (String prefix : prefixes) {
                for (int i = 1; i <= 254; i++) {
                    final String ip = prefix + i;
                    futures.add(pool.submit(() -> {
                        if (foundPairing.get() != null) return;
                        try (Socket sock = new Socket()) {
                            sock.connect(new InetSocketAddress(ip, port), 180);
                        } catch (Exception e) {
                            return;
                        }
                        if (foundPairing.get() != null) return;
                        String origin = "http://" + ip + ":" + port;
                        if (checkAmethystHost(origin, true) != null) {
                            foundPairing.compareAndSet(null, origin);
                        } else if (foundPing.get() == null && checkAmethystHost(origin, false) != null) {
                            foundPing.compareAndSet(null, origin);
                        }
                    }));
                }
            }
            long deadline = System.currentTimeMillis() + 1800L;
            while (System.currentTimeMillis() < deadline && foundPairing.get() == null) {
                boolean allDone = true;
                for (Future<?> f : futures) {
                    if (!f.isDone()) {
                        allDone = false;
                        break;
                    }
                }
                if (allDone) break;
                try { Thread.sleep(25); } catch (InterruptedException ignored) { break; }
            }
            pool.shutdownNow();
        }
        if (foundPairing.get() == null && checkAmethystHost(loopback, false) != null) {
            foundPing.compareAndSet(null, loopback);
        }
        String winner = foundPairing.get() != null ? foundPairing.get() : foundPing.get();
        if (winner == null && port == 8000 && !prefixes.isEmpty()) {
            for (int altPort = 8001; altPort <= 8002 && winner == null; altPort++) {
                ExecutorService altPool = Executors.newFixedThreadPool(64);
                List<Future<?>> altFutures = new ArrayList<>();
                final int p = altPort;
                for (String prefix : prefixes) {
                    for (int i = 1; i <= 254; i++) {
                        final String ip = prefix + i;
                        altFutures.add(altPool.submit(() -> {
                            if (foundPairing.get() != null) return;
                            try (Socket sock = new Socket()) {
                                sock.connect(new InetSocketAddress(ip, p), 140);
                            } catch (Exception e) {
                                return;
                            }
                            if (foundPairing.get() != null) return;
                            String origin = "http://" + ip + ":" + p;
                            if (checkAmethystHost(origin, true) != null) {
                                foundPairing.compareAndSet(null, origin);
                            }
                        }));
                    }
                }
                long altDeadline = System.currentTimeMillis() + 1400L;
                while (System.currentTimeMillis() < altDeadline && foundPairing.get() == null) {
                    boolean allDone = true;
                    for (Future<?> f : altFutures) {
                        if (!f.isDone()) { allDone = false; break; }
                    }
                    if (allDone) break;
                    try { Thread.sleep(25); } catch (InterruptedException ignored) { break; }
                }
                altPool.shutdownNow();
                winner = foundPairing.get();
            }
        }
        result.put("ok", winner != null);
        if (winner != null) result.put("host", winner);
        return result;
    }

    private JSObject shareContent(JSObject payload) {
        String title = payload.getString("title", "");
        String text = payload.getString("text", "");
        String url = payload.getString("url", "");
        StringBuilder body = new StringBuilder();
        if (text != null && !text.trim().isEmpty()) {
            body.append(text.trim());
        }
        if (url != null && !url.trim().isEmpty() && body.indexOf(url.trim()) < 0) {
            if (body.length() > 0) body.append("\n");
            body.append(url.trim());
        }
        String shareText = body.length() > 0 ? body.toString() : (title != null ? title : "");
        Intent sendIntent = new Intent(Intent.ACTION_SEND);
        sendIntent.setType("text/plain");
        if (title != null && !title.trim().isEmpty()) {
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, title.trim());
        }
        sendIntent.putExtra(Intent.EXTRA_TEXT, shareText);
        Intent chooser = Intent.createChooser(sendIntent, title != null && !title.trim().isEmpty() ? title.trim() : "Share");
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(chooser);
        JSObject result = new JSObject();
        result.put("ok", true);
        return result;
    }

    private JSObject setScreenOrientation(String mode) {
        Activity activity = getActivity();
        JSObject result = new JSObject();
        if (activity == null) {
            result.put("ok", false);
            return result;
        }
        String m = mode == null ? "auto" : mode.trim().toLowerCase();
        int orient = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        if ("landscape".equals(m)) {
            orient = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        } else if ("portrait".equals(m)) {
            orient = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        }
        final int target = orient;
        activity.runOnUiThread(() -> activity.setRequestedOrientation(target));
        result.put("ok", true);
        result.put("mode", m);
        return result;
    }

    private JSObject status() throws Exception {
        JSObject result = new JSObject();
        result.put("platform", "android");
        result.put("model", Build.MODEL);
        result.put("manufacturer", Build.MANUFACTURER);
        result.put("deviceName", PairingPlugin.resolveDeviceName(getContext()));
        result.put("android", Build.VERSION.RELEASE);
        result.put("sdk", Build.VERSION.SDK_INT);
        result.put("app", getContext().getPackageName());
        result.put("uptimeSeconds", SystemClock.elapsedRealtime() / 1000);

        Intent batteryIntent = getContext().registerReceiver(null, new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        JSObject battery = new JSObject();
        if (batteryIntent != null) {
            int level = batteryIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = batteryIntent.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            int percent = scale > 0 ? Math.round(level * 100f / scale) : -1;
            int status = batteryIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            int plugged = batteryIntent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
            int temperature = batteryIntent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0);
            battery.put("level", percent);
            battery.put("charging", status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
            battery.put("plugged", plugged != 0 ? (plugged == BatteryManager.BATTERY_PLUGGED_USB ? "usb" : plugged == BatteryManager.BATTERY_PLUGGED_AC ? "ac" : "wireless") : "none");
            battery.put("temperatureC", temperature / 10.0);
        }
        result.put("battery", battery);

        JSObject connectivity = new JSObject();
        try {
            android.net.ConnectivityManager manager = (android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            android.net.NetworkInfo info = manager != null ? manager.getActiveNetworkInfo() : null;
            connectivity.put("connected", info != null && info.isConnected());
            connectivity.put("type", info != null ? info.getTypeName() : "none");
        } catch (Exception error) {
            connectivity.put("connected", false);
            connectivity.put("type", "unknown");
        }
        String wifiIp = getLocalWifiIpv4();
        connectivity.put("wifi", isWifiEnabled());
        connectivity.put("bluetooth", isBluetoothEnabled());
        if (wifiIp != null && !wifiIp.isEmpty()) {
            connectivity.put("wifiIp", wifiIp);
            connectivity.put("ip", wifiIp);
        }
        result.put("connectivity", connectivity);

        try {
            StatFs statFs = new StatFs(Environment.getDataDirectory().getPath());
            long totalBytes = statFs.getTotalBytes();
            long freeBytes = statFs.getAvailableBytes();
            long usedBytes = Math.max(0L, totalBytes - freeBytes);
            JSObject storage = new JSObject();
            storage.put("totalBytes", totalBytes);
            storage.put("freeBytes", freeBytes);
            storage.put("usedBytes", usedBytes);
            result.put("storage", storage);
        } catch (Exception ignored) {
        }

        result.put("permissions", permissionsSummary());
        return result;
    }

    private JSObject ring(JSObject payload) throws Exception {
        Boolean on = payload.getBool("on");
        if (on != null && !on) {
            stopRinging();
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("ringing", false);
            return result;
        }
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio != null) {
            int max = audio.getStreamMaxVolume(AudioManager.STREAM_RING);
            audio.setStreamVolume(AudioManager.STREAM_RING, max, 0);
        }
        final Ringtone next = RingtoneManager.getRingtone(getContext(), RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
        if (next == null) throw new Exception("No ringtone available");
        final Handler handler = new Handler(Looper.getMainLooper());
        handler.post(() -> {
            stopRinging();
            ringtone = next;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) next.setLooping(false);
            next.play();
        });
        handler.postDelayed(this::stopRinging, 15000);
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("ringing", true);
        return result;
    }

    private void stopRinging() {
        final Ringtone current = ringtone;
        ringtone = null;
        if (current != null) {
            try {
                current.stop();
            } catch (Exception ignored) {
                // Already stopped.
            }
        }
    }

    private JSObject getClipboard() {
        ClipboardManager manager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        JSObject result = new JSObject();
        if (manager != null && manager.hasPrimaryClip() && manager.getPrimaryClip() != null && manager.getPrimaryClip().getItemCount() > 0) {
            CharSequence text = manager.getPrimaryClip().getItemAt(0).coerceToText(getContext());
            result.put("ok", true);
            result.put("text", trim(text != null ? text.toString() : "", 100000));
        } else {
            result.put("ok", true);
            result.put("text", "");
        }
        return result;
    }

    private JSObject setClipboard(JSObject payload) {
        ClipboardManager manager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        String text = payload.getString("text", "");
        lastPcClipboardText = text;
        if (manager != null) {
            manager.setPrimaryClip(ClipData.newPlainText("Amethyst", text));
        }
        JSObject result = new JSObject();
        result.put("ok", true);
        return result;
    }

    private JSObject listNotifications(int limit) {
        JSArray items = new JSArray();
        for (JSONObject record : NotificationRelayService.snapshot(limit)) {
            items.put(jsonToJs(record));
        }
        JSObject result = new JSObject();
        result.put("items", items);
        boolean connected = NotificationRelayService.connected();
        result.put("listenerConnected", connected);
        if (!notificationsEnabled()) {
            result.put("requiresPermission", "notification_access");
            postPermissionNotification("notification_access", "Enable Notification Access so Amethyst can mirror phone notifications to your PC.");
        }
        return result;
    }

    private JSObject listFiles(String path, Integer limit) throws Exception {
        File root = filesRoot();
        File target = resolve(root, path);
        if (target == null || !target.exists()) throw new Exception("No such folder");
        if (!target.isDirectory()) throw new Exception("Not a folder");
        File[] entries = target.listFiles();
        List<File> sorted = new ArrayList<>();
        if (entries != null) {
            for (File file : entries) sorted.add(file);
        }
        sorted.sort((a, b) -> {
            if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
            return a.getName().compareToIgnoreCase(b.getName());
        });
        int cap = limit == null ? 50 : Math.max(1, Math.min(limit, 200));
        JSArray items = new JSArray();
        for (File file : sorted) {
            if (items.length() >= cap) break;
            if (file.getName().startsWith(".")) continue;
            JSObject item = new JSObject();
            item.put("name", file.getName());
            item.put("path", relative(root, file));
            item.put("dir", file.isDirectory());
            item.put("size", file.isDirectory() ? 0 : file.length());
            item.put("modified", file.lastModified());
            items.put(item);
        }
        JSObject result = new JSObject();
        result.put("path", path == null ? "" : path);
        result.put("items", items);
        return result;
    }

    private JSObject downloadFile(String uri) throws Exception {
        if (uri != null && uri.startsWith("content://")) {
            Uri parsed = Uri.parse(uri);
            String displayName = "phone-media";
            try (Cursor c = getContext().getContentResolver().query(
                parsed,
                new String[]{android.provider.OpenableColumns.DISPLAY_NAME},
                null,
                null,
                null
            )) {
                if (c != null && c.moveToFirst()) {
                    String dn = c.getString(0);
                    if (dn != null && !dn.trim().isEmpty()) displayName = dn.trim();
                }
            } catch (Exception ignored) {}
            try (InputStream is = getContext().getContentResolver().openInputStream(parsed)) {
                if (is == null) throw new Exception("Unable to read media item");
                byte[] content = readAll(is);
                if (content.length > MAX_FILE_BYTES) throw new Exception("File is too large to send");
                uploadFile(displayName, content);
                JSObject result = new JSObject();
                result.put("ok", true);
                result.put("name", displayName);
                result.put("size", content.length);
                return result;
            }
        }
        File root = filesRoot();
        File target = resolve(root, uri);
        if (target == null || !target.isFile()) throw new Exception("No such file");
        if (target.length() > MAX_FILE_BYTES) throw new Exception("File is too large to send");
        byte[] content = readAll(target);
        if (content.length > MAX_FILE_BYTES) throw new Exception("File is too large to send");
        uploadFile(target.getName(), content);
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("name", target.getName());
        result.put("size", content.length);
        return result;
    }

    private void uploadFile(String name, byte[] content) throws Exception {
        uploadMultipartFile("/api/phone/files", name, content, false);
    }

    private void uploadMultipartFile(String endpointPath, String name, byte[] content, boolean replace) throws Exception {
        String boundary = "----Amethyst" + UUID.randomUUID().toString().replace("-", "");
        HttpURLConnection connection = open("POST", endpointPath);
        connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
        connection.setDoOutput(true);
        try (OutputStream out = connection.getOutputStream()) {
            if (replace) {
                String replacePart = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"replace\"\r\n\r\n"
                    + "true\r\n";
                out.write(replacePart.getBytes(StandardCharsets.UTF_8));
            }
            String head = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"" + name.replace("\"", "") + "\"\r\n"
                + "Content-Type: application/octet-stream\r\n\r\n";
            out.write(head.getBytes(StandardCharsets.UTF_8));
            out.write(content);
            out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
        }
        int code = connection.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new Exception("Upload failed with status " + code);
        }
        drain(connection.getInputStream());
    }

    private JSObject pullFileFromPc(String rawUrl, String rawName, String rawMime, boolean overwrite) throws Exception {
        if (hostUrl == null || hostUrl.isEmpty() || token == null || token.isEmpty()) {
            throw new Exception("Companion is not paired");
        }
        String path = rawUrl == null ? "" : rawUrl.trim();
        if (path.startsWith("http://") || path.startsWith("https://")) {
            URI parsed = URI.create(path);
            path = parsed.getRawPath() + (parsed.getRawQuery() != null ? "?" + parsed.getRawQuery() : "");
        }
        if (!path.startsWith("/api/remote/") && !path.startsWith("/api/phone/")) {
            throw new Exception("Unsupported download path");
        }
        String fallback = rawName != null && !rawName.trim().isEmpty() ? rawName.trim() : "amethyst-file";
        String safeName = sanitizeSharedFileName(fallback);
        HttpURLConnection conn = open("GET", path);
        conn.setRequestProperty("Accept", "*/*");
        conn.setReadTimeout(30000);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("Download failed with status " + code);
            }
            long expected = conn.getContentLengthLong();
            String mime = (rawMime != null && !rawMime.trim().isEmpty())
                ? rawMime.trim()
                : (conn.getContentType() != null ? conn.getContentType().split(";")[0].trim() : "application/octet-stream");
            PhoneBridgeService.updateFromBridge(
                getContext(),
                null,
                null,
                null,
                null,
                1,
                safeName,
                "Downloading from PC…",
                0,
                expected <= 0L,
                null
            );
            try (InputStream is = conn.getInputStream()) {
                JSObject saved = writeStreamToLocalShared(safeName, mime, is, expected, overwrite);
                PhoneBridgeService.updateFromBridge(getContext(), null, null, null, null, 0, "", "", 0, false, null);
                PhoneBridgeService.postTransferResult(getContext(), safeName, "", true, "Saved to Downloads/Amethyst");
                return saved;
            }
        } catch (Exception err) {
            PhoneBridgeService.updateFromBridge(getContext(), null, null, null, null, 0, "", "", 0, false, null);
            PhoneBridgeService.postTransferResult(getContext(), safeName, "", false, err.getMessage());
            throw err;
        } finally {
            conn.disconnect();
        }
    }

    private JSObject uploadLocalSharedFileToPc(String rawUri, String rawPath, String rawName, boolean replace) throws Exception {
        String resolvedName = rawName != null && !rawName.trim().isEmpty()
            ? sanitizeSharedFileName(rawName)
            : "synced-file";
        byte[] content = null;
        if (rawUri != null && rawUri.startsWith("content://")) {
            Uri parsed = Uri.parse(rawUri);
            try (Cursor c = getContext().getContentResolver().query(
                parsed,
                new String[]{android.provider.OpenableColumns.DISPLAY_NAME},
                null,
                null,
                null
            )) {
                if (c != null && c.moveToFirst()) {
                    String dn = c.getString(0);
                    if (dn != null && !dn.trim().isEmpty()) resolvedName = sanitizeSharedFileName(dn);
                }
            } catch (Exception ignored) {}
            try (InputStream is = getContext().getContentResolver().openInputStream(parsed)) {
                if (is == null) throw new Exception("Unable to read file from Downloads/Amethyst");
                content = readAll(is);
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            Uri found = findMediaStoreDownloadUri(getContext().getContentResolver(), resolvedName);
            if (found != null) {
                try (InputStream is = getContext().getContentResolver().openInputStream(found)) {
                    if (is != null) content = readAll(is);
                }
            }
        } else {
            File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File target = new File(new File(downloadsDir, "Amethyst"), resolvedName);
            if (target.isFile()) {
                try (FileInputStream fis = new FileInputStream(target)) {
                    content = readAll(fis);
                }
            }
        }
        if (content == null && rawPath != null && !rawPath.trim().isEmpty()) {
            File target = resolve(filesRoot(), rawPath);
            if (target != null && target.isFile()) {
                resolvedName = target.getName();
                content = readAll(target);
            }
        }
        if (content == null) throw new Exception("File not found in Downloads/Amethyst");
        if (content.length > MAX_FILE_BYTES) throw new Exception("File is too large to sync");
        uploadMultipartFile("/api/remote/shared/upload", resolvedName, content, replace);
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("name", resolvedName);
        result.put("size", content.length);
        return result;
    }

    private JSObject writeStreamToLocalShared(
        String safeName,
        String mime,
        InputStream in,
        long expectedBytes,
        boolean overwrite
    ) throws Exception {
        byte[] buf = new byte[16384];
        long total = 0L;
        long lastProgressAt = 0L;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            Uri targetUri = overwrite ? findMediaStoreDownloadUri(resolver, safeName) : null;
            boolean inserted = false;
            if (targetUri == null) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Amethyst");
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                targetUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (targetUri == null) throw new Exception("Unable to create file in Downloads/Amethyst");
                inserted = true;
            }
            try (OutputStream out = resolver.openOutputStream(targetUri, inserted ? "w" : "wt")) {
                if (out == null) throw new Exception("Unable to write to Downloads/Amethyst");
                int read;
                while ((read = in.read(buf)) != -1) {
                    total += read;
                    if (total > MAX_FILE_BYTES) throw new Exception("File exceeds 64 MB limit");
                    out.write(buf, 0, read);
                    long now = SystemClock.elapsedRealtime();
                    if (expectedBytes > 0L && now - lastProgressAt > 180L) {
                        lastProgressAt = now;
                        int pct = Math.max(0, Math.min(99, (int) ((total * 100L) / expectedBytes)));
                        PhoneBridgeService.updateFromBridge(
                            getContext(), null, null, null, null, 1, safeName, pct + "% downloaded", pct, false, null
                        );
                    }
                }
                out.flush();
            }
            if (inserted) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(targetUri, done, null, null);
            }
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("name", safeName);
            result.put("mime", mime);
            result.put("size", total);
            result.put("uri", targetUri.toString());
            result.put("relativePath", "Downloads/Amethyst/" + safeName);
            return result;
        }

        File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File amethystDir = new File(downloadsDir, "Amethyst");
        if (!amethystDir.exists()) amethystDir.mkdirs();
        File target = new File(amethystDir, safeName);
        try (java.io.FileOutputStream fos = new java.io.FileOutputStream(target)) {
            int read;
            while ((read = in.read(buf)) != -1) {
                total += read;
                if (total > MAX_FILE_BYTES) throw new Exception("File exceeds 64 MB limit");
                fos.write(buf, 0, read);
            }
            fos.flush();
        }
        Uri contentUri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", target);
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("name", safeName);
        result.put("mime", mime);
        result.put("size", total);
        result.put("uri", contentUri.toString());
        result.put("relativePath", "Downloads/Amethyst/" + safeName);
        return result;
    }

    private String sanitizeSharedFileName(String raw) {
        String base = raw == null ? "amethyst-file" : raw.trim();
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0) base = base.substring(slash + 1);
        base = base.replaceAll("[\\r\\n\\u0000]", "");
        return base.isEmpty() ? "amethyst-file" : base;
    }

    private JSObject saveLocalSharedFile(String rawName, String rawMime, String base64) throws Exception {
        if (base64 == null || base64.isEmpty()) throw new Exception("No file bytes provided");
        byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
        String name = sanitizeSharedFileName(rawName);
        String mime = (rawMime == null || rawMime.trim().isEmpty()) ? "application/octet-stream" : rawMime.trim();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            Uri existingUri = findMediaStoreDownloadUri(resolver, name);
            if (existingUri != null) {
                try (OutputStream out = resolver.openOutputStream(existingUri, "wt")) {
                    if (out != null) {
                        out.write(bytes);
                        out.flush();
                        JSObject result = new JSObject();
                        result.put("ok", true);
                        result.put("name", name);
                        result.put("mime", mime);
                        result.put("size", bytes.length);
                        result.put("uri", existingUri.toString());
                        result.put("relativePath", "Downloads/Amethyst/" + name);
                        return result;
                    }
                } catch (Exception ignored) {
                    // Fall through to inserting a fresh MediaStore entry
                }
            }
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, mime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Amethyst");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new Exception("Unable to create file in Downloads/Amethyst");
            try (OutputStream out = resolver.openOutputStream(uri, "w")) {
                if (out == null) throw new Exception("Unable to write to Downloads/Amethyst");
                out.write(bytes);
                out.flush();
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("name", name);
            result.put("mime", mime);
            result.put("size", bytes.length);
            result.put("uri", uri.toString());
            result.put("relativePath", "Downloads/Amethyst/" + name);
            return result;
        }

        File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File amethystDir = new File(downloadsDir, "Amethyst");
        if (!amethystDir.exists()) amethystDir.mkdirs();
        File target = new File(amethystDir, name);
        try (java.io.FileOutputStream fos = new java.io.FileOutputStream(target)) {
            fos.write(bytes);
            fos.flush();
        }
        Uri contentUri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", target);
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("name", name);
        result.put("mime", mime);
        result.put("size", bytes.length);
        result.put("uri", contentUri.toString());
        result.put("relativePath", "Downloads/Amethyst/" + name);
        return result;
    }

    private Uri findMediaStoreDownloadUri(ContentResolver resolver, String displayName) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null;
        String[] projection = new String[]{MediaStore.Downloads._ID, MediaStore.Downloads.RELATIVE_PATH};
        String selection = MediaStore.Downloads.DISPLAY_NAME + "=? AND " + MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
        String[] args = new String[]{displayName, "%Downloads/Amethyst%"};
        try (Cursor c = resolver.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI, projection, selection, args, null)) {
            if (c != null && c.moveToFirst()) {
                long id = c.getLong(0);
                return ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private JSObject listLocalSharedFiles(Integer limit) {
        int cap = limit == null ? 60 : Math.max(1, Math.min(limit, 200));
        JSArray items = new JSArray();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            String[] projection = new String[]{
                MediaStore.Downloads._ID,
                MediaStore.Downloads.DISPLAY_NAME,
                MediaStore.Downloads.MIME_TYPE,
                MediaStore.Downloads.SIZE,
                MediaStore.Downloads.DATE_MODIFIED,
                MediaStore.Downloads.RELATIVE_PATH
            };
            String selection = MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
            String[] args = new String[]{"%Amethyst%"};
            String sort = MediaStore.Downloads.DATE_MODIFIED + " DESC";
            try (Cursor c = resolver.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI, projection, selection, args, sort)) {
                if (c != null) {
                    while (c.moveToNext() && items.length() < cap) {
                        long id = c.getLong(0);
                        String name = c.getString(1);
                        String mime = c.getString(2);
                        long size = c.getLong(3);
                        long modified = c.getLong(4) * 1000L;
                        Uri uri = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id);
                        JSObject row = new JSObject();
                        row.put("name", name != null ? name : "file");
                        row.put("mime", mime != null ? mime : "application/octet-stream");
                        row.put("size", size);
                        row.put("modified", modified);
                        row.put("uri", uri.toString());
                        row.put("relativePath", "Downloads/Amethyst/" + (name != null ? name : "file"));
                        items.put(row);
                    }
                }
            } catch (Exception err) {
                Log.w(TAG, "Failed querying Downloads/Amethyst: " + err.getMessage());
            }
        } else {
            File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File amethystDir = new File(downloadsDir, "Amethyst");
            File[] files = amethystDir.exists() ? amethystDir.listFiles() : null;
            if (files != null) {
                for (File f : files) {
                    if (!f.isFile() || items.length() >= cap) continue;
                    JSObject row = new JSObject();
                    row.put("name", f.getName());
                    row.put("mime", "application/octet-stream");
                    row.put("size", f.length());
                    row.put("modified", f.lastModified());
                    row.put("relativePath", "Downloads/Amethyst/" + f.getName());
                    items.put(row);
                }
            }
        }
        JSObject result = new JSObject();
        result.put("folder", "Downloads/Amethyst");
        result.put("items", items);
        return result;
    }

    private JSObject openLocalSharedFile(String rawUri, String rawName, String rawMime) throws Exception {
        Uri target = (rawUri != null && !rawUri.trim().isEmpty()) ? Uri.parse(rawUri.trim()) : null;
        if (target == null && rawName != null && !rawName.trim().isEmpty()) {
            target = findMediaStoreDownloadUri(getContext().getContentResolver(), sanitizeSharedFileName(rawName));
        }
        if (target == null) throw new Exception("File not saved in Downloads/Amethyst yet");
        String mime = (rawMime == null || rawMime.trim().isEmpty()) ? getContext().getContentResolver().getType(target) : rawMime.trim();
        if (mime == null || mime.isEmpty()) mime = "*/*";
        Intent view = new Intent(Intent.ACTION_VIEW);
        view.setDataAndType(target, mime);
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getContext().startActivity(Intent.createChooser(view, rawName != null && !rawName.isEmpty() ? rawName : "Open file").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        JSObject result = new JSObject();
        result.put("ok", true);
        return result;
    }

    private JSObject openLocalSharedFolder() {
        Context ctx = getContext();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Uri docUri = Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload%2FAmethyst");
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(docUri, "vnd.android.document/directory");
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(intent);
                    JSObject res = new JSObject();
                    res.put("ok", true);
                    return res;
                }
            }
        } catch (Exception ignored) {}
        try {
            Intent dlIntent = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            dlIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(dlIntent);
            JSObject res = new JSObject();
            res.put("ok", true);
            return res;
        } catch (Exception err) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", err.getMessage());
            return res;
        }
    }

    private JSObject openExternalUrlOp(String rawUrl) {
        JSObject res = new JSObject();
        String cleaned = rawUrl == null ? "" : rawUrl.trim();
        String low = cleaned.toLowerCase(java.util.Locale.US);
        if (!low.startsWith("https://") && !low.startsWith("http://")) {
            res.put("ok", false);
            res.put("error", "Only http(s) URLs are supported");
            return res;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(cleaned));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            res.put("ok", true);
            return res;
        } catch (Exception err) {
            res.put("ok", false);
            res.put("error", err.getMessage());
            return res;
        }
    }

    private JSObject controls() {
        JSObject result = new JSObject();
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        int volume = -1;
        int maxVolume = 15;
        int ringtone = -1;
        int maxRingtone = 7;
        int callVol = -1;
        int maxCallVol = 5;
        String ringerMode = "ring";
        if (audio != null) {
            volume = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
            maxVolume = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            ringtone = audio.getStreamVolume(AudioManager.STREAM_RING);
            maxRingtone = audio.getStreamMaxVolume(AudioManager.STREAM_RING);
            callVol = audio.getStreamVolume(AudioManager.STREAM_VOICE_CALL);
            maxCallVol = audio.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL);
            int mode = audio.getRingerMode();
            if (mode == AudioManager.RINGER_MODE_VIBRATE) ringerMode = "vibrate";
            else if (mode == AudioManager.RINGER_MODE_SILENT) ringerMode = "silent";
        }
        result.put("volume", volume);
        result.put("volumeMax", maxVolume);
        result.put("volumePercent", maxVolume > 0 ? Math.round(volume * 100f / maxVolume) : -1);
        result.put("ringtone", ringtone);
        result.put("ringtoneMax", maxRingtone);
        result.put("ringtonePercent", maxRingtone > 0 ? Math.round(ringtone * 100f / maxRingtone) : -1);
        result.put("callVolume", callVol);
        result.put("callVolumeMax", maxCallVol);
        result.put("callVolumePercent", maxCallVol > 0 ? Math.round(callVol * 100f / maxCallVol) : -1);
        result.put("brightness", readBrightness());
        result.put("brightnessMax", 255);
        result.put("dnd", isDndOn());
        result.put("flashlight", isFlashOn());
        result.put("wifi", isWifiEnabled());
        result.put("bluetooth", isBluetoothEnabled());
        result.put("ringerMode", ringerMode);
        result.put("location", isLocationEnabled());
        result.put("speakerOn", speakerStreamActive);
        result.put("micOn", micStreamActive);
        return result;
    }

    private JSObject setControl(String name, Object value) throws Exception {
        switch (name) {
            case "volume": {
                int percent = toInt(value);
                AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
                if (audio == null) throw new Exception("No audio service");
                int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                audio.setStreamVolume(AudioManager.STREAM_MUSIC, Math.round(max * percent / 100f), 0);
                break;
            }
            case "ringtone": {
                int percent = Math.max(0, Math.min(100, toInt(value)));
                AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
                if (audio == null) throw new Exception("No audio service");
                int max = audio.getStreamMaxVolume(AudioManager.STREAM_RING);
                int target = Math.round(max * percent / 100f);
                if (target == 0 && !hasDndAccess()) {
                    target = 1;
                }
                audio.setStreamVolume(AudioManager.STREAM_RING, target, 0);
                break;
            }
            case "callVolume": {
                int percent = Math.max(0, Math.min(100, toInt(value)));
                AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
                if (audio == null) throw new Exception("No audio service");
                int max = audio.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL);
                audio.setStreamVolume(AudioManager.STREAM_VOICE_CALL, Math.max(1, Math.round(max * percent / 100f)), 0);
                break;
            }
            case "brightness": {
                int level = toInt(value);
                if (!Settings.System.canWrite(getContext())) {
                    postPermissionNotification("write", "Allow modifying system settings so your PC can adjust screen brightness.");
                    throw new Exception("Write settings permission is not granted");
                }
                Settings.System.putInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
                Settings.System.putInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, Math.max(1, Math.min(255, level)));
                break;
            }
            case "dnd": {
                if (!hasDndAccess()) {
                    postPermissionNotification("dnd", "Grant Do Not Disturb access so your PC can toggle DND mode.");
                    throw new Exception("Do Not Disturb access is not granted");
                }
                NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager == null) throw new Exception("No notification service");
                boolean on = toBool(value);
                manager.setInterruptionFilter(on ? NotificationManager.INTERRUPTION_FILTER_NONE : NotificationManager.INTERRUPTION_FILTER_ALL);
                break;
            }
            case "ringerMode": {
                AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
                if (audio == null) throw new Exception("No audio service");
                String mode = String.valueOf(value == null ? "ring" : value).toLowerCase();
                if ("silent".equals(mode)) {
                    if (!hasDndAccess()) {
                        postPermissionNotification("dnd", "Grant Do Not Disturb access to switch ringer to Silent mode.");
                        throw new Exception("Do Not Disturb access is required for Silent mode");
                    }
                    audio.setRingerMode(AudioManager.RINGER_MODE_SILENT);
                } else if ("vibrate".equals(mode)) {
                    audio.setRingerMode(AudioManager.RINGER_MODE_VIBRATE);
                } else {
                    audio.setRingerMode(AudioManager.RINGER_MODE_NORMAL);
                }
                break;
            }
            case "flashlight": {
                boolean flashOn = toBool(value);
                setFlash(flashOn);
                flashEnabled = flashOn;
                break;
            }
            case "wifi": {
                openPanel(Settings.Panel.ACTION_WIFI);
                return userAction("wifi");
            }
            case "bluetooth": {
                openPanel(Settings.ACTION_BLUETOOTH_SETTINGS);
                return userAction("bluetooth");
            }
            case "hotspot": {
                openPanel(Settings.ACTION_WIRELESS_SETTINGS);
                return userAction("hotspot");
            }
            default:
                throw new Exception("Unknown phone control: " + name);
        }
        notifyEventsAvailable();
        JSObject result = controls();
        result.put("ok", true);
        return result;
    }

    private JSObject userAction(String name) {
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("requiresUserAction", true);
        result.put("control", name);
        return result;
    }

    private void openPanel(String action) {
        Intent intent = new Intent(action);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && action.equals(Settings.Panel.ACTION_WIFI)) {
            // Panel actions already behave as a bottom sheet.
        }
        getContext().startActivity(intent);
    }

    // ------------------------------------------------------------------
    // HTTP

    private String rotateCandidateHostOnFailure() {
        synchronized (candidateHosts) {
            String liveTunnel = trimSlash(AmethystLinkPlugin.getActiveTunnelUrl());
            if (!liveTunnel.isEmpty() && !candidateHosts.contains(liveTunnel)) {
                candidateHosts.add(liveTunnel);
            }
            if (candidateHosts.size() <= 1) {
                return "";
            }
            String prev = hostUrl;
            // Jump straight to live QUIC tunnel if we failed on another host and haven't tried tunnel next.
            if (!liveTunnel.isEmpty() && !liveTunnel.equals(prev)) {
                int tunnelIdx = candidateHosts.indexOf(liveTunnel);
                if (tunnelIdx >= 0) {
                    hostIndex = tunnelIdx;
                    hostUrl = liveTunnel;
                    return hostUrl;
                }
            }
            hostIndex = (hostIndex + 1) % candidateHosts.size();
            hostUrl = candidateHosts.get(hostIndex);
            return hostUrl.equals(prev) ? "" : hostUrl;
        }
    }

    private String request(String method, String path, String body) throws Exception {
        try {
            return executeRequestOnce(method, path, body);
        } catch (IOException ioErr) {
            String rotated = rotateCandidateHostOnFailure();
            if (!rotated.isEmpty()) {
                return executeRequestOnce(method, path, body);
            }
            throw ioErr;
        }
    }

    private String executeRequestOnce(String method, String path, String body) throws Exception {
        HttpURLConnection connection = open(method, path);
        if (body != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
        }
        int code = connection.getResponseCode();
        InputStream stream = code >= 200 && code < 300 ? connection.getInputStream() : connection.getErrorStream();
        String text = stream == null ? "" : new String(readAll(stream), StandardCharsets.UTF_8);
        if (code < 200 || code >= 300) {
            throw new Exception("Host returned " + code + ": " + trim(text, 300));
        }
        return text;
    }

    private HttpURLConnection open(String method, String path) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(hostUrl + path).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("Authorization", "Bearer " + token);
        connection.setRequestProperty("X-Amethyst-Device-Token", token);
        connection.setRequestProperty("X-Amethyst-Client", "app.amethyst.companion");
        connection.setRequestProperty("X-Amethyst-Protocol", "amethyst-link/2");
        return connection;
    }

    // ------------------------------------------------------------------
    // Permissions and device state

    private boolean notificationsEnabled() {
        try {
            String flat = Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
            return flat != null && flat.contains(getContext().getPackageName());
        } catch (Exception error) {
            return false;
        }
    }

    private boolean hasDndAccess() {
        try {
            NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            return manager != null && manager.isNotificationPolicyAccessGranted();
        } catch (Exception error) {
            return false;
        }
    }

    private boolean canWriteSettings() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.System.canWrite(getContext());
    }

    private boolean hasFlash() {
        try {
            CameraManager manager = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            if (manager == null) return false;
            for (String id : manager.getCameraIdList()) {
                Boolean available = manager.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                if (Boolean.TRUE.equals(available)) return true;
            }
        } catch (Exception ignored) {
            return false;
        }
        return false;
    }

    private boolean hasRuntimePermission(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject permissionsSummary() {
        JSObject perms = new JSObject();
        perms.put("notificationAccess", notificationsEnabled());
        perms.put("notificationListenerConnected", NotificationRelayService.connected());
        perms.put("dndAccess", hasDndAccess());
        perms.put("writeSettings", canWriteSettings());
        perms.put("camera", hasRuntimePermission(Manifest.permission.CAMERA));
        perms.put("microphone", hasRuntimePermission(Manifest.permission.RECORD_AUDIO));
        perms.put("postNotifications", Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || hasRuntimePermission(Manifest.permission.POST_NOTIFICATIONS));
        perms.put("bluetooth", Build.VERSION.SDK_INT < Build.VERSION_CODES.S || hasRuntimePermission(Manifest.permission.BLUETOOTH_CONNECT));
        boolean fullMedia = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? (hasRuntimePermission(Manifest.permission.READ_MEDIA_IMAGES) || hasRuntimePermission(Manifest.permission.READ_MEDIA_VIDEO))
            : hasRuntimePermission(Manifest.permission.READ_EXTERNAL_STORAGE);
        boolean limitedMedia = Build.VERSION.SDK_INT >= 34
            && !fullMedia
            && hasRuntimePermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED");
        perms.put("media", fullMedia || limitedMedia);
        perms.put("mediaFull", fullMedia);
        perms.put("mediaLimited", limitedMedia);
        perms.put("sms", hasRuntimePermission(Manifest.permission.READ_SMS));
        perms.put("sendSms", hasRuntimePermission(Manifest.permission.SEND_SMS));
        perms.put("contacts", hasRuntimePermission(Manifest.permission.READ_CONTACTS));
        perms.put("callLog", hasRuntimePermission(Manifest.permission.READ_CALL_LOG));
        perms.put("callPhone", hasRuntimePermission(Manifest.permission.CALL_PHONE));
        boolean batteryOk = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                android.os.PowerManager pm = (android.os.PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                batteryOk = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
            } catch (Exception ignored) {
                batteryOk = false;
            }
        }
        perms.put("battery", batteryOk);
        boolean usageOk = false;
        try {
            android.app.AppOpsManager appOps = (android.app.AppOpsManager) getContext().getSystemService(Context.APP_OPS_SERVICE);
            int mode = appOps != null
                ? appOps.checkOpNoThrow(android.app.AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), getContext().getPackageName())
                : android.app.AppOpsManager.MODE_IGNORED;
            usageOk = mode == android.app.AppOpsManager.MODE_ALLOWED;
        } catch (Exception ignored) {
            usageOk = false;
        }
        perms.put("usageAccess", usageOk);
        boolean accOk = false;
        try {
            String enabledServices = Settings.Secure.getString(getContext().getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            accOk = enabledServices != null && enabledServices.contains(getContext().getPackageName());
        } catch (Exception ignored) {
            accOk = false;
        }
        perms.put("accessibility", accOk);
        boolean allFilesOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.R || android.os.Environment.isExternalStorageManager();
        perms.put("allFiles", allFilesOk);
        boolean devOptionsOk = isDeveloperOptionsEnabled();
        boolean wirelessOk = false;
        try {
            wirelessOk = Settings.Global.getInt(getContext().getContentResolver(), "adb_wifi_enabled", 0) == 1;
        } catch (Exception ignored) {
            wirelessOk = false;
        }
        perms.put("developerOptions", devOptionsOk);
        perms.put("wirelessDebug", wirelessOk);
        return perms;
    }

    private boolean isDeveloperOptionsEnabled() {
        try {
            return Settings.Global.getInt(
                getContext().getContentResolver(),
                Settings.Global.DEVELOPMENT_SETTINGS_ENABLED,
                0
            ) == 1;
        } catch (Exception ignored) {
            return false;
        }
    }

    private String getLocalWifiIpv4() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                Network active = cm.getActiveNetwork();
                LinkProperties lp = active != null ? cm.getLinkProperties(active) : null;
                if (lp != null) {
                    for (LinkAddress la : lp.getLinkAddresses()) {
                        InetAddress addr = la.getAddress();
                        if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                            return addr.getHostAddress();
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        try {
            String fallback = "";
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (nif == null || nif.isLoopback() || !nif.isUp()) continue;
                String name = nif.getName() != null ? nif.getName().toLowerCase() : "";
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        String host = addr.getHostAddress();
                        if (name.startsWith("wlan") || name.startsWith("wifi")) {
                            return host;
                        }
                        if (fallback.isEmpty() && host != null) {
                            fallback = host;
                        }
                    }
                }
            }
            return fallback;
        } catch (Exception ignored) {}
        return "";
    }

    private void ensurePermissionNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            NotificationChannel channel = new NotificationChannel(
                PERM_CHANNEL_ID,
                "Amethyst Companion Permissions",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Prompts when a companion feature needs an Android permission");
            manager.createNotificationChannel(channel);
        }
    }

    private void registerClipboardMonitor() {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                ClipboardManager manager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (manager == null) return;
                if (clipListener != null) {
                    manager.removePrimaryClipChangedListener(clipListener);
                }
                clipListener = () -> {
                    try {
                        if (!manager.hasPrimaryClip() || manager.getPrimaryClip() == null || manager.getPrimaryClip().getItemCount() == 0) {
                            return;
                        }
                        CharSequence seq = manager.getPrimaryClip().getItemAt(0).coerceToText(getContext());
                        String text = trim(seq != null ? seq.toString() : "", 100000);
                        if (text.isEmpty()) return;
                        if (text.equals(lastPcClipboardText) || text.equals(lastObservedClipboardText)) {
                            return;
                        }
                        lastObservedClipboardText = text;
                        JSONObject payload = new JSONObject();
                        payload.put("text", text);
                        enqueueLocalEvent("clipboard", payload);
                    } catch (Exception ignored) {
                        // Clipboard access may be restricted while backgrounded.
                    }
                };
                manager.addPrimaryClipChangedListener(clipListener);
            } catch (Exception ignored) {
                // Ignore listener setup failure.
            }
        });
    }

    private void unregisterClipboardMonitor() {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                ClipboardManager manager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (manager != null && clipListener != null) {
                    manager.removePrimaryClipChangedListener(clipListener);
                }
            } catch (Exception ignored) {
                // Ignore cleanup failure.
            }
        });
    }

    private Intent settingsIntentForPermission(String permission) {
        Intent intent;
        switch (permission) {
            case "notification_access":
            case "notifications":
                intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
                break;
            case "dnd":
                intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
                break;
            case "write":
                intent = new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                break;
            case "wifi":
                intent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? new Intent(Settings.Panel.ACTION_WIFI)
                    : new Intent(Settings.ACTION_WIFI_SETTINGS);
                break;
            case "bluetooth":
                intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                break;
            case "battery":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                } else {
                    intent = new Intent(Settings.ACTION_SETTINGS);
                }
                break;
            case "usage_access":
                intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
                break;
            case "accessibility":
                intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                break;
            case "wireless":
                intent = new Intent(
                    isDeveloperOptionsEnabled()
                        ? Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS
                        : Settings.ACTION_DEVICE_INFO_SETTINGS
                );
                break;
            case "files":
            case "all_files":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                } else {
                    intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                }
                break;
            default:
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                break;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return intent;
    }

    private void postPermissionNotification(String permission, String reason) {
        try {
            long now = SystemClock.elapsedRealtime();
            synchronized (lastPermNotifyMs) {
                Long prev = lastPermNotifyMs.get(permission);
                if (prev != null && (now - prev) < 60_000L) return;
                lastPermNotifyMs.put(permission, now);
            }
            ensurePermissionNotificationChannel();
        try {
            playPhoneSoundOnPc = getContext()
                .getSharedPreferences(SendToDeviceActivity.PREFS, Context.MODE_PRIVATE)
                .getBoolean("playPhoneSoundOnPc", true);
        } catch (Exception ignored) {}
            NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            String title;
            String defaultBody;
            switch (permission) {
                case "notification_access":
                case "notifications":
                    title = "Enable Notification Access";
                    defaultBody = "Tap to allow Amethyst to mirror and reply to notifications on your PC.";
                    break;
                case "dnd":
                    title = "Allow Do Not Disturb Control";
                    defaultBody = "Tap to let Amethyst toggle Do Not Disturb from your PC.";
                    break;
                case "write":
                    title = "Allow Screen Brightness Control";
                    defaultBody = "Tap to allow modifying system settings for brightness sync.";
                    break;
                case "camera":
                    title = "Camera Permission Needed";
                    defaultBody = "Tap to allow Amethyst to stream your phone camera to your PC.";
                    break;
                case "microphone":
                    title = "Microphone Permission Needed";
                    defaultBody = "Tap to allow Amethyst to stream phone mic audio to your PC.";
                    break;
                case "media":
                    title = "Photos & Media Permission Needed";
                    defaultBody = "Tap to allow browsing recent photos and files from your PC.";
                    break;
                case "wireless": {
                    boolean devOn = isDeveloperOptionsEnabled();
                    title = devOn ? "Enable Wireless Debugging" : "Unlock Developer Options";
                    defaultBody = devOn
                        ? "Tap to open Developer options and turn on Wireless debugging."
                        : "Tap to open About phone, then tap Build number 7 times.";
                    break;
                }
                default:
                    title = "Amethyst Companion Permission";
                    defaultBody = "Tap to grant requested Android permissions so sync features work.";
                    break;
            }
            String body = (reason != null && !reason.trim().isEmpty()) ? reason.trim() : defaultBody;
            Intent intent = settingsIntentForPermission(permission);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pendingIntent = PendingIntent.getActivity(getContext(), Math.abs(permission.hashCode()), intent, flags);
            NotificationCompat.Builder builder = new NotificationCompat.Builder(getContext(), PERM_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent);
            manager.notify(7100 + Math.abs(permission.hashCode() % 50), builder.build());
        } catch (Exception error) {
            Log.w(TAG, "permission notify failed: " + error.getMessage());
        }
    }

    private JSObject requestPermissionOrNotify(String permission, String reason) {
        List<String> runtimeList = new ArrayList<>();
        boolean promptAll = "all".equals(permission) || permission.isEmpty();
        if ((promptAll || "camera".equals(permission)) && !hasRuntimePermission(Manifest.permission.CAMERA)) {
            runtimeList.add(Manifest.permission.CAMERA);
        }
        if ((promptAll || "microphone".equals(permission)) && !hasRuntimePermission(Manifest.permission.RECORD_AUDIO)) {
            runtimeList.add(Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && (promptAll || "post_notifications".equals(permission))
            && !hasRuntimePermission(Manifest.permission.POST_NOTIFICATIONS)) {
            runtimeList.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && (promptAll || "bluetooth".equals(permission))
            && !hasRuntimePermission(Manifest.permission.BLUETOOTH_CONNECT)) {
            runtimeList.add(Manifest.permission.BLUETOOTH_CONNECT);
        }
        if (promptAll || "media".equals(permission)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (!hasRuntimePermission(Manifest.permission.READ_MEDIA_IMAGES)) {
                    runtimeList.add(Manifest.permission.READ_MEDIA_IMAGES);
                }
                if (!hasRuntimePermission(Manifest.permission.READ_MEDIA_VIDEO)) {
                    runtimeList.add(Manifest.permission.READ_MEDIA_VIDEO);
                }
            } else if (!hasRuntimePermission(Manifest.permission.READ_EXTERNAL_STORAGE)) {
                runtimeList.add(Manifest.permission.READ_EXTERNAL_STORAGE);
            }
        }
        if (promptAll || "sms_contacts".equals(permission) || "sms".equals(permission) || "contacts".equals(permission)) {
            if (!hasRuntimePermission(Manifest.permission.READ_SMS)) runtimeList.add(Manifest.permission.READ_SMS);
            if (!hasRuntimePermission(Manifest.permission.SEND_SMS)) runtimeList.add(Manifest.permission.SEND_SMS);
            if (!hasRuntimePermission(Manifest.permission.READ_CONTACTS)) runtimeList.add(Manifest.permission.READ_CONTACTS);
        }
        if (promptAll || "phone_calls".equals(permission) || "calls".equals(permission)) {
            if (!hasRuntimePermission(Manifest.permission.READ_CALL_LOG)) runtimeList.add(Manifest.permission.READ_CALL_LOG);
            if (!hasRuntimePermission(Manifest.permission.CALL_PHONE)) runtimeList.add(Manifest.permission.CALL_PHONE);
        }

        boolean runtimeDialogTriggered = false;
        if (!runtimeList.isEmpty() && getActivity() != null) {
            final String[] permsArray = runtimeList.toArray(new String[0]);
            new Handler(Looper.getMainLooper()).post(() -> {
                try {
                    if (runtimePermLauncher != null) {
                        runtimePermLauncher.launch(permsArray);
                    } else {
                        ActivityCompat.requestPermissions(getActivity(), permsArray, 7201);
                    }
                } catch (Exception ignored) {
                    // Fallback handled by notification below.
                }
            });
            runtimeDialogTriggered = true;
        }

        boolean notified = false;
        if ("wireless".equals(permission)) {
            postPermissionNotification("wireless", reason);
            notified = true;
            if (getActivity() != null) {
                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        getActivity().startActivity(settingsIntentForPermission("wireless"));
                    } catch (Exception ignored) {}
                });
            }
        } else if (!promptAll && ("notification_access".equals(permission) || "notifications".equals(permission) || "dnd".equals(permission) || "write".equals(permission) || !runtimeList.isEmpty())) {
            postPermissionNotification(permission, reason);
            notified = true;
        } else if (promptAll) {
            if (!notificationsEnabled()) {
                postPermissionNotification("notification_access", reason);
                notified = true;
            }
            if (!hasDndAccess()) {
                postPermissionNotification("dnd", reason);
                notified = true;
            }
            if (!canWriteSettings()) {
                postPermissionNotification("write", reason);
                notified = true;
            }
        }

        JSObject out = new JSObject();
        out.put("ok", true);
        out.put("requested", permission);
        out.put("runtimeDialogTriggered", runtimeDialogTriggered);
        out.put("notificationSent", notified);
        out.put("permissions", permissionsSummary());
        return out;
    }

    private JSObject listApps(Integer limit) {
        int cap = limit == null ? 600 : Math.max(1, Math.min(limit, 1000));
        JSArray items = new JSArray();
        try {
            PackageManager pm = getContext().getPackageManager();
            Map<String, JSObject> byPkg = new LinkedHashMap<>();

            Intent mainIntent = new Intent(Intent.ACTION_MAIN);
            mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = pm.queryIntentActivities(mainIntent, PackageManager.MATCH_ALL);
            for (ResolveInfo ri : resolved) {
                if (ri == null || ri.activityInfo == null || ri.activityInfo.packageName == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (byPkg.containsKey(pkg)) continue;
                ApplicationInfo ai = ri.activityInfo.applicationInfo;
                CharSequence label = ri.loadLabel(pm);
                if ((label == null || label.length() == 0) && ai != null) {
                    label = pm.getApplicationLabel(ai);
                }
                JSObject item = new JSObject();
                item.put("name", String.valueOf(label != null ? label : pkg));
                item.put("package", pkg);
                item.put("system", ai != null && (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0);
                byPkg.put(pkg, item);
            }

            List<ApplicationInfo> apps = pm.getInstalledApplications(PackageManager.MATCH_ALL);
            for (ApplicationInfo app : apps) {
                if (byPkg.containsKey(app.packageName)) continue;
                if (pm.getLaunchIntentForPackage(app.packageName) == null) continue;
                JSObject item = new JSObject();
                item.put("name", String.valueOf(pm.getApplicationLabel(app)));
                item.put("package", app.packageName);
                item.put("system", (app.flags & ApplicationInfo.FLAG_SYSTEM) != 0);
                byPkg.put(app.packageName, item);
            }

            List<JSObject> sorted = new ArrayList<>(byPkg.values());
            sorted.sort((a, b) -> String.valueOf(a.optString("name", "")).compareToIgnoreCase(String.valueOf(b.optString("name", ""))));
            for (JSObject item : sorted) {
                if (items.length() >= cap) break;
                items.put(item);
            }
        } catch (Exception error) {
            Log.w(TAG, "apps.list failed: " + error.getMessage());
        }
        JSObject out = new JSObject();
        out.put("items", items);
        return out;
    }

    private JSObject listAppIcons(String packagesCsv) {
        JSObject icons = new JSObject();
        if (packagesCsv != null && !packagesCsv.trim().isEmpty()) {
            PackageManager pm = getContext().getPackageManager();
            String[] pkgs = packagesCsv.split(",");
            Bitmap.CompressFormat fmt = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? Bitmap.CompressFormat.WEBP_LOSSY
                : Bitmap.CompressFormat.WEBP;
            int count = 0;
            for (String raw : pkgs) {
                if (count >= 48) break;
                String pkg = raw.trim();
                if (pkg.isEmpty()) continue;
                try {
                    Drawable dr = pm.getApplicationIcon(pkg);
                    Bitmap bmp = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888);
                    Canvas canvas = new Canvas(bmp);
                    dr.setBounds(0, 0, 64, 64);
                    dr.draw(canvas);
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    bmp.compress(fmt, 82, baos);
                    bmp.recycle();
                    icons.put(pkg, "data:image/webp;base64," + android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP));
                    count++;
                } catch (Exception ignored) {}
            }
        }
        JSObject out = new JSObject();
        out.put("icons", icons);
        return out;
    }

    private boolean isProcessInForeground() {
        try {
            android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return false;
            List<android.app.ActivityManager.RunningAppProcessInfo> procs = am.getRunningAppProcesses();
            if (procs == null) return false;
            String myPkg = getContext().getPackageName();
            for (android.app.ActivityManager.RunningAppProcessInfo proc : procs) {
                if (proc != null && myPkg.equals(proc.processName)) {
                    return proc.importance == android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
                        || proc.importance == android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    private void postAppLaunchNotification(String pkg, String appLabel, Intent launch) {
        try {
            ensurePermissionNotificationChannel();
            NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = PendingIntent.getActivity(getContext(), Math.abs(pkg.hashCode()), launch, piFlags);
            NotificationCompat.Builder builder = new NotificationCompat.Builder(getContext(), PERM_CHANNEL_ID)
                .setSmallIcon(R.drawable.amethyst_mark)
                .setContentTitle("Open " + appLabel)
                .setContentText("Tap to launch " + appLabel + " on this phone")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi);
            manager.notify(4200 + Math.abs(pkg.hashCode() % 500), builder.build());
        } catch (Exception ignored) {}
    }

    private JSObject launchApp(String pkg) throws Exception {
        if (pkg == null || pkg.trim().isEmpty()) throw new Exception("Package required");
        String cleanPkg = pkg.trim();
        PackageManager pm = getContext().getPackageManager();
        Intent launch = pm.getLaunchIntentForPackage(cleanPkg);
        if (launch == null) throw new Exception("App cannot be launched: " + cleanPkg);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);

        String appLabel = cleanPkg;
        try {
            ApplicationInfo ai = pm.getApplicationInfo(cleanPkg, 0);
            CharSequence lbl = pm.getApplicationLabel(ai);
            if (lbl != null && lbl.length() > 0) appLabel = lbl.toString();
        } catch (Exception ignored) {}

        String launchedVia = "direct";
        boolean backgroundRestricted = false;
        AmethystAccessibilityService acc = AmethystAccessibilityService.getInstance();
        if (acc != null) {
            acc.startActivity(launch);
            launchedVia = "accessibility";
        } else {
            boolean canBgStart = isProcessInForeground()
                || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && Settings.canDrawOverlays(getContext()));
            try {
                getContext().startActivity(launch);
            } catch (Exception err) {
                if (!canBgStart) {
                    postAppLaunchNotification(cleanPkg, appLabel, launch);
                    launchedVia = "notification";
                    backgroundRestricted = true;
                } else {
                    throw err;
                }
            }
            if (!canBgStart) {
                postAppLaunchNotification(cleanPkg, appLabel, launch);
                launchedVia = "notification";
                backgroundRestricted = true;
            }
        }

        JSObject out = new JSObject();
        out.put("ok", true);
        out.put("package", cleanPkg);
        out.put("launchedVia", launchedVia);
        out.put("backgroundRestricted", backgroundRestricted);
        return out;
    }

    private static String normalizePhotoFolder(String bucket, String relativePath) {
        String b = bucket != null ? bucket.trim() : "";
        String rel = relativePath != null ? relativePath.trim() : "";
        if ("Download".equalsIgnoreCase(b)
            || "Downloads".equalsIgnoreCase(b)
            || rel.equalsIgnoreCase("Download/")
            || rel.equalsIgnoreCase("Downloads/")
            || rel.toLowerCase(java.util.Locale.US).startsWith("download/")) {
            return "Downloads";
        }
        return b;
    }

    private static boolean albumMatchesFilter(String folder, String rawBucket, String relativePath, String wantedAlbum) {
        if (wantedAlbum == null || wantedAlbum.isEmpty()) return true;
        String w = wantedAlbum.trim();
        if ("Downloads".equalsIgnoreCase(w) || "Download".equalsIgnoreCase(w)) {
            return "Downloads".equalsIgnoreCase(folder)
                || "Download".equalsIgnoreCase(rawBucket)
                || "Downloads".equalsIgnoreCase(rawBucket)
                || (relativePath != null && relativePath.toLowerCase(java.util.Locale.US).startsWith("download/"));
        }
        return w.equalsIgnoreCase(folder) || w.equalsIgnoreCase(rawBucket);
    }

    private JSObject listPhotos(Integer limit, Integer offset, String albumFilter) {
        int cap = limit == null ? 120 : Math.max(1, Math.min(limit, 1000));
        int skip = offset == null ? 0 : Math.max(0, Math.min(offset, 100_000));
        JSArray items = new JSArray();
        JSArray albumList = new JSArray();
        boolean imgOk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? hasRuntimePermission(Manifest.permission.READ_MEDIA_IMAGES)
            : hasRuntimePermission(Manifest.permission.READ_EXTERNAL_STORAGE);
        boolean vidOk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? hasRuntimePermission(Manifest.permission.READ_MEDIA_VIDEO)
            : hasRuntimePermission(Manifest.permission.READ_EXTERNAL_STORAGE);
        boolean partialOk = Build.VERSION.SDK_INT >= 34
            && !imgOk
            && !vidOk
            && hasRuntimePermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED");
        if (partialOk) {
            imgOk = true;
            vidOk = true;
        }
        if (!imgOk && !vidOk) {
            postPermissionNotification("media", "Open Amethyst App Settings -> Permissions -> Photos and videos and choose Always allow all.");
            JSObject denied = new JSObject();
            denied.put("items", items);
            denied.put("albums", albumList);
            denied.put("total", 0);
            denied.put("filteredTotal", 0);
            denied.put("offset", skip);
            denied.put("hasMore", false);
            denied.put("limited", false);
            denied.put("mediaFull", false);
            denied.put("requiresPermission", "media");
            return denied;
        }
        final class PhotoScanRow {
            final long idNum;
            final String id;
            final String name;
            final long size;
            final long tsMs;
            final String rawBucket;
            final String folder;
            final String relativePath;
            final String kind;
            final int width;
            final int height;
            final long durationMs;
            final String contentUri;

            PhotoScanRow(
                long idNum, String name, long size, long tsMs, String rawBucket,
                String folder, String relativePath, String kind, int width, int height,
                long durationMs, String contentUri
            ) {
                this.idNum = idNum;
                this.id = String.valueOf(idNum);
                this.name = name;
                this.size = size;
                this.tsMs = tsMs;
                this.rawBucket = rawBucket;
                this.folder = folder;
                this.relativePath = relativePath;
                this.kind = kind;
                this.width = width;
                this.height = height;
                this.durationMs = durationMs;
                this.contentUri = contentUri;
            }
        }

        List<PhotoScanRow> merged = new ArrayList<>();
        Map<String, Integer> counts = new LinkedHashMap<>();
        Map<String, String> rawBucketByFolder = new LinkedHashMap<>();
        Map<String, String> coverIdByFolder = new LinkedHashMap<>();
        Map<String, Long> coverTsByFolder = new LinkedHashMap<>();
        int totalCount = 0;
        String wantedAlbum = albumFilter == null ? "" : albumFilter.trim();
        final boolean hasQ = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;

        if (imgOk) {
            List<String> imgCols = new ArrayList<>();
            imgCols.add(MediaStore.Images.Media._ID);
            imgCols.add(MediaStore.Images.Media.DISPLAY_NAME);
            imgCols.add(MediaStore.Images.Media.SIZE);
            imgCols.add(MediaStore.Images.Media.DATE_MODIFIED);
            imgCols.add(MediaStore.MediaColumns.DATE_TAKEN);
            imgCols.add(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
            imgCols.add(MediaStore.MediaColumns.WIDTH);
            imgCols.add(MediaStore.MediaColumns.HEIGHT);
            if (hasQ) {
                imgCols.add(MediaStore.MediaColumns.RELATIVE_PATH);
            }
            String[] imgProj = imgCols.toArray(new String[0]);
            try (Cursor cursor = getContext().getContentResolver().query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                imgProj,
                null,
                null,
                MediaStore.Images.Media.DATE_MODIFIED + " DESC"
            )) {
                if (cursor != null) {
                    int idCol = cursor.getColumnIndex(MediaStore.Images.Media._ID);
                    int nameCol = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME);
                    int sizeCol = cursor.getColumnIndex(MediaStore.Images.Media.SIZE);
                    int dateCol = cursor.getColumnIndex(MediaStore.Images.Media.DATE_MODIFIED);
                    int takenCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_TAKEN);
                    int bucketCol = cursor.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
                    int widthCol = cursor.getColumnIndex(MediaStore.MediaColumns.WIDTH);
                    int heightCol = cursor.getColumnIndex(MediaStore.MediaColumns.HEIGHT);
                    int relCol = hasQ ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH) : -1;
                    while (cursor.moveToNext()) {
                        totalCount++;
                        String rawBucket = bucketCol >= 0 && cursor.getString(bucketCol) != null
                            ? cursor.getString(bucketCol)
                            : "Other";
                        String relativePath = relCol >= 0 && cursor.getString(relCol) != null
                            ? cursor.getString(relCol)
                            : "";
                        String folder = normalizePhotoFolder(rawBucket, relativePath);
                        if (folder.isEmpty()) folder = "Other";
                        counts.put(folder, counts.getOrDefault(folder, 0) + 1);
                        if (!rawBucketByFolder.containsKey(folder)) {
                            rawBucketByFolder.put(folder, rawBucket);
                        }
                        long mediaId = idCol >= 0 ? cursor.getLong(idCol) : 0L;
                        long modSec = dateCol >= 0 ? cursor.getLong(dateCol) : 0L;
                        long dateTaken = takenCol >= 0 ? cursor.getLong(takenCol) : 0L;
                        long tsMs = dateTaken > 0L ? dateTaken : modSec * 1000L;
                        Long prevCoverTs = coverTsByFolder.get(folder);
                        if (prevCoverTs == null || tsMs > prevCoverTs) {
                            coverTsByFolder.put(folder, tsMs);
                            coverIdByFolder.put(folder, String.valueOf(mediaId));
                        }
                        if (!albumMatchesFilter(folder, rawBucket, relativePath, wantedAlbum)) continue;
                        merged.add(new PhotoScanRow(
                            mediaId,
                            nameCol >= 0 && cursor.getString(nameCol) != null ? cursor.getString(nameCol) : "photo",
                            sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L,
                            tsMs,
                            rawBucket,
                            folder,
                            relativePath,
                            "image",
                            widthCol >= 0 ? cursor.getInt(widthCol) : 0,
                            heightCol >= 0 ? cursor.getInt(heightCol) : 0,
                            0L,
                            ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, mediaId).toString()
                        ));
                    }
                }
            } catch (Exception error) {
                Log.w(TAG, "photos.list images failed: " + error.getMessage());
            }
        }

        if (vidOk) {
            List<String> vidCols = new ArrayList<>();
            vidCols.add(MediaStore.Video.Media._ID);
            vidCols.add(MediaStore.Video.Media.DISPLAY_NAME);
            vidCols.add(MediaStore.Video.Media.SIZE);
            vidCols.add(MediaStore.Video.Media.DATE_MODIFIED);
            vidCols.add(MediaStore.MediaColumns.DATE_TAKEN);
            vidCols.add(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
            vidCols.add(MediaStore.MediaColumns.WIDTH);
            vidCols.add(MediaStore.MediaColumns.HEIGHT);
            vidCols.add(MediaStore.Video.VideoColumns.DURATION);
            if (hasQ) {
                vidCols.add(MediaStore.MediaColumns.RELATIVE_PATH);
            }
            String[] vidProj = vidCols.toArray(new String[0]);
            try (Cursor cursor = getContext().getContentResolver().query(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                vidProj,
                null,
                null,
                MediaStore.Video.Media.DATE_MODIFIED + " DESC"
            )) {
                if (cursor != null) {
                    int idCol = cursor.getColumnIndex(MediaStore.Video.Media._ID);
                    int nameCol = cursor.getColumnIndex(MediaStore.Video.Media.DISPLAY_NAME);
                    int sizeCol = cursor.getColumnIndex(MediaStore.Video.Media.SIZE);
                    int dateCol = cursor.getColumnIndex(MediaStore.Video.Media.DATE_MODIFIED);
                    int takenCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_TAKEN);
                    int bucketCol = cursor.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
                    int widthCol = cursor.getColumnIndex(MediaStore.MediaColumns.WIDTH);
                    int heightCol = cursor.getColumnIndex(MediaStore.MediaColumns.HEIGHT);
                    int durCol = cursor.getColumnIndex(MediaStore.Video.VideoColumns.DURATION);
                    int relCol = hasQ ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH) : -1;
                    while (cursor.moveToNext()) {
                        totalCount++;
                        String rawBucket = bucketCol >= 0 && cursor.getString(bucketCol) != null
                            ? cursor.getString(bucketCol)
                            : "Videos";
                        String relativePath = relCol >= 0 && cursor.getString(relCol) != null
                            ? cursor.getString(relCol)
                            : "";
                        String folder = normalizePhotoFolder(rawBucket, relativePath);
                        if (folder.isEmpty()) folder = "Videos";
                        counts.put(folder, counts.getOrDefault(folder, 0) + 1);
                        if (!rawBucketByFolder.containsKey(folder)) {
                            rawBucketByFolder.put(folder, rawBucket);
                        }
                        long mediaId = idCol >= 0 ? cursor.getLong(idCol) : 0L;
                        long modSec = dateCol >= 0 ? cursor.getLong(dateCol) : 0L;
                        long dateTaken = takenCol >= 0 ? cursor.getLong(takenCol) : 0L;
                        long tsMs = dateTaken > 0L ? dateTaken : modSec * 1000L;
                        Long prevCoverTs = coverTsByFolder.get(folder);
                        if (prevCoverTs == null || tsMs > prevCoverTs) {
                            coverTsByFolder.put(folder, tsMs);
                            coverIdByFolder.put(folder, String.valueOf(mediaId));
                        }
                        if (!albumMatchesFilter(folder, rawBucket, relativePath, wantedAlbum)) continue;
                        merged.add(new PhotoScanRow(
                            mediaId,
                            nameCol >= 0 && cursor.getString(nameCol) != null ? cursor.getString(nameCol) : "video",
                            sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L,
                            tsMs,
                            rawBucket,
                            folder,
                            relativePath,
                            "video",
                            widthCol >= 0 ? cursor.getInt(widthCol) : 0,
                            heightCol >= 0 ? cursor.getInt(heightCol) : 0,
                            durCol >= 0 ? cursor.getLong(durCol) : 0L,
                            ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, mediaId).toString()
                        ));
                    }
                }
            } catch (Exception error) {
                Log.w(TAG, "photos.list videos failed: " + error.getMessage());
            }
        }

        merged.sort((a, b) -> {
            int cmp = Long.compare(b.tsMs, a.tsMs);
            if (cmp != 0) return cmp;
            return Long.compare(b.idNum, a.idNum);
        });
        int filteredTotal = merged.size();
        int end = Math.min(skip + cap, filteredTotal);
        for (int i = skip; i < end; i++) {
            PhotoScanRow row = merged.get(i);
            JSObject jsRow = new JSObject();
            jsRow.put("id", row.id);
            jsRow.put("name", row.name);
            jsRow.put("size", row.size);
            jsRow.put("modified", row.tsMs);
            jsRow.put("dateTaken", row.tsMs);
            jsRow.put("bucket", row.rawBucket);
            jsRow.put("folder", row.folder);
            jsRow.put("relativePath", row.relativePath);
            jsRow.put("kind", row.kind);
            jsRow.put("width", row.width);
            jsRow.put("height", row.height);
            jsRow.put("durationMs", row.durationMs);
            jsRow.put("contentUri", row.contentUri);
            items.put(jsRow);
        }
        List<Map.Entry<String, Integer>> albumEntries = new ArrayList<>(counts.entrySet());
        albumEntries.sort((a, b) -> Integer.compare(b.getValue(), a.getValue()));
        for (Map.Entry<String, Integer> entry : albumEntries) {
            JSObject alb = new JSObject();
            String folderName = entry.getKey();
            alb.put("name", folderName);
            alb.put("bucket", rawBucketByFolder.getOrDefault(folderName, folderName));
            alb.put("count", entry.getValue());
            String coverId = coverIdByFolder.get(folderName);
            if (coverId != null) alb.put("coverId", coverId);
            albumList.put(alb);
        }

        JSObject out = new JSObject();
        out.put("items", items);
        out.put("albums", albumList);
        out.put("total", totalCount);
        out.put("filteredTotal", filteredTotal);
        out.put("offset", skip);
        out.put("hasMore", end < filteredTotal);
        out.put("limited", partialOk);
        out.put("mediaFull", !partialOk);
        return out;
    }

    private JSObject photoThumbnail(String idStr, Integer sizeArg) {
        JSObject out = new JSObject();
        int maxSide = sizeArg == null ? 240 : Math.max(64, Math.min(sizeArg, 512));
        boolean mediaOk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? (hasRuntimePermission(Manifest.permission.READ_MEDIA_IMAGES)
                || hasRuntimePermission(Manifest.permission.READ_MEDIA_VIDEO)
                || (Build.VERSION.SDK_INT >= 34 && hasRuntimePermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED")))
            : hasRuntimePermission(Manifest.permission.READ_EXTERNAL_STORAGE);
        if (!mediaOk || idStr == null || idStr.isEmpty()) {
            out.put("ok", false);
            return out;
        }
        try {
            long mediaId = Long.parseLong(idStr);
            Bitmap bmp = null;
            for (Uri baseUri : new Uri[]{MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI}) {
                Uri uri = ContentUris.withAppendedId(baseUri, mediaId);
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        bmp = getContext().getContentResolver().loadThumbnail(uri, new android.util.Size(maxSide, maxSide), null);
                    } else if (baseUri.equals(MediaStore.Images.Media.EXTERNAL_CONTENT_URI)) {
                        try (InputStream is = getContext().getContentResolver().openInputStream(uri)) {
                            BitmapFactory.Options opts = new BitmapFactory.Options();
                            opts.inSampleSize = 4;
                            bmp = BitmapFactory.decodeStream(is, null, opts);
                        }
                    }
                    if (bmp != null) break;
                } catch (Exception ignored) {}
            }
            if (bmp != null) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.JPEG, 80, baos);
                bmp.recycle();
                out.put("ok", true);
                out.put("dataUrl", "data:image/jpeg;base64," + android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP));
                return out;
            }
        } catch (Exception err) {
            Log.w(TAG, "photoThumbnail failed: " + err.getMessage());
        }
        out.put("ok", false);
        return out;
    }

    private JSObject readPhotoBytes(String idStr) {
        JSObject out = new JSObject();
        boolean mediaOk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? (hasRuntimePermission(Manifest.permission.READ_MEDIA_IMAGES)
                || hasRuntimePermission(Manifest.permission.READ_MEDIA_VIDEO)
                || (Build.VERSION.SDK_INT >= 34 && hasRuntimePermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED")))
            : hasRuntimePermission(Manifest.permission.READ_EXTERNAL_STORAGE);
        if (!mediaOk || idStr == null || idStr.trim().isEmpty()) {
            out.put("ok", false);
            return out;
        }
        try {
            long mediaId = Long.parseLong(idStr.trim());
            ContentResolver cr = getContext().getContentResolver();
            for (Uri baseUri : new Uri[]{MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI}) {
                Uri uri = ContentUris.withAppendedId(baseUri, mediaId);
                String mime = cr.getType(uri);
                try (InputStream is = cr.openInputStream(uri)) {
                    if (is == null) continue;
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int total = 0;
                    int read;
                    while ((read = is.read(buf)) != -1) {
                        total += read;
                        if (total > 24 * 1024 * 1024) {
                            out.put("ok", false);
                            out.put("error", "Photo too large");
                            return out;
                        }
                        baos.write(buf, 0, read);
                    }
                    String name = "photo_" + mediaId + ".jpg";
                    try (Cursor c = cr.query(uri, new String[]{MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null)) {
                        if (c != null && c.moveToFirst() && c.getString(0) != null) {
                            name = c.getString(0);
                        }
                    } catch (Exception ignored) {}
                    out.put("ok", true);
                    out.put("name", name);
                    out.put("mime", mime != null ? mime : "image/jpeg");
                    out.put("base64", android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP));
                    return out;
                } catch (Exception ignored) {}
            }
        } catch (Exception err) {
            Log.w(TAG, "photos.read failed: " + err.getMessage());
        }
        out.put("ok", false);
        return out;
    }

    private JSObject listSmsThreads(Integer limit, Integer offset) {
        JSObject out = new JSObject();
        JSArray items = new JSArray();
        if (!hasRuntimePermission(Manifest.permission.READ_SMS)) {
            out.put("items", items);
            out.put("hasMore", false);
            out.put("requiresPermission", "sms");
            return out;
        }
        int cap = limit == null ? 100 : Math.max(1, Math.min(limit, 200));
        int skip = offset == null ? 0 : Math.max(0, offset);
        boolean hasMore = false;
        Map<String, JSONObject> threads = new LinkedHashMap<>();
        try (Cursor cursor = getContext().getContentResolver().query(
            Telephony.Sms.CONTENT_URI,
            new String[]{Telephony.Sms.THREAD_ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.TYPE, Telephony.Sms.READ},
            null,
            null,
            Telephony.Sms.DATE + " DESC"
        )) {
            if (cursor != null) {
                int thCol = cursor.getColumnIndex(Telephony.Sms.THREAD_ID);
                int addrCol = cursor.getColumnIndex(Telephony.Sms.ADDRESS);
                int bodyCol = cursor.getColumnIndex(Telephony.Sms.BODY);
                int dateCol = cursor.getColumnIndex(Telephony.Sms.DATE);
                int readCol = cursor.getColumnIndex(Telephony.Sms.READ);
                int distinctSeen = 0;
                java.util.HashSet<String> seenTids = new java.util.HashSet<>();
                while (cursor.moveToNext()) {
                    String tid = thCol >= 0 ? String.valueOf(cursor.getLong(thCol)) : "";
                    if (tid.isEmpty() || !seenTids.add(tid)) continue;
                    if (distinctSeen < skip) {
                        distinctSeen++;
                        continue;
                    }
                    if (threads.size() >= cap) {
                        hasMore = true;
                        break;
                    }
                    JSONObject row = new JSONObject();
                    row.put("threadId", tid);
                    row.put("address", addrCol >= 0 ? cursor.getString(addrCol) : "");
                    row.put("body", trim(bodyCol >= 0 ? cursor.getString(bodyCol) : "", 300));
                    row.put("date", dateCol >= 0 ? cursor.getLong(dateCol) : 0L);
                    row.put("unread", readCol >= 0 && cursor.getInt(readCol) == 0);
                    threads.put(tid, row);
                    distinctSeen++;
                }
            }
        } catch (Exception err) {
            Log.w(TAG, "sms.threads failed: " + err.getMessage());
        }
        for (JSONObject row : threads.values()) {
            items.put(jsonToJs(row));
        }
        out.put("items", items);
        out.put("hasMore", hasMore);
        return out;
    }

    private String readMmsBodyText(ContentResolver cr, long mmsId) {
        StringBuilder sb = new StringBuilder();
        try (Cursor partCursor = cr.query(
            Uri.parse("content://mms/part"),
            new String[]{"_id", "ct", "text"},
            "mid = ?",
            new String[]{String.valueOf(mmsId)},
            null
        )) {
            if (partCursor != null) {
                int ctCol = partCursor.getColumnIndex("ct");
                int textCol = partCursor.getColumnIndex("text");
                while (partCursor.moveToNext()) {
                    String ct = ctCol >= 0 ? partCursor.getString(ctCol) : "";
                    if ("text/plain".equalsIgnoreCase(ct)) {
                        String t = textCol >= 0 ? partCursor.getString(textCol) : null;
                        if (t != null && !t.trim().isEmpty()) {
                            if (sb.length() > 0) sb.append('\n');
                            sb.append(t.trim());
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return sb.toString();
    }

    private JSObject listSmsMessages(String threadId, Integer limit, Integer offset) {
        JSObject out = new JSObject();
        JSArray items = new JSArray();
        if (!hasRuntimePermission(Manifest.permission.READ_SMS) || threadId == null || threadId.isEmpty()) {
            out.put("items", items);
            out.put("hasMore", false);
            return out;
        }
        int cap = limit == null ? 150 : Math.max(1, Math.min(limit, 300));
        int skip = offset == null ? 0 : Math.max(0, offset);
        int targetFetch = skip + cap + 1;
        final class MsgRow {
            final String id;
            final String body;
            final long date;
            final String direction;
            MsgRow(String id, String body, long date, String direction) {
                this.id = id;
                this.body = body;
                this.date = date;
                this.direction = direction;
            }
        }
        List<MsgRow> combined = new ArrayList<>();
        ContentResolver cr = getContext().getContentResolver();
        try (Cursor cursor = cr.query(
            Telephony.Sms.CONTENT_URI,
            new String[]{Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.TYPE},
            Telephony.Sms.THREAD_ID + " = ?",
            new String[]{threadId},
            Telephony.Sms.DATE + " DESC"
        )) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndex(Telephony.Sms._ID);
                int bodyCol = cursor.getColumnIndex(Telephony.Sms.BODY);
                int dateCol = cursor.getColumnIndex(Telephony.Sms.DATE);
                int typeCol = cursor.getColumnIndex(Telephony.Sms.TYPE);
                while (cursor.moveToNext() && combined.size() < targetFetch) {
                    int t = typeCol >= 0 ? cursor.getInt(typeCol) : 1;
                    combined.add(new MsgRow(
                        idCol >= 0 ? String.valueOf(cursor.getLong(idCol)) : "",
                        trim(bodyCol >= 0 ? cursor.getString(bodyCol) : "", 2000),
                        dateCol >= 0 ? cursor.getLong(dateCol) : 0L,
                        t == Telephony.Sms.MESSAGE_TYPE_SENT ? "out" : "in"
                    ));
                }
            }
        } catch (Exception err) {
            Log.w(TAG, "sms.messages failed: " + err.getMessage());
        }

        // Include MMS text messages from the same thread so past MMS history is visible.
        try (Cursor mmsCursor = cr.query(
            Telephony.Mms.CONTENT_URI,
            new String[]{Telephony.Mms._ID, Telephony.Mms.DATE, Telephony.Mms.MESSAGE_BOX},
            Telephony.Mms.THREAD_ID + " = ?",
            new String[]{threadId},
            Telephony.Mms.DATE + " DESC"
        )) {
            if (mmsCursor != null) {
                int idCol = mmsCursor.getColumnIndex(Telephony.Mms._ID);
                int dateCol = mmsCursor.getColumnIndex(Telephony.Mms.DATE);
                int boxCol = mmsCursor.getColumnIndex(Telephony.Mms.MESSAGE_BOX);
                int mmsReadCount = 0;
                while (mmsCursor.moveToNext() && mmsReadCount < targetFetch) {
                    mmsReadCount++;
                    long mmsId = idCol >= 0 ? mmsCursor.getLong(idCol) : 0L;
                    long sec = dateCol >= 0 ? mmsCursor.getLong(dateCol) : 0L;
                    int box = boxCol >= 0 ? mmsCursor.getInt(boxCol) : Telephony.Mms.MESSAGE_BOX_INBOX;
                    String mmsText = readMmsBodyText(cr, mmsId);
                    if (mmsText.isEmpty()) mmsText = "[Media message]";
                    combined.add(new MsgRow(
                        "mms-" + mmsId,
                        trim(mmsText, 2000),
                        sec * 1000L,
                        box == Telephony.Mms.MESSAGE_BOX_SENT ? "out" : "in"
                    ));
                }
            }
        } catch (Exception ignored) {}

        combined.sort((a, b) -> Long.compare(b.date, a.date));
        boolean hasMore = combined.size() > skip + cap;
        int end = Math.min(skip + cap, combined.size());
        for (int i = skip; i < end; i++) {
            MsgRow row = combined.get(i);
            JSObject jsRow = new JSObject();
            jsRow.put("id", row.id);
            jsRow.put("body", row.body);
            jsRow.put("date", row.date);
            jsRow.put("direction", row.direction);
            items.put(jsRow);
        }
        out.put("items", items);
        out.put("hasMore", hasMore);
        return out;
    }

    private JSObject sendSmsMessage(String address, String text) throws Exception {
        if (!hasRuntimePermission(Manifest.permission.SEND_SMS)) {
            throw new Exception("SEND_SMS permission is not granted");
        }
        if (address == null || address.trim().isEmpty() || text == null || text.trim().isEmpty()) {
            throw new Exception("Address and text are required");
        }
        SmsManager sms = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            ? getContext().getSystemService(SmsManager.class)
            : SmsManager.getDefault();
        if (sms == null) throw new Exception("SMS service unavailable");
        ArrayList<String> parts = sms.divideMessage(text);
        sms.sendMultipartTextMessage(address.trim(), null, parts, null, null);
        JSObject out = new JSObject();
        out.put("ok", true);
        return out;
    }

    private JSObject listContacts(Integer limit) {
        JSObject out = new JSObject();
        JSArray items = new JSArray();
        if (!hasRuntimePermission(Manifest.permission.READ_CONTACTS)) {
            out.put("items", items);
            out.put("requiresPermission", "contacts");
            return out;
        }
        int cap = limit == null ? 120 : Math.max(1, Math.min(limit, 200));
        try (Cursor cursor = getContext().getContentResolver().query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            new String[]{
                ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                ContactsContract.CommonDataKinds.Phone.NUMBER,
            },
            null,
            null,
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC"
        )) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID);
                int nameCol = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                int numCol = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                while (cursor.moveToNext() && items.length() < cap) {
                    JSObject row = new JSObject();
                    row.put("id", idCol >= 0 ? String.valueOf(cursor.getLong(idCol)) : "");
                    row.put("name", nameCol >= 0 ? cursor.getString(nameCol) : "");
                    row.put("number", numCol >= 0 ? cursor.getString(numCol) : "");
                    items.put(row);
                }
            }
        } catch (Exception err) {
            Log.w(TAG, "contacts.list failed: " + err.getMessage());
        }
        out.put("items", items);
        return out;
    }

    private JSObject listRecentCalls(Integer limit) {
        JSObject out = new JSObject();
        JSArray items = new JSArray();
        if (!hasRuntimePermission(Manifest.permission.READ_CALL_LOG)) {
            out.put("items", items);
            out.put("requiresPermission", "call_log");
            return out;
        }
        int cap = limit == null ? 30 : Math.max(1, Math.min(limit, 50));
        try (Cursor cursor = getContext().getContentResolver().query(
            CallLog.Calls.CONTENT_URI,
            new String[]{CallLog.Calls._ID, CallLog.Calls.CACHED_NAME, CallLog.Calls.NUMBER, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION},
            null,
            null,
            CallLog.Calls.DATE + " DESC"
        )) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndex(CallLog.Calls._ID);
                int nameCol = cursor.getColumnIndex(CallLog.Calls.CACHED_NAME);
                int numCol = cursor.getColumnIndex(CallLog.Calls.NUMBER);
                int typeCol = cursor.getColumnIndex(CallLog.Calls.TYPE);
                int dateCol = cursor.getColumnIndex(CallLog.Calls.DATE);
                int durCol = cursor.getColumnIndex(CallLog.Calls.DURATION);
                while (cursor.moveToNext() && items.length() < cap) {
                    int callType = typeCol >= 0 ? cursor.getInt(typeCol) : CallLog.Calls.INCOMING_TYPE;
                    JSObject row = new JSObject();
                    row.put("id", idCol >= 0 ? String.valueOf(cursor.getLong(idCol)) : "");
                    row.put("name", nameCol >= 0 ? cursor.getString(nameCol) : "");
                    row.put("number", numCol >= 0 ? cursor.getString(numCol) : "");
                    row.put("direction", callType == CallLog.Calls.OUTGOING_TYPE ? "outgoing" : "incoming");
                    row.put("missed", callType == CallLog.Calls.MISSED_TYPE);
                    row.put("date", dateCol >= 0 ? cursor.getLong(dateCol) : 0L);
                    row.put("duration", durCol >= 0 ? cursor.getLong(durCol) : 0L);
                    items.put(row);
                }
            }
        } catch (Exception err) {
            Log.w(TAG, "calls.recents failed: " + err.getMessage());
        }
        out.put("items", items);
        return out;
    }

    private JSObject dialCall(String number) {
        JSObject out = new JSObject();
        if (number == null || number.trim().isEmpty()) {
            out.put("ok", false);
            return out;
        }
        String clean = number.trim();
        boolean canDirectCall = hasRuntimePermission(Manifest.permission.CALL_PHONE);
        Intent intent = new Intent(canDirectCall ? Intent.ACTION_CALL : Intent.ACTION_DIAL);
        intent.setData(Uri.parse("tel:" + Uri.encode(clean)));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        out.put("ok", true);
        out.put("direct", canDirectCall);
        return out;
    }

    private void registerStateBroadcastReceiver() {
        if (stateReceiver == null) {
            stateReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    notifyEventsAvailable();
                }
            };
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_BATTERY_CHANGED);
            filter.addAction(WifiManager.WIFI_STATE_CHANGED_ACTION);
            filter.addAction(android.bluetooth.BluetoothAdapter.ACTION_STATE_CHANGED);
            filter.addAction(android.net.ConnectivityManager.CONNECTIVITY_ACTION);
            filter.addAction("android.media.VOLUME_CHANGED_ACTION");
            filter.addAction(AudioManager.RINGER_MODE_CHANGED_ACTION);
            filter.addAction(NotificationManager.ACTION_INTERRUPTION_FILTER_CHANGED);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    getContext().registerReceiver(stateReceiver, filter, Context.RECEIVER_EXPORTED);
                } else {
                    getContext().registerReceiver(stateReceiver, filter);
                }
            } catch (Exception ignored) {
                stateReceiver = null;
            }
        }
        if (brightnessObserver == null) {
            try {
                brightnessObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
                    @Override
                    public void onChange(boolean selfChange) {
                        notifyEventsAvailable();
                    }
                };
                getContext().getContentResolver().registerContentObserver(
                    Settings.System.getUriFor(Settings.System.SCREEN_BRIGHTNESS),
                    false,
                    brightnessObserver
                );
            } catch (Exception ignored) {
                brightnessObserver = null;
            }
        }
        if (torchCallback == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                CameraManager cam = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
                if (cam != null) {
                    torchCallback = new CameraManager.TorchCallback() {
                        @Override
                        public void onTorchModeChanged(String cameraId, boolean enabled) {
                            flashEnabled = enabled;
                            notifyEventsAvailable();
                        }
                    };
                    cam.registerTorchCallback(torchCallback, new Handler(Looper.getMainLooper()));
                }
            } catch (Exception ignored) {
                torchCallback = null;
            }
        }
    }

    private void unregisterStateBroadcastReceiver() {
        if (stateReceiver != null) {
            try {
                getContext().unregisterReceiver(stateReceiver);
            } catch (Exception ignored) {
                // Already unregistered.
            }
            stateReceiver = null;
        }
        if (brightnessObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(brightnessObserver);
            } catch (Exception ignored) {
                // Already unregistered.
            }
            brightnessObserver = null;
        }
        if (torchCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                CameraManager cam = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
                if (cam != null) cam.unregisterTorchCallback(torchCallback);
            } catch (Exception ignored) {
                // Already unregistered.
            }
            torchCallback = null;
        }
    }

    @PluginMethod
    public void startSpeakerStream(PluginCall call) {
        wsExec.execute(() -> {
            try {
                JSObject res = setSpeakerRemote(true);
                call.resolve(res);
            } catch (Exception err) {
                speakerStreamActive = false;
                Log.w(TAG, "startSpeakerStream failed: " + err.getMessage());
                call.reject(err.getMessage() != null ? err.getMessage() : "Could not start phone speaker", "AUDIO_START_FAILED");
            }
        });
    }

    @PluginMethod
    public void stopSpeakerStream(PluginCall call) {
        speakerStreamActive = false;
        wsExec.execute(() -> {
            if (audioWs != null && audioWs.isOpen()) {
                audioWs.sendText("{\"type\":\"speaker_stop\"}");
            }
            releaseSpeakerTrack();
            maybeCloseAudioSocket();
        });
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void replaySpeakerAudio(PluginCall call) {
        wsExec.execute(() -> {
            try {
                initSpeakerTrack();
                if (speakerTrack != null) {
                    speakerTrack.play();
                }
            } catch (Exception ignored) {}
        });
        call.resolve();
    }

    @PluginMethod
    public void startMicStream(PluginCall call) {
        if (!hasRuntimePermission(Manifest.permission.RECORD_AUDIO)) {
            call.reject("Microphone permission not granted", "PERMISSION_DENIED");
            return;
        }
        micStreamActive = true;
        wsExec.execute(() -> {
            try {
                ensureAudioSocketOpen();
                if (audioWs != null && audioWs.isOpen()) {
                    audioWs.sendText("{\"type\":\"mic_start\"}");
                }
                runMicCaptureLoop();
            } catch (Exception err) {
                Log.w(TAG, "startMicStream failed: " + err.getMessage());
            }
        });
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void stopMicStream(PluginCall call) {
        micStreamActive = false;
        wsExec.execute(() -> {
            if (audioWs != null && audioWs.isOpen()) {
                audioWs.sendText("{\"type\":\"mic_stop\"}");
            }
            releaseMicRecord();
            maybeCloseAudioSocket();
        });
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    private synchronized void ensureAudioSocketOpen() throws Exception {
        if (audioWs != null && audioWs.isOpen()) return;
        if (hostUrl.isEmpty() || token.isEmpty()) throw new Exception("Not configured");
        String wsUrl = buildWsEndpoint("/api/remote/ws");
        Map<String, String> hdrs = new HashMap<>();
        hdrs.put("Authorization", "Bearer " + token);
        hdrs.put("X-Amethyst-Device-Token", token);
        hdrs.put("X-Amethyst-Client", "app.amethyst.companion");
        hdrs.put("X-Amethyst-Protocol", "amethyst-link/2");
        AmethystPhoneSocket sock = new AmethystPhoneSocket(wsUrl, hdrs, new AmethystPhoneSocket.Listener() {
            @Override
            public void onOpen() {}

            @Override
            public void onText(String text) {}

            @Override
            public void onBinary(byte[] data) {
                if (!speakerStreamActive || data == null || data.length <= 1 || data[0] != 0x01) return;
                AudioTrack track = speakerTrack;
                if (track == null || track.getState() != AudioTrack.STATE_INITIALIZED) return;
                if (track.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                    try { track.play(); } catch (Exception ignored) {}
                }
                track.write(data, 1, data.length - 1, AudioTrack.WRITE_BLOCKING);
            }

            @Override
            public void onClose(int code, String reason) {
                audioWs = null;
            }

            @Override
            public void onError(Exception error) {}
        });
        sock.connect();
        audioWs = sock;
        Thread pingThread = new Thread(() -> {
            while (audioWs == sock && sock.isOpen() && (speakerStreamActive || micStreamActive)) {
                try {
                    Thread.sleep(8000);
                } catch (InterruptedException ignored) {
                    return;
                }
                if (audioWs != sock || !sock.isOpen() || (!speakerStreamActive && !micStreamActive)) break;
                sock.sendText("{\"type\":\"ping\",\"time\":" + System.currentTimeMillis() + "}");
            }
        }, "amethyst-audio-keepalive");
        pingThread.setDaemon(true);
        pingThread.start();
    }

    private synchronized void initSpeakerTrack() {
        if (speakerTrack != null && speakerTrack.getState() == AudioTrack.STATE_INITIALIZED) {
            if (speakerTrack.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                speakerTrack.play();
            }
            return;
        }
        int minBuf = AudioTrack.getMinBufferSize(
            AUDIO_SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        );
        int bufSize = Math.max(minBuf * 2, 7680);
        AudioTrack.Builder builder = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build())
            .setAudioFormat(new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(AUDIO_SAMPLE_RATE)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build())
            .setBufferSizeInBytes(bufSize)
            .setTransferMode(AudioTrack.MODE_STREAM);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY);
        }
        speakerTrack = builder.build();
        speakerTrack.play();
    }

    private synchronized void releaseSpeakerTrack() {
        if (speakerTrack != null) {
            try {
                speakerTrack.stop();
                speakerTrack.release();
            } catch (Exception ignored) {}
            speakerTrack = null;
        }
    }

    private void runMicCaptureLoop() {
        if (micCaptureThread != null && micCaptureThread.isAlive()) return;
        micCaptureThread = new Thread(() -> {
            int minBuf = AudioRecord.getMinBufferSize(
                AUDIO_SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            int bufSize = Math.max(minBuf, 1920);
            try {
                micRecord = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    AUDIO_SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufSize
                );
                micRecord.startRecording();
                byte[] buf = new byte[960 + 1];
                buf[0] = 0x02;
                while (running && micStreamActive) {
                    int n = micRecord.read(buf, 1, 960);
                    if (n > 0 && audioWs != null && audioWs.isOpen()) {
                        byte[] pkt = new byte[n + 1];
                        System.arraycopy(buf, 0, pkt, 0, n + 1);
                        audioWs.sendBinary(pkt);
                    }
                }
            } catch (SecurityException sec) {
                Log.w(TAG, "mic permission denied: " + sec.getMessage());
            } catch (Exception err) {
                Log.w(TAG, "mic loop error: " + err.getMessage());
            } finally {
                releaseMicRecord();
            }
        }, "amethyst-mic-stream");
        micCaptureThread.setDaemon(true);
        micCaptureThread.start();
    }

    private synchronized void releaseMicRecord() {
        if (micRecord != null) {
            try {
                micRecord.stop();
                micRecord.release();
            } catch (Exception ignored) {}
            micRecord = null;
        }
    }

    private synchronized void maybeCloseAudioSocket() {
        if (!speakerStreamActive && !micStreamActive && audioWs != null) {
            audioWs.close();
            audioWs = null;
        }
    }

    private void stopNativeAudioInternal() {
        speakerStreamActive = false;
        micStreamActive = false;
        releaseSpeakerTrack();
        releaseMicRecord();
        if (audioWs != null) {
            audioWs.close();
            audioWs = null;
        }
    }

    private JSObject setSpeakerRemote(boolean on) throws Exception {
        speakerStreamActive = on;
        if (on) {
            ensureAudioSocketOpen();
            initSpeakerTrack();
            if (audioWs != null && audioWs.isOpen()) {
                audioWs.sendText("{\"type\":\"speaker_start\"}");
            }
        } else {
            if (audioWs != null && audioWs.isOpen()) {
                audioWs.sendText("{\"type\":\"speaker_stop\"}");
            }
            releaseSpeakerTrack();
            maybeCloseAudioSocket();
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("speakerOn", speakerStreamActive);
        return res;
    }

    private JSObject setMicRemote(boolean on) throws Exception {
        if (on && !hasRuntimePermission(Manifest.permission.RECORD_AUDIO)) {
            throw new Exception("Microphone permission not granted");
        }
        micStreamActive = on;
        if (on) {
            ensureAudioSocketOpen();
            if (audioWs != null && audioWs.isOpen()) {
                audioWs.sendText("{\"type\":\"mic_start\"}");
            }
            runMicCaptureLoop();
        } else {
            if (audioWs != null && audioWs.isOpen()) {
                audioWs.sendText("{\"type\":\"mic_stop\"}");
            }
            releaseMicRecord();
            maybeCloseAudioSocket();
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("micOn", micStreamActive);
        return res;
    }

    private boolean isLocationEnabled() {
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return lm.isLocationEnabled();
            }
            return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean isFlashOn() {
        return flashEnabled;
    }

    private void setFlash(boolean on) throws Exception {
        CameraManager manager = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
        if (manager == null) throw new Exception("No camera service");
        String flashId = null;
        for (String id : manager.getCameraIdList()) {
            Boolean available = manager.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            if (Boolean.TRUE.equals(available)) {
                flashId = id;
                break;
            }
        }
        if (flashId == null) throw new Exception("This phone has no flashlight");
        manager.setTorchMode(flashId, on);
    }

    private int readBrightness() {
        try {
            return Settings.System.getInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS);
        } catch (Exception error) {
            return -1;
        }
    }

    private boolean isDndOn() {
        try {
            NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            return manager != null && manager.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL;
        } catch (Exception error) {
            return false;
        }
    }

    private boolean isWifiEnabled() {
        try {
            WifiManager manager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            return manager != null && manager.isWifiEnabled();
        } catch (Exception error) {
            return false;
        }
    }

    private boolean isBluetoothEnabled() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
            android.bluetooth.BluetoothManager manager = (android.bluetooth.BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
            return manager != null && manager.getAdapter() != null && manager.getAdapter().isEnabled();
        } catch (Exception error) {
            return false;
        }
    }

    // ------------------------------------------------------------------
    // Files and helpers

    private File filesRoot() {
        File external = getContext().getExternalFilesDir(null);
        return external != null ? external : getContext().getFilesDir();
    }

    private static File resolve(File root, String path) {
        try {
            File base = root.getCanonicalFile();
            File target = new File(base, path == null ? "" : path).getCanonicalFile();
            if (target.getPath().equals(base.getPath()) || target.getPath().startsWith(base.getPath() + File.separator)) {
                return target;
            }
        } catch (Exception ignored) {
            // A path that cannot be canonicalised is not inside the root.
        }
        return null;
    }

    private static String relative(File root, File file) {
        try {
            String base = root.getCanonicalPath();
            String path = file.getCanonicalPath();
            if (path.equals(base)) return "";
            return path.startsWith(base + File.separator) ? path.substring(base.length() + 1) : file.getName();
        } catch (Exception error) {
            return file.getName();
        }
    }

    private static byte[] readAll(File file) throws Exception {
        try (InputStream in = new FileInputStream(file)) {
            return readAll(in);
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        int total = 0;
        while ((read = in.read(buffer)) != -1) {
            total += read;
            if (total > MAX_FILE_BYTES + 1024) throw new Exception("Response is too large");
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    private static void drain(InputStream stream) {
        if (stream == null) return;
        try (InputStream in = stream) {
            byte[] buffer = new byte[4096];
            while (in.read(buffer) != -1) {
                // Discard.
            }
        } catch (Exception ignored) {
            // Nothing to do.
        }
    }

    private static int toInt(Object value) throws Exception {
        if (value instanceof Number) return ((Number) value).intValue();
        try {
            return Integer.parseInt(String.valueOf(value));
        } catch (Exception error) {
            throw new Exception("Expected a number");
        }
    }

    private static boolean toBool(Object value) {
        if (value instanceof Boolean) return (Boolean) value;
        return "true".equalsIgnoreCase(String.valueOf(value));
    }

    private static String trimSlash(String value) {
        if (value == null) return "";
        String trimmed = value.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }

    private static String trim(String value, int length) {
        if (value == null) return "";
        return value.length() > length ? value.substring(0, length) : value;
    }

    private static JSObject jsObject(JSONObject source) throws Exception {
        return source == null ? new JSObject() : new JSObject(source.toString());
    }

    // Native calibrated hardware gyroscope (NectarLink AirMouseFilter)
    private SensorManager gyroSensorManager;
    private SensorEventListener gyroListener;
    private volatile AmethystPhoneSocket gyroWs;
    private volatile boolean gyroWsOpen = false;
    private volatile float gyroSensitivity = 1.0f;
    private float gyroSmoothX = 0f;
    private float gyroSmoothY = 0f;
    private float gyroRemX = 0f;
    private float gyroRemY = 0f;
    private int gyroAccumDx = 0;
    private int gyroAccumDy = 0;
    private long gyroLastNs = 0L;
    private long gyroLastFlushNs = 0L;

    private void ensureGyroWs() {
        if (gyroWs != null && gyroWsOpen) return;
        if (hostUrl.isEmpty() || token.isEmpty()) return;
        try {
            String wsBase = hostUrl.startsWith("https://")
                    ? "wss://" + hostUrl.substring(8)
                    : (hostUrl.startsWith("http://") ? "ws://" + hostUrl.substring(7) : hostUrl);
            String wsUrl = wsBase + "/api/remote/ws?client=app.amethyst.companion&token=" + URLEncoder.encode(token, "UTF-8");
            Map<String, String> hdrs = new HashMap<>();
            hdrs.put("Authorization", "Bearer " + token);
            hdrs.put("X-Amethyst-Device-Token", token);
            hdrs.put("X-Amethyst-Client", "app.amethyst.companion");
            hdrs.put("X-Amethyst-Protocol", "amethyst-link/2");
            gyroWsOpen = false;
            AmethystPhoneSocket sock = new AmethystPhoneSocket(wsUrl, hdrs, new AmethystPhoneSocket.Listener() {
                @Override
                public void onOpen() {
                    gyroWsOpen = true;
                }
                @Override
                public void onText(String text) {}
                @Override
                public void onBinary(byte[] data) {}
                @Override
                public void onClose(int code, String reason) {
                    gyroWsOpen = false;
                }
                @Override
                public void onError(Exception error) {
                    gyroWsOpen = false;
                }
            });
            gyroWs = sock;
            sock.connect();
        } catch (Exception ignored) {
            gyroWsOpen = false;
        }
    }

    @PluginMethod
    public void startGyro(PluginCall call) {
        Double sensObj = call.getDouble("sensitivity", 1.0);
        gyroSensitivity = sensObj != null ? sensObj.floatValue() : 1.0f;

        if (gyroSensorManager == null) {
            gyroSensorManager = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        }
        Sensor gyro = gyroSensorManager != null ? gyroSensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE) : null;
        if (gyro == null) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("hasGyro", false);
            call.resolve(res);
            return;
        }

        stopGyroInternal();
        resetGyroState();
        ensureGyroWs();

        final float[] grav = new float[] {0f, 0f, 1f};
        Sensor gravSensor = gyroSensorManager.getDefaultSensor(Sensor.TYPE_GRAVITY);

        gyroListener = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent event) {
                int sType = event.sensor.getType();
                if (sType == Sensor.TYPE_GRAVITY && event.values.length >= 3) {
                    float gx = event.values[0];
                    float gy = event.values[1];
                    float gz = event.values[2];
                    float gLen = (float) Math.sqrt(gx * gx + gy * gy + gz * gz);
                    if (gLen > 0.5f) {
                        float nx = gx / gLen;
                        float ny = gy / gLen;
                        float nz = gz / gLen;
                        grav[0] += 0.08f * (nx - grav[0]);
                        grav[1] += 0.08f * (ny - grav[1]);
                        grav[2] += 0.08f * (nz - grav[2]);
                    }
                    return;
                }
                if (sType != Sensor.TYPE_GYROSCOPE || event.values.length < 3) return;
                float wx = event.values[0];
                float wy = event.values[1];
                float wz = event.values[2];
                if (!Float.isFinite(wx) || !Float.isFinite(wy) || !Float.isFinite(wz)) return;

                float dtSec = (gyroLastNs == 0L || event.timestamp <= gyroLastNs)
                        ? 0.02f
                        : Math.max(0.001f, Math.min(0.1f, (event.timestamp - gyroLastNs) * 1e-9f));
                gyroLastNs = event.timestamp;

                float rawX = -(wx * grav[0] + wy * grav[1] + wz * grav[2]);
                float rawY = -wx;
                double mag = Math.hypot(rawX, rawY);
                float dzX = 0f;
                float dzY = 0f;
                if (mag > 0.045) {
                    float factor = (float) ((mag - 0.045) / mag);
                    dzX = rawX * factor;
                    dzY = rawY * factor;
                }

                gyroSmoothX += 0.35f * (dzX - gyroSmoothX);
                gyroSmoothY += 0.35f * (dzY - gyroSmoothY);

                if (dzX == 0f && dzY == 0f && Math.hypot(gyroSmoothX, gyroSmoothY) < 0.005) {
                    gyroSmoothX = 0f;
                    gyroSmoothY = 0f;
                    return;
                }

                float sens = Math.max(0.25f, Math.min(2.5f, gyroSensitivity));
                float scale = dtSec * 1800f * sens;
                gyroRemX += Math.max(-4000f, Math.min(4000f, gyroSmoothX * scale));
                gyroRemY += Math.max(-4000f, Math.min(4000f, gyroSmoothY * scale));
                int dx = (int) gyroRemX;
                int dy = (int) gyroRemY;
                gyroRemX -= dx;
                gyroRemY -= dy;

                gyroAccumDx += dx;
                gyroAccumDy += dy;
                if ((gyroAccumDx == 0 && gyroAccumDy == 0)) return;
                if (gyroLastFlushNs != 0L && (event.timestamp - gyroLastFlushNs) < 8_000_000L) return;

                final int sendDx = gyroAccumDx;
                final int sendDy = gyroAccumDy;
                gyroAccumDx = 0;
                gyroAccumDy = 0;
                gyroLastFlushNs = event.timestamp;

                AmethystPhoneSocket ws = gyroWs;
                if (ws != null && gyroWsOpen) {
                    wsExec.execute(() -> {
                        try {
                            ws.sendText("{\"type\":\"mouse_move\",\"dx\":" + sendDx + ",\"dy\":" + sendDy + "}");
                        } catch (Exception ignored) {
                            gyroWsOpen = false;
                        }
                    });
                } else {
                    JSObject ev = new JSObject();
                    ev.put("dx", sendDx);
                    ev.put("dy", sendDy);
                    notifyListeners("gyroDelta", ev);
                }
            }

            @Override
            public void onAccuracyChanged(Sensor sensor, int accuracy) {}
        };

        if (gravSensor != null) {
            gyroSensorManager.registerListener(gyroListener, gravSensor, SensorManager.SENSOR_DELAY_GAME);
        }
        gyroSensorManager.registerListener(gyroListener, gyro, SensorManager.SENSOR_DELAY_GAME);
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("hasGyro", true);
        call.resolve(res);
    }

    @PluginMethod
    public void setGyroSensitivity(PluginCall call) {
        Double sensObj = call.getDouble("sensitivity", 1.0);
        gyroSensitivity = sensObj != null ? sensObj.floatValue() : 1.0f;
        call.resolve();
    }

    @PluginMethod
    public void stopGyro(PluginCall call) {
        stopGyroInternal();
        call.resolve();
    }

    private void resetGyroState() {
        gyroSmoothX = 0f;
        gyroSmoothY = 0f;
        gyroRemX = 0f;
        gyroRemY = 0f;
        gyroAccumDx = 0;
        gyroAccumDy = 0;
        gyroLastNs = 0L;
        gyroLastFlushNs = 0L;
    }

    private void stopGyroInternal() {
        if (gyroSensorManager != null && gyroListener != null) {
            gyroSensorManager.unregisterListener(gyroListener);
        }
        gyroListener = null;
        if (gyroWs != null) {
            try {
                gyroWs.close();
            } catch (Exception ignored) {}
            gyroWs = null;
        }
        gyroWsOpen = false;
        resetGyroState();
    }

    private volatile NativeWebcamController webcamController;

    private NativeWebcamController ensureWebcamController() {
        if (webcamController == null) {
            webcamController = new NativeWebcamController(getContext(), getBridge());
        }
        webcamController.setConnectionInfo(hostUrl, token);
        return webcamController;
    }

    @PluginMethod
    public void startNativeWebcam(PluginCall call) {
        String facing = call.getString("facing", "back");
        int resolution = call.getInt("resolution", 1080);
        int fps = call.getInt("fps", 30);
        float zoom = call.getFloat("zoom", 1.0f);
        boolean torch = Boolean.TRUE.equals(call.getBoolean("torch", false));
        boolean streaming = Boolean.TRUE.equals(call.getBoolean("streaming", true));
        ensureWebcamController().start(facing, resolution, fps, zoom, torch, streaming);
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    @PluginMethod
    public void updateNativeWebcam(PluginCall call) {
        String facing = call.getString("facing", "back");
        int resolution = call.getInt("resolution", 1080);
        int fps = call.getInt("fps", 30);
        float zoom = call.getFloat("zoom", 1.0f);
        boolean torch = Boolean.TRUE.equals(call.getBoolean("torch", false));
        boolean streaming = Boolean.TRUE.equals(call.getBoolean("streaming", true));
        ensureWebcamController().update(facing, resolution, fps, zoom, torch, streaming);
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    @PluginMethod
    public void stopNativeWebcam(PluginCall call) {
        if (webcamController != null) {
            webcamController.stop();
        }
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    @PluginMethod
    public void getCameraCapabilities(PluginCall call) {
        String facing = call.getString("facing", "back");
        int wantedFacing = "front".equals(facing)
            ? CameraCharacteristics.LENS_FACING_FRONT
            : CameraCharacteristics.LENS_FACING_BACK;
        boolean hasFlash = false;
        boolean supports4k = false;
        boolean supports1080p = false;
        float minZoomRatio = 1.0f;
        float maxZoomRatio = 4.0f;
        int maxFps = 30;
        try {
            CameraManager manager = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            if (manager != null) {
                for (String id : manager.getCameraIdList()) {
                    CameraCharacteristics chars = manager.getCameraCharacteristics(id);
                    Integer lensFacing = chars.get(CameraCharacteristics.LENS_FACING);
                    if (lensFacing == null || lensFacing != wantedFacing) continue;

                    Boolean flash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                    if (Boolean.TRUE.equals(flash)) {
                        hasFlash = true;
                    }

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        android.util.Range<Float> zoomRange = chars.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                        if (zoomRange != null) {
                            minZoomRatio = Math.max(0.4f, zoomRange.getLower());
                            maxZoomRatio = Math.max(minZoomRatio, zoomRange.getUpper());
                        }
                    } else {
                        Float maxDigital = chars.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
                        if (maxDigital != null && maxDigital > 1.0f) {
                            maxZoomRatio = maxDigital;
                        }
                    }

                    android.hardware.camera2.params.StreamConfigurationMap map =
                        chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                    if (map != null) {
                        android.util.Size[] sizes = map.getOutputSizes(android.graphics.SurfaceTexture.class);
                        if (sizes != null) {
                            for (android.util.Size sz : sizes) {
                                if (sz.getWidth() >= 3840 && sz.getHeight() >= 2160) supports4k = true;
                                if (sz.getWidth() >= 1920 && sz.getHeight() >= 1080) supports1080p = true;
                                if (sz.getWidth() >= 1280 && sz.getHeight() >= 720) {
                                    long minDurNs = map.getOutputMinFrameDuration(android.graphics.SurfaceTexture.class, sz);
                                    if (minDurNs > 0 && minDurNs <= 17_000_000L) {
                                        maxFps = Math.max(maxFps, 60);
                                    }
                                }
                            }
                        }
                        try {
                            android.util.Range<Integer>[] hsRanges = map.getHighSpeedVideoFpsRanges();
                            if (hsRanges != null) {
                                for (android.util.Range<Integer> r : hsRanges) {
                                    if (r.getUpper() != null && r.getUpper() > maxFps) {
                                        maxFps = r.getUpper();
                                    }
                                }
                            }
                        } catch (Exception ignored) {}
                    }

                    android.util.Range<Integer>[] fpsRanges = chars.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
                    if (fpsRanges != null) {
                        for (android.util.Range<Integer> r : fpsRanges) {
                            if (r.getUpper() != null && r.getUpper() > maxFps) {
                                maxFps = r.getUpper();
                            }
                        }
                    }
                    break;
                }
            }
        } catch (Exception ignored) {
        }
        JSObject out = new JSObject();
        out.put("facing", "front".equals(facing) ? "front" : "back");
        out.put("hasFlash", hasFlash);
        out.put("supports4k", supports4k);
        out.put("supports1080p", supports1080p);
        out.put("minZoomRatio", (double) minZoomRatio);
        out.put("maxZoomRatio", (double) maxZoomRatio);
        out.put("maxFps", Math.min(60, maxFps));
        call.resolve(out);
    }

    private ActivityResultLauncher<Intent> screenCaptureLauncher;
    private ActivityResultLauncher<String[]> runtimePermLauncher;
    private volatile int pendingScreenMaxSize = 1920;
    private volatile int pendingScreenFps = 60;
    private volatile int pendingScreenBitrate = 8_000_000;
    private volatile PluginCall pendingScreenCall = null;
    private volatile boolean screenConsentPending = false;
    private volatile long screenConsentStartedAt = 0L;

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        ScreenCaptureService.setSocketBridge(new NativeScreenController.SocketBridge() {
            @Override
            public AmethystPhoneSocket socket() {
                return phoneWs;
            }

            @Override
            public void onEnded(String reason) {
                notifyScreenState("ended", reason);
            }
        });
        if (getActivity() != null) {
            runtimePermLauncher = getActivity().registerForActivityResult(
                    new ActivityResultContracts.RequestMultiplePermissions(),
                    results -> {
                        emitPermissionsChangedIfAny(true);
                        notifyEventsAvailable();
                    }
            );
            screenCaptureLauncher = getActivity().registerForActivityResult(
                    new ActivityResultContracts.StartActivityForResult(),
                    result -> {
                        screenConsentPending = false;
                        PluginCall call = pendingScreenCall;
                        pendingScreenCall = null;
                        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                            Intent svc = new Intent(getContext(), ScreenCaptureService.class);
                            svc.setAction(ScreenCaptureService.ACTION_START);
                            svc.putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.getResultCode());
                            svc.putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.getData());
                            svc.putExtra(ScreenCaptureService.EXTRA_MAX_SIZE, pendingScreenMaxSize);
                            svc.putExtra(ScreenCaptureService.EXTRA_FPS, pendingScreenFps);
                            svc.putExtra(ScreenCaptureService.EXTRA_BITRATE, pendingScreenBitrate);
                            ContextCompat.startForegroundService(getContext(), svc);
                            if (call != null) {
                                JSObject res = new JSObject();
                                res.put("state", "starting");
                                call.resolve(res);
                            }
                        } else {
                            sendScreenStateWs("denied", "permission_denied");
                            notifyScreenState("denied", "permission_denied");
                            if (call != null) {
                                call.reject("Screen capture permission denied");
                            }
                        }
                    }
            );
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        emitPermissionsChangedIfAny(false);
        notifyEventsAvailable();
        if (running) {
            AmethystPhoneSocket sock = phoneWs;
            boolean stale = !phoneWsConnected
                || sock == null
                || !sock.isOpen()
                || (lastPhonePongMs > 0L && (System.currentTimeMillis() - lastPhonePongMs) > 15_000L);
            if (stale) {
                triggerImmediateReconnect("resume");
            } else {
                wsExec.execute(() -> {
                    AmethystPhoneSocket active = phoneWs;
                    if (active != null && active.isOpen()) {
                        active.sendText("{\"type\":\"ping\",\"time\":" + System.currentTimeMillis() + "}");
                    }
                });
            }
        }
    }

    @Override
    protected void handleRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.handleRequestPermissionsResult(requestCode, permissions, grantResults);
        emitPermissionsChangedIfAny(true);
        notifyEventsAvailable();
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance.get() == this) {
            activeInstance = new WeakReference<>(null);
        }
        unregisterNetworkCallback();
        unregisterClipboardMonitor();
        unregisterStateBroadcastReceiver();
        if (!running || getActivity() == null || getActivity().isFinishing()) {
            PhoneBridgeService.stop(getContext());
        }
        super.handleOnDestroy();
    }

    private void handleScreenStartFromWs(JSONObject msg) {
        NativeScreenController active = ScreenCaptureService.getActiveController();
        if (active != null && active.isRunning()) return;
        pendingScreenMaxSize = msg.optInt("maxSize", 1920);
        pendingScreenFps = msg.optInt("fps", 60);
        pendingScreenBitrate = msg.optInt("bitrate", 8_000_000);
        sendScreenStateWs("starting", null);
        launchScreenConsent(null);
    }

    private void launchScreenConsent(PluginCall call) {
        Activity act = getActivity();
        if (act == null || screenCaptureLauncher == null) {
            sendScreenStateWs("ended", "capture_failed");
            if (call != null) call.reject("Activity unavailable for screen capture");
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (screenConsentPending && (now - screenConsentStartedAt) < 20_000L) {
            if (call != null) pendingScreenCall = call;
            return;
        }
        MediaProjectionManager mpm = (MediaProjectionManager) act.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            sendScreenStateWs("ended", "capture_failed");
            if (call != null) call.reject("MediaProjectionManager unavailable");
            return;
        }
        screenConsentPending = true;
        screenConsentStartedAt = now;
        pendingScreenCall = call;
        act.runOnUiThread(() -> screenCaptureLauncher.launch(mpm.createScreenCaptureIntent()));
    }

    private void sendScreenStateWs(String state, String reason) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", "screen_state");
            obj.put("state", state);
            if (reason != null) obj.put("reason", reason);
            AmethystPhoneSocket sock = phoneWs;
            if (sock != null && sock.isOpen()) sock.sendText(obj.toString());
        } catch (Exception ignored) {}
    }

    private void notifyScreenState(String state, String reason) {
        JSObject ev = new JSObject();
        ev.put("state", state);
        if (reason != null) ev.put("reason", reason);
        notifyListeners("screenState", ev);
    }

    @PluginMethod
    public void startScreen(PluginCall call) {
        if (hostUrl == null || hostUrl.isEmpty() || token == null || token.isEmpty()) {
            call.reject("Companion is not paired");
            return;
        }
        NativeScreenController active = ScreenCaptureService.getActiveController();
        if (active != null && active.isRunning()) {
            JSObject res = new JSObject();
            res.put("state", "streaming");
            call.resolve(res);
            return;
        }
        pendingScreenMaxSize = call.getInt("maxSize", 1920);
        pendingScreenFps = call.getInt("fps", 60);
        pendingScreenBitrate = call.getInt("bitrate", 8_000_000);
        sendScreenStateWs("starting", null);
        launchScreenConsent(call);
    }

    @PluginMethod
    public void stopScreen(PluginCall call) {
        ScreenCaptureService.stopActive(getContext(), "user_stopped");
        JSObject res = new JSObject();
        res.put("state", "ended");
        call.resolve(res);
    }

    private static JSObject jsonToJs(JSONObject source) {
        try {
            return new JSObject(source.toString());
        } catch (Exception error) {
            return new JSObject();
        }
    }

    private String describeActiveTransport() {
        String currentHost = hostUrl != null ? hostUrl : "";
        if (currentHost.startsWith("http://127.0.0.1:") || currentHost.startsWith("https://127.0.0.1:")) {
            return "Tunnel";
        }
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && cm.getActiveNetwork() != null) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
                if (caps != null) {
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "Wi-Fi";
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "Mobile data";
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return "Ethernet";
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    public static void setPendingRoute(String route) {
        pendingNotificationRoute = route != null ? route.trim() : "";
    }

    @PluginMethod
    public void consumePendingRoute(PluginCall call) {
        String route = pendingNotificationRoute;
        pendingNotificationRoute = "";
        JSObject out = new JSObject();
        out.put("path", route != null ? route : "");
        call.resolve(out);
    }

    @PluginMethod
    public void updatePanelNotification(PluginCall call) {
        Boolean connected = call.getData().has("connected") ? call.getBoolean("connected") : null;
        String pcName = call.getString("pcName", null);
        String transportLabel = call.getString("transportLabel", null);
        Boolean mediaEnabled = call.getData().has("mediaPanelEnabled") ? call.getBoolean("mediaPanelEnabled") : null;
        int activeTransfers = call.getInt("transferActiveCount", 0);
        String txLabel = call.getString("transferLabel", "");
        String txSub = call.getString("transferSubtitle", "");
        int txPct = call.getInt("transferProgressPct", 0);
        boolean txIndet = Boolean.TRUE.equals(call.getBoolean("transferIndeterminate", false));

        JSONObject mediaJson = null;
        if (call.getData().has("media")) {
            Object rawMedia = call.getData().opt("media");
            if (rawMedia instanceof JSONObject) {
                mediaJson = (JSONObject) rawMedia;
            } else if (rawMedia != null) {
                try {
                    mediaJson = new JSONObject(rawMedia.toString());
                } catch (Exception ignored) {}
            }
        }

        PhoneBridgeService.updateFromBridge(
            getContext(),
            connected,
            pcName,
            transportLabel,
            mediaEnabled,
            activeTransfers,
            txLabel,
            txSub,
            txPct,
            txIndet,
            mediaJson
        );

        JSObject txDone = call.getObject("transferFinished", null);
        if (txDone != null) {
            PhoneBridgeService.postTransferResult(
                getContext(),
                txDone.getString("fileName", "Transfer"),
                pcName,
                Boolean.TRUE.equals(txDone.getBoolean("ok", true)),
                txDone.getString("detail", "")
            );
        }
        call.resolve();
    }

    public static void triggerReconnectFromService() {
        NativePhonePlugin inst = activeInstance.get();
        if (inst != null) {
            inst.triggerImmediateReconnect("notification");
        }
    }

    public static void disconnectFromService() {
        NativePhonePlugin inst = activeInstance.get();
        if (inst != null) {
            inst.running = false;
            inst.sessionGen++;
            AmethystPhoneSocket active = inst.phoneWs;
            if (active != null && active.isOpen()) {
                inst.wsExec.execute(() -> {
                    try {
                        active.sendText("{\"type\":\"client_disconnect\"}");
                    } catch (Exception ignored) {}
                });
            }
            inst.closePhoneSocket();
            JSObject ev = new JSObject();
            ev.put("reason", "notification_disconnect");
            inst.notifyListeners("hostDisconnect", ev);
        }
    }

    private static String[] resolveActiveHostAndToken(Context ctx) {
        NativePhonePlugin inst = activeInstance.get();
        if (inst != null && inst.hostUrl != null && !inst.hostUrl.isEmpty() && inst.token != null && !inst.token.isEmpty()) {
            return new String[]{trimSlash(inst.hostUrl), inst.token};
        }
        if (ctx != null) {
            try {
                android.content.SharedPreferences prefs = ctx.getSharedPreferences(SendToDeviceActivity.PREFS, Context.MODE_PRIVATE);
                String h = trimSlash(prefs.getString("hostUrl", ""));
                String t = prefs.getString("token", "");
                if (!h.isEmpty() && !t.isEmpty()) {
                    return new String[]{h, t};
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    public static void dispatchRemoteMediaControl(Context ctx, String action, String playerId, long seekPosSec) {
        String[] creds = resolveActiveHostAndToken(ctx);
        if (creds == null) return;
        final String base = creds[0];
        final String tok = creds[1];
        STATIC_MEDIA_EXEC.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String path = seekPosSec >= 0L ? "/api/remote/media/seek" : "/api/remote/media/action";
                conn = (HttpURLConnection) new URL(base + path).openConnection();
                conn.setConnectTimeout(2500);
                conn.setReadTimeout(3500);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setRequestProperty("Authorization", "Bearer " + tok);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("X-Amethyst-Client", "app.amethyst.companion");

                JSONObject body = new JSONObject();
                if (seekPosSec >= 0L) {
                    body.put("position", seekPosSec);
                } else if (action != null && !action.isEmpty()) {
                    body.put("action", action);
                }
                if (playerId != null && !playerId.isEmpty()) {
                    body.put("player", playerId);
                }
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception err) {
                Log.w(TAG, "dispatchRemoteMediaControl failed: " + err.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    public static Bitmap fetchPcArtworkBitmap(Context ctx, String rawArtworkUrl) {
        if (rawArtworkUrl == null || rawArtworkUrl.trim().isEmpty()) return null;
        String[] creds = resolveActiveHostAndToken(ctx);
        if (creds == null) return null;
        String trimmed = rawArtworkUrl.trim();
        String targetUrl;
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            targetUrl = trimmed;
        } else {
            targetUrl = creds[0] + (trimmed.startsWith("/") ? trimmed : ("/" + trimmed));
        }
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(targetUrl).openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(3500);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Authorization", "Bearer " + creds[1]);
            conn.setRequestProperty("X-Amethyst-Client", "app.amethyst.companion");
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return null;
            try (InputStream is = conn.getInputStream()) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int total = 0;
                int n;
                while ((n = is.read(buf)) > 0) {
                    total += n;
                    if (total > 2 * 1024 * 1024) return null;
                    baos.write(buf, 0, n);
                }
                byte[] raw = baos.toByteArray();
                Bitmap decoded = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                if (decoded == null) return null;
                int w = decoded.getWidth();
                int h = decoded.getHeight();
                if (w > 256 || h > 256) {
                    float scale = 256f / Math.max(w, h);
                    Bitmap scaled = Bitmap.createScaledBitmap(
                        decoded,
                        Math.max(1, Math.round(w * scale)),
                        Math.max(1, Math.round(h * scale)),
                        true
                    );
                    if (scaled != decoded) decoded.recycle();
                    return scaled;
                }
                return decoded;
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
