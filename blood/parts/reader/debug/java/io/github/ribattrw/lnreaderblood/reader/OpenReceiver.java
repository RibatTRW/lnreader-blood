package io.github.ribattrw.lnreaderblood.reader;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Lets a computer connected with adb open the reader at the chapter {@code chapter}, without a novel's page
 * to open it from. The manifest shuts out every other app.
 */
public final class OpenReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        Page.tell("open", "chapter", intent.getLongExtra("chapter", 0));
    }
}
