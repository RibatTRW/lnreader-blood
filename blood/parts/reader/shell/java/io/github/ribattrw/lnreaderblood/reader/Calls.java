package io.github.ribattrw.lnreaderblood.reader;

import android.app.Activity;
import android.app.Application;
import android.app.Fragment;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebView;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** What the reader asks of Android. What touches the screen runs on the main thread in the order it was asked. */
public final class Calls {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** A person's pattern may never end on some chapter; the chapter then shows as it is. */
    private static final long REWRITE_MS = 20_000;
    /** Saved positions, read marks and times, which must be stored in the order they were made. */
    private static final ExecutorService WRITES =
            Executors.newSingleThreadExecutor(work -> new Thread(null, work, "reader writes", 64L << 20));

    private static final Map<String, Runnable> timers = new HashMap<>();
    private static Page page;
    /** Android ended the process of {@link #page}, which only shows its last picture now. */
    private static boolean lost;
    private static BroadcastReceiver battery;
    private static Application.ActivityLifecycleCallbacks life;
    private static double level = -1;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "rewrite": return rewrite(new JSONObject(text)).getBytes(StandardCharsets.UTF_8);
            case "battery": return Double.toString(charge(Shell.context().registerReceiver(null, CHARGE))).getBytes(StandardCharsets.UTF_8);
            case "job": job(new JSONObject(text)); return new byte[0];
            case "browse": browse(text); return new byte[0];
            case "share": share(text); return new byte[0];
            default:
        }
        Object given = text.isEmpty() ? null : new JSONTokener(text).nextValue();
        MAIN.post(() -> {
            Layers layers = Layers.shown();
            if (layers == null) return;
            try {
                onMain(name, layers, given);
            } catch (JSONException e) {
                throw new IllegalArgumentException("reader." + name, e);
            }
        });
        return new byte[0];
    }

    private static void onMain(String name, Layers layers, Object given) throws JSONException {
        JSONObject o = given instanceof JSONObject ? (JSONObject) given : new JSONObject();
        switch (name) {
            case "open": open(layers); break;
            // Another page covers the reader. The web page keeps its place under it.
            case "aside": uncover(layers); break;
            case "close": close(layers); break;
            case "load":
                if (lost) drop(layers);
                if (page == null) {
                    page = new Page(layers.activity);
                    layers.put(page.web);
                }
                layers.margins(o.optDouble("above", 0), o.optDouble("below", 0));
                page.load(o.getInt("doc"), o.getString("base"), o.getString("html"), (int) o.getLong("background"));
                break;
            case "drop": drop(layers); break;
            case "run": if (page != null && !lost) page.run(o.getInt("doc"), o.getString("script")); break;
            case "cover": {
                layers.cover(o.getBoolean("all"), numbers(o.getJSONArray("rects")), o.getString("drawer"), o.getBoolean("turned"));
                break;
            }
            case "over": layers.over(numbers((JSONArray) given)); break;
            case "keys": layers.keys(o.getBoolean("on")); break;
            case "awake": layers.setKeepScreenOn(o.getBoolean("on")); break;
            case "bars": bars(layers, o.getBoolean("hidden"), o.getBoolean("dark")); break;
            case "timer": timer(o.getString("id"), o.getLong("ms"), o.getBoolean("again")); break;
            case "stop": stop(o.getString("id")); break;
            case "folder": folder(layers.activity); break;
            default: throw new IllegalArgumentException("the reader has no " + name);
        }
    }

    private static float[] numbers(JSONArray given) throws JSONException {
        float[] out = new float[given.length()];
        for (int i = 0; i < out.length; i++) out[i] = (float) given.getDouble(i);
        return out;
    }

    private static final IntentFilter CHARGE = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);

    private static double charge(Intent now) {
        if (now == null) return -1;
        int scale = now.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        return scale <= 0 ? -1 : (float) now.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) / scale;
    }

    private static void open(Layers layers) {
        layers.open(true);
        if (battery != null) return;
        battery = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent now) {
                double is = charge(now);
                if (is < 0 || is == level) return;
                level = is;
                Page.tell("battery", "level", is);
            }
        };
        layers.activity.registerReceiver(battery, CHARGE);
        life = new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityResumed(Activity a) { if (a == layers.activity) Page.tell("front"); }
            @Override public void onActivityPaused(Activity a) { if (a == layers.activity) Page.tell("away"); }
            @Override public void onActivityCreated(Activity a, Bundle b) {}
            @Override public void onActivityStarted(Activity a) {}
            @Override public void onActivityStopped(Activity a) {}
            @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
            @Override public void onActivityDestroyed(Activity a) { if (a == layers.activity) close(layers); }
        };
        layers.activity.getApplication().registerActivityLifecycleCallbacks(life);
    }

    private static void close(Layers layers) {
        if (battery != null) {
            layers.activity.unregisterReceiver(battery);
            layers.activity.getApplication().unregisterActivityLifecycleCallbacks(life);
            battery = null;
            life = null;
            level = -1;
        }
        for (Runnable r : timers.values()) MAIN.removeCallbacks(r);
        timers.clear();
        layers.setKeepScreenOn(false);
        uncover(layers);
        drop(layers);
    }

    /** Gives the screen back to Blood, with Android's bars in sight as every other page wants them. */
    private static void uncover(Layers layers) {
        layers.open(false);
        bars(layers, false, false);
    }

    private static void drop(Layers layers) {
        if (page == null) return;
        layers.put(null);
        page.end();
        page = null;
        lost = false;
    }

    /**
     * Android ended the page's process, so this WebView is of no more use. Its last picture stays in sight until a
     * new page takes its place, and for good when the reader gives up, as in LNReader.
     */
    static void lost(Page was) {
        if (page != was) {
            was.end();
            return;
        }
        lost = true;
        Page.tell("gone");
    }

    /** {@code dark} asks for dark icons. */
    @SuppressWarnings("deprecation") // The newer calls need Android 11.
    private static void bars(Layers layers, boolean hidden, boolean dark) {
        Window window = layers.activity.getWindow();
        if (Build.VERSION.SDK_INT < 35) {
            // Otherwise the page would leave the camera's strip black while the bars are away.
            WindowManager.LayoutParams is = window.getAttributes();
            is.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(is);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = window.getDecorView().getWindowInsetsController();
            if (c == null) return;
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            c.setSystemBarsAppearance(dark ? light : 0, light);
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if (hidden) c.hide(WindowInsets.Type.systemBars()); else c.show(WindowInsets.Type.systemBars());
            return;
        }
        View root = window.getDecorView();
        int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        int gone = View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        root.setSystemUiVisibility(root.getSystemUiVisibility() & ~light & ~gone | (dark ? light : 0) | (hidden ? gone : 0));
    }

    private static void timer(String id, long ms, boolean again) {
        stop(id);
        Runnable r = new Runnable() {
            @Override public void run() {
                if (again) MAIN.postDelayed(this, ms); else timers.remove(id);
                Page.tell("timer", "id", id);
            }
        };
        timers.put(id, r);
        MAIN.postDelayed(r, ms);
    }

    private static void stop(String id) {
        Runnable r = timers.remove(id);
        if (r != null) MAIN.removeCallbacks(r);
    }

    /** Runs {@code reader.name} in Blood beside the screen and hands its answer back as an event. */
    private static void job(JSONObject o) throws JSONException {
        String name = o.getString("name");
        long id = o.getLong("id");
        byte[] arg = o.getString("arg").getBytes(StandardCharsets.UTF_8);
        Runnable work = () -> {
            String out;
            try {
                out = new String(Native.call("reader." + name, arg), StandardCharsets.UTF_8);
            } catch (RuntimeException e) {
                Page.tell("done", "job", id, "name", name, "failed", String.valueOf(e.getMessage()));
                return;
            }
            Page.tell("done", "job", id, "name", name, "out", out);
        };
        if (o.getBoolean("writes")) WRITES.execute(work); else Native.start("reader " + name, work);
    }

    /** Runs a script that a chapter passes through, in a page of its own that shows and loads nothing. */
    private static String rewrite(JSONObject o) throws InterruptedException, ExecutionException, JSONException, TimeoutException {
        String script = "(" + o.getString("script") + ")(" + JSONObject.quote(o.getString("html")) + ")";
        CompletableFuture<String> said = new CompletableFuture<>();
        WebView[] made = new WebView[1];
        MAIN.post(() -> {
            try {
                made[0] = new WebView(Shell.context());
                made[0].getSettings().setJavaScriptEnabled(true);
                made[0].getSettings().setBlockNetworkLoads(true);
                made[0].evaluateJavascript(script, said::complete);
            } catch (RuntimeException e) {
                said.completeExceptionally(e);
            }
        });
        try {
            Object out = new JSONTokener(said.get(REWRITE_MS, TimeUnit.MILLISECONDS)).nextValue();
            if (!(out instanceof String)) throw new IllegalStateException("the person's text rules gave no text");
            return (String) out;
        } finally {
            MAIN.post(() -> { if (made[0] != null) made[0].destroy(); });
        }
    }

    private static void browse(String url) {
        try {
            Shell.context().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException e) {
            throw new IllegalArgumentException("No app opens " + url, e);
        }
    }

    private static void share(String text) {
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
        Shell.context().startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private static void folder(Activity activity) {
        activity.getFragmentManager().beginTransaction().add(new Folder(), "reader folder").commitAllowingStateLoss();
    }

    /** Asks the person for a folder. A fragment hears the answer without the shell's activity knowing of it. */
    @SuppressWarnings("deprecation") // The replacement is a library this app does not have.
    public static final class Folder extends Fragment {
        private static final int PICK = 1;

        @Override public void onCreate(Bundle saved) {
            super.onCreate(saved);
            if (saved != null) return;
            try {
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), PICK);
            } catch (ActivityNotFoundException e) {
                answer("");
            }
        }

        @Override public void onActivityResult(int request, int result, Intent data) {
            Uri at = result == Activity.RESULT_OK && data != null ? data.getData() : null;
            answer(at == null ? "" : at.toString());
        }

        private void answer(String at) {
            Page.tell("folder", "uri", at);
            getFragmentManager().beginTransaction().remove(this).commitAllowingStateLoss();
        }
    }
}
