package io.github.ribattrw.lnreaderblood.plugins;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import io.github.ribattrw.lnreaderblood.Native;

/**
 * Lets a computer connected with adb run plugins' calls for a comparison with Node; see
 * compare/replay_android.py. The manifest shuts out every other app.
 */
public final class ProbeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String url = intent.getStringExtra("url");
        if (url == null) return;
        for (int i = 0; i < intent.getIntExtra("workers", 1); i++) Native.start("plugins probe " + i, () -> Native.ask("plugins.probe", url));
    }
}
