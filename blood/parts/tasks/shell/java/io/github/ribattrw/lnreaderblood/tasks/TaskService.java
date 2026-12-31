package io.github.ribattrw.lnreaderblood.tasks;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import android.util.Log;

/** Keeps the app alive for its tasks, with the notification of one of them. */
public final class TaskService extends Service {
    /** The notification Android ties to this service, or 0. */
    private int shown;
    private boolean over;

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (over) return START_NOT_STICKY;
        // Android ends an app whose new service shows nothing within seconds.
        if (!front()) return START_NOT_STICKY;
        Host.started(this);
        return START_STICKY;
    }

    void show() { if (!over) front(); }

    private boolean front() {
        Notices.Shown one = Notices.front();
        try {
            startForeground(one.id, one.notification);
        } catch (IllegalStateException e) { // Android 12 and later: not now, or no time is left today.
            Log.i("LNReaderBlood", "the service may not stay: " + e.getMessage());
            end();
            Host.refused(this, String.valueOf(e.getMessage()).contains("ime limit"));
            return false;
        }
        int before = shown;
        shown = one.id;
        if (before != shown) Notices.freed(before);
        return true;
    }

    /** Nothing is left to do. */
    void leave() {
        if (over) return;
        end();
        Host.ended(this);
    }

    private void end() {
        over = true;
        int before = shown;
        shown = 0;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        Notices.freed(before);
    }

    /** Android 15 and later: the six hours are over, and the app would be stopped with an error. */
    @Override public void onTimeout(int startId, int type) {
        if (over) return;
        end();
        Host.refused(this, true);
    }

    @Override public void onDestroy() {
        over = true;
        Host.ended(this);
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
