package io.github.ribattrw.lnreaderblood.speech;

import android.os.Handler;
import android.os.Looper;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** What Blood asks of Android's speech. Everything runs on the main thread, in the order it was asked. */
public final class Calls {
    static final Handler MAIN = new Handler(Looper.getMainLooper());

    private Calls() {}

    public static byte[] call(String name, byte[] arg) {
        String text = new String(arg, StandardCharsets.UTF_8);
        MAIN.post(() -> {
            try {
                onMain(name, text);
            } catch (JSONException e) {
                throw new IllegalArgumentException("speech." + name, e);
            }
        });
        return new byte[0];
    }

    private static void onMain(String name, String text) throws JSONException {
        switch (name) {
            case "bind": Speaker.bind((String) new JSONTokener(text).nextValue()); break;
            case "speak": Speaker.speak(new JSONObject(text)); break;
            case "hush": Speaker.hush(text.equals("true")); break;
            case "unfocus": Speaker.unfocus(); break;
            case "end": Speaker.end(); break;
            case "tick": Speaker.tick(text.equals("true")); break;
            case "notice": SpeechService.show(new JSONObject(text)); break;
            case "engines": Lists.engines(); break;
            case "voices": Lists.voices((String) new JSONTokener(text).nextValue()); break;
            default: throw new IllegalArgumentException("the speech part has no " + name);
        }
    }

    /** Sends {@code {"on": on, ...}} to Blood. */
    static void tell(String on, Object... pairs) {
        JSONObject o = new JSONObject();
        try {
            o.put("on", on);
            for (int i = 0; i < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
        Shell.post(Shell.SPEECH, o.toString().getBytes(StandardCharsets.UTF_8));
    }
}
