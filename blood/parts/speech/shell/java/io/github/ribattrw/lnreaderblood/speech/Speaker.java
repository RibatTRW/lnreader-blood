package io.github.ribattrw.lnreaderblood.speech;

import android.app.Activity;
import android.app.Application;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Bundle;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Shell;
import java.util.Locale;
import java.util.Set;
import org.json.JSONObject;

/** Android's engine with the audio focus it needs. It belongs to the main thread. */
final class Speaker {
    private static final long TICK_MS = 1000;
    /** Longer than a chapter takes to load or a paragraph to begin. */
    private static final long AWAKE_MS = 10 * 60 * 1000;

    private static TextToSpeech engine;
    /** The engine's package, or "" for the phone's own. */
    private static String name = "";
    private static boolean ready;
    /** The paragraph that waits for the engine. */
    private static JSONObject next;
    private static AudioFocusRequest focus;
    private static PowerManager.WakeLock awake;
    private static boolean watched;

    private Speaker() {}

    static void bind(String wanted) {
        if (engine != null && name.equals(wanted)) return;
        shut();
        name = wanted;
        TextToSpeech[] made = new TextToSpeech[1];
        // Android can answer before the constructor returns.
        TextToSpeech.OnInitListener heard = status -> Calls.MAIN.post(() -> {
            if (engine != made[0]) return;
            JSONObject waits = next;
            next = null;
            if (status != TextToSpeech.SUCCESS) {
                shut();
                if (waits != null) Calls.tell("failed", "id", waits.optLong("id"), "what", "engine");
                return;
            }
            ready = true;
            engine.setOnUtteranceProgressListener(LISTENER);
            if (waits != null) say(waits);
        });
        made[0] = wanted.isEmpty() ? new TextToSpeech(Shell.context(), heard) : new TextToSpeech(Shell.context(), heard, wanted);
        engine = made[0];
    }

    private static void shut() {
        if (engine != null) {
            engine.stop();
            engine.shutdown();
        }
        engine = null;
        ready = false;
    }

    static void speak(JSONObject paragraph) {
        watch();
        stayAwake(true);
        if (ready && name.equals(paragraph.optString("engine"))) {
            say(paragraph);
            return;
        }
        next = paragraph;
        bind(paragraph.optString("engine"));
    }

    private static void say(JSONObject p) {
        long id = p.optLong("id");
        if (!takeFocus()) {
            Calls.tell("failed", "id", id, "what", "focus");
            return;
        }
        engine.setSpeechRate((float) p.optDouble("rate", 1));
        engine.setPitch((float) p.optDouble("pitch", 1));
        choose(p.optString("voice"));
        if (engine.speak(p.optString("text"), TextToSpeech.QUEUE_FLUSH, new Bundle(), Long.toString(id)) == TextToSpeech.ERROR) {
            Calls.tell("failed", "id", id, "what", "text");
        } else {
            Calls.tell("taken", "id", id);
        }
    }

    private static void choose(String voice) {
        if (voice.trim().isEmpty()) {
            engine.setLanguage(Locale.getDefault());
            return;
        }
        Set<Voice> all = engine.getVoices();
        if (all == null) return;
        for (Voice v : all) {
            if (v.getName().equals(voice)) {
                engine.setVoice(v);
                return;
            }
        }
    }

    private static final UtteranceProgressListener LISTENER = new UtteranceProgressListener() {
        @Override public void onStart(String id) {}
        @Override public void onDone(String id) { Calls.tell("said", "id", Long.parseLong(id)); }
        @Override public void onError(String id) { Calls.tell("failed", "id", Long.parseLong(id)); }
        @Override public void onError(String id, int code) { Calls.tell("failed", "id", Long.parseLong(id), "code", code); }
    };

    static void hush(boolean soon) {
        next = null;
        if (ready) engine.stop();
        if (!soon) stayAwake(false);
    }

    /** Nothing is spoken any more, and the notification goes. */
    static void end() {
        hush(false);
        unfocus();
        tick(false);
        SpeechService.hide();
    }

    // Other apps' sound.

    private static final AudioAttributes VOICE = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();

    private static final AudioManager.OnAudioFocusChangeListener CHANGED = change -> {
        switch (change) {
            case AudioManager.AUDIOFOCUS_LOSS:
                unfocus();
                Calls.tell("focus", "what", "lost");
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT: Calls.tell("focus", "what", "away"); break;
            case AudioManager.AUDIOFOCUS_GAIN:
                takeKeys();
                Calls.tell("focus", "what", "back");
                break;
            default: // A short sound of another app may play over the voice.
        }
    };

    private static AudioManager audio() { return Shell.context().getSystemService(AudioManager.class); }

    private static boolean takeFocus() {
        if (focus != null) return true;
        AudioFocusRequest asked = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(VOICE)
                .setOnAudioFocusChangeListener(CHANGED, Calls.MAIN).build();
        if (audio().requestAudioFocus(asked) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false;
        focus = asked;
        takeKeys();
        return true;
    }

    /**
     * Plays a moment of silence. Android gives a headset's keys to the app that last made a sound itself, and the voice
     * is the sound of the engine's app.
     */
    private static void takeKeys() {
        int hz = 8000;
        byte[] silence = new byte[hz / 5 * 2];
        try {
            AudioTrack track = new AudioTrack.Builder().setAudioAttributes(VOICE)
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(hz).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(silence.length).build();
            track.write(silence, 0, silence.length);
            track.play();
            Calls.MAIN.postDelayed(track::release, TICK_MS);
        } catch (RuntimeException e) {
            Log.w("LNReaderBlood", "no keys of a headset for speech", e);
        }
    }

    static void unfocus() {
        if (focus == null) return;
        audio().abandonAudioFocusRequest(focus);
        focus = null;
    }

    // The sleep timer and the time between two chapters.

    private static final Runnable TICK = new Runnable() {
        @Override public void run() {
            Calls.MAIN.postDelayed(this, TICK_MS);
            Calls.tell("tick");
        }
    };

    static void tick(boolean on) {
        Calls.MAIN.removeCallbacks(TICK);
        if (on) Calls.MAIN.postDelayed(TICK, TICK_MS);
    }

    /** Sound keeps the phone awake by itself, but the load of the next chapter does not. */
    private static void stayAwake(boolean on) {
        if (awake == null) {
            awake = Shell.context().getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lnreader:speech");
            awake.setReferenceCounted(false);
        }
        if (on) awake.acquire(AWAKE_MS); else if (awake.isHeld()) awake.release();
    }

    /** What decides which paragraph follows lives with the screen, so speech ends when Android removes that. */
    private static void watch() {
        if (watched) return;
        watched = true;
        ((Application) Shell.context()).registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityDestroyed(Activity a) { if (a == Shell.activity()) end(); }
            @Override public void onActivityCreated(Activity a, Bundle b) {}
            @Override public void onActivityStarted(Activity a) {}
            @Override public void onActivityResumed(Activity a) {}
            @Override public void onActivityPaused(Activity a) {}
            @Override public void onActivityStopped(Activity a) {}
            @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
        });
    }
}
