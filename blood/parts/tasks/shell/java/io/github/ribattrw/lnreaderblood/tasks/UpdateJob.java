package io.github.ribattrw.lnreaderblood.tasks;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;

/** Adds a library update to the queue every so many hours, when there is a network. */
public final class UpdateJob extends JobService {
    private static final int JOB = 3;
    /** What {@code tasks.enqueue} reads as one library update. */
    static final String LIBRARY = "{\"payloads\":[\"{\\\"name\\\":\\\"UPDATE_LIBRARY\\\"}\"]}";
    private static final long HOUR_MS = 3_600_000;

    private static JobScheduler jobs() { return Shell.context().getSystemService(JobScheduler.class); }

    /** 0 stops the updates. */
    static void schedule(int hours) {
        if (hours == 0) {
            jobs().cancel(JOB);
            return;
        }
        JobInfo job = every(hours);
        AskActivity.first(() -> jobs().schedule(job));
    }

    /** A force stop takes an app's jobs away. One that is still there keeps its time. */
    static void restore(int hours) {
        if (jobs().getPendingJob(JOB) == null) jobs().schedule(every(hours));
    }

    private static JobInfo every(int hours) {
        if (hours != 12 && hours != 24 && hours != 48 && hours != 72 && hours != 168) {
            throw new IllegalArgumentException("Unsupported automatic library update interval: " + hours);
        }
        // Without a flex Android may run the first update at once; LNReader's comes after one interval.
        long every = hours * HOUR_MS;
        return new JobInfo.Builder(JOB, new ComponentName(Shell.context(), UpdateJob.class))
                .setPeriodic(every, Math.max(JobInfo.getMinFlexMillis(), every / 20))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build();
    }

    @Override public boolean onStartJob(JobParameters params) {
        Keeper.queue(() -> {
            // An update that is under way keeps this one out.
            boolean ok = !Native.ask("tasks.enqueue", LIBRARY).isEmpty();
            jobFinished(params, !ok);
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) { return true; }
}
