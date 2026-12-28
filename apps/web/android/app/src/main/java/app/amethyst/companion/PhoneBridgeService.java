package app.amethyst.companion;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Quiet dataSync ForegroundService keeping the Amethyst phone bridge WebSocket
 * and live event relay alive when minimized, while surfacing PC Now Playing media
 * controls and active file transfers directly in the Android notification panel.
 */
public final class PhoneBridgeService extends Service {

    private static final String TAG = "PhoneBridgeService";
    public static final String ACTION_START = "app.amethyst.companion.action.PHONE_BRIDGE_START";
    public static final String ACTION_STOP = "app.amethyst.companion.action.PHONE_BRIDGE_STOP";
    public static final String ACTION_RECONNECT = "app.amethyst.companion.action.PHONE_BRIDGE_RECONNECT";
    public static final String ACTION_DISCONNECT = "app.amethyst.companion.action.PHONE_BRIDGE_DISCONNECT";
    public static final String ACTION_MEDIA_PREV = "app.amethyst.companion.action.PC_MEDIA_PREV";
    public static final String ACTION_MEDIA_PLAY_PAUSE = "app.amethyst.companion.action.PC_MEDIA_PLAY_PAUSE";
    public static final String ACTION_MEDIA_NEXT = "app.amethyst.companion.action.PC_MEDIA_NEXT";

    private static final String CHANNEL_BRIDGE = "amethyst_phone_bridge";
    private static final String CHANNEL_MEDIA = "amethyst_pc_media";
    private static final String CHANNEL_TRANSFERS = "amethyst_transfers";

    private static final int NOTIFICATION_ID = 4108;
    private static final int MEDIA_NOTIFICATION_ID = 4110;
    private static final int TRANSFER_RESULT_NOTIFICATION_ID = 4111;

    private static final Object STATE_LOCK = new Object();

    private static volatile boolean running = false;
    private static volatile PhoneBridgeService activeService = null;

    // Live panel snapshot shared between NativePhonePlugin, JS bridge, and service UI.
    private static boolean pcConnected = true;
    private static String pcName = "Paired PC";
    private static String transportLabel = "";

    private static int transferActiveCount = 0;
    private static String transferLabel = "";
    private static String transferSubtitle = "";
    private static int transferProgressPct = 0;
    private static boolean transferIndeterminate = false;

    private static boolean mediaPanelEnabled = true;
    private static String mediaStatus = "";
    private static String mediaTitle = "";
    private static String mediaArtist = "";
    private static String mediaAlbum = "";
    private static String mediaApp = "";
    private static String mediaPlayerId = "";
    private static String mediaArtKey = "";
    private static String mediaArtworkUrl = "";
    private static long mediaDurationMs = 0L;
    private static long mediaPositionMs = 0L;
    private static String loadedArtKey = "";
    private static Bitmap loadedArtwork = null;
    private static volatile boolean fetchingArt = false;

    private MediaSession mediaSession;
    private final ExecutorService artExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public static boolean isRunning() {
        return running;
    }

    public static void start(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        Intent intent = new Intent(appCtx, PhoneBridgeService.class);
        intent.setAction(ACTION_START);
        try {
            ContextCompat.startForegroundService(appCtx, intent);
        } catch (Exception err) {
            Log.w(TAG, "Could not start PhoneBridgeService: " + err.getMessage());
        }
    }

    public static void stop(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        running = false;
        Intent stopIntent = new Intent(appCtx, PhoneBridgeService.class);
        stopIntent.setAction(ACTION_STOP);
        try {
            appCtx.stopService(stopIntent);
        } catch (Exception err) {
            Log.w(TAG, "Could not stop PhoneBridgeService: " + err.getMessage());
        }
    }

    public static void updateConnection(Context context, boolean connected, String nextPcName, String nextTransport) {
        synchronized (STATE_LOCK) {
            pcConnected = connected;
            if (nextPcName != null && !nextPcName.trim().isEmpty()) {
                pcName = nextPcName.trim();
            }
            if (nextTransport != null) {
                transportLabel = nextTransport.trim();
            }
            if (!connected) {
                mediaStatus = "";
                mediaTitle = "";
            }
        }
        requestRefresh(context);
    }

