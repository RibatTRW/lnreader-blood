package io.github.ribattrw.lnreaderblood.network;

import android.app.Application;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;

/** Holds no content: Android makes providers before any screen, the only moment every screen is seen from. */
public final class Start extends ContentProvider {
    @Override public boolean onCreate() {
        Application app = (Application) getContext().getApplicationContext();
        Http.start(app);
        app.registerActivityLifecycleCallbacks(new Front());
        return true;
    }

    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    @Override public String getType(Uri u) { return null; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
