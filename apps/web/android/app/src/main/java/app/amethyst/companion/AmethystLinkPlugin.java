package app.amethyst.companion;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;

/**
 * Native Amethyst Link Capacitor plugin wrapping `libamethyst_link.so` (`iroh` QUIC tunnel).
 *
 * Binds `127.0.0.1:<ephemeral_port>` on the device and tunnels multiplexed HTTP/WebSocket
 * streams to the paired PC's `amethyst-link` EndpointId across NATs and relays.
 * Degrades cleanly when the native JNI library is not packaged in the build.
 */
@CapacitorPlugin(name = "AmethystLink")
public class AmethystLinkPlugin extends Plugin {

    private static final String TAG = "AmethystLink";
    private static final boolean NATIVE_LOADED;

    static {
        boolean loaded = false;
        try {
            System.loadLibrary("amethyst_link");
            loaded = true;
        } catch (UnsatisfiedLinkError err) {
            Log.i(TAG, "libamethyst_link.so not packaged; off-LAN QUIC tunnel unavailable: " + err.getMessage());
        }
        NATIVE_LOADED = loaded;
    }

    private static native String nativeEndpointId(String dataDir);
    private static native String nativeStart(String dataDir, String pcEndpointId);
    private static native void nativeStop();
    private static native void nativeNetworkChanged();
    private static native String nativeStatus();

    private ConnectivityManager.NetworkCallback networkCallback;
    private volatile String lastTransportSignature = "";
    private static volatile String activeTunnelUrl = "";
    private static final Object TUNNEL_LOCK = new Object();

    public static String getActiveTunnelUrl() {
        return activeTunnelUrl;
    }

    private String dataDir() {
        File dir = new File(getContext().getFilesDir(), "amethyst-link");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir.getAbsolutePath();
    }

    @Override
    public void load() {
        super.load();
        registerNetworkCallback();
    }

    @Override
    protected void handleOnDestroy() {
        unregisterNetworkCallback();
        if (NATIVE_LOADED) {
            try {
                nativeStop();
            } catch (Throwable ignored) {
            }
        }
        activeTunnelUrl = "";
        super.handleOnDestroy();
    }

