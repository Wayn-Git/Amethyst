package app.amethyst.companion;

import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;

/**
 * Mirrors the phone's notifications to the paired desktop.
 *
 * The desktop is an ordinary notification listener client: it asks this
 * service for a snapshot and dismisses or replies by key. Nothing here keeps a
 * notification forever -- a mirror that never forgets turns a lock screen into
 * somebody else's database -- so the map is bounded and an event queue drops
 * the oldest entries first.
 */
public class NotificationRelayService extends NotificationListenerService {

    private static final String TAG = "AmethystNotify";
    private static final int MAX_ACTIVE = 64;
    private static final int MAX_EVENTS = 200;
    private static final int MAX_TEXT = 4000;

    private static final Object LOCK = new Object();
    private static final LinkedHashMap<String, JSONObject> ACTIVE = new LinkedHashMap<>();
    private static final ArrayList<JSONObject> EVENTS = new ArrayList<>();
    private static NotificationRelayService instance;

    public static boolean connected() {
        synchronized (LOCK) {
            return instance != null;
        }
    }

    /** Snapshot of what is currently on the phone's shade, newest first. */
    public static List<JSONObject> snapshot(int limit) {
        synchronized (LOCK) {
            List<JSONObject> copy = new ArrayList<>(ACTIVE.values());
            Collections.reverse(copy);
            if (limit > 0 && copy.size() > limit) {
                return new ArrayList<>(copy.subList(0, limit));
            }
            return copy;
        }
    }

    /** Events the desktop has not read yet. Drained, not replayed. */
    public static List<JSONObject> drainEvents() {
        synchronized (LOCK) {
            List<JSONObject> copy = new ArrayList<>(EVENTS);
            EVENTS.clear();
            return copy;
        }
    }

    public static boolean dismiss(String key) {
        NotificationRelayService service;
        synchronized (LOCK) {
            service = instance;
        }
        if (service == null || key == null) return false;
        try {
            service.cancelNotification(key);
            return true;
        } catch (Exception error) {
            Log.w(TAG, "dismiss failed: " + error.getMessage());
            return false;
        }
    }

    public static boolean reply(String key, String text) {
        NotificationRelayService service;
        JSONObject record;
        synchronized (LOCK) {
            service = instance;
            record = ACTIVE.get(key);
        }
        if (service == null || record == null || text == null) return false;
        try {
            Notification.Action action = findReplyAction(record);
            if (action == null) return false;
            android.app.RemoteInput[] inputs = action.getRemoteInputs();
            String resultKey = null;
            for (android.app.RemoteInput input : inputs) {
                if (input.getAllowFreeFormInput()) {
                    resultKey = input.getResultKey();
                    break;
                }
            }
            if (resultKey == null) return false;
            Intent intent = new Intent();
            Bundle results = new Bundle();
            results.putCharSequence(resultKey, text);
            android.app.RemoteInput.addResultsToIntent(inputs, intent, results);
            action.actionIntent.send(service, 0, intent);
            return true;
        } catch (Exception error) {
            Log.w(TAG, "reply failed: " + error.getMessage());
            return false;
        }
    }

    private static Notification.Action findReplyAction(JSONObject record) {
        try {
            String key = record.optString("key");
            StatusBarNotification sbn = findStatusBarNotification(key);
            if (sbn == null) return null;
            Notification.Action[] actions = sbn.getNotification().actions;
            if (actions == null) return null;
            for (Notification.Action action : actions) {
                if (action.getRemoteInputs() == null || action.getRemoteInputs().length == 0) continue;
                for (android.app.RemoteInput input : action.getRemoteInputs()) {
                    if (input.getAllowFreeFormInput()) return action;
                }
            }
        } catch (Exception ignored) {
            // The notification may have been cancelled between snapshot and reply.
        }
        return null;
    }

    private static StatusBarNotification findStatusBarNotification(String key) {
        NotificationRelayService service;
        synchronized (LOCK) {
            service = instance;
        }
        if (service == null) return null;
        try {
            for (StatusBarNotification sbn : service.getActiveNotifications()) {
                if (key.equals(sbn.getKey())) return sbn;
            }
        } catch (Exception ignored) {
            // Listener permission can be revoked while the app is running.
        }
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        synchronized (LOCK) {
            instance = this;
        }
    }

