package io.github.ribattrw.lnreaderblood.cloud_backup;

import android.accounts.AccountManager;
import android.accounts.AuthenticatorException;
import android.accounts.OperationCanceledException;
import android.content.Context;
import android.content.SharedPreferences;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.IOException;

/** The Google account for Drive. Android itself holds the sign-in; only the account's name is kept here. */
final class Account {
    static final String TYPE = "com.google";
    /** Only the files that this app makes. */
    static final String SCOPE = "oauth2:https://www.googleapis.com/auth/drive.file";
    private static final String EMAIL = "email";

    private Account() {}

    private static SharedPreferences kept() { return Shell.context().getSharedPreferences("cloud_backup_account", Context.MODE_PRIVATE); }

    static AccountManager accounts() { return AccountManager.get(Shell.context()); }

    static String email() { return kept().getString(EMAIL, ""); }

    static void keep(String email) { kept().edit().putString(EMAIL, email).commit(); }

    static void forget() { kept().edit().clear().commit(); }

    static android.accounts.Account named(String email) { return new android.accounts.Account(email, TYPE); }

    /**
     * A key for Drive, or nothing when the person has to allow it first. {@code stale} is one that Drive refused, which
     * Android would otherwise hand out again.
     */
    static String token(String stale) throws AuthenticatorException, IOException {
        if (!stale.isEmpty()) accounts().invalidateAuthToken(TYPE, stale);
        String email = email();
        if (email.isEmpty()) return "";
        try {
            String token = accounts().blockingGetAuthToken(named(email), SCOPE, false);
            return token == null ? "" : token;
        } catch (OperationCanceledException e) {
            return "";
        }
    }
}
