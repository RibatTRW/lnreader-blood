package io.github.ribattrw.lnreaderblood.look;

import android.app.Activity;
import android.content.Context;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import org.bloodlang.ui.BloodView;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The steps before the first screen: data, plugins, tasks, then library and refresh beside it.
 * {@code kit} keeps their order and time limits. The part that owns a step starts it here on a thread
 * of its own and answers with {@link #done}; until it does, the step has nothing to do.
 */
final class Startup {
    private Startup() {}

    static void run(String step) {
        String stub = stub(step);
        if (stub == null) {
            switch (step) {
                case "data": Native.start(step, Startup::data); break;
                case "plugins": case "refresh": Native.start(step, () -> plugins(step)); break;
                case "tasks": io.github.ribattrw.lnreaderblood.tasks.Calls.opened(() -> done(step, null, -1)); break;
                default: done(step, null, -1);
            }
            return;
        }
        if (stub.equals("stall")) return;
        if (stub.equals("fail")) { done(step, "The step \"" + step + "\" was made to fail.", -1); return; }
        done(step, null, Integer.parseInt(stub));
    }

    private static void data() {
        String wrong = Native.ask("app.open_library", "");
        done("data", wrong.isEmpty() ? null : wrong, -1);
    }

    /** A plugin or a repository that fails is logged there and never keeps the app from starting. */
    private static void plugins(String step) {
        done(step, null, Integer.parseInt(Native.ask("plugins." + (step.equals("plugins") ? "startup" : step), "")));
    }

    /** {@code wrong} is null for a step that worked, {@code updates} -1 when it knows of no plugins. */
    static void done(String step, String wrong, int updates) {
        try {
            JSONObject news = new JSONObject().put("step", step).put("ok", wrong == null)
                    .put("why", wrong == null ? "" : wrong).put("updates", updates);
            Shell.post(Shell.STARTED, news.toString().getBytes(StandardCharsets.UTF_8));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
    }

    /**
     * What a test asked of a step when it opened the app, such as {@code --es start_plugins stall}:
     * "stall", "fail", or a number of plugins with an update. A release build never listens.
     */
    private static String stub(String step) {
        BloodView view = Shell.screen();
        Context app = Shell.context();
        if (app.getPackageName().equals(Shell.PACKAGE) || view == null) return null;
        return ((Activity) view.getContext()).getIntent().getStringExtra("start_" + step);
    }
}
