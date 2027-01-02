package io.github.ribattrw.lnreaderblood.system;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.SimpleDateFormat;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** What is known of the app's last crash and of errors it got over, for the error screen and the report. */
public final class Crash {
    private static final int MOST_ERRORS = 20;
    private static final int MOST_LETTERS = 2000;
    private static final int PRINT = 256;
    private static final String CUT = "... [truncated]";

    private static final class Entry {
        String source, time, words, print;
        boolean cut;
        int count = 1;
    }

    private static final List<Entry> errors = new ArrayList<>();

    private Crash() {}

    private static File file(Context c) { return new File(c.getFilesDir(), "crash-reports/last_crash.txt"); }

    /** Keeps what ends the process, then lets Android end it as it always does. */
    static void watch(Context app) {
        Thread.UncaughtExceptionHandler next = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, thrown) -> {
            try {
                store(app, "Native crash captured: " + local(System.currentTimeMillis()) + "\nThread: " + thread.getName() + "\n\n" + Log.getStackTraceString(thrown));
            } catch (Throwable t) {
                Log.e("LNReaderBlood", "the crash could not be stored", t);
            } finally {
                if (next != null) next.uncaughtException(thread, thrown);
            }
        });
    }

    private static void store(Context app, String words) throws IOException {
        File file = file(app);
        File part = new File(file.getPath() + ".part");
        Files.createDirectories(file.getParentFile().toPath());
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(words.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!part.renameTo(file)) throw new IOException("the crash report could not be put in its place");
    }

    /** The crash nobody has restarted the app from yet, or nothing. */
    public static String pending() {
        Context app = Shell.context();
        try {
            return new String(Files.readAllBytes(file(app).toPath()), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return ended(app); // No file: no Java thread crashed.
        }
    }

    /** Blood runs below Java, so Android alone sees it crash; before Android 11 it tells nobody. */
    private static String ended(Context app) {
        if (Build.VERSION.SDK_INT < 30) return "";
        SharedPreferences kept = app.getSharedPreferences("system_crash", Context.MODE_PRIVATE);
        for (ApplicationExitInfo e : app.getSystemService(ActivityManager.class).getHistoricalProcessExitReasons(app.getPackageName(), 0, 0)) {
            // The newest comes first. Pages of WebView end in processes of their own.
            if (e.getReason() != ApplicationExitInfo.REASON_CRASH_NATIVE || !app.getPackageName().equals(e.getProcessName()) || e.getTimestamp() <= kept.getLong("seen", 0)) continue;
            return "Native crash captured: " + local(e.getTimestamp()) + "\nThread: unknown\n\n" + e.getDescription();
        }
        return "";
    }

    /** The app starts anew, so the crash is not shown again. */
    static void seen() {
        Context app = Shell.context();
        file(app).delete();
        // The app is about to end its process, which an unwritten change would not survive.
        app.getSharedPreferences("system_crash", Context.MODE_PRIVATE).edit().putLong("seen", System.currentTimeMillis()).commit();
    }

    private static String local(long at) { return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSZ", Locale.ROOT).format(new Date(at)); }

    private static String now() { return Instant.now().truncatedTo(ChronoUnit.MILLIS).toString(); }

    /** Remembers an error the app went on after. The same one again only counts. */
    static synchronized void record(String source, String words) {
        if (words.isEmpty()) return;
        Entry e = new Entry();
        e.source = source;
        e.time = now();
        e.print = words.length() + ":" + words.substring(0, Math.min(PRINT, words.length())) + ":" + words.substring(Math.max(0, words.length() - PRINT));
        Entry last = errors.isEmpty() ? null : errors.get(errors.size() - 1);
        if (last != null && last.source.equals(source) && last.print.equals(e.print)) {
            last.count++;
            last.time = e.time;
            return;
        }
        e.cut = words.length() > MOST_LETTERS;
        e.words = words.substring(0, Math.min(MOST_LETTERS, words.length()));
        errors.add(e);
        if (errors.size() > MOST_ERRORS) errors.remove(0);
    }

    /** The errors since the app started, oldest first, as the report lists them. */
    public static synchronized String errors() {
        List<String> out = new ArrayList<>();
        for (Entry e : errors) {
            String head = "[" + e.time + "] (" + e.source + (e.count > 1 ? ", x" + e.count : "") + ")\n";
            int room = MOST_LETTERS - head.length();
            out.add(head + (e.cut || e.words.length() > room ? e.words.substring(0, Math.min(e.words.length(), room - CUT.length())) + CUT : e.words));
        }
        return String.join("\n\n", out);
    }
}