    public static void updatePcMedia(Context context, JSONObject mediaObj, String nextPcName, boolean enabled) {
        boolean shouldFetchArt = false;
        String artUrlToFetch = "";
        String artKeyToFetch = "";
        synchronized (STATE_LOCK) {
            mediaPanelEnabled = enabled;
            if (nextPcName != null && !nextPcName.trim().isEmpty()) {
                pcName = nextPcName.trim();
            }
            if (!enabled || mediaObj == null) {
                mediaStatus = "";
                mediaTitle = "";
                mediaArtist = "";
                mediaAlbum = "";
                mediaApp = "";
                mediaPlayerId = "";
                mediaArtKey = "";
                mediaArtworkUrl = "";
                mediaDurationMs = 0L;
                mediaPositionMs = 0L;
            } else {
                String status = mediaObj.optString("status", "");
                if (status.isEmpty() && mediaObj.has("playing")) {
                    status = mediaObj.optBoolean("playing", false) ? "Playing" : "Paused";
                }
                mediaStatus = status;
                mediaTitle = mediaObj.optString("title", "").trim();
                mediaArtist = mediaObj.optString("artist", "").trim();
                mediaAlbum = mediaObj.optString("album", "").trim();
                String app = mediaObj.optString("app_name", mediaObj.optString("appName", "")).trim();
                if (app.isEmpty()) app = mediaObj.optString("site_name", mediaObj.optString("siteName", "")).trim();
                mediaApp = app;
                mediaPlayerId = mediaObj.optString("player_id", mediaObj.optString("playerId", "")).trim();

                double durSec = mediaObj.optDouble("duration", -1);
                if (durSec < 0 && mediaObj.has("durationSec")) durSec = mediaObj.optDouble("durationSec", -1);
                mediaDurationMs = durSec > 0 ? Math.round(durSec * 1000.0) : 0L;

                double posSec = mediaObj.optDouble("position", 0);
                if (posSec == 0 && mediaObj.has("positionSec")) posSec = mediaObj.optDouble("positionSec", 0);
                mediaPositionMs = posSec > 0 ? Math.round(posSec * 1000.0) : 0L;

                String nextArtUrl = mediaObj.optString("artwork_url", mediaObj.optString("artworkUrl", "")).trim();
                String nextArtKey = mediaObj.optString("art_key", mediaObj.optString("artKey", nextArtUrl)).trim();
                mediaArtworkUrl = nextArtUrl;
                mediaArtKey = nextArtKey;
                if (nextArtKey.isEmpty()) {
                    loadedArtKey = "";
                    loadedArtwork = null;
                } else if (!nextArtKey.equals(loadedArtKey) && !nextArtUrl.isEmpty() && !fetchingArt) {
                    shouldFetchArt = true;
                    artUrlToFetch = nextArtUrl;
                    artKeyToFetch = nextArtKey;
                }
            }
        }
        requestRefresh(context);
        if (shouldFetchArt && context != null) {
            fetchArtworkAsync(context.getApplicationContext(), artUrlToFetch, artKeyToFetch);
        }
    }

