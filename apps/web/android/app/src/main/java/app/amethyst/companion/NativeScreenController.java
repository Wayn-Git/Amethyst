package app.amethyst.companion;

import android.content.Context;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Surface;
import android.view.WindowManager;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Iterator;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONObject;

/**
 * Captures the Android display via MediaProjection + VirtualDisplay and encodes H.264 Annex B
 * frames into 0x05 WebSocket binary packets.
 *
 * Ported from NectarLink (commit 6f1643517e0c73a621e0b989611f96c1487737ad, 2026-12-14)
 * per ADR-0025 with owner/contributor permission under MIT.
 */
public final class NativeScreenController {
    private static final String TAG = "AmethystScreen";
    private static final byte PACKET_TYPE_SCREEN = 0x05;
    private static final int HEADER_SIZE = 14;
    private static final int QUEUE_DEPTH = 8;
    private static final long KEYFRAME_THROTTLE_MS = 500L;

    public interface SocketBridge {
        AmethystPhoneSocket socket();
        void onEnded(String reason);
    }

    private static final class QueuedFrame {
        final boolean key;
        final byte[] packet;

        QueuedFrame(boolean key, byte[] packet) {
            this.key = key;
            this.packet = packet;
        }
    }

    private final Context context;
    private final SocketBridge bridge;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicInteger seq = new AtomicInteger(0);
    private final AtomicLong writtenBytes = new AtomicLong(0);
    private final AtomicLong ackedBytes = new AtomicLong(0);
    private final LinkedBlockingDeque<QueuedFrame> sendQueue = new LinkedBlockingDeque<>(QUEUE_DEPTH);

    private MediaProjection projection;
    private MediaProjection.Callback projectionCallback;
    private VirtualDisplay virtualDisplay;
    private MediaCodec mediaCodec;
    private Surface inputSurface;
    private Thread drainThread;
    private Thread sendThread;
    private byte[] spsPpsBytes;
    private volatile int targetBitrate = 8_000_000;
    private volatile boolean needsKeyframe = false;
    private long lastKeyframeReqMs = 0L;

    public NativeScreenController(Context context, SocketBridge bridge) {
        this.context = context.getApplicationContext();
        this.bridge = bridge;
    }

    public boolean isRunning() {
        return running.get();
    }

