package io.github.ribattrw.lnreaderblood.settings;

import android.content.Context;
import android.content.Intent;
import android.icu.text.Collator;
import android.icu.text.NumberFormat;
import android.net.Uri;
import android.webkit.CookieManager;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What Blood asks of this part: {@code bridge.call("settings.name", bytes)} arrives here. */
public final class Calls {
    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        Context app = Shell.context();
        switch (name) {
            case "unlock": Unlock.ask(text, (ok, why) -> tell("unlock", ok, why)); return new byte[0];
            case "report": Report.share(new JSONObject(text), (ok, why) -> tell("report", ok, why)); return new byte[0];
            case "clear_cookies": clearCookies(app); return new byte[0];
            case "clean":
                Native.start("clean", () -> {
                    String why = Native.ask("settings." + text, "");
                    tell(text, why.isEmpty(), why);
                });
                return new byte[0];
            case "open":
                app.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(text)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return new byte[0];
            case "sort": return bytes(order(new JSONArray(text)).toString());
            case "count": return bytes(counted(new JSONArray(text)).toString());
            case "build": return bytes(AppBuild.about(app, text));
            case "made": return bytes(AppBuild.of(app).made());
            default: throw new IllegalArgumentException("settings has no " + name);
        }
    }

    private static byte[] bytes(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    /** Tells the page how something it asked for ended; matched by {@code Pages.told}. */
    static void tell(String what, boolean ok, String why) {
        try {
            Shell.post(Shell.SETTINGS, bytes(new JSONObject().put("what", what).put("ok", ok).put("why", why).toString()));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
    }

    /** LNReader clears what plugins keep together with the cookies. */
    private static void clearCookies(Context app) {
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        app.getSharedPreferences("plugin_db", Context.MODE_PRIVATE).edit().clear().apply();
    }

    /** Where each name goes in the phone's own order, as {@code localeCompare} puts them. */
    private static JSONArray order(JSONArray names) throws JSONException {
        Collator collator = Collator.getInstance();
        List<Integer> places = new ArrayList<>();
        List<String> all = new ArrayList<>();
        for (int i = 0; i < names.length(); i++) { places.add(i); all.add(names.getString(i)); }
        places.sort((a, b) -> collator.compare(all.get(a), all.get(b)));
        return new JSONArray(places);
    }

    private static JSONArray counted(JSONArray numbers) throws JSONException {
        NumberFormat format = NumberFormat.getInstance();
        JSONArray out = new JSONArray();
        for (int i = 0; i < numbers.length(); i++) out.put(format.format(numbers.getLong(i)));
        return out;
    }
}
