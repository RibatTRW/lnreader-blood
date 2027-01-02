package io.github.ribattrw.lnreaderblood.downloads;

import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

public final class Calls {
    private static final Map<String, byte[]> ANSWERS = new ConcurrentHashMap<>();
    private static final AtomicInteger jobs = new AtomicInteger();
    private static Thread last;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) {
        switch (name) {
            case "start": start(arg); return new byte[0];
            case "take":
                byte[] answer = ANSWERS.remove(new String(arg, StandardCharsets.UTF_8));
                if (answer == null) throw new IllegalArgumentException("no such downloads job");
                return answer;
            default: throw new IllegalArgumentException("the downloads part has no " + name);
        }
    }

    private static synchronized void start(byte[] job) {
        Thread before = last;
        last = Native.start("downloads page", () -> {
            boolean stopped = false;
            while (before != null && before.isAlive()) {
                try { before.join(); } catch (InterruptedException e) { stopped = true; }
            }
            if (stopped) Thread.currentThread().interrupt();
            byte[] answer = Native.call("downloads.page", job);
            String number = Integer.toString(jobs.incrementAndGet());
            ANSWERS.put(number, answer);
            Shell.post(Shell.DOWNLOADS, number.getBytes(StandardCharsets.UTF_8));
        });
    }
}
