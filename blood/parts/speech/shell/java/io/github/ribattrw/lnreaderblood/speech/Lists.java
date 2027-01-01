package io.github.ribattrw.lnreaderblood.speech;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import io.github.ribattrw.lnreaderblood.Shell;
import java.text.Collator;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The engines on the phone and their voices, for the settings. */
final class Lists {
    private Lists() {}

    /** Each row is a name for Android, what the person reads, and a language or "". */
    private static void tell(String on, String engine, List<String[]> rows) {
        Collator order = Collator.getInstance();
        rows.sort((a, b) -> order.compare(a[1], b[1]));
        JSONArray all = new JSONArray();
        try {
            for (String[] r : rows) all.put(new JSONObject().put("name", r[0]).put("label", r[1]).put("language", r[2]));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
        // getLanguage() says "iw", "in" and "ji" before Android 15, where a voice's tag says "he", "id" and "yi".
        String phone = Shell.context().getResources().getConfiguration().getLocales().get(0).toLanguageTag().split("-")[0];
        Calls.tell(on, "engine", engine, "phone", phone, "all", all);
    }

    static void engines() {
        PackageManager phone = Shell.context().getPackageManager();
        List<String[]> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (ResolveInfo r : phone.queryIntentServices(new Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE), PackageManager.GET_META_DATA)) {
            if (seen.add(r.serviceInfo.packageName)) out.add(new String[] {r.serviceInfo.packageName, r.serviceInfo.loadLabel(phone).toString(), ""});
        }
        tell("engines", "", out);
    }

    /** Asks an engine of its own, so that what is being spoken goes on. */
    static void voices(String engine) {
        TextToSpeech[] made = new TextToSpeech[1];
        TextToSpeech.OnInitListener heard = status -> Calls.MAIN.post(() -> {
            List<String[]> out = new ArrayList<>();
            Set<Voice> all = status == TextToSpeech.SUCCESS ? made[0].getVoices() : null;
            if (all != null) {
                for (Voice v : all) out.add(new String[] {v.getName(), v.getName(), v.getLocale() == null ? "" : v.getLocale().toLanguageTag()});
            }
            made[0].shutdown();
            tell("voices", engine, out);
        });
        made[0] = engine.isEmpty() ? new TextToSpeech(Shell.context(), heard) : new TextToSpeech(Shell.context(), heard, engine);
    }
}
