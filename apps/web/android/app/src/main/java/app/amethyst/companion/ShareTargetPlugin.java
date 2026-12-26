package app.amethyst.companion;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

@CapacitorPlugin(
    name = "ShareTarget",
    permissions = {
        @Permission(
            strings = { Manifest.permission.POST_NOTIFICATIONS },
            alias = "notifications"
        )
    }
)
public class ShareTargetPlugin extends Plugin {

    public static final String EXTRA_OPEN_ITEM_ID = "openItemId";

    private JSObject lastSharedItem = null;
    private String pendingOpenItemId = null;

    @Override
    public void load() {
        super.load();
        if (getActivity() != null) {
            handleIntent(getActivity().getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;

        String openItemId = intent.getStringExtra(EXTRA_OPEN_ITEM_ID);
        if (openItemId != null && !openItemId.trim().isEmpty()) {
            String trimmedId = openItemId.trim();
            pendingOpenItemId = trimmedId;
            JSObject ret = new JSObject();
            ret.put("itemId", trimmedId);
            notifyListeners("openItemRequested", ret, true);
        }

        String action = intent.getAction();
        String type = intent.getType();

        if (Intent.ACTION_SEND.equals(action)) {
            CharSequence csText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            String sharedText = csText != null ? csText.toString() : null;
            String sharedSubject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String sharedTitle = intent.getStringExtra(Intent.EXTRA_TITLE);

            // Handle image or file URI stream
            Uri streamUri = null;
            try {
                streamUri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            } catch (Exception ignored) {}

            if (sharedText == null && intent.getData() != null) {
                sharedText = intent.getData().toString();
            }

            if ((sharedText != null && !sharedText.trim().isEmpty()) || streamUri != null) {
                JSObject item = new JSObject();
                item.put("text", sharedText != null ? sharedText : (streamUri != null ? streamUri.toString() : ""));
                item.put("subject", sharedSubject != null ? sharedSubject : "");
                item.put("title", sharedTitle != null ? sharedTitle : "");
                item.put("mediaUri", streamUri != null ? streamUri.toString() : "");
                item.put("mimeType", type != null ? type : "");
                item.put("timestamp", System.currentTimeMillis());

                lastSharedItem = item;
                notifyListeners("shareReceived", item, true);
            }
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            try {
                ArrayList<Uri> uris = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (uris != null && !uris.isEmpty()) {
                    JSObject item = new JSObject();
                    item.put("text", uris.get(0).toString());
                    item.put("mediaUri", uris.get(0).toString());
                    item.put("mimeType", type != null ? type : "");
                    item.put("timestamp", System.currentTimeMillis());

                    lastSharedItem = item;
                    notifyListeners("shareReceived", item, true);
                }
            } catch (Exception ignored) {}
        }
    }

    @PluginMethod
    public void getSharedItem(PluginCall call) {
        if (lastSharedItem != null) {
            call.resolve(lastSharedItem);
        } else {
            if (getActivity() != null) {
                handleIntent(getActivity().getIntent());
            }
            if (lastSharedItem != null) {
                call.resolve(lastSharedItem);
            } else {
                call.resolve(new JSObject());
            }
        }
    }

    @PluginMethod
    public void clearSharedItem(PluginCall call) {
        lastSharedItem = null;
        if (getActivity() != null && getActivity().getIntent() != null) {
            Intent intent = getActivity().getIntent();
            if (Intent.ACTION_SEND.equals(intent.getAction())) {
                intent.removeExtra(Intent.EXTRA_TEXT);
                intent.setAction(null);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void getOpenItemId(PluginCall call) {
        if ((pendingOpenItemId == null || pendingOpenItemId.isEmpty()) && getActivity() != null) {
            Intent intent = getActivity().getIntent();
            if (intent != null) {
                String fromIntent = intent.getStringExtra(EXTRA_OPEN_ITEM_ID);
                if (fromIntent != null && !fromIntent.trim().isEmpty()) {
                    pendingOpenItemId = fromIntent.trim();
                }
            }
        }
        JSObject ret = new JSObject();
        if (pendingOpenItemId != null && !pendingOpenItemId.isEmpty()) {
            ret.put("itemId", pendingOpenItemId);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void clearOpenItemId(PluginCall call) {
        pendingOpenItemId = null;
        if (getActivity() != null && getActivity().getIntent() != null) {
            getActivity().getIntent().removeExtra(EXTRA_OPEN_ITEM_ID);
        }
        call.resolve();
    }

    @PluginMethod
    public void isWorkerRunning(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", ShareSaveService.isRunning());
        call.resolve(ret);
    }

    @PluginMethod
    public void ensureNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        if (getContext() != null
            && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || getPermissionState("notifications") == PermissionState.GRANTED
            || (getContext() != null
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED);
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }
}
