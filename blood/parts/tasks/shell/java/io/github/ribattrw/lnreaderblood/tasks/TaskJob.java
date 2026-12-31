package io.github.ribattrw.lnreaderblood.tasks;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Goes on with the tasks where no service may run, after a restart, or when the network is back. */
public final class TaskJob extends JobService {
    private JobParameters running;

    @Override public boolean onStartJob(JobParameters params) {
        boolean goesOn = Host.started(this);
        running = goesOn ? params : null;
        return goesOn;
    }

    void done() {
        JobParameters was = running;
        running = null;
        Host.ended(this);
        if (was != null) jobFinished(was, false);
    }

    @Override public boolean onStopJob(JobParameters params) {
        // Android also stops a job that has just said it is done, when the next one is set at once.
        if (running == null) return false;
        running = null;
        Host.stopped(this);
        return true;
    }
}
