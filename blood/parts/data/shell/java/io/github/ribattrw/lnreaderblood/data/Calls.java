package io.github.ribattrw.lnreaderblood.data;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/** What parts/data asks Android for: its folders, and files in a folder the person picked. */
public final class Calls {
    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws IOException, JSONException {
        JSONObject in = arg.length == 0 ? new JSONObject() : new JSONObject(new String(arg, StandardCharsets.UTF_8));
        JSONObject out;
        switch (name) {
            case "folders": out = folders(); break;
            case "put_file": out = putFile(new File(in.getString("source")), Uri.parse(in.getString("folder")),
                    in.getString("name"), in.getString("type"), in.getBoolean("replace")); break;
            default: throw new IllegalArgumentException("parts/data has no " + name);
        }
        return out.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static JSONObject folders() throws JSONException {
        Context app = Shell.context();
        File shared = app.getExternalFilesDir(null);
        return new JSONObject().put("documents", app.getFilesDir().getAbsolutePath())
                .put("external", shared == null ? "" : shared.getAbsolutePath());
    }

    /**
     * Copies {@code source} to {@code name} in a picked folder. The copy is finished under another name
     * first, and an existing file is moved aside, not deleted, until the copy has its name: whenever this
     * stops, the old or the new file is there in full.
     */
    private static JSONObject putFile(File source, Uri tree, String name, String type, boolean replace)
            throws IOException, JSONException {
        ContentResolver files = Shell.context().getContentResolver();
        if (!DocumentsContract.isTreeUri(tree)) throw new IOException("not a picked folder: " + tree);
        Uri folder = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        Uri old = find(files, tree, name);
        if (old != null && !replace) throw new IOException("File already exists: " + name);

        String token = UUID.randomUUID().toString();
        Uri copy = DocumentsContract.createDocument(files, folder, type, name + ".lnreader-" + token + ".tmp");
        if (copy == null) throw new IOException("could not create a file in the picked folder");
        Uri aside = null;
        Uri done = null;
        try {
            long size = write(files, source, copy);
            if (old != null) aside = rename(files, old, name + ".lnreader-" + token + ".bak");
            done = rename(files, copy, name);
            if (aside != null) delete(files, aside);
            return new JSONObject().put("uri", done.toString()).put("size", size);
        } finally {
            if (done == null) {
                delete(files, copy);
                if (aside != null) {
                    try {
                        rename(files, aside, name);
                    } catch (IOException | RuntimeException e) {
                        // The first failure is the one to report. The old file keeps its .bak name.
                    }
                }
            }
        }
    }

    private static long write(ContentResolver files, File source, Uri to) throws IOException {
        // Android 9 refuses "rwt"; later versions keep the old end of a longer file with "w".
        String mode = Build.VERSION.SDK_INT <= Build.VERSION_CODES.P ? "w" : "rwt";
        try (InputStream in = new FileInputStream(source); OutputStream out = files.openOutputStream(to, mode)) {
            if (out == null) throw new IOException("could not write to the picked folder");
            byte[] part = new byte[64 << 10];
            long size = 0;
            for (int n; (n = in.read(part)) != -1; size += n) out.write(part, 0, n);
            return size;
        }
    }

    private static Uri find(ContentResolver files, Uri tree, String name) {
        Uri all = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String[] columns = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME};
        try (Cursor c = files.query(all, columns, null, null, null)) {
            while (c != null && c.moveToNext()) {
                if (name.equals(c.getString(1))) return DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0));
            }
        }
        return null;
    }

    private static Uri rename(ContentResolver files, Uri file, String name) throws IOException {
        Uri now = DocumentsContract.renameDocument(files, file, name);
        if (now == null) throw new IOException("could not rename a file to " + name);
        return now;
    }

    private static void delete(ContentResolver files, Uri file) {
        try {
            DocumentsContract.deleteDocument(files, file);
        } catch (IOException | RuntimeException e) {
            // A file left over with a .tmp or .bak name loses nothing.
        }
    }
}
