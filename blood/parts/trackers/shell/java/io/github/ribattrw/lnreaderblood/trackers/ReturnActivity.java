package io.github.ribattrw.lnreaderblood.trackers;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import io.github.ribattrw.lnreaderblood.MainActivity;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;

/**
 * Where a tracker's sign-in page sends the browser back to. Any app can open it, so the address is only handed on; the
 * pages drop it unless the person is signing in right now.
 */
public final class ReturnActivity extends Activity {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Uri address = getIntent().getData();
        if (saved == null && address != null) Shell.post(Shell.TRACKERS, address.toString().getBytes(StandardCharsets.UTF_8));
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }
}
