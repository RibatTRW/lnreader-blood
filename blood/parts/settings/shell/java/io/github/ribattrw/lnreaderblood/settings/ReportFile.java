package io.github.ribattrw.lnreaderblood.settings;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Hands the crash report, and no other file, to the app the person shares it with. */
public final class ReportFile extends ContentProvider {
    static File of(Context c) { return new File(c.getCacheDir(), "crash-logs/lnreader_crash_logs.txt"); }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(of(getContext()), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] columns, String where, String[] args, String order) {
        File file = of(getContext());
        String[] wanted = columns == null ? new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : columns;
        MatrixCursor out = new MatrixCursor(wanted, 1);
        MatrixCursor.RowBuilder row = out.newRow();
        for (String column : wanted) {
            if (column.equals(OpenableColumns.DISPLAY_NAME)) row.add(column, file.getName());
            if (column.equals(OpenableColumns.SIZE)) row.add(column, file.length());
        }
        return out;
    }

    @Override public String getType(Uri uri) { return "text/plain"; }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }

    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }

    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
}
