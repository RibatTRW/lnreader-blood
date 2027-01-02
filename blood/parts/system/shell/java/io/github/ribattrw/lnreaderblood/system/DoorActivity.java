package io.github.ribattrw.lnreaderblood.system;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import io.github.ribattrw.lnreaderblood.MainActivity;

/** Takes links and shared texts from other apps into the app's own task, where its screen may be open already. */
public final class DoorActivity extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Intent came = getIntent();
        if (saved == null) {
            // Only what the app reads is passed on.
            Intent open = new Intent(came.getAction(), came.getData(), this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            CharSequence text = came.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text != null) open.putExtra(Intent.EXTRA_TEXT, text.toString());
            startActivity(open);
        }
        finish();
    }
}
