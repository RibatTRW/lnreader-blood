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
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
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
        // Every start of the app asks for its folders, so a replacement that a killed app left is ended here.
        endInterrupted(app);
        File shared = app.getExternalFilesDir(null);
        return new JSONObject().put("documents", app.getFilesDir().getAbsolutePath())
                .put("external", shared == null ? "" : shared.getAbsolutePath());
    }

    /**
     * Copies {@code source} to {@code name} in a picked folder. The copy is finished under another name
     * first, and an existing file is moved aside, not deleted, until the copy has its name: whenever this
     * stops, the old or the new file is there in full. A note in the app's own folder says what is going on,
     * so that the old file gets its name back even when the app is killed while it is aside.
     */
    private static JSONObject putFile(File source, Uri tree, String name, String type, boolean replace)
            throws IOException, JSONException {
        Context app = Shell.context();
        ContentResolver files = app.getContentResolver();
        if (!DocumentsContract.isTreeUri(tree)) throw new IOException("not a picked folder: " + tree);
        endInterrupted(app);
        Uri folder = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        Map<String, Child> before = children(files, tree);
        Child old = before.get(name);
        if (old != null && old.isFolder) throw new IOException("a folder is named " + name);
        if (old != null && !replace) throw new IOException("File already exists: " + name);

        String token = UUID.randomUUID().toString();
        File note = new File(notes(app), token);
        RUNNING.add(token);
        try {
            try (FileOutputStream out = new FileOutputStream(note)) {
                out.write(new JSONObject().put("tree", tree.toString()).put("name", name).toString()
                        .getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            Uri copy = DocumentsContract.createDocument(files, folder, type, staged(token) + ".tmp");
            if (copy == null) throw new IOException("could not create a file in the picked folder");
            long size = write(files, source, copy);
            if (old != null) rename(files, old.uri, staged(token) + ".bak");
            Uri done = rename(files, copy, name);
            return new JSONObject().put("uri", done.toString()).put("size", size);
        } finally {
            try {
                end(files, note);
            } catch (IOException | JSONException | RuntimeException e) {
                // What the caller gets is how the copy itself went. The note stays for the next try.
            }
            RUNNING.remove(token);
        }
    }

    /** The replacements that run now. Their notes are not leftovers. */
    private static final Set<String> RUNNING = ConcurrentHashMap.newKeySet();

    /** Without the file's own name: Android shortens a name that gets too long, and then it is not found again. */
    private static String staged(String token) {
        return "lnreader-" + token;
    }

    /** Not in the backup: on another phone these picked folders mean nothing. */
    private static File notes(Context app) {
        File dir = new File(app.getNoBackupFilesDir(), "data-put");
        dir.mkdirs();
        return dir;
    }

    private static void endInterrupted(Context app) {
        File[] left = notes(app).listFiles();
        if (left == null) return;
        for (File note : left) {
            if (RUNNING.contains(note.getName())) continue;
            try {
                end(app.getContentResolver(), note);
            } catch (IOException | JSONException | RuntimeException e) {
                // The folder may be on a card that is out now. The note stays for the next try.
            }
        }
    }

    /**
     * Ends the replacement that {@code note} describes: when no file has the name, the one moved aside gets it
     * back, and what is left over then goes.
     */
    private static void end(ContentResolver files, File note) throws IOException, JSONException {
        String said = new String(Files.readAllBytes(note.toPath()), StandardCharsets.UTF_8);
        if (!said.endsWith("}")) {
            // The app was killed while it wrote the note, before it touched the folder.
            note.delete();
            return;
        }
        JSONObject what = new JSONObject(said);
        String name = what.getString("name");
        Map<String, Child> now = children(files, Uri.parse(what.getString("tree")));
        Child aside = now.get(staged(note.getName()) + ".bak");
        if (aside != null && !now.containsKey(name)) {
            rename(files, aside.uri, name);
            aside = null;
        }
        if (aside != null) DocumentsContract.deleteDocument(files, aside.uri);
        for (Map.Entry<String, Child> e : now.entrySet()) {
            // Android may add an ending that fits the file's type.
            if (e.getKey().startsWith(staged(note.getName()) + ".tmp")) {
                DocumentsContract.deleteDocument(files, e.getValue().uri);
            }
        }
        note.delete();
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

    private static final class Child {
        final Uri uri;
        final boolean isFolder;

        Child(Uri uri, boolean isFolder) {
            this.uri = uri;
            this.isFolder = isFolder;
        }
    }

    /** What is in a picked folder, by name. */
    private static Map<String, Child> children(ContentResolver files, Uri tree) throws IOException {
        Uri all = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String[] columns = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE};
        Map<String, Child> found = new HashMap<>();
        try (Cursor c = files.query(all, columns, null, null, null)) {
            if (c == null) throw new IOException("could not read the picked folder");
            while (c.moveToNext()) {
                found.putIfAbsent(c.getString(1), new Child(DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)),
                        Document.MIME_TYPE_DIR.equals(c.getString(2))));
            }
        }
        return found;
    }

    private static Uri rename(ContentResolver files, Uri file, String name) throws IOException {
        Uri now = DocumentsContract.renameDocument(files, file, name);
        if (now == null) throw new IOException("could not rename a file to " + name);
        return now;
    }
}
