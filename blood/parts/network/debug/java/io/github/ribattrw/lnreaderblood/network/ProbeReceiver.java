package io.github.ribattrw.lnreaderblood.network;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Native;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Lets a computer connected with adb run this part's calls for a comparison with LNReader. It
 * fetches groups of calls from {@code url}, runs each group's calls side by side, and posts every
 * answer back. The manifest shuts out every other app.
 */
public final class ProbeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String url = intent.getStringExtra("url");
        if (url != null) Native.start("network probe", () -> run(url));
    }

    private static void run(String url) {
        try {
            JSONArray groups = new JSONArray(Calls.text(talk(url, null)));
            for (int g = 0; g < groups.length(); g++) {
                JSONArray group = groups.getJSONArray(g);
                String[] told = new String[group.length()];
                List<Thread> threads = new ArrayList<>();
                for (int i = 0; i < told.length; i++) {
                    int at = i;
                    String call = group.getJSONObject(i).toString();
                    threads.add(Native.start("network probe " + i, () -> told[at] = Native.ask("network.probe", call)));
                }
                for (Thread t : threads) t.join();
                JSONArray answers = new JSONArray();
                for (String t : told) answers.put(new JSONObject(t));
                talk(url, Calls.bytes(new JSONObject().put("group", g).put("answers", answers).toString()));
            }
        } catch (IOException | JSONException | InterruptedException e) {
            Log.e("LNReaderBlood", "network probe", e);
        }
    }

    /** Android's own client, so the comparison never passes through what it measures. */
    private static byte[] talk(String url, byte[] body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        if (body != null) {
            c.setDoOutput(true);
            try (OutputStream out = c.getOutputStream()) { out.write(body); }
        }
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        try (InputStream in = c.getInputStream()) {
            byte[] part = new byte[16 << 10];
            for (int n; (n = in.read(part)) != -1; ) out.write(part, 0, n);
        }
        return out.toByteArray();
    }
}
