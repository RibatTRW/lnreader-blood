package io.github.ribattrw.lnreaderblood;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** A scheduled job whose work is done in Blood, with or without a screen. */
public final class CheckJob extends JobService {
    @Override public boolean onStartJob(JobParameters params) {
        Native.start("job", () -> {
            try {
                Shell.check("job", String.valueOf(android.os.Process.myPid()));
            } finally {
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) { return false; }
}
