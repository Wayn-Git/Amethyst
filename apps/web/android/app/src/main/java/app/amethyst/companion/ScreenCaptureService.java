package app.amethyst.companion;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;

/**
 * Foreground mediaProjection service owning NativeScreenController.
 */
public final class ScreenCaptureService extends Service {
    public static final String ACTION_START = "app.amethyst.companion.SCREEN_START";
    public static final String ACTION_STOP = "app.amethyst.companion.SCREEN_STOP";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";
    public static final String EXTRA_MAX_SIZE = "maxSize";
    public static final String EXTRA_FPS = "fps";
    public static final String EXTRA_BITRATE = "bitrate";

    private static final String CHANNEL_ID = "amethyst_screen_mirror";
    private static final int NOTIFICATION_ID = 4105;

    private static volatile NativeScreenController activeController;
    private static volatile NativeScreenController.SocketBridge socketBridge;

    public static void setSocketBridge(NativeScreenController.SocketBridge bridge) {
        socketBridge = bridge;
    }

    public static NativeScreenController getActiveController() {
        return activeController;
    }

    public static void stopActive(Context context, String reason) {
        NativeScreenController ctrl = activeController;
        if (ctrl != null) {
            ctrl.stop(reason, true);
        }
        Intent stop = new Intent(context, ScreenCaptureService.class);
        stop.setAction(ACTION_STOP);
        try {
            context.startService(stop);
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            NativeScreenController ctrl = activeController;
            if (ctrl != null) {
                ctrl.stop("user_stopped", true);
                activeController = null;
            }
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(intent.getAction())) {
            ensureChannel();
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }

            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
            Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
            int maxSize = intent.getIntExtra(EXTRA_MAX_SIZE, 1920);
            int fps = intent.getIntExtra(EXTRA_FPS, 60);
            int bitrate = intent.getIntExtra(EXTRA_BITRATE, 8_000_000);

            MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            MediaProjection projection = (mpm != null && resultData != null)
                    ? mpm.getMediaProjection(resultCode, resultData)
                    : null;

            if (projection == null) {
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }

            NativeScreenController.SocketBridge bridge = socketBridge;
            if (bridge == null) {
                projection.stop();
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }

            if (activeController != null) {
                activeController.stop("replaced", false);
            }
            NativeScreenController ctrl = new NativeScreenController(this, bridge);
            activeController = ctrl;
            ctrl.start(projection, maxSize, fps, bitrate);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        NativeScreenController ctrl = activeController;
        if (ctrl != null) {
            ctrl.stop("user_stopped", true);
            activeController = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "Screen Mirroring",
                        NotificationManager.IMPORTANCE_LOW
                );
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification() {
        Intent stopIntent = new Intent(this, ScreenCaptureService.class);
        stopIntent.setAction(ACTION_STOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent stopPending = PendingIntent.getService(this, 0, stopIntent, piFlags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("Amethyst Screen Mirror")
                .setContentText("Sharing screen with paired desktop")
                .setSmallIcon(android.R.drawable.presence_video_online)
                .setOngoing(true)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPending)
                .build();
    }
}

