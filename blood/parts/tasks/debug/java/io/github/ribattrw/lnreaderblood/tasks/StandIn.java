package io.github.ribattrw.lnreaderblood.tasks;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;

/** Android makes providers before anything else of the app runs, so a killed app finds its stand-ins again. */
public final class StandIn extends ContentProvider {
    private static final String[] PARTS = {"downloads.work", "epub.work", "backup.work", "cloud_backup.work"};

    static void set(Context context, boolean on) {
        context.getSharedPreferences("tasks_probe", Context.MODE_PRIVATE).edit().putBoolean("on", on).commit();
        for (String op : PARTS) if (on) Keeper.instead.put(op, "tasks.practice"); else Keeper.instead.remove(op);
    }

    @Override public boolean onCreate() {
        set(getContext(), getContext().getSharedPreferences("tasks_probe", Context.MODE_PRIVATE).getBoolean("on", false));
        return true;
    }

    @Override public Cursor query(Uri uri, String[] columns, String where, String[] with, String order) { return null; }
    @Override public String getType(Uri uri) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String where, String[] with) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String where, String[] with) { return 0; }
}
