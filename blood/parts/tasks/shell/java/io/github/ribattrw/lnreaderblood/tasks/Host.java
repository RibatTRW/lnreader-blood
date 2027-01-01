package io.github.ribattrw.lnreaderblood.tasks;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Shell;

/**
 * Where the work lives while no screen is open: in a service with a notification, or in a job where
 * Android allows no service. Android gives such a service six hours a day, and starts none for an app in
 * the background. A job is stopped after some minutes, and the next one goes on.
 *
 * All of it belongs to the main thread, except {@link #settle} and {@link #freshTime}.
 */
final class Host {
    private static final int JOB = 2;
    private static final long DAY_MS = 86_400_000;
    /** How soon work that a killed process left goes on by itself. */
    private static final long GUARD_MS = 600_000;
    private static final String SPENT = "service_spent_at";
    private static final Handler main = new Handler(Looper.getMainLooper());

    private enum Next { NOTHING, NETWORK, NOW, GUARD }

    private static TaskService service;
    private static TaskJob job;
    private static boolean asked;
    private static Next planned;

    private Host() {}

    private static SharedPreferences kept() { return Shell.context().getSharedPreferences("tasks", Context.MODE_PRIVATE); }

    /** Android gives the service its whole time again when a person opens the app. */
    static void freshTime() { kept().edit().remove(SPENT).apply(); }

    private static boolean spent() {
        long at = kept().getLong(SPENT, 0);
        return at != 0 && Math.abs(System.currentTimeMillis() - at) < DAY_MS;
    }

    /** {@code offline} says that tasks wait which cannot start before there is a network. */
    static void settle(boolean busy, boolean offline) { main.post(() -> settleNow(busy, offline)); }

    private static void settleNow(boolean busy, boolean offline) {
        if (!busy) {
            asked = false;
            if (service != null) service.leave();
            if (job != null) job.done();
            plan(offline ? Next.NETWORK : Next.NOTHING);
            return;
        }
        if (service != null) {
            service.show();
            return;
        }
        // With the app open, a service can take over from a job.
        if (asked || job != null && Shell.screen() == null) return;
        if (!spent()) {
            try {
                Shell.context().startForegroundService(new Intent(Shell.context(), TaskService.class));
                asked = true;
                if (job == null) plan(Next.GUARD);
                return;
            } catch (IllegalStateException e) { // Android 12 and later, from the background.
                Log.i("LNReaderBlood", "no service for the tasks now: " + e.getMessage());
            }
        }
        if (job == null) plan(Next.NOW);
    }

    /** Sets the one job there is. Doing that while it runs would stop it. */
    private static void plan(Next next) {
        if (planned == next) return;
        planned = next;
        JobScheduler jobs = Shell.context().getSystemService(JobScheduler.class);
        if (next == Next.NOTHING) {
            jobs.cancel(JOB);
            return;
        }
        JobInfo.Builder b = new JobInfo.Builder(JOB, new ComponentName(Shell.context(), TaskJob.class)).setPersisted(true)
                .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_LINEAR);
        if (next == Next.NETWORK) b.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        else b.setMinimumLatency(next == Next.GUARD ? GUARD_MS : 0);
        jobs.schedule(b.build());
    }

    // ---- the service ----

    static void started(TaskService s) {
        service = s;
        asked = false;
        if (job != null) job.done();
        plan(Next.GUARD);
        // After a kill Android starts the service by itself, before anything has looked at the queue.
        Keeper.housed();
    }

    static void ended(TaskService s) {
        if (service == s) service = null;
        asked = false;
    }

    /** The service may not stay. What the tasks did is kept, and jobs go on with them. */
    static void refused(TaskService s, boolean timeIsUp) {
        if (timeIsUp) kept().edit().putLong(SPENT, System.currentTimeMillis()).apply();
        ended(s);
        if (job != null) return;
        Keeper.requeue();
        plan(Next.NOW);
    }

    // ---- the job ----

    static boolean started(TaskJob j) {
        planned = null;
        if (service != null) {
            main.post(() -> plan(Next.GUARD));
            return false;
        }
        job = j;
        Keeper.housed();
        return true;
    }

    static void ended(TaskJob j) {
        if (job != j) return;
        job = null;
        planned = null;
    }

    /** Android stops the job and starts it again later. */
    static void stopped(TaskJob j) {
        ended(j);
        planned = Next.NOW;
        Keeper.requeue();
    }
}
