package io.github.ribattrw.lnreaderblood.tasks;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Runs what {@code queue.blood} starts. One thread asks Blood about the queue, so its steps never overlap,
 * and each task's body has a thread of its own.
 */
final class Keeper {
    private static final String TAG = "LNReaderBlood";
    /** Long enough for a phone to change from Wi-Fi to its other network. */
    private static final long SETTLE_MS = 2_000;
    /** The screen hears of a change at most this often. */
    private static final long NEWS_MS = 150;

    private static final LinkedBlockingQueue<Runnable> steps = new LinkedBlockingQueue<>();
    private static final Handler main = new Handler(Looper.getMainLooper());
    /** Bodies that have not ended, with their queues: a cancelled or paused one ends a little later. */
    private static final Map<String, String> bodies = new LinkedHashMap<>();
    /** What a debug build runs instead of an operation whose part is not built yet. */
    static final Map<String, String> instead = new ConcurrentHashMap<>();
    private static final AtomicBoolean kicked = new AtomicBoolean();
    private static final AtomicBoolean told = new AtomicBoolean();

    private static Thread thread;
    /** These belong to the thread. */
    /** Nothing may start before a service or a job is there again. */
    private static boolean held;
    private static boolean wasOnline;
    private static PowerManager.WakeLock awake;

    private Keeper() {}

    /** Runs {@code step} after the ones before it. The first step of a process mends what a kill left. */
    static synchronized void queue(Runnable step) {
        if (thread == null) {
            thread = Native.start("tasks", Keeper::steps);
            steps.add(Keeper::recover);
        }
        steps.add(step);
    }

    private static void steps() {
        while (true) {
            try {
                steps.take().run();
            } catch (InterruptedException | RuntimeException e) {
                Log.e(TAG, "a step of the task queue failed", e);
            }
        }
    }

    private static void recover() {
        awake = Shell.context().getSystemService(PowerManager.class)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LNReaderBlood:tasks");
        awake.setReferenceCounted(false);
        wasOnline = online();
        Shell.context().getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
            @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities can) { settle(); }
            @Override public void onLost(Network network) { settle(); }
        });
        Native.ask("tasks.recover", "");
        advance();
    }

    static void kick() {
        if (kicked.compareAndSet(false, true)) queue(() -> { kicked.set(false); advance(); });
    }

    /** Has Blood change the queue for a person, whose screen or press allows the work again. */
    static void tell(String op, String arg) { queue(() -> { Native.ask(op, arg); held = false; advance(); }); }

    /** The work has a service or a job to live in. */
    static void housed() { queue(() -> { held = false; advance(); }); }

    static void act(JSONObject act) {
        queue(() -> {
            try {
                Native.ask("tasks.act", act.put("busy", names(true)).toString());
            } catch (JSONException e) {
                throw new AssertionError(e); // Only a number that is not finite is refused.
            }
            held = false;
            advance();
        });
    }

    private static JSONArray names(boolean ids) {
        synchronized (bodies) { return new JSONArray(ids ? bodies.keySet() : bodies.values()); }
    }

    /** Starts every task whose turn has come, and gives the work a service or a job to live in. */
    private static void advance() {
        news();
        if (held) {
            rest();
            return;
        }
        try {
            JSONObject now = new JSONObject().put("ids", names(true)).put("queues", names(false)).put("online", online());
            String said = Native.ask("tasks.start", now.toString());
            // Blood has logged why it could not read the queue. The next kick tries again.
            if (said.isEmpty()) {
                rest();
                return;
            }
            JSONObject ready = new JSONObject(said);
            JSONArray starts = ready.getJSONArray("starts");
            for (int i = 0; i < starts.length(); i++) begin(starts.getJSONObject(i));
            boolean work = ready.getBoolean("work");
            if (work) awake.acquire(); else awake.release();
            Host.settle(work, ready.getBoolean("offline"));
        } catch (JSONException e) {
            Log.e(TAG, "the task queue gave an answer that cannot be read", e);
        }
    }

    /** Lets the phone sleep once no body is at work. */
    private static void rest() {
        if (names(true).length() == 0) awake.release();
    }

    private static void begin(JSONObject start) throws JSONException {
        String id = start.getString("id");
        String op = start.getString("op");
        synchronized (bodies) { bodies.put(id, start.getString("queue")); }
        Notices.show(start.getJSONObject("notice"));
        Native.start("task " + id, () -> {
            String said;
            try {
                said = Native.ask(instead.getOrDefault(op, op), id);
            } catch (RuntimeException e) {
                said = "";
                Log.e(TAG, op + " has no body", e);
            }
            String how = said;
            queue(() -> {
                synchronized (bodies) { bodies.remove(id); }
                try {
                    Native.ask("tasks.ended", new JSONObject().put("id", id).put("said", how).toString());
                } catch (JSONException e) {
                    throw new AssertionError(e); // Only a number that is not finite is refused.
                }
                advance();
            });
        });
    }

    /** Android takes the service or the job away. The tasks wait in the queue with what they have done. */
    static void requeue() { queue(() -> { held = true; Native.ask("tasks.requeue", "all"); advance(); }); }

    /** WorkManager's measure of a connection, which LNReader's tasks wait for. */
    static boolean online() {
        ConnectivityManager net = Shell.context().getSystemService(ConnectivityManager.class);
        NetworkCapabilities can = net.getNetworkCapabilities(net.getActiveNetwork());
        return can != null && can.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                && can.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    private static final Runnable settled = () -> queue(() -> {
        boolean online = online();
        if (online == wasOnline) return;
        wasOnline = online;
        if (!online) Native.ask("tasks.requeue", "network");
        advance();
    });

    private static void settle() {
        main.removeCallbacks(settled);
        main.postDelayed(settled, SETTLE_MS);
    }

    /** Sends the screen the list, now and at every change. */
    static void watch() { queue(Keeper::send); }

    static void news() {
        if (told.compareAndSet(false, true)) main.postDelayed(() -> {
            told.set(false);
            queue(Keeper::send);
            io.github.ribattrw.lnreaderblood.system.Calls.tasksMoved();
        }, NEWS_MS);
    }

    private static void send() {
        if (Shell.screen() != null) Shell.post(Shell.TASKS, Native.ask("tasks.list", "").getBytes(StandardCharsets.UTF_8));
    }

    static void opened(Runnable then) {
        Host.freshTime();
        queue(then);
        tell("tasks.launch", "");
    }
}
