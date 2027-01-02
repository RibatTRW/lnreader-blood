package io.github.ribattrw.lnreaderblood.system;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Keeps the home screen widgets up to date. One thread asks Blood what they show, so no two updates overlap. */
final class Widgets {
    static final String TAG = "LNReaderBlood";
    /** LNReader waits this long after a change to the library, so a run of changes is one update. */
    private static final long SETTLE_MS = 3_000;
    private static final int FETCHERS = 4;

    enum Kind { CONTINUE, UPDATES, STATS, ACTIONS }

    private static final Map<Class<? extends WidgetProvider>, Kind> PROVIDERS = new LinkedHashMap<>();
    static {
        PROVIDERS.put(WidgetProvider.ContinueSmall.class, Kind.CONTINUE);
        PROVIDERS.put(WidgetProvider.ContinueMedium.class, Kind.CONTINUE);
        PROVIDERS.put(WidgetProvider.ContinueLarge.class, Kind.CONTINUE);
        PROVIDERS.put(WidgetProvider.UpdatesMedium.class, Kind.UPDATES);
        PROVIDERS.put(WidgetProvider.UpdatesLarge.class, Kind.UPDATES);
        PROVIDERS.put(WidgetProvider.Stats.class, Kind.STATS);
        PROVIDERS.put(WidgetProvider.Actions.class, Kind.ACTIONS);
    }

    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final LinkedBlockingQueue<Runnable> steps = new LinkedBlockingQueue<>();
    private static Thread thread;
    /** These belong to the thread. */
    private static JSONObject shown;
    /** What a library update had done when the widgets were last drawn; empty while none runs. */
    private static String update = "";
    /** Covers that could not be loaded since the last full update. */
    private static final Set<String> missing = new HashSet<>();

    private Widgets() {}

    static synchronized void queue(Runnable step) {
        if (thread == null) {
            thread = Native.start("widgets", () -> {
                while (true) {
                    try {
                        steps.take().run();
                    } catch (InterruptedException | RuntimeException e) {
                        Log.e(TAG, "the widgets could not be updated", e);
                    }
                }
            });
        }
        steps.add(step);
    }

    private static final Runnable settled = () -> queue(Widgets::refresh);

    /** The library changed. */
    static void soon() {
        main.removeCallbacks(settled);
        main.postDelayed(settled, SETTLE_MS);
    }

    static void now() {
        main.removeCallbacks(settled);
        queue(Widgets::refresh);
    }

    private static Map<Kind, List<Integer>> installed() {
        AppWidgetManager manager = AppWidgetManager.getInstance(Shell.context());
        Map<Kind, List<Integer>> out = new HashMap<>();
        if (manager == null) return out; // A phone without home screen widgets.
        PROVIDERS.forEach((provider, kind) -> {
            for (int id : manager.getAppWidgetIds(new ComponentName(Shell.context(), provider))) {
                out.computeIfAbsent(kind, k -> new ArrayList<>()).add(id);
            }
        });
        return out;
    }

    /** Asks Blood for everything and draws it. */
    static void refresh() {
        if (installed().isEmpty()) return;
        String said = Native.ask("system.widgets", "");
        // Blood has logged why it could not read the library. The widgets then keep what they show.
        if (!said.isEmpty()) {
            try {
                shown = new JSONObject(said);
                kept().edit().putString("snapshot", said).apply();
            } catch (JSONException e) {
                Log.e(TAG, "the widgets' content cannot be read", e);
            }
        }
        update = Native.ask("tasks.updating", "");
        missing.clear();
        draw(Kind.values());
        fetch();
    }

    /** The queue of tasks moved, so a library update may have begun, gone on or ended. */
    static void tick() {
        Map<Kind, List<Integer>> there = installed();
        if (there.isEmpty()) return;
        String now = Native.ask("tasks.updating", "");
        if (now.equals(update)) return;
        if (now.isEmpty()) {
            refresh();
            return;
        }
        update = now;
        draw(Kind.UPDATES, Kind.ACTIONS);
    }

    /** Starts a library update from a widget. The queue takes no second one, and goes on with one that was cut off. */
    static void updateLibrary() {
        update = Native.ask("tasks.updating", "");
        if (update.isEmpty()) update = "{\"done\":0,\"total\":0}";
        draw(Kind.UPDATES, Kind.ACTIONS);
        io.github.ribattrw.lnreaderblood.tasks.Calls.updateLibrary();
    }

    private static SharedPreferences kept() { return Shell.context().getSharedPreferences("system_widgets", Context.MODE_PRIVATE); }

    private static void draw(Kind... kinds) {
        try {
            if (shown == null) {
                String last = kept().getString("snapshot", "");
                if (last.isEmpty()) return;
                shown = new JSONObject(last);
            }
            Map<String, Bitmap> covers = new HashMap<>();
            for (String key : wanted()) {
                Bitmap b = Covers.stored(Shell.context(), uri(key), width(key));
                if (b != null) covers.put(key, b);
            }
            Painter painter = new Painter(Shell.context(), shown, update.isEmpty() ? null : new JSONObject(update), covers);
            Map<Kind, List<Integer>> there = installed();
            for (Kind kind : kinds) {
                for (int id : there.getOrDefault(kind, new ArrayList<>())) painter.show(kind, id);
            }
        } catch (JSONException e) {
            Log.e(TAG, "the widgets' content cannot be read", e);
        }
    }

    /** The covers the widgets show, each as its width and its address. */
    private static Set<String> wanted() throws JSONException {
        Set<String> out = new HashSet<>();
        JSONArray reading = shown.getJSONArray("reading");
        JSONArray updates = shown.getJSONArray("updates");
        if (reading.length() > 0) add(out, Covers.HERO, reading.getJSONObject(0));
        for (int i = 0; i < reading.length(); i++) add(out, Covers.THUMB, reading.getJSONObject(i));
        for (int i = 0; i < updates.length(); i++) add(out, Covers.THUMB, updates.getJSONObject(i));
        return out;
    }

    private static void add(Set<String> out, int width, JSONObject row) {
        if (!row.isNull("cover") && !row.optString("cover").isEmpty()) out.add(key(width, row.optString("cover")));
    }

    static String key(int width, String uri) { return width + " " + uri; }
    private static int width(String key) { return Integer.parseInt(key.substring(0, key.indexOf(' '))); }
    private static String uri(String key) { return key.substring(key.indexOf(' ') + 1); }

    /** Loads the covers that are not stored yet, then draws again. A slow source holds up nothing else. */
    private static void fetch() {
        List<String> ask = new ArrayList<>();
        try {
            if (shown == null) return;
            for (String key : wanted()) {
                if (!missing.contains(key) && Covers.stored(Shell.context(), uri(key), width(key)) == null) ask.add(key);
            }
        } catch (JSONException e) {
            return; // draw() has said so.
        }
        if (ask.isEmpty()) return;
        missing.addAll(ask);
        AtomicInteger next = new AtomicInteger();
        AtomicInteger left = new AtomicInteger(FETCHERS);
        AtomicInteger found = new AtomicInteger();
        for (int t = 0; t < FETCHERS; t++) {
            new Thread(() -> {
                for (int i; (i = next.getAndIncrement()) < ask.size(); ) {
                    if (Covers.fetch(Shell.context(), uri(ask.get(i)), width(ask.get(i)))) found.incrementAndGet();
                }
                if (left.decrementAndGet() == 0 && found.get() > 0) queue(() -> draw(Kind.values()));
            }, "widget covers").start();
        }
    }
}
