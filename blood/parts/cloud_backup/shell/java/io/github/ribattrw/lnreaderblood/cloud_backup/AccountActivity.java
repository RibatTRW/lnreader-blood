package io.github.ribattrw.lnreaderblood.cloud_backup;

import android.accounts.AccountManager;
import android.accounts.OperationCanceledException;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** Android's own choice of a Google account, and then Google's question whether this app may keep files in its Drive. */
public final class AccountActivity extends Activity {
    private static final int CHOICE = 1;

    static void open() {
        Context app = Shell.context();
        app.startActivity(new Intent(app, AccountActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Android made this screen again; the choice it opened still answers to it.
        if (saved != null) return;
        try {
            startActivityForResult(AccountManager.newChooseAccountIntent(null, null, new String[] {Account.TYPE}, null, null, null, null), CHOICE);
        } catch (ActivityNotFoundException e) {
            over("", "This phone has no Google accounts", false);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        String email = result == RESULT_OK && data != null ? data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME) : null;
        if (email == null) {
            over("", null, false);
            return;
        }
        Account.accounts().getAuthToken(Account.named(email), Account.SCOPE, null, this, future -> {
            try {
                future.getResult();
                Account.keep(email);
                over(email, null, false);
            } catch (OperationCanceledException e) {
                over("", null, true);
            } catch (Exception e) {
                over("", e.getMessage() == null ? e.toString() : e.getMessage(), false);
            }
        }, null);
    }

    /** Tells the dialog who signed in, what went wrong or that the person refused. Nothing of these: they turned back. */
    private void over(String email, String why, boolean refused) {
        try {
            JSONObject job = new JSONObject().put("act", "SignIn").put("words", email).put("refused", refused);
            if (why != null) job.put("why", why);
            Calls.done(job.toString().getBytes(StandardCharsets.UTF_8));
        } catch (JSONException e) {
            throw new AssertionError(e);
        }
        finish();
    }
}
