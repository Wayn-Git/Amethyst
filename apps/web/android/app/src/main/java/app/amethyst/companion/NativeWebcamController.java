package app.amethyst.companion;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;
import android.util.Range;
import android.util.Size;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.Bridge;

import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Camera2 + SurfaceView + MediaCodec H.264 webcam pipeline.
 * Renders 60fps hardware preview behind a transparent Capacitor WebView and
 * streams Annex-B H.264 frames over AmethystPhoneSocket with near-zero latency.
 */
public class NativeWebcamController {
    private static final String TAG = "AmethystWebcam";
    private static final byte BINARY_WEBCAM_H264 = 0x04;

    private final Context context;
    private final Bridge bridge;

    private HandlerThread cameraThread;
    private Handler cameraHandler;
    private HandlerThread encoderThread;
    private Handler encoderHandler;

    private View backingView;
    private SurfaceView surfaceView;
    private volatile boolean surfaceReady = false;
    private CameraDevice cameraDevice;
    private CameraCaptureSession captureSession;
    private CaptureRequest.Builder previewBuilder;
    private MediaCodec mediaCodec;
    private Surface encoderSurface;

    private AmethystPhoneSocket remoteSocket;
    private volatile String hostUrl = "";
    private volatile String token = "";

    private volatile String facing = "back";
    private volatile int targetResolution = 1080;
    private volatile int targetFps = 30;
    private volatile float zoomRatio = 1.0f;
    private volatile boolean torchOn = false;
    private volatile boolean streaming = false;
    private volatile boolean active = false;

    private int streamWidth = 1280;
    private int streamHeight = 720;
    private int sensorOrientation = 90;
    private Rect activeArraySize = null;
    private Range<Integer> chosenFpsRange = null;
    private float minZoom = 1.0f;
    private float maxZoom = 4.0f;
    private boolean hasFlash = false;

    private byte[] spsPpsBytes = null;
    private final AtomicBoolean encodingLoopRunning = new AtomicBoolean(false);
    private volatile long lastMetaSentMs = 0L;

    public NativeWebcamController(Context context, Bridge bridge) {
        this.context = context;
        this.bridge = bridge;
    }

    public void setConnectionInfo(String hostUrl, String token) {
        this.hostUrl = hostUrl != null ? hostUrl : "";
        this.token = token != null ? token : "";
    }

    public synchronized void start(
        String facing,
        int resolution,
        int fps,
        float zoom,
        boolean torch,
        boolean streaming
    ) {
        this.facing = "front".equals(facing) ? "front" : "back";
        this.targetResolution = resolution >= 2160 ? 2160 : (resolution >= 1080 ? 1080 : 720);
        this.targetFps = fps >= 50 ? 60 : (fps <= 20 ? 15 : 30);
        this.zoomRatio = Math.max(0.4f, zoom);
        this.torchOn = torch && "back".equals(this.facing);
        this.streaming = streaming;
        this.active = true;

        ensureThreads();
        emitWebcamState("starting", null);
        attachPreviewSurface();
        if (this.streaming) {
            ensureRemoteSocket();
        }
        cameraHandler.post(this::openCameraInternal);
    }

    public synchronized void update(
        String facing,
        int resolution,
        int fps,
        float zoom,
        boolean torch,
        boolean streaming
    ) {
        if (!active) {
            start(facing, resolution, fps, zoom, torch, streaming);
            return;
        }
        String normFacing = "front".equals(facing) ? "front" : "back";
        int normRes = resolution >= 2160 ? 2160 : (resolution >= 1080 ? 1080 : 720);
        int normFps = fps >= 50 ? 60 : (fps <= 20 ? 15 : 30);
        boolean normTorch = torch && "back".equals(normFacing);

        boolean needsReopen = !normFacing.equals(this.facing)
            || normRes != this.targetResolution
            || normFps != this.targetFps
            || streaming != this.streaming;

        this.facing = normFacing;
        this.targetResolution = normRes;
        this.targetFps = normFps;
        this.zoomRatio = Math.max(0.4f, zoom);
        this.torchOn = normTorch;
        this.streaming = streaming;

        if (this.streaming) {
            ensureRemoteSocket();
        } else {
            sendStopSignal();
        }

        if (needsReopen) {
            emitWebcamState("starting", null);
            cameraHandler.post(this::openCameraInternal);
        } else {
            cameraHandler.post(this::applyRepeatingControls);
            sendMeta(true);
        }
    }

