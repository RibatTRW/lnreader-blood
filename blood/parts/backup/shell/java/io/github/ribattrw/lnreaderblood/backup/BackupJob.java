package io.github.ribattrw.lnreaderblood.backup;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.util.Log;
import android.widget.Toast;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import io.github.ribattrw.lnreaderblood.tasks.Calls;
import org.json.JSONObject;

/** Adds a backup to the queue every so many hours. */
public final class BackupJob extends JobService {
    private static final int JOB = 4;
    private static final long HOUR_MS = 3_600_000;

    private static JobScheduler jobs() { return Shell.context().getSystemService(JobScheduler.class); }

    /** Sets the clock anew for {@code hours}, 0 for never, and only then has Blood keep the choice that {@code ask} holds. */
    static void schedule(JSONObject ask) throws Exception {
        int hours = ask.getInt("hours");
        if (hours == 0) {
            jobs().cancel(JOB);
            keep(ask);
            return;
        }
        JobInfo job = every(hours);
        Calls.first(() -> {
            if (jobs().schedule(job) == JobScheduler.RESULT_SUCCESS) keep(ask);
            else Toast.makeText(Shell.context(), "Android refused to schedule the automatic backup.", Toast.LENGTH_LONG).show();
        });
    }

    private static void keep(JSONObject ask) {
        Native.start("backup choice", () -> {
            Native.ask("backup.chosen", ask.toString());
            Shell.post(Shell.BACKUP, new byte[0]);
        });
    }

    /** A force stop takes an app's jobs away. One that is still there keeps its time. */
    static void restore(int hours) {
        if (jobs().getPendingJob(JOB) == null) jobs().schedule(every(hours));
    }

    private static JobInfo every(int hours) {
        if (hours != 6 && hours != 12 && hours != 24 && hours != 48 && hours != 168) {
            throw new IllegalArgumentException("Unsupported automatic backup interval: " + hours);
        }
        // Without a flex Android may make the first backup at once; LNReader's comes after one interval.
        long every = hours * HOUR_MS;
        return new JobInfo.Builder(JOB, new ComponentName(Shell.context(), BackupJob.class))
                .setPeriodic(every, Math.max(JobInfo.getMinFlexMillis(), every / 20)).setPersisted(true).build();
    }

    @Override public boolean onStartJob(JobParameters params) {
        Calls.queue(() -> {
            boolean ok = false;
            try {
                JSONObject due = new JSONObject(Native.ask("backup.due", ""));
                String why = due.getString("why");
                if (!why.isEmpty()) Log.w("LNReaderBlood", "no automatic backup: " + why);
                // A backup that waits or runs already keeps this one out, and then there is nothing to ask.
                ok = why.isEmpty() && (due.getString("ask").isEmpty() || !Native.ask("tasks.enqueue", due.getString("ask")).isEmpty());
            } catch (Exception e) {
                Log.e("LNReaderBlood", "no automatic backup", e);
            }
            jobFinished(params, !ok);
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) { return true; }
}
