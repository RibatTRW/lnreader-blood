package io.github.ribattrw.lnreaderblood.plugins;

import android.content.Context;
import android.content.SharedPreferences;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Answers {@code plugins.*} from Android. */
public final class Calls {
    /** More work than this at once only takes turns on the network. */
    private static final int WORKERS = 8;
    /** What jobs answered, until the screen takes it: an event carries only a job's number. */
    private static final Map<String, byte[]> ANSWERS = new ConcurrentHashMap<>();
    private static final AtomicInteger jobs = new AtomicInteger();

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "runtime": return asset("plugins_runtime.txt");
            case "zone": return bytes(TimeZone.getDefault().getID());
            case "fetch": Native.start("plugin fetch", () -> Native.call("plugins.answer", arg)); return new byte[0];
            case "start": start(arg); return new byte[0];
            case "take": return taken(text);
            case "side_by_side": return bytes(sideBySide(new JSONArray(text)).toString());
            case "forget_pages": forgetPages(text); return new byte[0];
            case "sort_key": return bytes(Words.sortKey(new JSONObject(text)));
            case "sort_keys": return bytes(Words.sortKeys(new JSONArray(text)).toString());
            case "locale": return bytes(Words.locale(new JSONObject(text)));
            case "letter_case": return bytes(Words.letterCase(new JSONObject(text)));
            case "date": case "date_options": case "number": return bytes(worded(name, new JSONObject(text)).toString());
            default: throw new IllegalArgumentException("the plugins part has no " + name);
        }
    }

    private static byte[] bytes(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    private static byte[] asset(String name) throws IOException {
        try (InputStream in = Shell.context().getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] part = new byte[64 << 10];
            for (int n; (n = in.read(part)) != -1; ) out.write(part, 0, n);
            return out.toByteArray();
        }
    }

    /** JavaScript gets a RangeError for a language or an option that does not exist. */
    private static JSONObject worded(String name, JSONObject ask) throws JSONException {
        try {
            switch (name) {
                case "date": return Words.date(ask);
                case "date_options": return Words.dateOptions(ask);
                default: return Words.number(ask);
            }
        } catch (IllegalArgumentException e) {
            return new JSONObject().put("error", String.valueOf(e.getMessage()));
        }
    }

    /** Runs a job of the screen's beside it. */
    private static void start(byte[] job) {
        String number = Integer.toString(jobs.incrementAndGet());
        Native.start("plugins job", () -> {
            ANSWERS.put(number, Native.call("plugins.job", job));
            Shell.post(Shell.PLUGINS, bytes(number));
        });
    }

    private static byte[] taken(String number) {
        byte[] out = ANSWERS.remove(number);
        if (out == null) throw new IllegalArgumentException("no job " + number);
        return out;
    }

    private static JSONArray sideBySide(JSONArray asked) throws JSONException, InterruptedException {
        String[] out = new String[asked.length()];
        String[][] calls = new String[out.length][];
        for (int i = 0; i < out.length; i++) {
            JSONObject one = asked.getJSONObject(i);
            calls[i] = new String[] {one.getString("op"), one.getString("arg")};
        }
        AtomicInteger next = new AtomicInteger();
        Thread[] workers = new Thread[Math.min(WORKERS, out.length)];
        for (int w = 0; w < workers.length; w++) {
            workers[w] = Native.start("plugins work", () -> {
                for (int i; (i = next.getAndIncrement()) < out.length; ) out[i] = Native.ask(calls[i][0], calls[i][1]);
            });
        }
        for (Thread t : workers) t.join();
        JSONArray all = new JSONArray();
        for (String s : out) all.put(s);
        return all;
    }

    /** What the WebView screen kept for a plugin, under the keys {@code network} writes. */
    private static void forgetPages(String plugin) {
        SharedPreferences kept = Shell.context().getSharedPreferences("plugin_db", Context.MODE_PRIVATE);
        kept.edit().remove(plugin + "_LocalStorage").remove(plugin + "_SessionStorage").apply();
    }
}
