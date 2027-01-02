package io.github.ribattrw.lnreaderblood;

import android.app.Activity;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.lang.reflect.InvocationTargetException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertPathValidatorException;
import java.security.cert.CertificateException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.SSLException;
import org.bloodlang.ui.BloodView;
import org.json.JSONException;
import org.json.JSONObject;

/** The door out of Blood: {@code bridge.call("part.name", arg)} arrives in {@link #call}. */
public final class Shell {
    /** The Java package. The installed package ID differs between release, preview and debug. */
    public static final String PACKAGE = "io.github.ribattrw.lnreaderblood";
    static final String TAG = "LNReaderBlood";
    /** Codes for {@link BloodView#postEvent}, matched by app/main.blood. */
    static final int TOLD = 1;
    static final int DARK = 2;
    static final int DONE = 3;
    /** A cover is ready to be taken, or could not be loaded. */
    public static final int COVER = 4;
    /** The window came to the front, so the wallpaper's colours may be others. */
    static final int FRONT = 5;
    /** A step before the first screen ended. */
    public static final int STARTED = 6;
    /** A job of the plugins' screens ended, and its answer can be taken. */
    public static final int PLUGINS = 7;
    /** A change to the library was made, or failed; the text is the job with its outcome. */
    public static final int LIBRARY = 8;
    /** The reader's page or Android has news for the reader. */
    public static final int READER = 9;
    /** A job of the novel's page ended, and its answer can be taken. */
    public static final int NOVEL = 10;
    /** Something a settings page asked for is over. */
    public static final int SETTINGS = 11;
    /** A job of the sources' pages ended, and its answer can be taken. */
    public static final int BROWSE = 12;
    /** The queue of background tasks changed; the news is the whole list. */
    public static final int TASKS = 13;
    /** The reader's settings hear from their code tools or from the file somebody chose. */
    public static final int ADJUST = 14;
    /** A job of the trackers ended, and its answer can be taken; or a browser came back with the address of a sign-in. */
    public static final int TRACKERS = 15;
    /** The engine, the notification or another app's sound has news for the speech. */
    public static final int SPEECH = 16;
    /** A choice about automatic backups was kept. */
    public static final int BACKUP = 17;
    /** A job of the cloud backups ended, and its answer can be taken. */
    public static final int CLOUD = 18;
    /** A link or a shared text came, the person left and came back, or something asked of the system part is over. */
    public static final int SYSTEM = 19;
    public static final int DOWNLOADS = 20;

    /** Eleven times the slowest cold start measured so far, 0.9 seconds on an emulator. */
    private static final long DRAW_LIMIT_MS = 10_000;
    /** No phone check needs more; the network part owns real downloads. */
    private static final int BODY_LIMIT = 8 << 20;
    private static final AtomicBoolean checking = new AtomicBoolean();
    private static final AtomicReference<String> startLanguage = new AtomicReference<>("");

    private static Context app;
    private static volatile WeakReference<BloodView> screen = new WeakReference<>(null);
    private static volatile WeakReference<Activity> activity = new WeakReference<>(null);
    private static volatile WeakReference<BloodView> drawn = new WeakReference<>(null);

    /** LNReader's splash fades this long. */
    private static final long FADE_MS = 300;
    /** Both belong to the main thread. */
    private static boolean splashGone;
    private static Runnable afterSplash;
    /** Blood is still at the steps before its first screen, which keep their own time limits. */
    private static volatile boolean starting;

    private Shell() {}

    /** The activity on the screen, or null. */
    public static Activity activity() { return activity.get(); }

    static void start(Context context) { app = context.getApplicationContext(); }

    /** The view on the screen, or null. */
    public static BloodView screen() { return screen.get(); }

    /** Runs {@code work} on the main thread's turn once the splash has faded; the last one given wins. */
    public static void afterSplash(Runnable work) {
        if (splashGone) work.run(); else afterSplash = work;
    }

    private static void splashIsGone() {
        splashGone = true;
        Runnable work = afterSplash;
        afterSplash = null;
        if (work != null) work.run();
    }

    /** Fades the splash out as LNReader does. Android 9 to 11 show it as the window behind {@code view}. */
    private static void fadeSplash(Activity activity, BloodView view) {
        if (Build.VERSION.SDK_INT >= 31) {
            activity.getSplashScreen().setOnExitAnimationListener(splash ->
                    splash.animate().alpha(0).setDuration(FADE_MS).withEndAction(splash::remove));
            return;
        }
        View splash = new View(activity);
        splash.setBackground(activity.getDrawable(
                activity.getResources().getIdentifier("launch", "drawable", PACKAGE)));
        activity.addContentView(splash, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        view.getViewTreeObserver().addOnDrawListener(new ViewTreeObserver.OnDrawListener() {
            private boolean started;
            @Override public void onDraw() {
                if (started || view != drawn.get()) return;
                started = true;
                splash.animate().alpha(0).setDuration(FADE_MS)
                        .withEndAction(() -> ((ViewGroup) splash.getParent()).removeView(splash));
            }
        });
    }

    /**
     * Holds Android's splash until Blood has presented a frame in {@code view}: the view's surface
     * is black until then, whatever colour the window behind it has. BloodView does not say when its
     * drawing fails, so a frame that never comes ends in words instead of an endless splash.
     */
    static void show(Activity activity, BloodView view) {
        screen = new WeakReference<>(view);
        Shell.activity = new WeakReference<>(activity);
        splashGone = false;
        fadeSplash(activity, view);
        TextView failed = new TextView(activity);
        failed.setText("LNReader Blood could not draw its screen.\n\n"
                + "Close the app and open it again. If this stays, restart the phone.");
        failed.setTextSize(18);
        failed.setTextColor(isDark(activity) ? 0xfff4f4f5 : 0xff18181b);
        failed.setBackgroundColor(isDark(activity) ? 0xff111113 : 0xffffffff);
        failed.setGravity(Gravity.CENTER);
        failed.setPadding(64, 64, 64, 64);

        view.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() {
                boolean ready = view == drawn.get();
                if (!ready && failed.getParent() == null) return false;
                // A slow first frame may still arrive after the words; it then replaces them.
                if (ready) {
                    view.getViewTreeObserver().removeOnPreDrawListener(this);
                    view.postDelayed(Shell::splashIsGone, FADE_MS);
                    if (failed.getParent() != null) {
                        view.post(() -> ((ViewGroup) failed.getParent()).removeView(failed));
                    }
                }
                return true;
            }
        });