    public static void updateFromBridge(
        Context context,
        Boolean connected,
        String nextPcName,
        String nextTransport,
        Boolean mediaEnabled,
        int activeTransfers,
        String nextTransferLabel,
        String nextTransferSubtitle,
        int progressPct,
        boolean indeterminate,
        JSONObject mediaObj
    ) {
        String artUrlToFetch = "";
        String artKeyToFetch = "";
        boolean shouldFetchArt = false;
        synchronized (STATE_LOCK) {
            if (connected != null) pcConnected = connected;
            if (nextPcName != null && !nextPcName.trim().isEmpty()) pcName = nextPcName.trim();
            if (nextTransport != null) transportLabel = nextTransport.trim();
            if (mediaEnabled != null) mediaPanelEnabled = mediaEnabled;
            transferActiveCount = Math.max(0, activeTransfers);
            transferLabel = nextTransferLabel != null ? nextTransferLabel.trim() : "";
            transferSubtitle = nextTransferSubtitle != null ? nextTransferSubtitle.trim() : "";
            transferProgressPct = Math.max(0, Math.min(100, progressPct));
            transferIndeterminate = indeterminate;

            if (mediaObj != null) {
                String status = mediaObj.optString("status", "");
                if (status.isEmpty() && mediaObj.has("playing")) {
                    status = mediaObj.optBoolean("playing", false) ? "Playing" : "Paused";
                }
                mediaStatus = status;
                mediaTitle = mediaObj.optString("title", "").trim();
                mediaArtist = mediaObj.optString("artist", "").trim();
                mediaAlbum = mediaObj.optString("album", "").trim();
                String app = mediaObj.optString("app_name", mediaObj.optString("appName", "")).trim();
                if (app.isEmpty()) app = mediaObj.optString("site_name", mediaObj.optString("siteName", "")).trim();
                mediaApp = app;
                mediaPlayerId = mediaObj.optString("player_id", mediaObj.optString("playerId", "")).trim();
                double durSec = mediaObj.optDouble("duration", -1);
                if (durSec < 0 && mediaObj.has("durationSec")) durSec = mediaObj.optDouble("durationSec", -1);
                mediaDurationMs = durSec > 0 ? Math.round(durSec * 1000.0) : 0L;
                double posSec = mediaObj.optDouble("position", 0);
                if (posSec == 0 && mediaObj.has("positionSec")) posSec = mediaObj.optDouble("positionSec", 0);
                mediaPositionMs = posSec > 0 ? Math.round(posSec * 1000.0) : 0L;

                String nextArtUrl = mediaObj.optString("artwork_url", mediaObj.optString("artworkUrl", "")).trim();
                String nextArtKey = mediaObj.optString("art_key", mediaObj.optString("artKey", nextArtUrl)).trim();
                mediaArtworkUrl = nextArtUrl;
                mediaArtKey = nextArtKey;
                if (!nextArtKey.isEmpty() && !nextArtKey.equals(loadedArtKey) && !nextArtUrl.isEmpty() && !fetchingArt) {
                    shouldFetchArt = true;
                    artUrlToFetch = nextArtUrl;
                    artKeyToFetch = nextArtKey;
                }
            }
        }
        requestRefresh(context);
        if (shouldFetchArt && context != null) {
            fetchArtworkAsync(context.getApplicationContext(), artUrlToFetch, artKeyToFetch);
        }
    }

    public static void postTransferResult(
        Context context,
        String fileName,
        String targetPcName,
        boolean success,
        String detail
    ) {
        if (context == null || !hasPostNotificationPermission(context)) return;
        Context appCtx = context.getApplicationContext();
        try {
            ensureChannelsStatic(appCtx);
            NotificationManager manager = appCtx.getSystemService(NotificationManager.class);
            if (manager == null) return;
            String pc = (targetPcName == null || targetPcName.trim().isEmpty()) ? pcName : targetPcName.trim();
            String safeName = (fileName == null || fileName.trim().isEmpty()) ? "File transfer" : fileName.trim();
            String title = success ? ("Transfer complete · " + safeName) : ("Transfer failed · " + safeName);
            String body = (detail != null && !detail.trim().isEmpty())
                ? detail.trim()
                : (success ? ("Synced with " + pc) : ("Tap to inspect transfers for " + pc));

            NotificationCompat.Builder builder = new NotificationCompat.Builder(appCtx, CHANNEL_TRANSFERS)
                .setSmallIcon(R.drawable.amethyst_mark)
                .setContentTitle(title)
                .setContentText(body)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(createRouteIntent(appCtx, "/pc/files", 702));
            manager.notify(TRANSFER_RESULT_NOTIFICATION_ID, builder.build());
        } catch (Exception err) {
            Log.w(TAG, "postTransferResult failed: " + err.getMessage());
        }
    }

    private static void fetchArtworkAsync(Context appCtx, String artUrl, String artKey) {
        PhoneBridgeService svc = activeService;
        ExecutorService exec = svc != null ? svc.artExecutor : Executors.newSingleThreadExecutor();
        fetchingArt = true;
        exec.execute(() -> {
            try {
                Bitmap bmp = NativePhonePlugin.fetchPcArtworkBitmap(appCtx, artUrl);
                synchronized (STATE_LOCK) {
                    if (artKey.equals(mediaArtKey) && bmp != null) {
                        loadedArtKey = artKey;
                        loadedArtwork = bmp;
                    }
                }
                requestRefresh(appCtx);
            } catch (Exception ignored) {
            } finally {
                fetchingArt = false;
            }
        });
    }

