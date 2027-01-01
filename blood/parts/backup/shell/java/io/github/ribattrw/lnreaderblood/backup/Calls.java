package io.github.ribattrw.lnreaderblood.backup;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;

/** What Blood asks of this part: {@code bridge.call("backup.name", bytes)} arrives here. */
public final class Calls {
    /** Files of other apps that Blood reads from, by the number it knows them by. */
    private static final Map<Integer, ParcelFileDescriptor> OPEN = new ConcurrentHashMap<>();
    private static final AtomicInteger opened = new AtomicInteger();

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "places": return raw(places());
            case "open": return raw(open(Uri.parse(text)));
            case "read": return read(new JSONObject(text));
            case "close": close(Integer.parseInt(text)); break;
            case "copy": copy(new JSONObject(text)); break;
            case "release": release(Uri.parse(text)); break;
            case "make": return raw(make(new JSONObject(text)));
            case "pick": PickActivity.open(text); break;
            case "schedule": BackupJob.schedule(new JSONObject(text)); break;
            case "schedule_again": BackupJob.restore(Integer.parseInt(text)); break;
            default: throw new IllegalArgumentException("the backup part has no " + name);
        }
        return new byte[0];
    }

    private static byte[] raw(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    private static ContentResolver files() { return Shell.context().getContentResolver(); }

    private static String places() throws Exception {
        Context app = Shell.context();
        File shared = app.getExternalCacheDir();
        String version = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
        return new JSONObject().put("cache", (shared == null ? app.getCacheDir() : shared).getAbsolutePath())
                .put("version", version == null ? "" : version).toString();
    }

    /**
     * Answers nothing when the app behind the address has no whole file to hand out, but a stream or a part of a
     * file. Blood then copies it, and a file that is not there fails in that copy.
     */
    private static String open(Uri uri) throws Exception {
        ParcelFileDescriptor file;
        try { file = files().openFileDescriptor(uri, "r"); } catch (Exception e) { return ""; }
        if (file == null) return "";
        long size;
        try {
            StructStat is = Os.fstat(file.getFileDescriptor());
            if (!OsConstants.S_ISREG(is.st_mode)) {
                file.close();
                return "";
            }
            size = is.st_size;
        } catch (ErrnoException e) {
            file.close();
            throw e;
        }
        int number = opened.incrementAndGet();
        OPEN.put(number, file);
        return new JSONObject().put("number", number).put("size", size).toString();
    }

    private static byte[] read(JSONObject ask) throws Exception {
        ParcelFileDescriptor file = OPEN.get(ask.getInt("number"));
        if (file == null) throw new IOException("the backup was closed");
        byte[] out = new byte[ask.getInt("len")];
        long at = ask.getLong("at");
        int have = 0;
        while (have < out.length) {
            int n = Os.pread(file.getFileDescriptor(), out, have, out.length - have, at + have);
            if (n == 0) return java.util.Arrays.copyOf(out, have);
            have += n;
        }
        return out;
    }

    private static void close(int number) throws IOException {
        ParcelFileDescriptor file = OPEN.remove(number);
        if (file != null) file.close();
    }

    private static boolean isAddress(String place) { return place.startsWith("content:"); }

    private static void copy(JSONObject ask) throws Exception {
        String from = ask.getString("from");
        String to = ask.getString("to");
        // Up to Android 9 "w" also empties the file first, and some apps there refuse the longer mode.
        String mode = Build.VERSION.SDK_INT <= 28 ? "w" : "rwt";
        try (InputStream in = isAddress(from) ? files().openInputStream(Uri.parse(from)) : new FileInputStream(from);
                OutputStream out = isAddress(to) ? files().openOutputStream(Uri.parse(to), mode) : new FileOutputStream(to)) {
            if (in == null || out == null) throw new FileNotFoundException(in == null ? from : to);
            byte[] some = new byte[256 << 10];
            for (int n; (n = in.read(some)) != -1; ) out.write(some, 0, n);
        }
    }

    /** Android keeps only so many kept permissions of an app, and the folder for automatic backups is one of them. */
    private static void release(Uri uri) {
        for (int flag : new int[] {Intent.FLAG_GRANT_READ_URI_PERMISSION, Intent.FLAG_GRANT_WRITE_URI_PERMISSION}) {
            try { files().releasePersistableUriPermission(uri, flag); } catch (SecurityException e) { /* It was never kept. */ }
        }
    }

    /** Makes an empty file in a folder that the person picked. */
    private static String make(JSONObject ask) throws Exception {
        Uri tree = Uri.parse(ask.getString("folder"));
        Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        Uri made = DocumentsContract.createDocument(files(), parent, "application/zip", ask.getString("name"));
        if (made == null) throw new IOException("Could not create a backup in the selected directory");
        return made.toString();
    }
}
