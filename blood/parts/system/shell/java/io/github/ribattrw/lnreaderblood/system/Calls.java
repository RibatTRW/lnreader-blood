package io.github.ribattrw.lnreaderblood.system;

import android.content.Intent;
import android.icu.text.NumberFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import io.github.ribattrw.lnreaderblood.settings.Report;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What Blood asks of this part: {@code bridge.call("system.name", bytes)} arrives here. */
public final class Calls {
    private static final Handler main = new Handler(Looper.getMainLooper());
    /** The newest link or shared text, until Blood has taken it. */
    private static JSONObject arrived;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "secure": main.post(() -> Stage.secure(text.equals("1"))); break;
            case "shut": main.post(() -> Stage.shut(text.equals("1"))); break;
            case "unlock": main.post(() -> Stage.unlock(text)); break;
            case "sync": if (text.equals("soon")) Widgets.soon(); else Widgets.now(); break;
            case "number": return bytes(number(Double.parseDouble(text)));
            case "arrived": return bytes(take());
            case "crash": return bytes(Crash.pending());
            case "crash_seen": Crash.seen(); break;
            case "error": {
                JSONObject error = new JSONObject(text);
                Crash.record(error.getString("source"), error.getString("words"));
                break;
            }
            case "report": Report.share(new JSONObject(text), (ok, why) -> Stage.tell("report", ok, why, 0, false)); break;
            case "look_for_release":
                Native.start("release", () -> {
                    String said = Native.ask("system.release", new JSONArray(Arrays.asList(Build.SUPPORTED_ABIS)).toString());
                    if (!said.isEmpty()) Stage.tell("release", true, said, 0, false);
                });
                break;
            default: throw new IllegalArgumentException("system has no " + name);
        }
        return new byte[0];
    }

    /** The queue of tasks moved; a widget may show how far a library update is. */
    public static void tasksMoved() { Widgets.queue(Widgets::tick); }

    /**
     * The app was opened with {@code intent}. Blood may not be there to hear of it yet, or may be locked, so the
     * news waits here until Blood asks for it.
     */
    public static void arrive(Intent intent) {
        // The list of recent apps starts the app with its last intent once more.
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        boolean share = Intent.ACTION_SEND.equals(intent.getAction());
        String text = share ? intent.getStringExtra(Intent.EXTRA_TEXT) : intent.getDataString();
        if (text == null || text.isEmpty()) return;
        try {
            keep(new JSONObject().put("op", share ? "share" : "link").put("text", text));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
        // Android may say only after this that the app is in front again, and that may lock it.
        main.post(() -> Stage.tell("arrived", true, "", 0, false));
    }

    private static synchronized void keep(JSONObject news) { arrived = news; }

    private static synchronized String take() {
        String out = arrived == null ? "" : arrived.toString();
        arrived = null;
        return out;
    }

    static void post(JSONObject news) { Shell.post(Shell.SYSTEM, bytes(news.toString())); }

    /** Chapter numbers as LNReader's widgets write them: 412, or 412.5. */
    private static String number(double n) {
        NumberFormat format = NumberFormat.getInstance();
        format.setMaximumFractionDigits(1);
        format.setRoundingMode(android.icu.math.BigDecimal.ROUND_HALF_UP);
        return format.format(n);
    }

    private static byte[] bytes(String s) { return s.getBytes(StandardCharsets.UTF_8); }
}
