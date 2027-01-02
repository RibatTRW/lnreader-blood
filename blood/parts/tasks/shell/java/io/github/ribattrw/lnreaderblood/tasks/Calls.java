package io.github.ribattrw.lnreaderblood.tasks;

import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Answers {@code tasks.*} from Android. */
public final class Calls {
    private Calls() {}

    /** The app opens. {@code then} runs once the tasks that a kill cut off are back in the queue. */
    public static void opened(Runnable then) { Keeper.opened(then); }

    /** Runs {@code then} on the main thread once the person was asked whether notifications may be shown. */
    public static void first(Runnable then) { AskActivity.first(then); }

    /** Runs {@code step} between two steps of the queue, for a job of Android's that adds a task. */
    public static void queue(Runnable step) { Keeper.queue(step); }

    /** Queues a library update for a widget, from any thread. One under way keeps this one out. */
    public static void updateLibrary() { Keeper.tell("tasks.enqueue", UpdateJob.LIBRARY); }

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "show": Notices.show(new JSONObject(text)); break;
            case "dismiss": Notices.dismiss(text); break;
            case "withdraw": Notices.withdraw(text); break;
            case "warn": Notices.warn(new JSONObject(text)); break;
            case "kick": Keeper.kick(); break;
            case "online": return (Keeper.online() ? "yes" : "no").getBytes(StandardCharsets.UTF_8);
            case "enqueue": AskActivity.first(() -> Keeper.tell("tasks.enqueue", text)); break;
            case "act": Keeper.act(new JSONObject(text)); break;
            case "watch": Keeper.watch(); break;
            case "schedule": UpdateJob.schedule(Integer.parseInt(text)); break;
            case "schedule_again": UpdateJob.restore(Integer.parseInt(text)); break;
            default: throw new IllegalArgumentException("the tasks part has no " + name);
        }
        return new byte[0];
    }
}
