package io.github.ribattrw.lnreaderblood.cloud_backup;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Passwords of backup servers, sealed with a key that never leaves Android's keystore. */
final class Secrets {
    private static final String STORE = "AndroidKeyStore";
    private static final String KEY = "lnreader_cloud_backup";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int TAG_BITS = 128;

    private Secrets() {}

    private static SharedPreferences sealed() { return Shell.context().getSharedPreferences("cloud_backup_secrets", Context.MODE_PRIVATE); }

    private static SecretKey key(boolean make) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        SecretKey had = (SecretKey) store.getKey(KEY, null);
        if (had != null || !make) return had;
        KeyGenerator maker = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        maker.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return maker.generateKey();
    }

    static synchronized void keep(String name, String secret) throws GeneralSecurityException, IOException {
        Cipher c = Cipher.getInstance(CIPHER);
        c.init(Cipher.ENCRYPT_MODE, key(true));
        // A sealed text is good under its own name only.
        c.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        byte[] shut = c.doFinal(secret.getBytes(StandardCharsets.UTF_8));
        String text = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + " " + Base64.encodeToString(shut, Base64.NO_WRAP);
        if (!sealed().edit().putString(name, text).commit()) throw new IOException("The password could not be stored");
    }

    /** Nothing when there is none, and when its key is gone: a backup of Android's brings the one without the other. */
    static synchronized String read(String name) {
        String text = sealed().getString(name, null);
        if (text == null) return "";
        try {
            SecretKey key = key(false);
            if (key == null) return "";
            String[] parts = text.split(" ");
            Cipher c = Cipher.getInstance(CIPHER);
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, Base64.decode(parts[0], Base64.NO_WRAP)));
            c.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            Log.w("LNReaderBlood", "a stored password cannot be read", e);
            return "";
        }
    }

    static synchronized void drop(String name) { sealed().edit().remove(name).commit(); }
}
