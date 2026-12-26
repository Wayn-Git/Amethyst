package app.amethyst.companion;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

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
    private static final Map<String, String> ICON_CACHE = new LinkedHashMap<>(64, 0.75f, true);
    private static final Set<String> SENT_ICON_PKGS = new HashSet<>();
    private static final Map<String, Long> LAST_CHIME_BY_FP = new HashMap<>();
    private static long lastChimeAtMs = 0L;
    private static final long CHIME_COOLDOWN_MS = 2200L;
    private static final long CHIME_FP_TTL_MS = 12000L;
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

    public static boolean invokeAction(String key, int actionIndex) {
        NotificationRelayService service;
        synchronized (LOCK) {
            service = instance;
        }
        if (service == null || key == null || actionIndex < 0) return false;
        try {
            StatusBarNotification sbn = findStatusBarNotification(key);
            if (sbn == null) return false;
            Notification.Action[] actions = sbn.getNotification().actions;
            if (actions == null || actionIndex >= actions.length) return false;
            Notification.Action action = actions[actionIndex];
            if (action == null || action.actionIntent == null) return false;
            action.actionIntent.send();
            return true;
        } catch (Exception error) {
            Log.w(TAG, "action failed: " + error.getMessage());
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
            SENT_ICON_PKGS.clear();
        }
        refreshSnapshot();
        NativePhonePlugin.notifySnapshotNeeded();
    }

    @Override
    public void onListenerDisconnected() {
        synchronized (LOCK) {
            if (instance == this) instance = null;
            ACTIVE.clear();
            SENT_ICON_PKGS.clear();
        }
        NativePhonePlugin.notifyPermissionsUpdated();
        super.onListenerDisconnected();
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || sbn.getPackageName() == null) return;
        if (sbn.getPackageName().equals(getPackageName())) return;
        JSONObject record = describe(sbn, true);
        if (record == null) return;
        synchronized (LOCK) {
            boolean alreadyActive = ACTIVE.containsKey(sbn.getKey());
            ACTIVE.put(sbn.getKey(), record);
            trimActive();
            pushEvent("notification", record);
            if (shouldEmitChimeLocked(sbn, record, alreadyActive)) {
                JSONObject chime = new JSONObject();
                try {
                    chime.put("key", sbn.getKey());
                    chime.put("app", record.optString("app", ""));
                    chime.put("package", sbn.getPackageName());
                    chime.put("ts", System.currentTimeMillis());
                } catch (Exception ignored) {
                    // Ignore chime metadata error.
                }
                pushCoalescedChimeLocked(chime);
            }
        }
        NativePhonePlugin.notifyEventsAvailable();
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        if (sbn == null || sbn.getPackageName() == null) return;
        if (sbn.getPackageName().equals(getPackageName())) return;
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
                    if (sbn == null || sbn.getPackageName() == null) continue;
                    if (sbn.getPackageName().equals(getPackageName())) continue;
                    JSONObject record = describe(sbn, false);
                    if (record != null) ACTIVE.put(sbn.getKey(), record);
                }
                trimActive();
            }
        } catch (Exception error) {
            Log.w(TAG, "snapshot failed: " + error.getMessage());
        }
    }

    private boolean shouldEmitChimeLocked(StatusBarNotification sbn, JSONObject record, boolean alreadyActive) {
        if (!NativePhonePlugin.isPlayPhoneSoundOnPc()) return false;
        if (record.optBoolean("ongoing", false)) return false;
        Notification notification = sbn.getNotification();
        if (notification == null) return false;
        int flags = notification.flags;
        if ((flags & Notification.FLAG_GROUP_SUMMARY) != 0) return false;
        if ((flags & Notification.FLAG_FOREGROUND_SERVICE) != 0) return false;
        if (alreadyActive && (flags & Notification.FLAG_ONLY_ALERT_ONCE) != 0) return false;
        Bundle extras = notification.extras;
        if (extras != null && alreadyActive && extras.getInt(Notification.EXTRA_PROGRESS_MAX, 0) > 0) {
            return false;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                RankingMap rankingMap = getCurrentRanking();
                if (rankingMap != null) {
                    Ranking ranking = new Ranking();
                    if (rankingMap.getRanking(sbn.getKey(), ranking)) {
                        if (ranking.isAmbient() || ranking.getImportance() < NotificationManager.IMPORTANCE_DEFAULT) {
                            return false;
                        }
                    }
                }
            } catch (Exception ignored) {
                // Keep default behavior if ranking lookup throws.
            }
        }
        long now = System.currentTimeMillis();
        if (now - lastChimeAtMs < CHIME_COOLDOWN_MS) return false;
        String fp = sbn.getKey() + "|" + record.optString("title", "") + "|" + record.optString("text", "");
        LAST_CHIME_BY_FP.entrySet().removeIf(entry -> now - entry.getValue() > CHIME_FP_TTL_MS);
        Long prev = LAST_CHIME_BY_FP.get(fp);
        if (prev != null && now - prev < CHIME_FP_TTL_MS) return false;
        LAST_CHIME_BY_FP.put(fp, now);
        lastChimeAtMs = now;
        return true;
    }

    private static void pushCoalescedChimeLocked(JSONObject payload) {
        for (int i = EVENTS.size() - 1; i >= 0; i--) {
            if ("notification_sound".equals(EVENTS.get(i).optString("kind"))) {
                EVENTS.remove(i);
            }
        }
        pushEvent("notification_sound", payload);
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

    private static JSONObject describe(StatusBarNotification sbn, boolean attachUncachedIcon) {
        try {
            Notification notification = sbn.getNotification();
            Bundle extras = notification.extras != null ? notification.extras : new Bundle();
            JSONObject record = new JSONObject();
            String pkg = sbn.getPackageName();
            record.put("key", sbn.getKey());
            record.put("package", pkg);
            record.put("app", appLabel(pkg, sbn.getUserId()));
            record.put("when", notification.when > 0 ? notification.when : sbn.getPostTime());
            record.put("ongoing", (notification.flags & Notification.FLAG_ONGOING_EVENT) != 0);
            if (notification.category != null) {
                record.put("category", notification.category);
            }
            if (attachUncachedIcon && pkg != null && !pkg.isEmpty()) {
                boolean shouldSendIcon;
                synchronized (LOCK) {
                    shouldSendIcon = !SENT_ICON_PKGS.contains(pkg);
                }
                if (shouldSendIcon) {
                    String iconData = cachedAppIconPng(pkg);
                    if (iconData != null && !iconData.isEmpty()) {
                        record.put("appIcon", iconData);
                        synchronized (LOCK) {
                            SENT_ICON_PKGS.add(pkg);
                        }
                    }
                }
            }

            String title = clip(extras.getCharSequence(Notification.EXTRA_TITLE));
            String text = clip(extras.getCharSequence(Notification.EXTRA_TEXT));
            String bigText = clip(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
            String subtext = clip(extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
            String summaryText = clip(extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT));
            String infoText = clip(extras.getCharSequence(Notification.EXTRA_INFO_TEXT));
            String conversationTitle = clip(extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE));

            JSONArray msgList = new JSONArray();
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N) {
                android.os.Parcelable[] rawMsgs = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
                if (rawMsgs != null && rawMsgs.length > 0) {
                    int start = Math.max(0, rawMsgs.length - 12);
                    for (int i = start; i < rawMsgs.length; i++) {
                        if (!(rawMsgs[i] instanceof Bundle)) continue;
                        Bundle mb = (Bundle) rawMsgs[i];
                        String mText = clip(mb.getCharSequence("text"));
                        if (mText.isEmpty()) continue;
                        String mSender = clip(mb.getCharSequence("sender"));
                        if (mSender.isEmpty() && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                            Object person = mb.get("sender_person");
                            if (person instanceof android.app.Person) {
                                CharSequence pName = ((android.app.Person) person).getName();
                                if (pName != null) mSender = clip(pName);
                            }
                        }
                        JSONObject mRow = new JSONObject();
                        mRow.put("sender", mSender);
                        mRow.put("text", mText);
                        mRow.put("time", mb.getLong("time", 0L));
                        msgList.put(mRow);
                    }
                }
            }

            CharSequence[] textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            StringBuilder linesJoined = new StringBuilder();
            if (textLines != null && textLines.length > 0) {
                int start = Math.max(0, textLines.length - 8);
                for (int i = start; i < textLines.length; i++) {
                    String line = clip(textLines[i]).trim();
                    if (!line.isEmpty()) {
                        if (linesJoined.length() > 0) linesJoined.append('\n');
                        linesJoined.append(line);
                    }
                }
            }

            String richText = text;
            if (bigText.length() > richText.length()) {
                richText = bigText;
            } else if (linesJoined.length() > richText.length()) {
                richText = clip(linesJoined.toString());
            } else if (msgList.length() > 0) {
                StringBuilder msgJoined = new StringBuilder();
                int start = Math.max(0, msgList.length() - 5);
                for (int i = start; i < msgList.length(); i++) {
                    JSONObject m = msgList.optJSONObject(i);
                    if (m == null) continue;
                    String s = m.optString("sender", "");
                    String t = m.optString("text", "");
                    if (msgJoined.length() > 0) msgJoined.append('\n');
                    if (!s.isEmpty() && !s.equals(title)) {
                        msgJoined.append(s).append(": ");
                    }
                    msgJoined.append(t);
                }
                if (msgJoined.length() > richText.length()) {
                    richText = clip(msgJoined.toString());
                }
            }

            record.put("title", title);
            record.put("text", richText);
            if (!bigText.isEmpty()) record.put("bigText", bigText);
            if (!subtext.isEmpty()) record.put("subtext", subtext);
            else if (!infoText.isEmpty()) record.put("subtext", infoText);
            if (!summaryText.isEmpty()) record.put("summary", summaryText);
            if (!conversationTitle.isEmpty()) record.put("conversationTitle", conversationTitle);
            if (msgList.length() > 0) record.put("messages", msgList);
            JSONArray actions = new JSONArray();
            if (notification.actions != null) {
                for (int idx = 0; idx < notification.actions.length; idx++) {
                    Notification.Action action = notification.actions[idx];
                    if (action == null || action.title == null) continue;
                    JSONObject entry = new JSONObject();
                    entry.put("index", idx);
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

    private static String cachedAppIconPng(String packageName) {
        synchronized (LOCK) {
            String existing = ICON_CACHE.get(packageName);
            if (existing != null) return existing;
        }
        try {
            Context context = instance;
            if (context == null || packageName == null || packageName.isEmpty()) return "";
            Drawable dr = context.getPackageManager().getApplicationIcon(packageName);
            Bitmap bmp = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bmp);
            dr.setBounds(0, 0, 64, 64);
            dr.draw(canvas);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.PNG, 90, baos);
            bmp.recycle();
            String dataUrl = "data:image/png;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
            synchronized (LOCK) {
                if (ICON_CACHE.size() >= 64) {
                    String oldest = ICON_CACHE.keySet().iterator().next();
                    ICON_CACHE.remove(oldest);
                }
                ICON_CACHE.put(packageName, dataUrl);
            }
            return dataUrl;
        } catch (Exception ignored) {
            return "";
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
