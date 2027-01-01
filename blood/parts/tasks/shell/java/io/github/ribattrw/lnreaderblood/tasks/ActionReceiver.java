package io.github.ribattrw.lnreaderblood.tasks;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONException;
import org.json.JSONObject;

/** The buttons of a task's notification. */
public final class ActionReceiver extends BroadcastReceiver {
    static final String ID = "taskId";

    @Override public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra(ID);
        if (id == null || intent.getAction() == null) return;
        PendingResult pending = goAsync();
        try {
            Keeper.act(new JSONObject().put("act", intent.getAction()).put("id", id));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
        Keeper.queue(pending::finish);
    }
}
