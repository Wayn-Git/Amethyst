package app.amethyst.companion;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "AmethystSpike";
    private volatile boolean isAppReady = false;
    private volatile boolean isSplashVisible = true;
    private volatile boolean webcamOverlayActive = false;

    public void setWebcamOverlayActive(boolean active) {
        webcamOverlayActive = active;
        runOnUiThread(this::setupEdgeToEdgeAndSystemBars);
    }

    public class AndroidBridge {
        @android.webkit.JavascriptInterface
        public void onAppReady() {
            isAppReady = true;
        }

        /* The web boot animation owns the screen for a moment after the native
           splash is gone. Keep the system bar icons white on the blue gradient
           until that finishes, then hand them back to the light UI. */
        @android.webkit.JavascriptInterface
        public void onSplashFinished() {
            runOnUiThread(() -> {
                isSplashVisible = false;
                setupEdgeToEdgeAndSystemBars();
            });
        }
    }

    private final BroadcastReceiver spikeReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String testId = intent.getStringExtra("test");
            String evalJs = intent.getStringExtra("eval");
            Log.i(TAG, "Received broadcast spike: " + testId + ", eval: " + evalJs);
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebView webView = getBridge().getWebView();
                webView.post(() -> {
                    String js = evalJs != null ? evalJs : ("window.__runSpikeTest && window.__runSpikeTest('" + (testId != null ? testId : "ALL") + "');");
                    webView.evaluateJavascript(js, value -> {
                        Log.i(TAG, "evaluateJavascript returned: " + value);
                    });
                });
            }
        }
    };

    private void setupEdgeToEdgeAndSystemBars() {
        Window window = getWindow();
        int screenBg = webcamOverlayActive
            ? Color.BLACK
            : (isSplashVisible ? Color.parseColor("#1766CF") : Color.parseColor("#F2F2F7"));
        boolean lightBars = !isSplashVisible && !webcamOverlayActive;

        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.getDecorView().setBackgroundColor(screenBg);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
            window.setStatusBarContrastEnforced(false);
        }

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(lightBars);
            controller.setAppearanceLightNavigationBars(lightBars);
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView wv = getBridge().getWebView();
            wv.setBackgroundColor(webcamOverlayActive ? Color.TRANSPARENT : screenBg);
            wv.setLayerType(webcamOverlayActive ? View.LAYER_TYPE_HARDWARE : View.LAYER_TYPE_NONE, null);
            WebSettings settings = wv.getSettings();
            if (settings != null) {
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                settings.setDomStorageEnabled(true);
            }
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        registerPlugin(AppUpdatesPlugin.class);
        registerPlugin(PairingPlugin.class);
        registerPlugin(ShareTargetPlugin.class);
        registerPlugin(NativePhonePlugin.class);
        registerPlugin(AmethystLinkPlugin.class);
        super.onCreate(savedInstanceState);
        WebView.setWebContentsDebuggingEnabled(true);

        setupEdgeToEdgeAndSystemBars();

        // The launch theme is the same blue canvas as the in-app SkySplash.
        // Hand off immediately: holding a second mark here would read as two
        // splash screens, and the WebView already paints the same blue.
        splashScreen.setKeepOnScreenCondition(() -> false);

        splashScreen.setOnExitAnimationListener(splashScreenViewProvider -> {
            android.view.View view = splashScreenViewProvider.getView();
            view.animate()
                .alpha(0f)
                .setDuration(220)
                .setInterpolator(new android.view.animation.AccelerateDecelerateInterpolator())
                .withEndAction(splashScreenViewProvider::remove)
                .start();
        });

        IntentFilter filter = new IntentFilter("app.amethyst.companion.RUN_SPIKE");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(spikeReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(spikeReceiver, filter);
        }
        dispatchNotificationRoute(getIntent());
    }

    @Override
    public void onResume() {
        super.onResume();
        setupEdgeToEdgeAndSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            setupEdgeToEdgeAndSystemBars();
        }
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        try {
            unregisterReceiver(spikeReceiver);
        } catch (Exception e) {}
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchNotificationRoute(intent);
    }

    private void dispatchNotificationRoute(Intent intent) {
        if (intent == null) return;
        String route = intent.getStringExtra("amethystRoute");
        if (route == null || route.trim().isEmpty()) return;
        final String cleanRoute = route.trim();
        intent.removeExtra("amethystRoute");
        NativePhonePlugin.setPendingRoute(cleanRoute);
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView wv = getBridge().getWebView();
            String safeJson = org.json.JSONObject.quote(cleanRoute);
            wv.post(() -> wv.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('amethyst:openRoute',{detail:{path:" + safeJson + "}}));",
                null
            ));
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
            WebSettings settings = webView.getSettings();
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
        }
    }
}
