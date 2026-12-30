package io.github.ribattrw.lnreaderblood;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Lets a computer connected with adb run one check. The manifest shuts out every other app. */
public final class CheckReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String name = intent.getStringExtra("name");
        String arg = intent.getStringExtra("arg");
        PendingResult done = goAsync();
        Native.start("adb check", () -> {
            try {
                Shell.check(name == null ? "" : name, arg == null ? "" : arg);
            } finally {
                done.finish();
            }
        });
    }
}
