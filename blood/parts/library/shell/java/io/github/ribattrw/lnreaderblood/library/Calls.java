package io.github.ribattrw.lnreaderblood.library;

import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.text.Collator;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** What Blood asks of this part: {@code bridge.call("library.name", bytes)} arrives here. */
public final class Calls {
    /** The change under way or the last one; each waits for the one before it. */
    private static Thread last;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        switch (name) {
            case "work": work(arg); return new byte[0];
            case "sort": return sorted(new String(arg, StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8);
            default: throw new IllegalArgumentException("the library part has no " + name);
        }
    }

    private static synchronized void work(byte[] job) {
        Thread before = last;
        last = Native.start("library", () -> {
            boolean stopped = false;
            while (before != null && before.isAlive()) {
                try { before.join(); } catch (InterruptedException e) { stopped = true; }
            }
            if (stopped) Thread.currentThread().interrupt();
            Shell.post(Shell.LIBRARY, Native.call("library.work", job));
        });
    }

    /** Genres as the phone's language puts them. Blood sorts by letters alone. */
    private static String sorted(String json) throws Exception {
        JSONArray all = new JSONArray(json);
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < all.length(); i++) rows.add(all.getJSONObject(i));
        Collator order = Collator.getInstance();
        rows.sort((a, b) -> order.compare(a.optString("label"), b.optString("label")));
        return new JSONArray(rows).toString();
    }
}