    private static void requestRefresh(Context context) {
        PhoneBridgeService svc = activeService;
        if (svc != null && running) {
            svc.mainHandler.post(svc::refreshNotifications);
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;
        ensureChannelsStatic(this);
        initMediaSession();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            shutdownService();
            return START_NOT_STICKY;
        }
        if (ACTION_DISCONNECT.equals(action)) {
            NativePhonePlugin.disconnectFromService();
            shutdownService();
            return START_NOT_STICKY;
        }
        if (ACTION_RECONNECT.equals(action)) {
            NativePhonePlugin.triggerReconnectFromService();
        } else if (ACTION_MEDIA_PREV.equals(action)) {
            dispatchMediaAction("previous");
        } else if (ACTION_MEDIA_NEXT.equals(action)) {
            dispatchMediaAction("next");
        } else if (ACTION_MEDIA_PLAY_PAUSE.equals(action)) {
            boolean wasPlaying;
            synchronized (STATE_LOCK) {
                wasPlaying = "Playing".equalsIgnoreCase(mediaStatus);
                mediaStatus = wasPlaying ? "Paused" : "Playing";
            }
            dispatchMediaAction(wasPlaying ? "pause" : "play");
        }

        running = true;
        promoteToForeground(buildBridgeNotification());
        refreshMediaNotification();
        return START_STICKY;
    }

    private void shutdownService() {
        running = false;
        cancelMediaNotification();
        releaseMediaSession();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (activeService == this) activeService = null;
        cancelMediaNotification();
        releaseMediaSession();
        artExecutor.shutdownNow();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void initMediaSession() {
        try {
            mediaSession = new MediaSession(this, "AmethystPcMedia");
            mediaSession.setCallback(new MediaSession.Callback() {
                @Override
                public void onPlay() {
                    synchronized (STATE_LOCK) {
                        mediaStatus = "Playing";
                    }
                    dispatchMediaAction("play");
                    refreshNotifications();
                }

                @Override
                public void onPause() {
                    synchronized (STATE_LOCK) {
                        mediaStatus = "Paused";
                    }
                    dispatchMediaAction("pause");
                    refreshNotifications();
                }

                @Override
                public void onSkipToNext() {
                    dispatchMediaAction("next");
                }

                @Override
                public void onSkipToPrevious() {
                    dispatchMediaAction("previous");
                }

                @Override
                public void onSeekTo(long posMs) {
                    synchronized (STATE_LOCK) {
                        mediaPositionMs = Math.max(0L, posMs);
                    }
                    long sec = Math.max(0L, Math.round(posMs / 1000.0));
                    String pid;
                    synchronized (STATE_LOCK) {
                        pid = mediaPlayerId;
                    }
                    NativePhonePlugin.dispatchRemoteMediaControl(getApplicationContext(), null, pid, sec);
                    refreshMediaNotification();
                }
            });
        } catch (Exception err) {
            Log.w(TAG, "MediaSession init failed: " + err.getMessage());
            mediaSession = null;
        }
    }

    private void releaseMediaSession() {
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (Exception ignored) {}
            mediaSession = null;
        }
    }

    private void dispatchMediaAction(String action) {
        String pid;
        synchronized (STATE_LOCK) {
            pid = mediaPlayerId;
        }
        NativePhonePlugin.dispatchRemoteMediaControl(getApplicationContext(), action, pid, -1L);
    }

    private void promoteToForeground(Notification notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void refreshNotifications() {
        if (!running) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null && hasPostNotificationPermission(this)) {
            try {
                manager.notify(NOTIFICATION_ID, buildBridgeNotification());
            } catch (Exception ignored) {}
        }
        refreshMediaNotification();
    }

