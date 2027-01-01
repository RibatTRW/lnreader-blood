package io.github.ribattrw.lnreaderblood.tasks;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import io.github.ribattrw.lnreaderblood.Shell;
import java.util.ArrayList;
import java.util.List;

/** Asks once per start of the app whether notifications may be shown, without anything of its own on screen. */
public final class AskActivity extends Activity {
    private static final Handler main = new Handler(Looper.getMainLooper());
    /** All belong to the main thread. */
    private static final List<Runnable> waiting = new ArrayList<>();
    private static boolean asked;
    private static boolean shown;
    private static boolean answered;

    /** Runs {@code then} on the main thread after the person has answered, whatever they said. */
    static void first(Runnable then) {
        main.post(() -> {
            boolean needless = Build.VERSION.SDK_INT < 33 || Shell.screen() == null
                    || Shell.context().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            if (answered || needless) {
                then.run();
                return;
            }
            waiting.add(then);
            if (asked) return;
            asked = true;
            Activity screen = (Activity) Shell.screen().getContext();
            screen.startActivity(new Intent(screen, AskActivity.class).addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION));
            // Android starts no activity for an app that has just left the screen.
            main.postDelayed(() -> { if (!shown) answered(); }, 5_000);
        });
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        shown = true;
        // Android keeps the question on the screen when it makes this activity anew.
        if (saved == null) requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) { finish(); }

    @Override protected void onDestroy() {
        super.onDestroy();
        if (isFinishing()) answered();
    }

    private static void answered() {
        answered = true;
        List<Runnable> all = new ArrayList<>(waiting);
        waiting.clear();
        for (Runnable r : all) r.run();
    }
}
