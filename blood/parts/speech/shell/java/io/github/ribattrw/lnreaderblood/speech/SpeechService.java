package io.github.ribattrw.lnreaderblood.speech;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.IBinder;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Shell;
import org.json.JSONObject;

/** Keeps the app speaking in the background, with the notification, the lock screen's controls and the headset's buttons. */
public final class SpeechService extends Service {
    private static final int ID = 1001;
    private static final String CHANNEL = "tts-media-controls";
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

    private static SpeechService here;
    /** What the notification says, or null when there should be none. */
    private static JSONObject notice;
    private MediaSession session;

    static void show(JSONObject now) {
        boolean fresh = notice == null;
        notice = now;
        if (here != null) {
            here.getSystemService(NotificationManager.class).notify(ID, here.build());
        } else if (fresh) {
            try {
                Shell.context().startForegroundService(new Intent(Shell.context(), SpeechService.class));
            } catch (IllegalStateException e) { // Android 12 and later: not from the background.
                Log.i("LNReaderBlood", "speech goes on without its notification: " + e.getMessage());
                notice = null;
            }
        }
    }

    static void hide() {
        notice = null;
        // One that has not begun yet must first show something, and then goes by itself.
        if (here != null) here.stopSelf();
    }

    @Override public void onCreate() {
        here = this;
        NotificationChannel c = new NotificationChannel(CHANNEL, "TTS Media Controls", NotificationManager.IMPORTANCE_LOW);
        c.setDescription("Text-to-speech playback controls");
        c.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(c);
        session = new MediaSession(this, "LNReaderTTS");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { press("play"); }
            @Override public void onPause() { press("pause"); }
            @Override public void onStop() { press("stop"); }
            @Override public void onSkipToPrevious() { press("previous"); }
            @Override public void onSkipToNext() { press("next"); }
        }, Calls.MAIN);
        session.setActive(true);
        startForeground(ID, build());
        if (notice == null) stopSelf();
    }

    private static void press(String what) { Calls.tell("press", "what", what); }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String what = intent == null ? null : intent.getAction();
        if (what != null) press(what);
        if (notice == null) stopSelf();
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        here = null;
        session.setActive(false);
        session.release();
        getSystemService(NotificationManager.class).cancel(ID);
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private static int code(String state) {
        switch (state) {
            case "playing": return PlaybackState.STATE_PLAYING;
            case "paused": return PlaybackState.STATE_PAUSED;
            case "error": return PlaybackState.STATE_ERROR;
            case "loading": return PlaybackState.STATE_BUFFERING;
            default: return PlaybackState.STATE_NONE;
        }
    }

    private Notification build() {
        JSONObject now = notice == null ? new JSONObject() : notice;
        String novel = now.optString("novel");
        String title = now.optString("title", "Text to speech");
        boolean plays = now.optString("state").equals("playing");
        session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP
                        | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SKIP_TO_NEXT)
                .setState(code(now.optString("state")), PlaybackState.PLAYBACK_POSITION_UNKNOWN, plays ? 1 : 0).build());
        session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, now.optString("title"))
                .putString(MediaMetadata.METADATA_KEY_ARTIST, novel).putString(MediaMetadata.METADATA_KEY_ALBUM, now.optString("place")).build());
        Notification.Builder b = new Notification.Builder(this, CHANNEL).setContentTitle(title)
                .setContentText(now.optString("text", "LNReader")).setSubText(novel)
                .setSmallIcon(getResources().getIdentifier("notification_icon", "drawable", Shell.PACKAGE))
                .setDeleteIntent(intent("stop")).setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setOngoing(plays)
                .addAction(action(android.R.drawable.ic_media_previous, "Previous paragraph", "previous"))
                .addAction(plays ? action(android.R.drawable.ic_media_pause, "Pause", "pause") : action(android.R.drawable.ic_media_play, "Play", "play"))
                .addAction(action(android.R.drawable.ic_media_next, "Next paragraph", "next"))
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (open != null) b.setContentIntent(PendingIntent.getActivity(this, 0, open, FLAGS));
        return b.build();
    }

    private PendingIntent intent(String what) {
        return PendingIntent.getService(this, what.hashCode(), new Intent(this, SpeechService.class).setAction(what), FLAGS);
    }

    private Notification.Action action(int icon, String label, String what) {
        return new Notification.Action.Builder(Icon.createWithResource("android", icon), label, intent(what)).build();
    }
}
