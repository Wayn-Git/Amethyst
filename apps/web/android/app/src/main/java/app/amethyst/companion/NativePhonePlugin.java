package app.amethyst.companion;

import android.Manifest;
import android.app.NotificationManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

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
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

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
    private static final int MAX_TEXT = 4000;
    private static final int MAX_FILE_BYTES = 64 * 1024 * 1024;
    private static final long POLL_INTERVAL_MS = 1500;
    private static final long EVENT_INTERVAL_MS = 15000;

    private String hostUrl = "";
    private String token = "";
    private volatile boolean running = false;
    private Thread poller;
    private Ringtone ringtone;
    private long lastEventAt = 0;
    private volatile boolean executing = false;

    @PluginMethod
    public void configure(PluginCall call) {
        hostUrl = trimSlash(call.getString("hostUrl", ""));
        token = call.getString("token", "");
        if (hostUrl.isEmpty() || token.isEmpty()) {
            call.reject("hostUrl and token are required", "BAD_PARAMETERS");
            return;
        }
        JSObject result = new JSObject();
        result.put("polling", running);
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (running) {
            call.resolve();
            return;
        }
        if (hostUrl.isEmpty() || token.isEmpty()) {
            call.reject("Call configure before start", "NOT_CONFIGURED");
            return;
        }
        running = true;
        poller = new Thread(this::pollLoop, "amethyst-phone-poll");
        poller.setDaemon(true);
        poller.start();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        running = false;
        stopRinging();
        call.resolve();
    }

    @PluginMethod
    public void getCapabilities(PluginCall call) {
        JSObject result = new JSObject();
        result.put("native", true);
        result.put("notifications", notificationsEnabled());
        result.put("notificationListenerConnected", NotificationRelayService.connected());
        result.put("dnd", hasDndAccess());
        result.put("writeSettings", canWriteSettings());
        result.put("flashlight", hasFlash());
        result.put("hostUrl", hostUrl);
        result.put("polling", running);
        result.put("android", Build.VERSION.RELEASE);
        result.put("model", Build.MODEL);
        result.put("manufacturer", Build.MANUFACTURER);
        call.resolve(result);
    }

    @PluginMethod
    public void openPermission(PluginCall call) {
        String which = call.getString("which", "");
        Intent intent;
        switch (which) {
            case "notifications":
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

    private void pollLoop() {
        while (running) {
            try {
                pollOnce();
            } catch (Exception error) {
                Log.w(TAG, "poll failed: " + error.getMessage());
            }
            long now = SystemClock.elapsedRealtime();
            if (now - lastEventAt > EVENT_INTERVAL_MS) {
                lastEventAt = now;
                try {
                    flushEvents();
                } catch (Exception error) {
                    Log.w(TAG, "events failed: " + error.getMessage());
                }
            }
            try {
                Thread.sleep(POLL_INTERVAL_MS);
            } catch (InterruptedException interrupted) {
                return;
            }
        }
    }

    private void pollOnce() throws Exception {
        if (executing) return;
        String body = request("GET", "/api/phone/commands/next", null);
        JSONObject command = new JSONObject(body).optJSONObject("command");
        if (command == null) return;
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
    }

    private void flushEvents() throws Exception {
        List<JSONObject> events = new ArrayList<>();
        JSONObject status = new JSONObject(perform("status.get", new JSObject()).toString());
        JSONObject battery = status.optJSONObject("battery");
        JSONObject connectivity = status.optJSONObject("connectivity");
        events.add(new JSONObject().put("kind", "battery").put("payload", battery != null ? battery : new JSONObject()));
        events.add(new JSONObject().put("kind", "connectivity").put("payload", connectivity != null ? connectivity : new JSONObject()));
        events.addAll(NotificationRelayService.drainEvents());
        if (events.isEmpty()) return;
        JSONArray batch = new JSONArray();
        for (JSONObject event : events) {
            batch.put(event);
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
            case "files.list":
                return listFiles(payload.getString("path", ""), payload.getInteger("limit", 50));
            case "files.download":
                return downloadFile(payload.getString("uri", ""));
            case "control.get":
                return controls();
            case "control.set":
                return setControl(payload.getString("name", ""), payload.get("value"));
            default:
                throw new Exception("Unknown phone operation: " + op);
        }
    }

    private JSObject status() throws Exception {
        JSObject result = new JSObject();
        result.put("platform", "android");
        result.put("model", Build.MODEL);
        result.put("manufacturer", Build.MANUFACTURER);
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
        connectivity.put("wifi", isWifiEnabled());
        connectivity.put("bluetooth", isBluetoothEnabled());
        result.put("connectivity", connectivity);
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
        result.put("listenerConnected", NotificationRelayService.connected());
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
        String boundary = "----Amethyst" + UUID.randomUUID().toString().replace("-", "");
        HttpURLConnection connection = open("POST", "/api/phone/files");
        connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
        connection.setDoOutput(true);
        try (OutputStream out = connection.getOutputStream()) {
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

    private JSObject controls() {
        JSObject result = new JSObject();
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        int volume = -1;
        int maxVolume = 15;
        if (audio != null) {
            volume = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
            maxVolume = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        }
        result.put("volume", volume);
        result.put("volumeMax", maxVolume);
        result.put("volumePercent", maxVolume > 0 ? Math.round(volume * 100f / maxVolume) : -1);
        result.put("brightness", readBrightness());
        result.put("brightnessMax", 255);
        result.put("dnd", isDndOn());
        result.put("flashlight", isFlashOn());
        result.put("wifi", isWifiEnabled());
        result.put("bluetooth", isBluetoothEnabled());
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
            case "brightness": {
                int level = toInt(value);
                if (!Settings.System.canWrite(getContext())) throw new Exception("Write settings permission is not granted");
                Settings.System.putInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
                Settings.System.putInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, Math.max(1, Math.min(255, level)));
                break;
            }
            case "dnd": {
                if (!hasDndAccess()) throw new Exception("Do Not Disturb access is not granted");
                NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager == null) throw new Exception("No notification service");
                boolean on = toBool(value);
                manager.setInterruptionFilter(on ? NotificationManager.INTERRUPTION_FILTER_NONE : NotificationManager.INTERRUPTION_FILTER_ALL);
                break;
            }
            case "flashlight": {
                setFlash(toBool(value));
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
            default:
                throw new Exception("Unknown phone control: " + name);
        }
        JSObject result = new JSObject();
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

    private String request(String method, String path, String body) throws Exception {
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
        connection.setConnectTimeout(8000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("Authorization", "Bearer " + token);
        connection.setRequestProperty("X-Amethyst-Device-Token", token);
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

    private boolean isFlashOn() {
        // There is no getter; the desktop keeps the last value it set.
        return false;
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

    private static JSObject jsonToJs(JSONObject source) {
        try {
            return new JSObject(source.toString());
        } catch (Exception error) {
            return new JSObject();
        }
    }
}
