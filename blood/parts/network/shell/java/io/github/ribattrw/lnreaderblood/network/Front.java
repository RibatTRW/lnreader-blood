package io.github.ribattrw.lnreaderblood.network;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import io.github.ribattrw.lnreaderblood.Shell;

/** Which of the app's screens exist and which is in front. Android calls it on the main thread. */
final class Front implements Application.ActivityLifecycleCallbacks {
    /** One screen leaves before the next arrives; Android takes well under this between two of ours. */
    private static final long BETWEEN_MS = 500;

    /** The person is looking at the app. */
    static volatile boolean shown;
    static Activity top;

    private int alive;
    private int resumed;
    private boolean host;

    static void open(Intent intent, Class<? extends Activity> screen) {
        Desk.main.post(() -> {
            Context from = top == null ? Shell.context() : top;
            intent.setClass(from, screen);
            if (top == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            from.startActivity(intent);
        });
    }

    private void tellHost() {
        boolean now = alive > 0;
        if (now == host) return;
        host = now;
        Desk.tell(Desk.event("host", "on", now));
    }

    @Override public void onActivityCreated(Activity a, Bundle saved) {
        alive++;
        tellHost();
    }

    @Override public void onActivityResumed(Activity a) {
        resumed++;
        shown = true;
        top = a;
        HiddenPage.attach(a);
    }

    @Override public void onActivityPaused(Activity a) {
        resumed--;
        Desk.main.postDelayed(() -> shown = resumed > 0, BETWEEN_MS);
    }

    @Override public void onActivityDestroyed(Activity a) {
        alive--;
        if (top == a) top = null;
        HiddenPage.leave(a);
        Desk.main.postDelayed(this::tellHost, BETWEEN_MS);
    }

    @Override public void onActivityStarted(Activity a) {}
    @Override public void onActivityStopped(Activity a) {}
    @Override public void onActivitySaveInstanceState(Activity a, Bundle out) {}
}
