package io.github.ribattrw.lnreaderblood.tasks;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import io.github.ribattrw.lnreaderblood.Shell;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** LNReader's notifications: one for each task at work, one for how it ended, one for a warning. */
final class Notices {
    private static final String CHANNEL = "lnreader_background_tasks";
    /** Android drops updates that come faster than about five a second, and the last one could be among them. */
    private static final long APART_MS = 300;
    /** Android needs some milliseconds to take a notification away; a busy phone needs more. */
    private static final long LOOK_MS = 1000;
    private static final Handler main = new Handler(Looper.getMainLooper());

    /** The notices of tasks that have not ended, by ID. */
    private static final Map<String, JSONObject> active = new LinkedHashMap<>();
    /** Progress that waits for its turn, and when each task's notification last changed. */
    private static final Map<String, Long> last = new LinkedHashMap<>();
    private static final Map<String, Runnable> late = new LinkedHashMap<>();
    private static boolean channel;

    static final class Shown {
        final int id;
        final Notification notification;
        Shown(int id, Notification notification) { this.id = id; this.notification = notification; }
    }

    private Notices() {}

    private static NotificationManager manager() { return Shell.context().getSystemService(NotificationManager.class); }

    static int number(String task) { return Math.max(task.hashCode() & Integer.MAX_VALUE, 1); }
    private static int endNumber(String task) { return Math.max(number(task) ^ 0x40000000, 1); }
    private static String warningTag(String task) { return "background-task-warning:" + task; }

    static synchronized void show(JSONObject notice) {
        String id = notice.optString("id");
        String state = notice.optString("state");
        if (state.equals("succeeded") || state.equals("failed")) {
            dismiss(id);
            manager().notify(endNumber(id), build(notice));
            return;
        }
        JSONObject before = active.put(id, notice);
        Runnable waits = late.remove(id);
        if (waits != null) main.removeCallbacks(waits);
        long now = SystemClock.uptimeMillis();
        long since = now - last.getOrDefault(id, 0L);
        if (before != null && before.optString("state").equals(state) && since < APART_MS) {
            Runnable then = () -> post(id);
            late.put(id, then);
            main.postDelayed(then, APART_MS - since);
        } else {
            post(id);
        }
        Keeper.news();
    }

    private static synchronized void post(String id) {
        JSONObject notice = active.get(id);
        if (notice == null) return;
        late.remove(id);
        last.put(id, SystemClock.uptimeMillis());
        manager().notify(number(id), build(notice));
    }

    static synchronized void dismiss(String id) {
        withdraw(id);
        manager().cancel(warningTag(id), number(id));
        manager().cancel(endNumber(id));
    }

    /** Leaves a warning beside the task. */
    static synchronized void withdraw(String id) {
        active.remove(id);
        last.remove(id);
        Runnable waits = late.remove(id);
        if (waits != null) main.removeCallbacks(waits);
        manager().cancel(number(id));
        Keeper.news();
    }

    static synchronized void warn(JSONObject warning) {
        String id = warning.optString("id");
        String message = warning.optString("message");
        manager().notify(warningTag(id), number(id), builder(id).setContentTitle(warning.optString("title")).setContentText(message)
                .setCategory(Notification.CATEGORY_STATUS).setAutoCancel(true).setStyle(new Notification.BigTextStyle().bigText(message)).build());
    }

    /** The one the service shows: a task at work, or else one that waits for its turn. */
    static synchronized Shown front() {
        for (String state : new String[] {"running", "queued"}) {
            for (Map.Entry<String, JSONObject> e : active.entrySet()) {
                if (e.getValue().optString("state").equals(state)) return new Shown(number(e.getKey()), build(e.getValue()));
            }
        }
        // A started service has to show something, although its last task may just have ended.
        return new Shown(1, builder("").setContentTitle("Background tasks").build());
    }

    /**
     * The service took this notification away with itself. Its task may still wait or be paused. Android takes it
     * away on a thread of its own, sometimes only after the new one is there, and tells nobody: so look once more.
     */
    static void freed(int number) {
        again(number);
        main.postDelayed(() -> {
            for (StatusBarNotification n : manager().getActiveNotifications()) if (n.getTag() == null && n.getId() == number) return;
            again(number);
        }, LOOK_MS);
    }

    private static synchronized void again(int number) {
        for (String id : active.keySet()) {
            if (number(id) == number) {
                post(id);
                return;
            }
        }
    }

    private static Notification.Builder builder(String id) {
        Context app = Shell.context();
        if (!channel) {
            channel = true;
            NotificationChannel c = new NotificationChannel(CHANNEL, "Background tasks", NotificationManager.IMPORTANCE_LOW);
            c.setDescription("Downloads, imports, exports, backups, and library updates");
            c.setSound(null, null);
            manager().createNotificationChannel(c);
        }
        Notification.Builder b = new Notification.Builder(app, CHANNEL).setOnlyAlertOnce(true)
                .setSmallIcon(app.getResources().getIdentifier("notification_icon", "drawable", Shell.PACKAGE));
        Intent open = app.getPackageManager().getLaunchIntentForPackage(app.getPackageName());
        if (open != null) b.setContentIntent(PendingIntent.getActivity(app, number(id), open, FLAGS));
        return b;
    }

    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

    private static Notification.Action action(String id, String label, String act, int offset) {
        Intent press = new Intent(Shell.context(), ActionReceiver.class).setAction(act).putExtra(ActionReceiver.ID, id);
        return new Notification.Action.Builder(null, label, PendingIntent.getBroadcast(Shell.context(), number(id) + offset, press, FLAGS)).build();
    }

    /** Pause, Resume and Cancel are English in LNReader too. */
    private static Notification build(JSONObject notice) {
        String id = notice.optString("id");
        String state = notice.optString("state");
        String text = notice.optString("text");
        boolean ended = state.equals("succeeded") || state.equals("failed");
        boolean paused = state.equals("paused");
        Notification.Builder b = builder(id).setContentTitle(notice.optString("title")).setContentText(text)
                .setCategory(ended ? Notification.CATEGORY_STATUS : Notification.CATEGORY_PROGRESS)
                .setOngoing(!ended && !paused).setAutoCancel(ended);
        if (ended) {
            if (!text.trim().isEmpty()) b.setStyle(new Notification.BigTextStyle().bigText(text));
            return b.build();
        }
        b.addAction(action(id, paused ? "Resume" : "Pause", paused ? "resume" : "pause", 1)).addAction(action(id, "Cancel", "cancel", 2));
        int percent = notice.optInt("percent", -1);
        b.setProgress(100, Math.max(percent, 0), percent < 0);
        JSONArray lines = notice.optJSONArray("lines");
        if (lines != null && lines.length() > 1) {
            Notification.InboxStyle all = new Notification.InboxStyle();
            for (int i = 0; i < lines.length(); i++) all.addLine(lines.optString(i));
            b.setStyle(all);
        }
        return b.build();
    }
}
