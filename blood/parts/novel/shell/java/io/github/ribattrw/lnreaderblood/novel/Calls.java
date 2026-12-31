package io.github.ribattrw.lnreaderblood.novel;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.VibrationEffect;
import android.os.Vibrator;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;

/** What Blood asks of this part: {@code bridge.call("novel.name", bytes)} arrives here. */
public final class Calls {
    /** What jobs answered, until the screen takes it: an event carries only a job's number. */
    private static final Map<String, byte[]> ANSWERS = new ConcurrentHashMap<>();
    private static final AtomicInteger jobs = new AtomicInteger();
    /** The change to the library under way or the last one; each waits for the one before it. */
    private static Thread last;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "work": inTurn(arg); return new byte[0];
            case "start": start(arg); return new byte[0];
            case "take": return taken(text);
            case "copy_in": copyIn(new JSONObject(text)); return new byte[0];
            case "pick_picture": case "pick_folder": pick(name, text); return new byte[0];
            case "buzz": buzz(); return new byte[0];
            default: throw new IllegalArgumentException("the novel part has no " + name);
        }
    }

    private static synchronized void inTurn(byte[] job) {
        Thread before = last;
        last = Native.start("novel", () -> {
            boolean stopped = false;
            while (before != null && before.isAlive()) {
                try { before.join(); } catch (InterruptedException e) { stopped = true; }
            }
            if (stopped) Thread.currentThread().interrupt();
            run(job);
        });
    }

    static void start(byte[] job) { Native.start("novel job", () -> run(job)); }

    private static void run(byte[] job) { answer(Native.call("novel.work", job)); }

    /** Brings a job back to the screen. */
    static void answer(byte[] job) {
        String number = Integer.toString(jobs.incrementAndGet());
        ANSWERS.put(number, job);
        Shell.post(Shell.NOVEL, number.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] taken(String number) {
        byte[] out = ANSWERS.remove(number);
        if (out == null) throw new IllegalArgumentException("no job " + number);
        return out;
    }

    private static void pick(String what, String job) {
        Context app = Shell.context();
        app.startActivity(new Intent(app, PickActivity.class).putExtra(PickActivity.WHAT, what)
                .putExtra(PickActivity.JOB, job).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    /** Copies what a content address holds to a file, which is the old one or the new one in full at any time. */
    private static void copyIn(JSONObject ask) throws Exception {
        File to = new File(ask.getString("to"));
        File part = new File(to.getPath() + ".part");
        try {
            try (InputStream in = Shell.context().getContentResolver().openInputStream(Uri.parse(ask.getString("from")));
                    OutputStream out = new FileOutputStream(part)) {
                if (in == null) throw new IOException("the picture is gone");
                byte[] some = new byte[64 << 10];
                for (int n; (n = in.read(some)) != -1; ) out.write(some, 0, n);
            }
            if (!part.renameTo(to)) throw new IOException("could not replace the cover");
        } finally {
            part.delete();
        }
    }

    /** The "medium" impact of the library that LNReader uses: 43 milliseconds at a fifth of the motor's strength. */
    private static void buzz() {
        Vibrator motor = Shell.context().getSystemService(Vibrator.class);
        if (motor != null) motor.vibrate(VibrationEffect.createOneShot(43, 50));
    }
}