    private void refreshMediaNotification() {
        boolean showMedia;
        String status;
        String title;
        String artist;
        String album;
        String app;
        String pc;
        long durMs;
        long posMs;
        Bitmap art;
        synchronized (STATE_LOCK) {
            status = mediaStatus;
            title = mediaTitle;
            artist = mediaArtist;
            album = mediaAlbum;
            app = mediaApp;
            pc = pcName;
            durMs = mediaDurationMs;
            posMs = mediaPositionMs;
            art = loadedArtwork;
            showMedia = running
                && pcConnected
                && mediaPanelEnabled
                && !title.isEmpty()
                && ("Playing".equalsIgnoreCase(status) || "Paused".equalsIgnoreCase(status));
        }
        if (!showMedia) {
            cancelMediaNotification();
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || !hasPostNotificationPermission(this)) return;

        boolean playing = "Playing".equalsIgnoreCase(status);
        try {
            if (mediaSession != null) {
                MediaMetadata.Builder meta = new MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, !artist.isEmpty() ? artist : (!app.isEmpty() ? app : pc))
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, !album.isEmpty() ? album : pc);
                if (durMs > 0L) {
                    meta.putLong(MediaMetadata.METADATA_KEY_DURATION, durMs);
                }
                if (art != null) {
                    meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
                }
                mediaSession.setMetadata(meta.build());

                long actions = PlaybackState.ACTION_PLAY
                    | PlaybackState.ACTION_PAUSE
                    | PlaybackState.ACTION_PLAY_PAUSE
                    | PlaybackState.ACTION_SKIP_TO_NEXT
                    | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                    | PlaybackState.ACTION_SEEK_TO;
                PlaybackState.Builder pb = new PlaybackState.Builder()
                    .setActions(actions)
                    .setState(
                        playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                        posMs,
                        playing ? 1.0f : 0.0f,
                        SystemClock.elapsedRealtime()
                    );
                mediaSession.setPlaybackState(pb.build());
                mediaSession.setActive(true);
            }

            Notification.MediaStyle style = new Notification.MediaStyle();
            if (mediaSession != null) {
                style.setMediaSession(mediaSession.getSessionToken());
            }
            style.setShowActionsInCompactView(0, 1, 2);

            String subtitleText = !artist.isEmpty() ? artist : (!app.isEmpty() ? app : pc);
            String subText = !app.isEmpty() ? (app + " · " + pc) : ("Now playing on " + pc);

            Notification.Action prevAct = new Notification.Action.Builder(
                Icon.createWithResource(this, android.R.drawable.ic_media_previous),
                "Previous",
                createServiceAction(this, ACTION_MEDIA_PREV, 710)
            ).build();
            Notification.Action playPauseAct = new Notification.Action.Builder(
                Icon.createWithResource(
                    this,
                    playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play
                ),
                playing ? "Pause" : "Play",
                createServiceAction(this, ACTION_MEDIA_PLAY_PAUSE, 711)
            ).build();
            Notification.Action nextAct = new Notification.Action.Builder(
                Icon.createWithResource(this, android.R.drawable.ic_media_next),
                "Next",
                createServiceAction(this, ACTION_MEDIA_NEXT, 712)
            ).build();