        Handler main = new Handler(Looper.getMainLooper());
        main.postDelayed(new Runnable() {
            @Override public void run() {
                if (view == drawn.get() || activity.isDestroyed()) return;
                // Android gives a window in the background nothing to draw on, so its time does not count.
                if (starting || view.getWindowVisibility() != View.VISIBLE) {
                    main.postDelayed(this, DRAW_LIMIT_MS);
                    return;
                }
                Log.e(TAG, "no frame from Blood after " + DRAW_LIMIT_MS + " ms");
                activity.addContentView(failed, new ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            }
        }, DRAW_LIMIT_MS);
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
            return (byte[]) Class.forName(PACKAGE + "." + part + ".Calls")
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
            case "starting": starting = text.equals("1"); return new byte[0];
            case "dark": return text(isDark(app) ? "1" : "0");
            case "start_language":
                if (!text.isEmpty()) startLanguage.compareAndSet("", text);
                return text(startLanguage.get());
            case "log": Log.i(TAG, text); return new byte[0];
            case "get": return get(text);
            case "checking": return text(checking.get() ? "1" : "0");
            case "run_checks": runChecks(); return new byte[0];
            case "schedule_job": scheduleJob(); return new byte[0];
            default: throw new IllegalArgumentException("the shell has no " + name);
        }
    }

    private static byte[] text(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    /** Called from C with what {@link #call} threw. */
    static byte[] words(Throwable thrown) { return text(thrown.toString()); }

    static boolean isDark(Context c) {
        return (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
    }

    /** Matched by app/checks.blood, to tell a bad certificate from any other TLS failure. */
    private static final String CERTIFICATE_REFUSED = "certificate refused: ";

    /** {@code InputStream.readAllBytes} needs Android 13. */
    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[16 << 10];
        for (int n; (n = in.read(part)) != -1; ) {
            if (out.size() + n > BODY_LIMIT) throw new IOException("the page is over " + BODY_LIMIT + " bytes");
            out.write(part, 0, n);
        }
        return out.toByteArray();
    }

    /** Enough for the phone checks; the network part owns the app's real requests. */
    private static byte[] get(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(15_000);
            c.setReadTimeout(15_000);
            int status = c.getResponseCode();
            if (status != 200) throw new IOException("status " + status);
            try (InputStream in = c.getInputStream()) { return readAll(in); }
        } catch (SSLException e) {
            for (Throwable t = e; t != null; t = t.getCause()) {
                if (t instanceof CertificateException || t instanceof CertPathValidatorException) {
                    throw new IOException(CERTIFICATE_REFUSED + t.getMessage(), e);
                }
            }
            throw e;
        } finally {
            c.disconnect();
        }
    }

    /** Runs one check in Blood, then logs and shows its result. */
    static void check(String name, String arg) {
        byte[] told;
        try {
            told = Native.call("app." + name, text(arg));
        } catch (IllegalArgumentException e) {
            told = result(name, false, "there is no check with this name");
        }
        tell(told);
    }

    private static byte[] result(String id, boolean ok, String detail) {
        try {
            return text(new JSONObject().put("id", id).put("ok", ok).put("detail", detail).toString());
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
    }

    private static void tell(byte[] result) {
        Log.i(TAG, "process " + android.os.Process.myPid() + " " + new String(result, StandardCharsets.UTF_8));
        post(TOLD, result);
    }

    /** Sends news to the screen, from any thread. */
    public static void post(int code, byte[] news) {
        BloodView view = screen.get();
        if (view != null) view.postEvent(code, news);
    }

    /** The checks share files and rows, so only one run is under way at a time. */
    private static void runChecks() {
        if (!checking.compareAndSet(false, true)) return;
        Native.start("checks", () -> {
            try {
                for (String name : new String[] {"folders", "wal", "https", "refused_https"}) check(name, "");
            } finally {
                checking.set(false);
                post(DONE, new byte[0]);
            }
        });
    }

    private static void scheduleJob() {
        int answer = app.getSystemService(JobScheduler.class).schedule(
                new JobInfo.Builder(1, new ComponentName(app, CheckJob.class))
                        .setMinimumLatency(20_000).setOverrideDeadline(40_000).build());
        boolean ok = answer == JobScheduler.RESULT_SUCCESS;
        tell(result("schedule", ok, ok
                ? "Android accepted the job and runs it in 20 to 40 seconds"
                : "Android refused the job"));
    }
}
