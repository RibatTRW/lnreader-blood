package io.github.ribattrw.lnreaderblood.speech;

import android.media.AudioFormat;
import android.speech.tts.SynthesisCallback;
import android.speech.tts.SynthesisRequest;
import android.speech.tts.TextToSpeech;
import android.speech.tts.TextToSpeechService;
import android.speech.tts.Voice;
import android.util.Log;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * A speech engine for the emulator, which both apps can use: it writes what it was asked to speak to the log and
 * plays silence as long as the words would take. Its voice "test-broken" fails.
 */
public final class SilentEngine extends TextToSpeechService {
    private static final int HZ = 16000;
    private volatile boolean stopped;

    @Override public List<Voice> onGetVoices() {
        List<Voice> all = new ArrayList<>();
        for (String[] v : new String[][] {{"test-en", "en-US"}, {"test-broken", "en-GB"}, {"test-de", "de-DE"}, {"test-ar", "ar"}, {"test-hi", "hi-IN"}}) {
            all.add(new Voice(v[0], Locale.forLanguageTag(v[1]), Voice.QUALITY_NORMAL, Voice.LATENCY_NORMAL, false, Collections.emptySet()));
        }
        return all;
    }

    @Override public int onIsValidVoiceName(String name) {
        for (Voice v : onGetVoices()) if (v.getName().equals(name)) return TextToSpeech.SUCCESS;
        return TextToSpeech.ERROR;
    }

    @Override public int onLoadVoice(String name) { return onIsValidVoiceName(name); }
    @Override public String onGetDefaultVoiceNameFor(String lang, String country, String variant) { return "test-en"; }
    @Override protected int onIsLanguageAvailable(String lang, String country, String variant) { return TextToSpeech.LANG_COUNTRY_AVAILABLE; }
    @Override protected String[] onGetLanguage() { return new String[] {"eng", "USA", ""}; }
    @Override protected int onLoadLanguage(String lang, String country, String variant) { return TextToSpeech.LANG_COUNTRY_AVAILABLE; }
    @Override protected void onStop() { stopped = true; }

    @Override protected void onSynthesizeText(SynthesisRequest r, SynthesisCallback to) {
        stopped = false;
        String[] callers = getPackageManager().getPackagesForUid(r.getCallerUid());
        Log.i("SilentEngine", (callers == null ? "?" : callers[0]) + " voice=" + r.getVoiceName() + " rate=" + r.getSpeechRate()
                + " pitch=" + r.getPitch() + " text=" + r.getCharSequenceText());
        if ("test-broken".equals(r.getVoiceName())) {
            to.error(TextToSpeech.ERROR_SYNTHESIS);
            // Before any sound, Android tells the error only at the end.
            to.done();
            return;
        }
        to.start(HZ, AudioFormat.ENCODING_PCM_16BIT, 1);
        byte[] silence = new byte[Math.min(to.getMaxBufferSize(), 3200)];
        // 60 ms a letter at the usual speed.
        long left = HZ * 2L * 60 * r.getCharSequenceText().length() / 1000 * 100 / Math.max(r.getSpeechRate(), 1);
        for (; left > 0 && !stopped; left -= silence.length) {
            if (to.audioAvailable(silence, 0, silence.length) != TextToSpeech.SUCCESS) return;
        }
        to.done();
    }
}
