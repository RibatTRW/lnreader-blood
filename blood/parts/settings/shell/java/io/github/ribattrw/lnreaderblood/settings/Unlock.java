package io.github.ribattrw.lnreaderblood.settings;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager.Authenticators;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.view.View;
import io.github.ribattrw.lnreaderblood.Shell;

/** Asks for the phone's own lock: finger, face, PIN, pattern or password. */
final class Unlock {
    private Unlock() {}

    static void ask(String prompt) {
        View view = Shell.screen();
        if (view == null) return;
        view.post(() -> {
            Activity activity = (Activity) view.getContext();
            if (!activity.getSystemService(KeyguardManager.class).isDeviceSecure()) told(false, "none");
            else if (Build.VERSION.SDK_INT >= 30) sheet(activity, prompt);
            else activity.startActivity(new Intent(activity, UnlockActivity.class).putExtra(UnlockActivity.PROMPT, prompt));
        });
    }

    private static void sheet(Activity activity, String prompt) {
        new BiometricPrompt.Builder(activity).setTitle(prompt)
                .setAllowedAuthenticators(Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL).build()
                .authenticate(new CancellationSignal(), activity.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { told(true, ""); }

                    @Override public void onAuthenticationError(int code, CharSequence words) {
                        told(false, code == BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL ? "none" : "cancelled");
                    }
                });
    }

    static void told(boolean ok, String why) { Calls.tell("unlock", ok, why); }
}
