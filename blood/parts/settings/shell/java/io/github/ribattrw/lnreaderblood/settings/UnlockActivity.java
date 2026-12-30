package io.github.ribattrw.lnreaderblood.settings;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.os.Bundle;

/** Shows Android's own lock page on Android 9 and 10. */
public final class UnlockActivity extends Activity {
    static final String PROMPT = "prompt";

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) return; // The lock page is still open and answers this new copy.
        Intent lock = getSystemService(KeyguardManager.class)
                .createConfirmDeviceCredentialIntent(getIntent().getStringExtra(PROMPT), null);
        if (lock == null) { Unlock.told(false, "none"); finish(); } else startActivityForResult(lock, 1);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        Unlock.told(result == RESULT_OK, result == RESULT_OK ? "" : "cancelled");
        finish();
    }
}