    private void registerNetworkCallback() {
        if (!NATIVE_LOADED || networkCallback != null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    try {
                        nativeNetworkChanged();
                    } catch (Throwable ignored) {
                    }
                    notifyListeners("networkChanged", new JSObject().put("event", "available"));
                }

                @Override
                public void onLost(Network network) {
                    lastTransportSignature = "";
                    try {
                        nativeNetworkChanged();
                    } catch (Throwable ignored) {
                    }
                    notifyListeners("networkChanged", new JSObject().put("event", "lost"));
                }

                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                    if (caps == null) return;
                    String sig = network.toString()
                        + ":w=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        + ":c=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                        + ":e=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                        + ":v=" + caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
                    if (sig.equals(lastTransportSignature)) return;
                    lastTransportSignature = sig;
                    try {
                        nativeNetworkChanged();
                    } catch (Throwable ignored) {
                    }
                    notifyListeners("networkChanged", new JSObject().put("event", "capabilities"));
                }
            };
            cm.registerNetworkCallback(new NetworkRequest.Builder().build(), networkCallback);
        } catch (Exception err) {
            Log.w(TAG, "Could not register NetworkCallback: " + err.getMessage());
        }
    }

    private void unregisterNetworkCallback() {
        if (networkCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(networkCallback);
            }
        } catch (Exception ignored) {
        }
        networkCallback = null;
    }

    @PluginMethod
    public void getEndpointId(PluginCall call) {
        JSObject out = new JSObject();
        if (!NATIVE_LOADED) {
            out.put("available", false);
            out.put("endpointId", "");
            out.put("reason", "native-lib-missing");
            call.resolve(out);
            return;
        }
        String ep = nativeEndpointId(dataDir());
        out.put("available", ep != null && !ep.isEmpty());
        out.put("endpointId", ep != null ? ep : "");
        call.resolve(out);
    }

    @PluginMethod
    public void startTunnel(PluginCall call) {
        String pcEndpointId = call.getString("pcEndpointId", "").trim();
        if (pcEndpointId.isEmpty()) {
            call.reject("pcEndpointId is required", "BAD_PARAMETERS");
            return;
        }
        if (!NATIVE_LOADED) {
            JSObject out = new JSObject();
            out.put("ok", false);
            out.put("available", false);
            out.put("reason", "native-lib-missing");
            call.resolve(out);
            return;
        }
        try {
            synchronized (TUNNEL_LOCK) {
                JSONObject existing = new JSONObject(nativeStatus());
                if (existing.optBoolean("running", false)
                        && existing.optInt("port", 0) > 0
                        && pcEndpointId.equals(existing.optString("pcEndpointId", ""))) {
                    int existingPort = existing.optInt("port", 0);
                    String existingUrl = "http://127.0.0.1:" + existingPort;
                    activeTunnelUrl = existingUrl;
                    JSObject out = new JSObject();
                    out.put("ok", true);
                    out.put("available", true);
                    out.put("port", existingPort);
                    out.put("tunnelUrl", existingUrl);
                    out.put("endpointId", existing.optString("endpointId", ""));
                    out.put("pcEndpointId", pcEndpointId);
                    call.resolve(out);
                    return;
                }
                String raw = nativeStart(dataDir(), pcEndpointId);
                JSONObject parsed = new JSONObject(raw);
                boolean ok = parsed.optBoolean("ok", false);
                int port = parsed.optInt("port", 0);
                String tunnelUrl = (ok && port > 0) ? ("http://127.0.0.1:" + port) : "";
                activeTunnelUrl = tunnelUrl;

                JSObject out = new JSObject();
                out.put("ok", ok);
                out.put("available", true);
                out.put("port", port);
                out.put("tunnelUrl", tunnelUrl);
                out.put("endpointId", parsed.optString("endpointId", ""));
                out.put("pcEndpointId", parsed.optString("pcEndpointId", ""));
                if (parsed.has("error")) out.put("error", parsed.optString("error", ""));
                call.resolve(out);
            }
        } catch (Exception err) {
            call.reject("Failed to start tunnel: " + err.getMessage(), "LINK_START_FAILED");
        }
    }

    @PluginMethod
    public void stopTunnel(PluginCall call) {
        activeTunnelUrl = "";
        if (NATIVE_LOADED) {
            try {
                nativeStop();
            } catch (Throwable ignored) {
            }
        }
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    @PluginMethod
    public void notifyNetworkChanged(PluginCall call) {
        if (NATIVE_LOADED) {
            try {
                nativeNetworkChanged();
            } catch (Throwable ignored) {
            }
        }
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject out = new JSObject();
        if (!NATIVE_LOADED) {
            out.put("available", false);
            out.put("running", false);
            out.put("connected", false);
            out.put("path", "unavailable");
            out.put("rttMs", -1);
            out.put("port", 0);
            out.put("tunnelUrl", "");
            out.put("reason", "native-lib-missing");
            call.resolve(out);
            return;
        }
        try {
            JSONObject parsed = new JSONObject(nativeStatus());
            int port = parsed.optInt("port", 0);
            boolean running = parsed.optBoolean("running", false);
            String tunnelUrl = (running && port > 0) ? ("http://127.0.0.1:" + port) : "";
            activeTunnelUrl = tunnelUrl;

            out.put("available", true);
            out.put("running", running);
            out.put("connected", parsed.optBoolean("connected", false));
            out.put("path", parsed.optString("path", "stopped"));
            out.put("rttMs", parsed.optInt("rttMs", -1));
            out.put("port", port);
            out.put("tunnelUrl", tunnelUrl);
            out.put("endpointId", parsed.optString("endpointId", ""));
            out.put("pcEndpointId", parsed.optString("pcEndpointId", ""));
            if (!parsed.isNull("error")) out.put("error", parsed.optString("error", ""));
            call.resolve(out);
        } catch (Exception err) {
            out.put("available", true);
            out.put("running", false);
            out.put("connected", false);
            out.put("path", "error");
            out.put("error", err.getMessage());
            call.resolve(out);
        }
    }
}

