package io.github.ribattrw.lnreaderblood.network;

import android.os.Handler;
import android.os.Looper;
import io.github.ribattrw.lnreaderblood.Native;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Carries events to rules/desk.blood one at a time and does what it answers. The deciding thread
 * never waits for the main one, so the main one may wait for it.
 */
final class Desk {
    /** As long as LNReader's WebView waits to hear whether a page may move on. */
    private static final long MAY_GO_MS = 250;

    static final Handler main = new Handler(Looper.getMainLooper());
    static final Handler brain = thread();

    private static final AtomicLong tickets = new AtomicLong();
    private static final Map<Long, CompletableFuture<JSONObject>> waiting = new ConcurrentHashMap<>();
    /** Only the deciding thread touches these two. */
    private static final Map<String, Runnable> timers = new HashMap<>();
    private static String state = "";

    private Desk() {}

    private static Handler thread() {
        Brain b = new Brain();
        Native.start("network decisions", b);
        return b.ready.join();
    }

    /** A class of its own: a lambda belongs to Desk, which is still loading while it waits here. */
    private static final class Brain implements Runnable {
        final CompletableFuture<Handler> ready = new CompletableFuture<>();

        @Override public void run() {
            Looper.prepare();
            ready.complete(new Handler(Looper.myLooper()));
            Looper.loop();
        }
    }

    static JSONObject event(String name, Object... pairs) {
        try {
            JSONObject e = new JSONObject().put("event", name);
            for (int i = 0; i < pairs.length; i += 2) e.put((String) pairs[i], pairs[i + 1] == null ? "" : pairs[i + 1]);
            return e;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Waits for the desk's answer. Every wait ends: the desk gives each its own time limit. */
    static JSONObject ask(JSONObject e) throws JSONException, InterruptedException, ExecutionException {
        long ticket = tickets.incrementAndGet();
        CompletableFuture<JSONObject> answer = new CompletableFuture<>();
        waiting.put(ticket, answer);
        tell(e.put("ticket", ticket));
        return answer.get();
    }

    static void tell(JSONObject e) { brain.post(() -> step(e)); }

    static boolean mayGo(JSONObject e) {
        CompletableFuture<Boolean> answer = new CompletableFuture<>();
        brain.post(() -> answer.complete(step(e)));
        try {
            return answer.get(MAY_GO_MS, TimeUnit.MILLISECONDS);
        } catch (TimeoutException | ExecutionException | InterruptedException late) {
            return true;
        }
    }

    private static boolean step(JSONObject e) {
        try {
            e.put("now", System.currentTimeMillis()).put("prompt", Settings.siteChecks()).put("in_front", Front.shown);
            String told = Native.ask("network.desk", state + "\n" + e);
            int cut = told.indexOf('\n');
            state = told.substring(0, cut);
            JSONObject turn = new JSONObject(told.substring(cut + 1));
            JSONArray acts = turn.getJSONArray("acts");
            for (int i = 0; i < acts.length(); i++) act(acts.getJSONObject(i));
            return turn.getBoolean("allow");
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static void act(JSONObject a) {
        long id = a.optLong("id");
        String key = a.optString("key");
        switch (a.optString("act")) {
            case "timer": {
                cancel(key);
                String late = key.startsWith("page ") ? "page_late" : "check_late";
                Runnable r = () -> step(event(late, "id", Long.parseLong(key.substring(key.indexOf(' ') + 1))));
                timers.put(key, r);
                brain.postDelayed(r, a.optLong("ms"));
                break;
            }
            case "cancel": cancel(key); break;
            case "answer": {
                CompletableFuture<JSONObject> caller = waiting.remove(a.optLong("ticket"));
                if (caller != null) caller.complete(a);
                break;
            }
            case "load_page": main.post(() -> HiddenPage.load(id, a.optString("url"), a.optString("user_agent"))); break;
            case "drop_page": main.post(() -> HiddenPage.drop(id)); break;
            case "run_in_page": main.post(() -> HiddenPage.run(id, a.optString("script"))); break;
            case "show_check":
                main.post(() -> CheckActivity.show(id, a.optString("url"), a.optString("user_agent"), a.optString("site")));
                break;
            case "hide_check": main.post(() -> CheckActivity.hide(id)); break;
            case "run_in_check": main.post(() -> CheckActivity.run(id, a.optString("script"))); break;
            default: throw new IllegalStateException("the desk has no act " + a);
        }
    }

    private static void cancel(String key) {
        Runnable r = timers.remove(key);
        if (r != null) brain.removeCallbacks(r);
    }
}
