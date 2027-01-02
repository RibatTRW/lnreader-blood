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
import java.util.function.Consumer;

/** Asks for the phone's own lock: finger, face, PIN, pattern or password. */
public final class Unlock {
    /** How something that was asked for ended. */
    public interface Answer { void told(boolean ok, String why); }

    /** Who waits for the answer; one question is open at a time. It belongs to the main thread. */
    private static Answer waiting;

    private Unlock() {}

    public static boolean isOpen() { return waiting != null; }

    /** Also tells {@code next} whether the open question was answered rightly. */
    public static void then(Consumer<Boolean> next) {
        Answer first = waiting;
        waiting = (ok, why) -> { first.told(ok, why); next.accept(ok); };
    }

    /** Whether {@code a} is the screen that asks for the phone's lock on Android 9 and 10. */
    public static boolean isOwn(Activity a) { return a instanceof UnlockActivity; }

    public static void ask(String prompt, Answer answer) {
        View view = Shell.screen();
        if (view == null) return;
        view.post(() -> {
            if (waiting != null) return;
            waiting = answer;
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

    /** Nobody waits any more when Android ended the process behind its own lock page. */
    static void told(boolean ok, String why) {
        Answer then = waiting;
        waiting = null;
        if (then != null) then.told(ok, why);
    }
}