    public synchronized void start(
            MediaProjection mediaProjection,
            int maxSize,
            int fps,
            int bitrate
    ) {
        if (running.get()) return;
        this.projection = mediaProjection;
        this.targetBitrate = Math.max(100_000, Math.min(50_000_000, bitrate));
        this.seq.set(0);
        this.writtenBytes.set(0);
        this.ackedBytes.set(0);
        this.spsPpsBytes = null;
        this.needsKeyframe = false;
        this.sendQueue.clear();

        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager wm = (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
        if (wm != null && wm.getDefaultDisplay() != null) {
            wm.getDefaultDisplay().getRealMetrics(metrics);
        } else {
            metrics.widthPixels = 1080;
            metrics.heightPixels = 1920;
            metrics.densityDpi = 320;
        }

        int[] dims = fitEncoderSize(metrics.widthPixels, metrics.heightPixels, maxSize);
        int width = dims[0];
        int height = dims[1];
        int clampedFps = Math.max(1, Math.min(120, fps));

        try {
            projectionCallback = new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    stop("user_stopped", true);
                }
            };
            mediaProjection.registerCallback(projectionCallback, new Handler(Looper.getMainLooper()));

            MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            format.setInteger(MediaFormat.KEY_BIT_RATE, targetBitrate);
            format.setInteger(MediaFormat.KEY_FRAME_RATE, clampedFps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2);
            format.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 200_000L);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                format.setInteger(MediaFormat.KEY_PRIORITY, 0);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                format.setInteger(MediaFormat.KEY_LATENCY, 0);
            }

            mediaCodec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
            mediaCodec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            inputSurface = mediaCodec.createInputSurface();
            mediaCodec.start();

            virtualDisplay = mediaProjection.createVirtualDisplay(
                    "AmethystScreen",
                    width,
                    height,
                    Math.max(120, metrics.densityDpi),
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    inputSurface,
                    null,
                    null
            );

            running.set(true);
            sendConfig(width, height, 0);
            sendState("streaming", null);

            drainThread = new Thread(this::drainLoop, "amethyst-screen-drain");
            sendThread = new Thread(this::sendLoop, "amethyst-screen-send");
            drainThread.start();
            sendThread.start();
        } catch (Exception e) {
            Log.e(TAG, "Failed to start screen encoder", e);
            sendError("encoder_failed", e.getMessage(), true);
            stop("encoder_failed", false);
        }
    }

    public synchronized void stop(String reason, boolean notifyRemote) {
        boolean wasRunning = running.getAndSet(false);
        if (drainThread != null) {
            drainThread.interrupt();
            drainThread = null;
        }
        if (sendThread != null) {
            sendThread.interrupt();
            sendThread = null;
        }
        sendQueue.clear();

        if (virtualDisplay != null) {
            try { virtualDisplay.release(); } catch (Exception ignored) {}
            virtualDisplay = null;
        }
        if (mediaCodec != null) {
            try { mediaCodec.stop(); } catch (Exception ignored) {}
            try { mediaCodec.release(); } catch (Exception ignored) {}
            mediaCodec = null;
        }
        if (inputSurface != null) {
            try { inputSurface.release(); } catch (Exception ignored) {}
            inputSurface = null;
        }
        if (projection != null) {
            if (projectionCallback != null) {
                try { projection.unregisterCallback(projectionCallback); } catch (Exception ignored) {}
                projectionCallback = null;
            }
            try { projection.stop(); } catch (Exception ignored) {}
            projection = null;
        }

        if (wasRunning && notifyRemote) {
            sendState("ended", reason != null ? reason : "user_stopped");
        }
        if (wasRunning) {
            bridge.onEnded(reason != null ? reason : "user_stopped");
        }
    }

    public void requestKeyframe() {
        if (!running.get() || mediaCodec == null) return;
        long now = System.currentTimeMillis();
        if (now - lastKeyframeReqMs < KEYFRAME_THROTTLE_MS) return;
        lastKeyframeReqMs = now;
        try {
            Bundle params = new Bundle();
            params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0);
            mediaCodec.setParameters(params);
        } catch (Exception e) {
            Log.w(TAG, "requestKeyframe failed: " + e.getMessage());
        }
    }

    public void onAck(long bytes) {
        if (bytes > 0) {
            ackedBytes.addAndGet(bytes);
        }
    }

    private void drainLoop() {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        while (running.get()) {
            try {
                MediaCodec codec = mediaCodec;
                if (codec == null) break;
                int outIdx = codec.dequeueOutputBuffer(info, 20_000L);
                if (outIdx < 0) continue;

                ByteBuffer buf = codec.getOutputBuffer(outIdx);
                if (buf != null && info.size > 0) {
                    buf.position(info.offset);
                    buf.limit(info.offset + info.size);
                    byte[] data = new byte[info.size];
                    buf.get(data);

                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                        spsPpsBytes = data;
                    } else {
                        boolean isKey = (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
                        enqueueEncodedFrame(data, isKey, info.presentationTimeUs);
                    }
                }
                codec.releaseOutputBuffer(outIdx, false);
            } catch (Exception e) {
                if (running.get()) {
                    Log.w(TAG, "drainLoop error: " + e.getMessage());
                    sendError("encoder_failed", e.getMessage(), true);
                    stop("encoder_failed", false);
                }
                break;
            }
        }
    }

    private void enqueueEncodedFrame(byte[] data, boolean isKey, long timeUs) {
        if (needsKeyframe && !isKey) {
            requestKeyframe();
            return;
        }
        if (isKey) {
            needsKeyframe = false;
        }
        byte[] sps = isKey ? spsPpsBytes : null;
        int payloadLen = (sps != null ? sps.length : 0) + data.length;
        ByteBuffer pkt = ByteBuffer.allocate(HEADER_SIZE + payloadLen).order(ByteOrder.BIG_ENDIAN);
        pkt.put(PACKET_TYPE_SCREEN);
        pkt.put((byte) (isKey ? 0x01 : 0x00));
        pkt.putInt(seq.getAndIncrement());
        pkt.putLong(timeUs);
        if (sps != null) pkt.put(sps);
        pkt.put(data);
        byte[] bytes = pkt.array();

        synchronized (sendQueue) {
            if (isKey) {
                // skip_to_keyframe: drop queued delta frames
                Iterator<QueuedFrame> it = sendQueue.iterator();
                while (it.hasNext()) {
                    if (!it.next().key) it.remove();
                }
                while (sendQueue.remainingCapacity() == 0) {
                    sendQueue.pollFirst();
                }
                sendQueue.offerLast(new QueuedFrame(true, bytes));
            } else {
                if (!sendQueue.offerLast(new QueuedFrame(false, bytes))) {
                    needsKeyframe = true;
                    requestKeyframe();
                }
            }
        }
    }

    private void sendLoop() {
        while (running.get()) {
            try {
                long inFlight = writtenBytes.get() - ackedBytes.get();
                long maxInFlight = Math.max(65_536L, (long) (targetBitrate / 8.0 * 0.25));
                if (inFlight > maxInFlight) {
                    Thread.sleep(15L);
                    continue;
                }
                QueuedFrame frame = sendQueue.takeFirst();
                AmethystPhoneSocket sock = bridge.socket();
                if (sock != null && sock.isOpen()) {
                    if (sock.sendBinary(frame.packet)) {
                        writtenBytes.addAndGet(frame.packet.length);
                    }
                }
            } catch (InterruptedException ie) {
                break;
            } catch (Exception e) {
                if (running.get()) {
                    Log.w(TAG, "sendLoop error: " + e.getMessage());
                }
            }
        }
    }

    private void sendState(String state, String reason) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", "screen_state");
            obj.put("state", state);
            if (reason != null) obj.put("reason", reason);
            AmethystPhoneSocket sock = bridge.socket();
            if (sock != null && sock.isOpen()) sock.sendText(obj.toString());
        } catch (Exception ignored) {}
    }

    private void sendConfig(int width, int height, int rotation) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", "screen_config");
            obj.put("codec", "h264");
            obj.put("width", width);
            obj.put("height", height);
            obj.put("rotation", rotation);
            obj.put("session", 0);
            AmethystPhoneSocket sock = bridge.socket();
            if (sock != null && sock.isOpen()) sock.sendText(obj.toString());
        } catch (Exception ignored) {}
    }

    private void sendError(String code, String message, boolean fatal) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", "screen_error");
            obj.put("code", code);
            obj.put("message", message != null ? message : "");
            obj.put("fatal", fatal);
            AmethystPhoneSocket sock = bridge.socket();
            if (sock != null && sock.isOpen()) sock.sendText(obj.toString());
        } catch (Exception ignored) {}
    }

    static int[] fitEncoderSize(int rawW, int rawH, int maxSize) {
        int clampedMax = Math.max(240, Math.min(4096, maxSize));
        int longest = Math.max(rawW, rawH);
        double scale = longest > clampedMax ? (double) clampedMax / longest : 1.0;
        int w = Math.max(240, ((int) (rawW * scale)) & ~15);
        int h = Math.max(240, ((int) (rawH * scale)) & ~15);

        MediaCodecInfo.VideoCapabilities caps = findAvcVideoCaps();
        if (caps != null) {
            while (!caps.isSizeSupported(w, h) && Math.max(w, h) > 240) {
                w = Math.max(240, ((int) (w * 0.85)) & ~15);
                h = Math.max(240, ((int) (h * 0.85)) & ~15);
            }
        }
        return new int[] {w, h};
    }

    private static MediaCodecInfo.VideoCapabilities findAvcVideoCaps() {
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (!info.isEncoder()) continue;
                for (String type : info.getSupportedTypes()) {
                    if (MediaFormat.MIMETYPE_VIDEO_AVC.equalsIgnoreCase(type)) {
                        return info.getCapabilitiesForType(type).getVideoCapabilities();
                    }
                }
            }
        } catch (Exception ignored) {}
        return null;
    }
}

