package io.github.ribattrw.lnreaderblood.tasks;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Base64;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Native;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Lets a computer connected with adb fill and steer the queue: {@code add} is a list of payloads in
 * base64, {@code act} what the page's buttons do, {@code hours} the schedule, {@code stand_in} whether
 * {@code practice.blood} does the work of missing parts. Each call logs the queue. The manifest shuts out
 * every other app.
 */
public final class ProbeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        try {
            if (intent.hasExtra("stand_in")) StandIn.set(context, intent.getBooleanExtra("stand_in", false));
            if (intent.hasExtra("hours")) UpdateJob.schedule(intent.getIntExtra("hours", 0));
            String add = intent.getStringExtra("add");
            if (add != null) {
                JSONArray payloads = new JSONArray(new String(Base64.decode(add, Base64.DEFAULT), StandardCharsets.UTF_8));
                Keeper.tell("tasks.enqueue", new JSONObject().put("payloads", payloads).put("told", true).toString());
            }
            String act = intent.getStringExtra("act");
            if (act != null) {
                JSONObject what = new JSONObject().put("act", act);
                if (intent.hasExtra("id")) what.put("id", intent.getStringExtra("id"));
                if (intent.hasExtra("type")) what.put("type", intent.getStringExtra("type"));
                Keeper.act(what);
            }
            Keeper.queue(() -> Log.i("LNReaderBlood", "queue " + Native.ask("tasks.list", "")));
        } catch (JSONException e) {
            Log.e("LNReaderBlood", "the probe was asked for something that cannot be read", e);
        }
    }
}
