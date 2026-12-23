package app.amethyst.companion;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.util.Log;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Translucent share target ("Send to Device") for sending shared text, links,
 * images, or files directly to the paired PC without opening the full UI.
 */
public class SendToDeviceActivity extends Activity {

    private static final String TAG = "SendToDeviceActivity";
    static final String PREFS = "amethyst_device_share";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleShare(getIntent());
        finish();
        disableTransition();
    }

    private void handleShare(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }

        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (stream != null) uris.add(stream);
        } else {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        if (uris.isEmpty() && intent.getClipData() != null) {
            ClipData cd = intent.getClipData();
            for (int i = 0; i < cd.getItemCount(); i++) {
                Uri u = cd.getItemAt(i).getUri();
                if (u != null && !uris.contains(u)) uris.add(u);
            }
        }

        CharSequence csText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String sharedText = csText != null ? csText.toString().trim() : "";

        if (uris.isEmpty() && sharedText.isEmpty()) {
            return;
        }

        final Context appCtx = getApplicationContext();
        Toast.makeText(appCtx, "Sending to PC\u2026", Toast.LENGTH_SHORT).show();

        new Thread(() -> {
            String[] creds = resolveCredentials(appCtx);
            String hostUrl = creds[0];
            String token = creds[1];
            if (hostUrl.isEmpty() || token.isEmpty()) {
                postToast(appCtx, "Pair with a PC in Amethyst first");
                return;
            }
            try {
                if (!uris.isEmpty()) {
                    int sent = 0;
                    for (Uri uri : uris) {
                        if (uploadUriToPc(appCtx, hostUrl, token, uri)) sent++;
                    }
                    postToast(appCtx, sent > 0 ? "Sent to PC" : "Could not send to PC");
                } else {
                    boolean ok = sendTextToPc(hostUrl, token, sharedText);
                    postToast(appCtx, ok ? "Sent to PC clipboard" : "Could not send to PC");
                }
            } catch (Exception e) {
                Log.w(TAG, "Send to PC failed", e);
                postToast(appCtx, "Could not reach PC");
            }
        }, "amethyst-send-to-device").start();
    }

    private static String[] resolveCredentials(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String host = prefs.getString("hostUrl", "");
        String token = prefs.getString("token", "");
        if (!host.isEmpty() && !token.isEmpty()) {
            return new String[]{host, token};
        }
        try {
            String rawId = AmethystSecureStore.getSecureKey(ctx, "amethyst.sync.identity");
            if (rawId != null && !rawId.isEmpty()) {
                JSONObject obj = new JSONObject(rawId);
                String h = obj.optString("hostUrl", "");
                if (h.isEmpty()) {
                    JSONArray arr = obj.optJSONArray("hosts");
                    if (arr != null && arr.length() > 0) h = arr.optString(0, "");
                }
                String t = obj.optString("token", "");
                if (!h.isEmpty() && !t.isEmpty()) {
                    return new String[]{h.replaceAll("/+$", ""), t};
                }
            }
        } catch (Exception ignored) {}
        return new String[]{"", ""};
    }

    private static boolean sendTextToPc(String hostUrl, String token, String text) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(hostUrl + "/api/remote/clipboard").openConnection();
        try {
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(6000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Authorization", "Bearer " + token);
            JSONObject body = new JSONObject();
            body.put("text", text);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            int code = conn.getResponseCode();
            return code >= 200 && code < 300;
        } finally {
            conn.disconnect();
        }
    }

    private static boolean uploadUriToPc(Context ctx, String hostUrl, String token, Uri uri) throws Exception {
        ContentResolver cr = ctx.getContentResolver();
        String name = queryDisplayName(cr, uri);
        String mime = cr.getType(uri);
        if (mime == null || mime.isEmpty()) mime = "application/octet-stream";

        byte[] fileBytes;
        try (InputStream in = cr.openInputStream(uri)) {
            if (in == null) return false;
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            int n;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
            }
            fileBytes = buf.toByteArray();
        }

        String boundary = "----AmethystShare" + UUID.randomUUID().toString().replace("-", "");
        HttpURLConnection conn = (HttpURLConnection) new URL(hostUrl + "/api/remote/files/upload").openConnection();
        try {
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(30000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

            String header = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"" + name.replace("\"", "_") + "\"\r\n"
                + "Content-Type: " + mime + "\r\n\r\n";
            String footer = "\r\n--" + boundary + "--\r\n";
            byte[] hBytes = header.getBytes(StandardCharsets.UTF_8);
            byte[] fBytes = footer.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(hBytes.length + fileBytes.length + fBytes.length);

            try (OutputStream os = conn.getOutputStream()) {
                os.write(hBytes);
                os.write(fileBytes);
                os.write(fBytes);
            }
            int code = conn.getResponseCode();
            return code >= 200 && code < 300;
        } finally {
            conn.disconnect();
        }
    }

    private static String queryDisplayName(ContentResolver cr, Uri uri) {
        try (Cursor c = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.trim().isEmpty()) return n.trim();
            }
        } catch (Exception ignored) {}
        String seg = uri.getLastPathSegment();
        return (seg != null && !seg.trim().isEmpty()) ? seg.trim() : ("shared_" + System.currentTimeMillis());
    }

    private static void postToast(Context ctx, String msg) {
        new Handler(Looper.getMainLooper()).post(() ->
            Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()
        );
    }

    @SuppressWarnings("deprecation")
    private void disableTransition() {
        if (Build.VERSION.SDK_INT >= 34) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0);
        }
        overridePendingTransition(0, 0);
    }
}
