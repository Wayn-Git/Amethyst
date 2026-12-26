package app.amethyst.companion;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Reads AES/GCM/NoPadding entries written by @aparajita/capacitor-secure-storage
 * from WSSecureStorageSharedPreferences using AndroidKeyStore without requiring BridgeActivity.
 */
public final class AmethystSecureStore {

    private static final String TAG = "AmethystSecureStore";
    private static final String ANDROID_KEY_STORE = "AndroidKeyStore";
    private static final String CIPHER_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final String SHARED_PREFERENCES = "WSSecureStorageSharedPreferences";
    private static final String KEY_PREFIX = "amethyst_";
    static final char DATA_IV_SEPARATOR = '\u0010';
    static final int BASE64_FLAGS = Base64.NO_PADDING + Base64.NO_WRAP;

    private AmethystSecureStore() {}

    public static String getSecureKey(Context context, String key) {
        if (context == null || key == null || key.trim().isEmpty()) {
            return "";
        }

        String prefixedKey = KEY_PREFIX + key;
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(SHARED_PREFERENCES, Context.MODE_PRIVATE);

        String stored;
        try {
            stored = prefs.getString(prefixedKey, null);
        } catch (ClassCastException e) {
            Log.w(TAG, "Invalid stored type for key prefix lookup: " + key);
            return "";
        }

        String[] parts = splitCiphertextAndIv(stored);
        if (parts == null) {
            return "";
        }

        try {
            byte[] encryptedData = Base64.decode(parts[0], BASE64_FLAGS);
            byte[] iv = Base64.decode(parts[1], BASE64_FLAGS);

            KeyStore keyStore = KeyStore.getInstance(ANDROID_KEY_STORE);
            keyStore.load(null);

            KeyStore.Entry entry = keyStore.getEntry(prefixedKey, null);
            if (!(entry instanceof KeyStore.SecretKeyEntry)) {
                return "";
            }

            SecretKey secretKey = ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            if (secretKey == null) {
                return "";
            }

            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            GCMParameterSpec spec = new GCMParameterSpec(128, iv);
            cipher.init(Cipher.DECRYPT_MODE, secretKey, spec);

            byte[] decryptedData = cipher.doFinal(encryptedData);
            return new String(decryptedData, StandardCharsets.UTF_8);
        } catch (Exception e) {
            Log.w(TAG, "Failed decrypting secure storage key: " + key, e);
            return "";
        }
    }

    static String[] splitCiphertextAndIv(String ciphertext) {
        if (ciphertext == null || ciphertext.isEmpty()) {
            return null;
        }
        String[] parts = ciphertext.split(String.valueOf(DATA_IV_SEPARATOR), -1);
        if (parts.length != 2 || parts[0].isEmpty() || parts[1].isEmpty()) {
            return null;
        }
        return parts;
    }
}
