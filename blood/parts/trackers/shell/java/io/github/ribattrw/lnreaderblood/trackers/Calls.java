package io.github.ribattrw.lnreaderblood.trackers;

import android.content.Intent;
import android.net.Uri;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/** What Blood asks of this part: {@code bridge.call("trackers.name", bytes)} arrives here. */
public final class Calls {
    /** What jobs answered, until the screen takes it: an event carries only a job's number. */
    private static final Map<String, byte[]> ANSWERS = new ConcurrentHashMap<>();
    private static final AtomicInteger jobs = new AtomicInteger();
    /** The newest change at each tracker. A change waits for the one before it, so an older chapter never lands last. */
    private static final Map<String, Thread> last = new HashMap<>();

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        switch (name) {
            case "start": Native.start("trackers", () -> work(arg)); return new byte[0];
            case "change": {
                String[] parts = text(arg).split("\n", 2);
                change(parts[0], parts[1].getBytes(StandardCharsets.UTF_8));
                return new byte[0];
            }
            case "take": {
                byte[] out = ANSWERS.remove(text(arg));
                if (out == null) throw new IllegalArgumentException("no job " + text(arg));
                return out;
            }
            case "client": return client(text(arg)).getBytes(StandardCharsets.UTF_8);
            case "browse":
                Shell.context().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(text(arg))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return new byte[0];
            default: throw new IllegalArgumentException("the trackers part has no " + name);
        }
    }

    private static String text(byte[] b) { return new String(b, StandardCharsets.UTF_8); }

    private static void work(byte[] job) {
        String number = Integer.toString(jobs.incrementAndGet());
        ANSWERS.put(number, Native.call("trackers.work", job));
        Shell.post(Shell.TRACKERS, number.getBytes(StandardCharsets.UTF_8));
    }

    private static void change(String tracker, byte[] job) {
        synchronized (last) {
            Thread before = last.get(tracker);
            last.put(tracker, Native.start("tracker change", () -> {
                boolean stopped = false;
                while (before != null && before.isAlive()) {
                    try { before.join(); } catch (InterruptedException e) { stopped = true; }
                }
                if (stopped) Thread.currentThread().interrupt();
                work(job);
            }));
        }
    }

    /** The app's registration at a tracker, which the build writes down; nothing for one it has none at. */
    private static String client(String tracker) throws IOException {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(Shell.context().getAssets().open("trackers_clients.txt"), StandardCharsets.UTF_8))) {
            for (String line = in.readLine(); line != null; line = in.readLine()) {
                if (line.startsWith(tracker + "=")) return line.substring(tracker.length() + 1);
            }
        }
        return "";
    }
}
