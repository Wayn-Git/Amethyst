package app.amethyst.companion;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.widget.Toast;
import androidx.core.content.ContextCompat;

/**
 * Translucent, history-free entry point for Android ACTION_SEND (text/*).
 * Enqueues shared links/text natively, shows a short toast, starts ShareSaveService,
 * and finishes immediately so the user remains in the source application.
 */
public class ShareReceiverActivity extends Activity {

    private static final String TAG = "ShareReceiverActivity";

    static final class SharePayload {
        final String text;
        final String title;
        final String url;

        SharePayload(String text, String title, String url) {
            this.text = text != null ? text : "";
            this.title = title != null ? title : "";
            this.url = url != null ? url : "";
        }

        boolean isEmpty() {
            return text.trim().isEmpty() && title.trim().isEmpty() && url.trim().isEmpty();
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleIncomingIntent(getIntent());
        finish();
        disableWindowTransition();
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) {
            return;
        }

        CharSequence csText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String extraText = csText != null ? csText.toString() : null;
        String extraSubject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        String extraTitle = intent.getStringExtra(Intent.EXTRA_TITLE);
        String dataString = intent.getDataString();

        SharePayload payload = extractSharePayload(extraText, extraSubject, extraTitle, dataString);
        if (payload.isEmpty()) {
            return;
        }

        SharePendingStore.enqueue(getApplicationContext(), payload.text, payload.title, payload.url);
        Toast.makeText(getApplicationContext(), "Saving to Amethyst\u2026", Toast.LENGTH_SHORT).show();

        try {
            Intent serviceIntent = new Intent(getApplicationContext(), ShareSaveService.class);
            serviceIntent.setAction(ShareSaveService.ACTION_PROCESS_SHARES);
            ContextCompat.startForegroundService(getApplicationContext(), serviceIntent);
        } catch (Exception e) {
            Log.e(TAG, "Failed to start ShareSaveService", e);
        }
    }

    @SuppressWarnings("deprecation")
    private void disableWindowTransition() {
        if (Build.VERSION.SDK_INT >= 34) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0);
        }
        overridePendingTransition(0, 0);
    }

    static SharePayload extractSharePayload(
        String extraText,
        String extraSubject,
        String extraTitle,
        String dataString
    ) {
        String text = trimToEmpty(extraText);
        String data = trimToEmpty(dataString);
        String subject = trimToEmpty(extraSubject);
        String title = trimToEmpty(extraTitle);

        String resolvedTitle = !subject.isEmpty() ? subject : title;
        String resolvedText = text;
        String resolvedUrl = "";

        if (resolvedText.isEmpty() && !data.isEmpty()) {
            resolvedText = data;
        } else if (!data.isEmpty() && !resolvedText.contains(data)) {
            resolvedUrl = data;
        }

        return new SharePayload(resolvedText, resolvedTitle, resolvedUrl);
    }

    private static String trimToEmpty(String value) {
        return value != null ? value.trim() : "";
    }
}
