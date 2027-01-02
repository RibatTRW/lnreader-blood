package io.github.ribattrw.lnreaderblood.system;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowManager;
import io.github.ribattrw.lnreaderblood.MainActivity;
import io.github.ribattrw.lnreaderblood.Shell;
import io.github.ribattrw.lnreaderblood.reader.Layers;
import io.github.ribattrw.lnreaderblood.settings.Unlock;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/** Sees every screen of the app come and go, for the app lock. All of it belongs to the main thread. */
final class Stage implements Application.ActivityLifecycleCallbacks {
    private static final List<Activity> screens = new ArrayList<>();
    private static int started;
    private static boolean secure;
    /** When the app left the screen; 0 while it is there. */
    private static long left;
    /** The phone's own question was open at that time, and it was answered rightly since. */
    private static boolean asked;
    private static boolean proved;
    private static boolean resumed;
    private static Runnable onceResumed;
    /** What stands behind the lock. */
    private static boolean shut;
    private static Activity covered;

    static void start(Application app) {
        secure = app.getSharedPreferences("system_window", Context.MODE_PRIVATE).getBoolean("secure", false);
        app.registerActivityLifecycleCallbacks(new Stage());
    }

    /** Keeps the app out of screenshots and the list of recent apps. It is stored, to hold from the first frame. */
    static void secure(boolean on) {
        secure = on;
        Shell.context().getSharedPreferences("system_window", Context.MODE_PRIVATE).edit().putBoolean("secure", on).apply();
        for (Activity a : screens) protect(a);
    }

    private static void protect(Activity a) {
        if (secure) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    /** Android refuses the question for a screen that is not in front. */
    static void unlock(String prompt) {
        Runnable ask = () -> Unlock.ask(prompt, (ok, why) -> {
            if (left != 0) proved = ok;
            tell("unlock", ok, why, 0, false);
        });
        if (resumed) ask.run(); else onceResumed = ask;
    }

    /** Puts the lock before the reader's web page and the pages that are screens of their own, such as the web view. */
    static void shut(boolean on) {
        if (shut == on) return;
        shut = on;
        Layers.shut(on);
        for (Activity a : screens) hide(a);
        if (on) {
            Activity top = screens.isEmpty() ? null : screens.get(screens.size() - 1);
            if (top == null || top instanceof MainActivity) return;
            covered = top;
            top.startActivity(new Intent(top, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NO_ANIMATION));
        } else if (covered != null) {
            Activity back = covered;
            covered = null;
            Activity front = Shell.activity();
            if (back.isFinishing() || front == null) return;
            front.startActivity(new Intent(back.getIntent()).setFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NO_ANIMATION));
        }
    }

    private static void hide(Activity a) {
        if (a instanceof MainActivity || Unlock.isOwn(a)) return;
        a.getWindow().getDecorView().setVisibility(shut ? View.INVISIBLE : View.VISIBLE);
    }

    static void tell(String op, boolean ok, String text, long gone, boolean asked) {
        try {
            Calls.post(new JSONObject().put("op", op).put("ok", ok).put("text", text).put("gone", gone).put("asked", asked));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
    }

    @Override public void onActivityCreated(Activity a, Bundle saved) {
        screens.add(a);
        protect(a);
        if (shut) hide(a);
    }

    @Override public void onActivityStarted(Activity a) {
        if (started++ > 0 || left == 0) return;
        long gone = SystemClock.elapsedRealtime() - left;
        boolean was = asked;
        left = 0;
        // The answer to a question that is still open comes right after this, and unlocks by itself.
        if (was && Unlock.isOpen()) Unlock.then(ok -> tell("back", ok, "", gone, true));
        else tell("back", proved, "", gone, was);
    }

    @Override public void onActivityStopped(Activity a) {
        if (--started > 0 || a.isChangingConfigurations()) return;
        left = SystemClock.elapsedRealtime();
        asked = Unlock.isOpen();
        proved = false;
        Widgets.now();
    }

    @Override public void onActivityResumed(Activity a) {
        // The newest screen stands last.
        screens.remove(a);
        screens.add(a);
        if (!(a instanceof MainActivity)) return;
        resumed = true;
        Runnable then = onceResumed;
        onceResumed = null;
        if (then != null) then.run();
    }

    @Override public void onActivityPaused(Activity a) { if (a instanceof MainActivity) resumed = false; }

    @Override public void onActivityDestroyed(Activity a) {
        screens.remove(a);
        if (covered == a) covered = null;
    }

    @Override public void onActivitySaveInstanceState(Activity a, Bundle state) {}
}
