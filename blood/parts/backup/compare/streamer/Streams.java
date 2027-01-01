package example.streamer;

import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract.Root;
import android.provider.DocumentsProvider;
import android.util.Log;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;

/** Offers this app's assets in Android's file picker as a cloud service does: through a pipe, from start to end only.
 * {@code part.zip} is full.zip as a part of a larger file, which Android does not open as a whole one. */
public final class Streams extends DocumentsProvider {
    private static final String TOP = "top";
    private static final String PART = "part.zip";

    @Override public boolean onCreate() { return true; }

    @Override public Cursor queryRoots(String[] projection) {
        MatrixCursor c = new MatrixCursor(new String[] {Root.COLUMN_ROOT_ID, Root.COLUMN_TITLE, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_FLAGS, Root.COLUMN_ICON});
        c.addRow(new Object[] {TOP, "Streamer", TOP, 0, android.R.drawable.ic_menu_save});
        return c;
    }

    @Override public Cursor queryDocument(String id, String[] projection) { return rows(id); }

    @Override public Cursor queryChildDocuments(String id, String[] projection, String sort) throws FileNotFoundException {
        try {
            String[] all = getContext().getAssets().list("backups");
            String[] more = Arrays.copyOf(all, all.length + 1);
            more[all.length] = PART;
            return rows(more);
        } catch (IOException e) {
            throw new FileNotFoundException(e.toString());
        }
    }

    private static Cursor rows(String... ids) {
        MatrixCursor c = new MatrixCursor(new String[] {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_FLAGS, Document.COLUMN_LAST_MODIFIED});
        for (String id : ids) c.addRow(new Object[] {id, id, id.equals(TOP) ? Document.MIME_TYPE_DIR : "application/zip", null, 0, 0L});
        return c;
    }

    @Override public AssetFileDescriptor openTypedDocument(String id, String type, Bundle options, CancellationSignal signal) throws FileNotFoundException {
        if (!id.equals(PART)) return super.openTypedDocument(id, type, options, signal);
        File whole = new File(getContext().getCacheDir(), "larger");
        try (InputStream from = getContext().getAssets().open("backups/full.zip"); OutputStream to = new FileOutputStream(whole)) {
            to.write(new byte[4096]);
            byte[] some = new byte[65536];
            for (int n; (n = from.read(some)) > 0; ) to.write(some, 0, n);
        } catch (IOException e) {
            throw new FileNotFoundException(e.toString());
        }
        Log.i("Streamer", "streamed " + id);
        return new AssetFileDescriptor(ParcelFileDescriptor.open(whole, ParcelFileDescriptor.MODE_READ_ONLY), 4096, whole.length() - 4096);
    }

    @Override public ParcelFileDescriptor openDocument(String id, String mode, CancellationSignal signal) throws FileNotFoundException {
        try {
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
            new Thread(() -> {
                try (InputStream from = getContext().getAssets().open("backups/" + id);
                        OutputStream to = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                    byte[] some = new byte[65536];
                    for (int n; (n = from.read(some)) > 0; ) to.write(some, 0, n);
                } catch (IOException e) {
                    Log.w("Streamer", e.toString());
                }
            }).start();
            Log.i("Streamer", "streamed " + id);
            return pipe[0];
        } catch (IOException e) {
            throw new FileNotFoundException(e.toString());
        }
    }
}