    @Override
    public void onDestroy() {
        synchronized (LOCK) {
            if (instance == this) instance = null;
        }
        super.onDestroy();
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        synchronized (LOCK) {
            instance = this;
            ACTIVE.clear();
        }
        refreshSnapshot();
        NativePhonePlugin.notifyEventsAvailable();
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        JSONObject record = describe(sbn);
        if (record == null) return;
        synchronized (LOCK) {
            ACTIVE.put(sbn.getKey(), record);
            trimActive();
            pushEvent("notification", record);
            if (NativePhonePlugin.isPlayPhoneSoundOnPc() && !record.optBoolean("ongoing", false)) {
                JSONObject chime = new JSONObject();
                try {
                    chime.put("key", sbn.getKey());
                    chime.put("app", record.optString("app", ""));
                } catch (Exception ignored) {
                    // Ignore chime metadata error.
                }
                pushEvent("notification_sound", chime);
            }
        }
        NativePhonePlugin.notifyEventsAvailable();
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        if (sbn == null) return;
        synchronized (LOCK) {
            ACTIVE.remove(sbn.getKey());
            JSONObject event = new JSONObject();
            try {
                event.put("key", sbn.getKey());
                event.put("package", sbn.getPackageName());
                pushEvent("notification_removed", event);
            } catch (Exception ignored) {
                // Nothing useful to report.
            }
        }
        NativePhonePlugin.notifyEventsAvailable();
    }

    private void refreshSnapshot() {
        try {
            StatusBarNotification[] current = getActiveNotifications();
            if (current == null) return;
            synchronized (LOCK) {
                ACTIVE.clear();
                for (StatusBarNotification sbn : current) {
                    JSONObject record = describe(sbn);
                    if (record != null) ACTIVE.put(sbn.getKey(), record);
                }
                trimActive();
            }
        } catch (Exception error) {
            Log.w(TAG, "snapshot failed: " + error.getMessage());
        }
    }

    private static void trimActive() {
        while (ACTIVE.size() > MAX_ACTIVE) {
            String oldest = ACTIVE.keySet().iterator().next();
            ACTIVE.remove(oldest);
        }
    }

    private static void pushEvent(String kind, JSONObject payload) {
        JSONObject event = new JSONObject();
        try {
            event.put("kind", kind);
            event.put("payload", payload);
            EVENTS.add(event);
        } catch (Exception ignored) {
            return;
        }
        while (EVENTS.size() > MAX_EVENTS) {
            EVENTS.remove(0);
        }
    }

    private static JSONObject describe(StatusBarNotification sbn) {
        try {
            Notification notification = sbn.getNotification();
            Bundle extras = notification.extras;
            JSONObject record = new JSONObject();
            record.put("key", sbn.getKey());
            record.put("package", sbn.getPackageName());
            record.put("app", appLabel(sbn.getPackageName(), sbn.getUserId()));
            record.put("when", notification.when);
            record.put("ongoing", (notification.flags & Notification.FLAG_ONGOING_EVENT) != 0);
            record.put("title", clip(extras.getCharSequence(Notification.EXTRA_TITLE)));
            record.put("text", clip(extras.getCharSequence(Notification.EXTRA_TEXT)));
            record.put("subtext", clip(extras.getCharSequence(Notification.EXTRA_SUB_TEXT)));
            JSONArray actions = new JSONArray();
            if (notification.actions != null) {
                for (Notification.Action action : notification.actions) {
                    if (action.title == null) continue;
                    JSONObject entry = new JSONObject();
                    entry.put("title", action.title.toString());
                    entry.put("reply", action.getRemoteInputs() != null && action.getRemoteInputs().length > 0);
                    actions.put(entry);
                }
            }
            record.put("actions", actions);
            boolean canReply = false;
            if (notification.actions != null) {
                for (Notification.Action action : notification.actions) {
                    if (action.getRemoteInputs() == null) continue;
                    for (android.app.RemoteInput input : action.getRemoteInputs()) {
                        if (input.getAllowFreeFormInput()) canReply = true;
                    }
                }
            }
            record.put("canReply", canReply);
            return record;
        } catch (Exception error) {
            Log.w(TAG, "describe failed: " + error.getMessage());
            return null;
        }
    }

    private static String appLabel(String packageName, int userId) {
        try {
            Context context = instance != null ? instance : null;
            if (context == null) return packageName;
            android.content.pm.ApplicationInfo info = context.getPackageManager().getApplicationInfo(packageName, 0);
            return context.getPackageManager().getApplicationLabel(info).toString();
        } catch (Exception ignored) {
            return packageName;
        }
    }

    private static String clip(CharSequence value) {
        if (value == null) return "";
        String text = value.toString();
        return text.length() > MAX_TEXT ? text.substring(0, MAX_TEXT) : text;
    }
}