            Notification.Builder builder = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_MEDIA)
                : new Notification.Builder(this))
                .setSmallIcon(R.drawable.amethyst_mark)
                .setContentTitle(title)
                .setContentText(subtitleText)
                .setSubText(subText)
                .setStyle(style)
                .addAction(prevAct)
                .addAction(playPauseAct)
                .addAction(nextAct)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(playing)
                .setContentIntent(createRouteIntent(this, "/pc/remote", 703));
            if (art != null) {
                builder.setLargeIcon(art);
            }
            manager.notify(MEDIA_NOTIFICATION_ID, builder.build());
        } catch (Exception err) {
            Log.w(TAG, "refreshMediaNotification failed: " + err.getMessage());
        }
    }

    private void cancelMediaNotification() {
        try {
            if (mediaSession != null) mediaSession.setActive(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.cancel(MEDIA_NOTIFICATION_ID);
        } catch (Exception ignored) {}
    }

    private Notification buildBridgeNotification() {
        boolean connected;
        String pc;
        String transport;
        int txCount;
        String txLabel;
        String txSub;
        int txPct;
        boolean txIndet;
        String mTitle;
        String mStatus;
        boolean mEnabled;
        synchronized (STATE_LOCK) {
            connected = pcConnected;
            pc = pcName;
            transport = transportLabel;
            txCount = transferActiveCount;
            txLabel = transferLabel;
            txSub = transferSubtitle;
            txPct = transferProgressPct;
            txIndet = transferIndeterminate;
            mTitle = mediaTitle;
            mStatus = mediaStatus;
            mEnabled = mediaPanelEnabled;
        }

        if (txCount > 0) {
            String title = txCount == 1
                ? ("Sending " + (txLabel.isEmpty() ? "file" : txLabel))
                : ("Transferring " + txCount + " files · " + txPct + "%");
            String body = !txSub.isEmpty()
                ? txSub
                : (txPct > 0 ? (txPct + "% · Syncing with " + pc) : ("Syncing with " + pc));
            return new NotificationCompat.Builder(this, CHANNEL_BRIDGE)
                .setSmallIcon(R.drawable.amethyst_mark)
                .setContentTitle(title)
                .setContentText(body)
                .setProgress(100, txPct, txIndet)
                .setOngoing(true)
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setContentIntent(createRouteIntent(this, "/pc/files", 701))
                .addAction(0, "Transfers", createRouteIntent(this, "/pc/files", 702))
                .build();
        }

        String title;
        String text;
        if (!connected) {
            title = "Reconnecting to " + pc;
            text = transport.isEmpty()
                ? "Waiting for network or PC bridge"
                : ("Via " + transport + " · Waiting for PC");
        } else {
            title = "Connected to " + pc;
            boolean hasMedia = mEnabled && !mTitle.isEmpty()
                && ("Playing".equalsIgnoreCase(mStatus) || "Paused".equalsIgnoreCase(mStatus));
            if (hasMedia) {
                text = ("Playing".equalsIgnoreCase(mStatus) ? "Playing " : "Paused: ") + mTitle
                    + (transport.isEmpty() ? "" : " · " + transport);
            } else {
                text = "Clipboard, notifications & files synced"
                    + (transport.isEmpty() ? "" : " · " + transport);
            }
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_BRIDGE)
            .setSmallIcon(R.drawable.amethyst_mark)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(createRouteIntent(this, "/", 700));

        if (!connected) {
            builder.addAction(0, "Reconnect", createServiceAction(this, ACTION_RECONNECT, 704));
        } else {
            builder.addAction(0, "Transfers", createRouteIntent(this, "/pc/files", 705));
        }
        builder.addAction(0, "Disconnect", createServiceAction(this, ACTION_DISCONNECT, 706));
        return builder.build();
    }

    private static PendingIntent createServiceAction(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, PhoneBridgeService.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getService(context, requestCode, intent, flags);
    }

    private static PendingIntent createRouteIntent(Context context, String route, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.putExtra("amethystRoute", route);
        intent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getActivity(context, requestCode, intent, flags);
    }

    private static boolean hasPostNotificationPermission(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private static void ensureChannelsStatic(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        if (manager.getNotificationChannel(CHANNEL_BRIDGE) == null) {
            NotificationChannel bridge = new NotificationChannel(
                CHANNEL_BRIDGE,
                "PC Sync Bridge & Transfers",
                NotificationManager.IMPORTANCE_LOW
            );
            bridge.setDescription("Live connection status and active file transfers with your paired PC");
            bridge.setSound(null, null);
            bridge.enableVibration(false);
            bridge.setShowBadge(false);
            manager.createNotificationChannel(bridge);
        }

        if (manager.getNotificationChannel(CHANNEL_MEDIA) == null) {
            NotificationChannel media = new NotificationChannel(
                CHANNEL_MEDIA,
                "PC Now Playing",
                NotificationManager.IMPORTANCE_LOW
            );
            media.setDescription("Playback controls for media playing on your paired PC");
            media.setSound(null, null);
            media.enableVibration(false);
            media.setShowBadge(false);
            manager.createNotificationChannel(media);
        }

        if (manager.getNotificationChannel(CHANNEL_TRANSFERS) == null) {
            NotificationChannel tx = new NotificationChannel(
                CHANNEL_TRANSFERS,
                "File Transfers",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            tx.setDescription("Completion alerts for files sent between phone and PC");
            manager.createNotificationChannel(tx);
        }
    }
}
