package io.github.ribattrw.lnreaderblood.browse;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/** What Blood asks of this part: {@code bridge.call("browse.name", bytes)} arrives here. */
public final class Calls {
    /** What jobs answered, until the screen takes it: an event carries only a job's number. */
    private static final Map<String, byte[]> ANSWERS = new ConcurrentHashMap<>();
    private static final AtomicInteger jobs = new AtomicInteger();
    /** The change under way or the last one; each waits for the one before it. */
    private static Thread last;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        switch (name) {
            case "start": Native.start("browse", () -> work(arg)); return new byte[0];
            case "change": change(arg); return new byte[0];
            case "take": return taken(new String(arg, StandardCharsets.UTF_8));
            case "clipboard": return copied().getBytes(StandardCharsets.UTF_8);
            default: throw new IllegalArgumentException("the browse part has no " + name);
        }
    }

    private static void work(byte[] job) {
        String number = Integer.toString(jobs.incrementAndGet());
        ANSWERS.put(number, Native.call("browse.work", job));
        Shell.post(Shell.BROWSE, number.getBytes(StandardCharsets.UTF_8));
    }

    private static synchronized void change(byte[] job) {
        Thread before = last;
        last = Native.start("browse change", () -> {
            boolean stopped = false;
            while (before != null && before.isAlive()) {
                try { before.join(); } catch (InterruptedException e) { stopped = true; }
            }
            if (stopped) Thread.currentThread().interrupt();
            work(job);
        });
    }

    private static byte[] taken(String number) {
        byte[] out = ANSWERS.remove(number);
        if (out == null) throw new IllegalArgumentException("no job " + number);
        return out;
    }

    /** The first copied text; nothing for a picture, or while Android keeps the clipboard from an app without focus. */
    private static String copied() {
        Context context = Shell.context();
        ClipData clip = context.getSystemService(ClipboardManager.class).getPrimaryClip();
        if (clip == null || clip.getItemCount() == 0) return "";
        CharSequence text = clip.getItemAt(0).coerceToText(context);
        return text == null ? "" : text.toString();
    }
}
