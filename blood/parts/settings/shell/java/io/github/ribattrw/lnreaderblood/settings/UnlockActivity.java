package io.github.ribattrw.lnreaderblood.settings;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.os.Bundle;

/** Shows Android's own lock page on Android 9 and 10. */
public final class UnlockActivity extends Activity {
    static final String PROMPT = "prompt";
    private boolean answered;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) return; // The lock page is still open and answers this new copy.
        Intent lock = getSystemService(KeyguardManager.class)
                .createConfirmDeviceCredentialIntent(getIntent().getStringExtra(PROMPT), null);
        if (lock == null) answer(false, "none"); else startActivityForResult(lock, 1);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        answer(result == RESULT_OK, result == RESULT_OK ? "" : "cancelled");
    }

    private void answer(boolean ok, String why) {
        answered = true;
        Unlock.told(ok, why);
        finish();
    }

    /** A link that opens the app's screen closes this one without an answer. */
    @Override protected void onDestroy() {
        super.onDestroy();
        if (isFinishing() && !answered) Unlock.told(false, "cancelled");
    }
}