    public synchronized void stop() {
        active = false;
        streaming = false;
        sendStopSignal();
        closeSocket();
        if (cameraHandler != null) {
            cameraHandler.post(this::closeCameraInternal);
        } else {
            closeCameraInternal();
        }
        detachPreviewSurface();
        emitWebcamState("stopped", null);
    }

    private void ensureThreads() {
        if (cameraThread == null) {
            cameraThread = new HandlerThread("AmethystWebcamCam");
            cameraThread.start();
            cameraHandler = new Handler(cameraThread.getLooper());
        }
        if (encoderThread == null) {
            encoderThread = new HandlerThread("AmethystWebcamEnc");
            encoderThread.start();
            encoderHandler = new Handler(encoderThread.getLooper());
        }
    }

    private void attachPreviewSurface() {
        Activity activity = bridge != null ? bridge.getActivity() : null;
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (activity == null || webView == null) return;

        activity.runOnUiThread(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).setWebcamOverlayActive(true);
            } else {
                webView.setBackgroundColor(Color.TRANSPARENT);
                webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            }
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null && backingView == null) {
                backingView = new View(activity);
                backingView.setBackgroundColor(Color.BLACK);
                FrameLayout.LayoutParams bgLp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
                parent.addView(backingView, 0, bgLp);
            }
            if (surfaceView == null) {
                surfaceView = new SurfaceView(activity);
                surfaceView.setZOrderMediaOverlay(false);
                surfaceView.getHolder().addCallback(new SurfaceHolder.Callback() {
                    @Override
                    public void surfaceCreated(@NonNull SurfaceHolder holder) {
                        surfaceReady = true;
                        if (active && cameraHandler != null) {
                            cameraHandler.post(() -> {
                                if (cameraDevice != null && captureSession == null) {
                                    createCaptureSessionInternal();
                                } else if (cameraDevice == null) {
                                    openCameraInternal();
                                }
                            });
                        }
                    }

                    @Override
                    public void surfaceChanged(@NonNull SurfaceHolder holder, int format, int width, int height) {
                        layoutPreviewSurface();
                    }

                    @Override
                    public void surfaceDestroyed(@NonNull SurfaceHolder holder) {
                        surfaceReady = false;
                    }
                });
                if (parent != null) {
                    int insertIdx = backingView != null ? 1 : 0;
                    FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        Gravity.CENTER
                    );
                    parent.addView(surfaceView, Math.min(insertIdx, parent.getChildCount()), lp);
                    parent.post(this::layoutPreviewSurface);
                }
            }
            layoutPreviewSurface();
        });
    }

    private void layoutPreviewSurface() {
        Activity activity = bridge != null ? bridge.getActivity() : null;
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (activity == null || webView == null || surfaceView == null) return;

        activity.runOnUiThread(() -> {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent == null || surfaceView == null) return;
            int pw = parent.getWidth();
            int ph = parent.getHeight();
            if (pw <= 0 || ph <= 0) {
                if (active && parent.isAttachedToWindow()) {
                    parent.post(this::layoutPreviewSurface);
                }
                return;
            }

            int displayRot = getDisplayRotationDegrees();
            boolean portraitDisplay = (displayRot == 0 || displayRot == 180);
            float camW = portraitDisplay ? streamHeight : streamWidth;
            float camH = portraitDisplay ? streamWidth : streamHeight;
            if (camW <= 0 || camH <= 0) return;

            float scale = Math.max(pw / camW, ph / camH);
            int targetW = Math.round(camW * scale);
            int targetH = Math.round(camH * scale);

            ViewGroup.LayoutParams rawLp = surfaceView.getLayoutParams();
            if (rawLp instanceof FrameLayout.LayoutParams) {
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) rawLp;
                if (lp.width != targetW || lp.height != targetH) {
                    lp.width = targetW;
                    lp.height = targetH;
                    lp.gravity = Gravity.CENTER;
                    surfaceView.setLayoutParams(lp);
                }
            }
        });
    }

    private void detachPreviewSurface() {
        Activity activity = bridge != null ? bridge.getActivity() : null;
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).setWebcamOverlayActive(false);
            } else if (webView != null) {
                webView.setBackgroundColor(Color.parseColor("#F2F2F7"));
                webView.setLayerType(View.LAYER_TYPE_NONE, null);
            }
            if (surfaceView != null) {
                ViewGroup parent = (ViewGroup) surfaceView.getParent();
                if (parent != null) {
                    parent.removeView(surfaceView);
                }
                surfaceView = null;
                surfaceReady = false;
            }
            if (backingView != null) {
                ViewGroup parent = (ViewGroup) backingView.getParent();
                if (parent != null) {
                    parent.removeView(backingView);
                }
                backingView = null;
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void openCameraInternal() {
        if (!active) return;
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            emitWebcamState("error", "Camera permission denied");
            return;
        }
        closeCameraInternal();
        try {
            CameraManager manager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            if (manager == null) {
                emitWebcamState("error", "Camera service unavailable");
                return;
            }
            int wantedFacing = "front".equals(facing)
                ? CameraCharacteristics.LENS_FACING_FRONT
                : CameraCharacteristics.LENS_FACING_BACK;

            String chosenId = null;
            CameraCharacteristics chosenChars = null;
            for (String id : manager.getCameraIdList()) {
                CameraCharacteristics chars = manager.getCameraCharacteristics(id);
                Integer lf = chars.get(CameraCharacteristics.LENS_FACING);
                if (lf != null && lf == wantedFacing) {
                    chosenId = id;
                    chosenChars = chars;
                    break;
                }
            }
            if (chosenId == null || chosenChars == null) {
                emitWebcamState("error", "No matching camera found");
                return;
            }

            Integer so = chosenChars.get(CameraCharacteristics.SENSOR_ORIENTATION);
            sensorOrientation = so != null ? so : 90;
            activeArraySize = chosenChars.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
            Boolean flashAvail = chosenChars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            hasFlash = Boolean.TRUE.equals(flashAvail);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Range<Float> zr = chosenChars.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                if (zr != null) {
                    minZoom = Math.max(0.4f, zr.getLower());
                    maxZoom = Math.max(minZoom, zr.getUpper());
                } else {
                    minZoom = 1.0f;
                    maxZoom = 4.0f;
                }
            } else {
                minZoom = 1.0f;
                Float mdz = chosenChars.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
                maxZoom = mdz != null && mdz > 1.0f ? mdz : 4.0f;
            }

            StreamConfigurationMap map = chosenChars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            Size chosenSize = chooseBestSize(map, targetResolution);
            streamWidth = chosenSize.getWidth();
            streamHeight = chosenSize.getHeight();
            chosenFpsRange = chooseBestFpsRange(
                chosenChars.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES),
                targetFps
            );
            layoutPreviewSurface();

            manager.openCamera(chosenId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(@NonNull CameraDevice camera) {
                    if (!active) {
                        camera.close();
                        return;
                    }
                    cameraDevice = camera;
                    createCaptureSessionInternal();
                }

                @Override
                public void onDisconnected(@NonNull CameraDevice camera) {
                    camera.close();
                    if (cameraDevice == camera) cameraDevice = null;
                    emitWebcamState("error", "Camera disconnected");
                }

                @Override
                public void onError(@NonNull CameraDevice camera, int error) {
                    camera.close();
                    if (cameraDevice == camera) cameraDevice = null;
                    Log.e(TAG, "Camera2 error: " + error);
                    emitWebcamState("error", "Camera device error (" + error + ")");
                }
            }, cameraHandler);
        } catch (Exception e) {
            Log.e(TAG, "openCameraInternal failed", e);
            emitWebcamState("error", e.getMessage() != null ? e.getMessage() : "Failed to open camera");
        }
    }

    private Size chooseBestSize(StreamConfigurationMap map, int targetH) {
        if (map == null) return new Size(1280, 720);
        Size[] sizes = map.getOutputSizes(SurfaceTexture.class);
        if (sizes == null || sizes.length == 0) return new Size(1280, 720);

        int desiredW = targetH >= 2160 ? 3840 : (targetH >= 1080 ? 1920 : 1280);
        int desiredH = targetH >= 2160 ? 2160 : (targetH >= 1080 ? 1080 : 720);

        Size best = sizes[0];
        long bestScore = Long.MAX_VALUE;
        for (Size s : sizes) {
            int w = s.getWidth();
            int h = s.getHeight();
            if (w < h) continue;
            // Prefer 16:9 sizes close to desiredW x desiredH
            long areaDiff = Math.abs((long) w * h - (long) desiredW * desiredH);
            long aspectPenalty = Math.abs(w * 9L - h * 16L) * 2000L;
            long score = areaDiff + aspectPenalty;
            if (score < bestScore) {
                bestScore = score;
                best = s;
            }
        }
        return best;
    }

    private void createCaptureSessionInternal() {
        if (!active || cameraDevice == null || surfaceView == null || !surfaceReady) return;
        try {
            stopEncoderInternal();
            Surface previewSurface = surfaceView.getHolder().getSurface();
            if (previewSurface == null || !previewSurface.isValid()) {
                emitWebcamState("error", "Camera preview surface unavailable");
                return;
            }

            List<Surface> targets = new ArrayList<>();
            targets.add(previewSurface);

            if (streaming) {
                startEncoderInternal();
                if (encoderSurface != null && encoderSurface.isValid()) {
                    targets.add(encoderSurface);
                }
            }

            previewBuilder = cameraDevice.createCaptureRequest(CameraDevice.TEMPLATE_RECORD);
            previewBuilder.addTarget(previewSurface);
            if (encoderSurface != null && targets.contains(encoderSurface)) {
                previewBuilder.addTarget(encoderSurface);
            }
            applyControlsToBuilder(previewBuilder);

            cameraDevice.createCaptureSession(targets, new CameraCaptureSession.StateCallback() {
                @Override
                public void onConfigured(@NonNull CameraCaptureSession session) {
                    if (!active || cameraDevice == null) {
                        session.close();
                        return;
                    }
                    captureSession = session;
                    applyRepeatingControls();
                    sendMeta(true);
                    emitWebcamState("started", null);
                }

                @Override
                public void onConfigureFailed(@NonNull CameraCaptureSession session) {
                    Log.e(TAG, "CaptureSession configure failed");
                    emitWebcamState("error", "Failed to configure camera session");
                }
            }, cameraHandler);
        } catch (Exception e) {
            Log.e(TAG, "createCaptureSessionInternal failed", e);
            emitWebcamState("error", e.getMessage() != null ? e.getMessage() : "Failed to start camera preview");
        }
    }

    private Range<Integer> chooseBestFpsRange(Range<Integer>[] ranges, int desiredFps) {
        if (ranges == null || ranges.length == 0) {
            return new Range<>(Math.min(desiredFps, 30), desiredFps);
        }
        Range<Integer> best = ranges[0];
        int bestScore = Integer.MAX_VALUE;
        for (Range<Integer> r : ranges) {
            int low = r.getLower();
            int high = r.getUpper();
            if (high > desiredFps && desiredFps < 50) continue;
            // Prefer upper == desiredFps and higher lower bound (e.g. [60,60] > [30,60] > [15,30])
            int upperDiff = Math.abs(desiredFps - high) * 100;
            int spreadPenalty = (high - low);
            int score = upperDiff + spreadPenalty;
            if (score < bestScore) {
                bestScore = score;
                best = r;
            }
        }
        return best;
    }

    private void applyControlsToBuilder(CaptureRequest.Builder builder) {
        if (builder == null) return;
        builder.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
        builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO);
        if (chosenFpsRange != null) {
            builder.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, chosenFpsRange);
        } else {
            builder.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, new Range<>(Math.min(targetFps, 30), targetFps));
        }

        float clampedZoom = Math.min(maxZoom, Math.max(minZoom, zoomRatio));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.set(CaptureRequest.CONTROL_ZOOM_RATIO, clampedZoom);
        } else if (activeArraySize != null && clampedZoom > 1.0f) {
            int cx = activeArraySize.centerX();
            int cy = activeArraySize.centerY();
            int hw = Math.round(activeArraySize.width() / (2f * clampedZoom));
            int hh = Math.round(activeArraySize.height() / (2f * clampedZoom));
            builder.set(CaptureRequest.SCALER_CROP_REGION, new Rect(cx - hw, cy - hh, cx + hw, cy + hh));
        } else if (activeArraySize != null) {
            builder.set(CaptureRequest.SCALER_CROP_REGION, activeArraySize);
        }

        if (hasFlash && "back".equals(facing)) {
            builder.set(
                CaptureRequest.FLASH_MODE,
                torchOn ? CaptureRequest.FLASH_MODE_TORCH : CaptureRequest.FLASH_MODE_OFF
            );
        }
    }

    private void applyRepeatingControls() {
        if (captureSession == null || previewBuilder == null) return;
        try {
            applyControlsToBuilder(previewBuilder);
            captureSession.setRepeatingRequest(previewBuilder.build(), null, cameraHandler);
        } catch (CameraAccessException e) {
            Log.w(TAG, "applyRepeatingControls failed", e);
        }
    }

    private void startEncoderInternal() {
        try {
            int bitrate = targetResolution >= 2160 ? 12_000_000 : (targetResolution >= 1080 ? 6_000_000 : 3_000_000);
            MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, streamWidth, streamHeight);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
            format.setInteger(MediaFormat.KEY_FRAME_RATE, targetFps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
            format.setInteger(MediaFormat.KEY_PRIORITY, 0);
            format.setInteger(MediaFormat.KEY_OPERATING_RATE, targetFps);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                format.setInteger(MediaFormat.KEY_LOW_LATENCY, 1);
            }

            mediaCodec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
            mediaCodec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            encoderSurface = mediaCodec.createInputSurface();
            spsPpsBytes = null;
            mediaCodec.start();

            encodingLoopRunning.set(true);
            encoderHandler.post(this::drainEncoderLoop);
        } catch (Exception e) {
            Log.e(TAG, "startEncoderInternal failed", e);
            stopEncoderInternal();
        }
    }

    private void drainEncoderLoop() {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        while (encodingLoopRunning.get() && mediaCodec != null) {
            try {
                int outIdx = mediaCodec.dequeueOutputBuffer(info, 10_000);
                if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    continue;
                } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outFmt = mediaCodec.getOutputFormat();
                    ByteBuffer csd0 = outFmt.getByteBuffer("csd-0");
                    ByteBuffer csd1 = outFmt.getByteBuffer("csd-1");
                    spsPpsBytes = combineCsd(csd0, csd1);
                    continue;
                } else if (outIdx < 0) {
                    continue;
                }

                ByteBuffer buf = mediaCodec.getOutputBuffer(outIdx);
                if (buf != null && info.size > 0) {
                    buf.position(info.offset);
                    buf.limit(info.offset + info.size);
                    byte[] data = new byte[info.size];
                    buf.get(data);

                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                        spsPpsBytes = data;
                    } else {
                        boolean isKey = (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
                        byte[] payload;
                        if (isKey && spsPpsBytes != null) {
                            payload = new byte[2 + spsPpsBytes.length + data.length];
                            payload[0] = BINARY_WEBCAM_H264;
                            payload[1] = 0x01;
                            System.arraycopy(spsPpsBytes, 0, payload, 2, spsPpsBytes.length);
                            System.arraycopy(data, 0, payload, 2 + spsPpsBytes.length, data.length);
                        } else {
                            payload = new byte[2 + data.length];
                            payload[0] = BINARY_WEBCAM_H264;
                            payload[1] = (byte) (isKey ? 0x01 : 0x00);
                            System.arraycopy(data, 0, payload, 2, data.length);
                        }
                        AmethystPhoneSocket sock = remoteSocket;
                        if (sock != null && sock.isOpen()) {
                            sock.sendBinary(payload);
                        }
                    }
                }
                mediaCodec.releaseOutputBuffer(outIdx, false);
            } catch (Exception e) {
                if (encodingLoopRunning.get()) {
                    Log.w(TAG, "drainEncoderLoop error", e);
                }
                break;
            }
        }
    }

    private static byte[] combineCsd(ByteBuffer csd0, ByteBuffer csd1) {
        if (csd0 == null && csd1 == null) return null;
        int len0 = csd0 != null ? csd0.remaining() : 0;
        int len1 = csd1 != null ? csd1.remaining() : 0;
        byte[] out = new byte[len0 + len1];
        if (csd0 != null) csd0.duplicate().get(out, 0, len0);
        if (csd1 != null) csd1.duplicate().get(out, len0, len1);
        return out;
    }

    private void stopEncoderInternal() {
        encodingLoopRunning.set(false);
        if (mediaCodec != null) {
            try { mediaCodec.stop(); } catch (Exception ignored) {}
            try { mediaCodec.release(); } catch (Exception ignored) {}
            mediaCodec = null;
        }
        if (encoderSurface != null) {
            try { encoderSurface.release(); } catch (Exception ignored) {}
            encoderSurface = null;
        }
    }

    private void closeCameraInternal() {
        stopEncoderInternal();
        if (captureSession != null) {
            try { captureSession.close(); } catch (Exception ignored) {}
            captureSession = null;
        }
        if (cameraDevice != null) {
            try { cameraDevice.close(); } catch (Exception ignored) {}
            cameraDevice = null;
        }
        previewBuilder = null;
    }

    private void ensureRemoteSocket() {
        if (hostUrl.isEmpty() || token.isEmpty()) return;
        AmethystPhoneSocket existing = remoteSocket;
        if (existing != null && existing.isOpen()) return;
        try {
            String base = hostUrl.replaceFirst("^http", "ws").replaceAll("/+$", "");
            String url = base + "/api/remote/ws?token=" + android.net.Uri.encode(token);
            Map<String, String> headers = new HashMap<>();
            headers.put("Authorization", "Bearer " + token);
            headers.put("X-Amethyst-Client", "app.amethyst.companion");

            AmethystPhoneSocket sock = new AmethystPhoneSocket(url, headers, new AmethystPhoneSocket.Listener() {
                @Override
                public void onOpen() {
                    sendMeta(true);
                }

                @Override
                public void onText(String text) {}

                @Override
                public void onBinary(byte[] data) {}

                @Override
                public void onClose(int code, String reason) {}

                @Override
                public void onError(Exception error) {
                    Log.w(TAG, "remoteSocket error", error);
                }
            });
            remoteSocket = sock;
            new Thread(() -> {
                try {
                    sock.connect();
                } catch (Exception e) {
                    Log.w(TAG, "remoteSocket connect failed", e);
                }
            }, "AmethystWebcamWs").start();
        } catch (Exception e) {
            Log.w(TAG, "ensureRemoteSocket error", e);
        }
    }

    private void sendStopSignal() {
        AmethystPhoneSocket sock = remoteSocket;
        if (sock != null && sock.isOpen()) {
            sock.sendText("{\"type\":\"webcam_stop\"}");
        }
    }

    private void closeSocket() {
        AmethystPhoneSocket sock = remoteSocket;
        remoteSocket = null;
        if (sock != null) {
            sock.close();
        }
    }

    private int getDisplayRotationDegrees() {
        Activity activity = bridge != null ? bridge.getActivity() : null;
        if (activity == null) return 0;
        int rot = activity.getWindowManager().getDefaultDisplay().getRotation();
        switch (rot) {
            case Surface.ROTATION_90: return 90;
            case Surface.ROTATION_180: return 180;
            case Surface.ROTATION_270: return 270;
            default: return 0;
        }
    }

    private int computeStreamRotationDegrees() {
        int displayDeg = getDisplayRotationDegrees();
        if ("front".equals(facing)) {
            return (sensorOrientation + displayDeg) % 360;
        }
        return (sensorOrientation - displayDeg + 360) % 360;
    }

    private void sendMeta(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && now - lastMetaSentMs < 200) return;
        lastMetaSentMs = now;
        AmethystPhoneSocket sock = remoteSocket;
        if (sock == null || !sock.isOpen()) return;
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", "webcam_meta");
            obj.put("codec", "h264");
            obj.put("facing", facing);
            obj.put("width", streamWidth);
            obj.put("height", streamHeight);
            obj.put("fps", targetFps);
            obj.put("zoom", zoomRatio);
            obj.put("rotation", computeStreamRotationDegrees());
            sock.sendText(obj.toString());
        } catch (Exception ignored) {}
    }

    private void emitWebcamState(String state, String errorMessage) {
        if (bridge == null) return;
        try {
            JSONObject payload = new JSONObject();
            payload.put("state", state);
            if (errorMessage != null && !errorMessage.isEmpty()) {
                payload.put("error", errorMessage);
            }
            payload.put("facing", facing);
            payload.put("width", streamWidth);
            payload.put("height", streamHeight);
            payload.put("fps", targetFps);
            String detailJson = payload.toString();
            Activity activity = bridge.getActivity();
            if (activity != null) {
                activity.runOnUiThread(() -> {
                    try {
                        bridge.triggerWindowJSEvent("amethyst:webcamState", detailJson);
                    } catch (Exception ignored) {}
                });
            } else {
                bridge.triggerWindowJSEvent("amethyst:webcamState", detailJson);
            }
        } catch (Exception ignored) {}
    }
}
