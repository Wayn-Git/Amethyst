package app.amethyst.companion;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AppUpdates")
public class AppUpdatesPlugin extends Plugin {
    private static final String GITHUB_REPO = "Wayn-Git/Amethyst";
    private static final String GITHUB_RELEASES = "/" + GITHUB_REPO + "/releases/";
    private static final long MAX_APK_BYTES = 150L * 1024 * 1024;
    private static final int MAX_REDIRECTS = 5;
    private final AtomicBoolean busy = new AtomicBoolean(false);

    @PluginMethod
    public void install(PluginCall call) {
        if (!busy.compareAndSet(false, true)) { call.reject("An update is already being prepared"); return; }
        getBridge().execute(() -> {
            File partial = null;
            HttpURLConnection connection = null;
            try {
                String digest = call.getString("sha256", "");
                String token = call.getString("token", "");
                URL url = new URL(call.getString("url", ""));
                boolean github = isGitHubReleaseUrl(url);
                boolean paired = isPairedUrl(url);
                if (!digest.matches("[0-9a-f]{64}") || (!github && !paired)
                    || (paired && token.isEmpty()) || url.getUserInfo() != null) {
                    throw new Exception("Updates require a paired desktop or a canonical GitHub release");
                }
                if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
                    getActivity().runOnUiThread(() -> {
                        try {
                            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getContext().getPackageName())));
                            JSObject result = new JSObject(); result.put("permissionRequired", true); call.resolve(result);
                        } catch (Exception error) { call.reject("Could not open Android install settings", error); }
                    });
                    return;
                }
                File directory = new File(getContext().getCacheDir(), "updates");
                if (!directory.isDirectory() && !directory.mkdirs()) throw new Exception("Update storage is unavailable");
                partial = new File(directory, "download.part");
                connection = openConnection(url, github, github ? "" : token);
                long declared = connection.getContentLengthLong();
                if (declared > MAX_APK_BYTES) throw new Exception("Update exceeds the size limit");
                MessageDigest hash = MessageDigest.getInstance("SHA-256");
                try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(partial)) {
                    byte[] buffer = new byte[65536]; int count; long total = 0;
                    while ((count = in.read(buffer)) != -1) {
                        total += count;
                        if (total > MAX_APK_BYTES) throw new Exception("Update exceeds the size limit");
                        hash.update(buffer, 0, count); out.write(buffer, 0, count);
                    }
                }
                StringBuilder actual = new StringBuilder();
                for (byte value : hash.digest()) actual.append(String.format("%02x", value & 255));
                if (!actual.toString().equals(digest)) throw new Exception("Update checksum does not match; check again");
                verifyPackage(partial);
                File apk = new File(directory, digest + ".apk");
                if (apk.exists() && !apk.delete()) throw new Exception("Could not replace cached update");
                if (!partial.renameTo(apk)) throw new Exception("Could not save verified update");
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                getActivity().runOnUiThread(() -> {
                    try {
                        Intent install = new Intent(Intent.ACTION_VIEW);
                        install.setDataAndType(uri, "application/vnd.android.package-archive");
                        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        getActivity().startActivity(install);
                        JSObject result = new JSObject(); result.put("installerOpened", true); call.resolve(result);
                    } catch (Exception error) { call.reject("Could not open the Android update installer", error); }
                });
            } catch (Exception error) { call.reject(error.getMessage(), error); }
            finally {
                if (connection != null) connection.disconnect();
                if (partial != null && partial.exists()) partial.delete();
                busy.set(false);
            }
        });
    }

    private static boolean isGitHubReleaseUrl(URL url) {
        if (!"https".equals(url.getProtocol()) || !"github.com".equalsIgnoreCase(url.getHost())
            || url.getUserInfo() != null || url.getQuery() != null || url.getRef() != null
            || (url.getPort() != -1 && url.getPort() != 443)) {
            return false;
        }
        String path = url.getPath();
        return path.regionMatches(true, 0, GITHUB_RELEASES, 0, GITHUB_RELEASES.length())
            && path.length() > GITHUB_RELEASES.length();
    }

    private static boolean isPairedUrl(URL url) {
        return ("https".equals(url.getProtocol()) || "http".equals(url.getProtocol()))
            && url.getUserInfo() == null && url.getQuery() == null
            && "/api/mobile/update/apk".equals(url.getPath());
    }

    private static boolean isGitHubAssetHost(URL url) {
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null
            || (url.getPort() != -1 && url.getPort() != 443)) {
            return false;
        }
        String host = url.getHost().toLowerCase(Locale.ROOT);
        return "github.com".equals(host)
            || "objects.githubusercontent.com".equals(host)
            || "github-releases.githubusercontent.com".equals(host)
            || "release-assets.githubusercontent.com".equals(host);
    }

    private HttpURLConnection openConnection(URL url, boolean github, String token) throws Exception {
        URL current = url;
        for (int redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
            if (github && !"https".equals(current.getProtocol())) {
                throw new Exception("GitHub update requires HTTPS");
            }
            HttpURLConnection connection = (HttpURLConnection) current.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setRequestProperty("Accept", "application/octet-stream");
            connection.setRequestProperty("User-Agent", "Amethyst-Companion");
            if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            int code = connection.getResponseCode();
            if (code >= 300 && code < 400) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (!github || location == null) throw new Exception("The update download was redirected off its source");
                current = new URL(current, location);
                if (!isGitHubAssetHost(current)) throw new Exception("The update redirect left GitHub");
                continue;
            }
            if (code != 200) {
                connection.disconnect();
                throw new Exception(github
                    ? "GitHub returned HTTP " + code
                    : "Desktop refused the download (" + code + ")");
            }
            return connection;
        }
        throw new Exception("Too many update redirects");
    }

    @SuppressWarnings("deprecation")
    private void verifyPackage(File apk) throws Exception {
        PackageManager manager = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
        PackageInfo incoming = manager.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        PackageInfo installed = manager.getPackageInfo(getContext().getPackageName(), flags);
        if (incoming == null || !installed.packageName.equals(incoming.packageName)) throw new Exception("This APK is not Amethyst");
        long next = Build.VERSION.SDK_INT >= 28 ? incoming.getLongVersionCode() : incoming.versionCode;
        long current = Build.VERSION.SDK_INT >= 28 ? installed.getLongVersionCode() : installed.versionCode;
        if (next <= current) throw new Exception("This update is not newer than the installed app");
        Set<String> installedCerts = certificateDigests(installed);
        Set<String> incomingCerts = certificateDigests(incoming);
        if (installedCerts.isEmpty() || incomingCerts.isEmpty() || !installedCerts.containsAll(incomingCerts)) {
            throw new Exception("Update signing key does not match");
        }
    }

    @SuppressWarnings("deprecation")
    private static Set<String> certificateDigests(PackageInfo info) throws Exception {
        if (Build.VERSION.SDK_INT >= 28) return certificateDigests28(info);
        return digestSignatures(info.signatures);
    }

    @RequiresApi(28)
    private static Set<String> certificateDigests28(PackageInfo info) throws Exception {
        SigningInfo signing = info.signingInfo;
        if (signing == null) return new HashSet<>();
        Signature[] signatures = signing.hasMultipleSigners()
            ? signing.getApkContentsSigners()
            : signing.getSigningCertificateHistory();
        return digestSignatures(signatures);
    }

    private static Set<String> digestSignatures(Signature[] signatures) throws Exception {
        Set<String> digests = new HashSet<>();
        if (signatures == null) return digests;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (Signature signature : signatures) {
            StringBuilder value = new StringBuilder();
            for (byte part : digest.digest(signature.toByteArray())) value.append(String.format("%02x", part & 255));
            digests.add(value.toString());
        }
        return digests;
    }
}
