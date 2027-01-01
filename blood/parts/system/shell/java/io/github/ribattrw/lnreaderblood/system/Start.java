package io.github.ribattrw.lnreaderblood.system;

import android.app.Application;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;

/** Holds no content: Android makes providers before anything else of the app, so a crash in the rest is seen. */
public final class Start extends ContentProvider {
    @Override public boolean onCreate() {
        Application app = (Application) getContext().getApplicationContext();
        Crash.watch(app);
        Stage.start(app);
        return true;
    }

    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    @Override public String getType(Uri u) { return null; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
