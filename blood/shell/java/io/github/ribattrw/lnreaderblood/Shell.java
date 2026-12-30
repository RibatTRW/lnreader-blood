package io.github.ribattrw.lnreaderblood;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.ViewTreeObserver;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.lang.reflect.InvocationTargetException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.bloodlang.ui.BloodView;

/** The door out of Blood: {@code bridge.call("part.name", arg)} arrives in {@link #call}. */
public final class Shell {
    static final String TAG = "LNReaderBlood";
    /** Codes for {@link BloodView#postEvent}, matched by app/main.blood. */
    static final int TOLD = 1;
    static final int DARK = 2;

    private static Context app;
    private static volatile WeakReference<BloodView> screen = new WeakReference<>(null);
    private static volatile WeakReference<BloodView> drawn = new WeakReference<>(null);

    private Shell() {}

    static void start(Context context) { app = context.getApplicationContext(); }

    /**
     * Shows {@code view}, and holds Android's splash until Blood has presented a frame: the view's
     * surface is black until then, whatever colour the window behind it has.
     */
    static void show(BloodView view) {
        screen = new WeakReference<>(view);
        view.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() {
                if (view != drawn.get()) return false;
                view.getViewTreeObserver().removeOnPreDrawListener(this);
                return true;
            }
        });
    }

    /** Called on Blood's thread before the frame's native call returns, so it answers after that. */
    private static void drawn() {
        BloodView view = screen.get();
        new Handler(Looper.myLooper()).post(() -> {
            drawn = new WeakReference<>(view);
            if (view != null) view.postInvalidate();
        });
    }

    public static Context context() { return app; }

    /** Called from C. {@code app.*} is answered here; any other part by its own {@code <part>.Calls}. */
    static byte[] call(byte[] rawOp, byte[] arg) throws Throwable {
        String op = new String(rawOp, StandardCharsets.UTF_8);
        int dot = op.indexOf('.');
        String part = op.substring(0, Math.max(dot, 0));
        String name = op.substring(dot + 1);
        if (part.equals("app")) return own(name, arg);
        try {
            return (byte[]) Class.forName(Shell.class.getPackageName() + "." + part + ".Calls")
                    .getMethod("call", String.class, byte[].class).invoke(null, name, arg);
        } catch (InvocationTargetException e) {
            throw e.getCause();
        }
    }

    private static byte[] own(String name, byte[] arg) throws IOException {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "files_dir": return text(app.getFilesDir().getPath());
            case "drawn": drawn(); return new byte[0];
            case "dark": return text(isDark(app) ? "1" : "0");
            case "log": Log.i(TAG, text); return new byte[0];
            case "get": return get(text);
            case "run_checks": runChecks(); return new byte[0];
            case "schedule_job": scheduleJob(); return new byte[0];
            default: throw new IllegalArgumentException("the shell has no " + name);
        }
    }

    private static byte[] text(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    static boolean isDark(Context c) {
        return (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
    }

    /** Enough for the phone checks; the network part owns the app's real requests. */
    private static byte[] get(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(15_000);
            c.setReadTimeout(15_000);
            int status = c.getResponseCode();
            if (status != 200) throw new IOException("status " + status);
            try (InputStream in = c.getInputStream()) { return in.readAllBytes(); }
        } finally {
            c.disconnect();
        }
    }

    /** Runs one check in Blood, logs it, and shows it when a screen is open. */
    static void check(String name, String arg) {
        byte[] told = Native.call("app." + name, text(arg));
        Log.i(TAG, "process " + android.os.Process.myPid() + " " + new String(told, StandardCharsets.UTF_8));
        BloodView view = screen.get();
        if (view != null) view.postEvent(TOLD, told);
    }

    private static void runChecks() {
        Native.start("checks", () -> {
            check("folders", "");
            check("wal", "");
            check("https", "https://raw.githubusercontent.com/lnreader/lnreader/40443a6c/LICENSE");
            check("refused_https", "https://expired.badssl.com/");
            check("http", "http://example.com/");
        });
    }

    private static void scheduleJob() {
        app.getSystemService(JobScheduler.class).schedule(
                new JobInfo.Builder(1, new ComponentName(app, CheckJob.class))
                        .setMinimumLatency(20_000).setOverrideDeadline(40_000).build());
        Log.i(TAG, "process " + android.os.Process.myPid() + " scheduled a job");
    }
}
