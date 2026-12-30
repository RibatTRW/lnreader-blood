package io.github.ribattrw.lnreaderblood.look;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.net.Uri;
import android.util.Log;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Loads covers and shrinks them to the pixels Blood asked for. Blood asks for six at most and waits
 * for every answer, so each {@link #load} ends in exactly one event, with no pixels when it failed.
 */
final class Covers {
    private static final String TAG = "LNReaderBlood";
    /** A cover larger than this is no cover. */
    private static final int BODY_LIMIT = 20 << 20;
    /** As many as the image client of LNReader follows. */
    private static final int HOPS = 20;
    private static final long CACHE_LIMIT = 100L << 20;

    /** A plugin's covers run Blood, which needs the stack that {@link Native#start} gives. */
    private static final ExecutorService WORK =
            Executors.newFixedThreadPool(4, r -> new Thread(null, r, "covers", 64L << 20));
    private static final Map<String, byte[]> READY = new ConcurrentHashMap<>();
    /** Counts the screens, so that what an earlier one asked for is not kept for it. */
    private static volatile int screen;

    private Covers() {}

    static void start() {
        screen++;
        READY.clear();
    }

    static void load(byte[] ask) {
        int asked = screen;
        String key = new String(ask, StandardCharsets.UTF_8);
        WORK.execute(() -> {
            byte[] out = new byte[0];
            try {
                JSONObject o = new JSONObject(key);
                out = pixels(shrink(o.getString("uri"), o.getInt("w"), o.getInt("h")));
            } catch (Exception | OutOfMemoryError e) {
                Log.w(TAG, "no cover: " + e);
            }
            if (asked != screen) return;
            READY.put(key, out);
            Shell.post(Shell.COVER, ask);
        });
    }

    static byte[] take(String key) {
        byte[] out = READY.remove(key);
        return out == null ? new byte[0] : out;
    }

    /** Blood's host takes straight-alpha RGBA, one byte each. */
    static byte[] pixels(Bitmap b) {
        int w = b.getWidth(), h = b.getHeight();
        int[] argb = new int[w * h];
        b.getPixels(argb, 0, w, 0, 0, w, h);
        b.recycle();
        byte[] out = new byte[argb.length * 4];
        for (int i = 0, o = 0; i < argb.length; i++) {
            int c = argb[i];
            out[o++] = (byte) (c >> 16);
            out[o++] = (byte) (c >> 8);
            out[o++] = (byte) c;
            out[o++] = (byte) (c >>> 24);
        }
        return out;
    }

    private static Bitmap shrink(String uri, int w, int h) throws IOException {
        if (uri.startsWith("look:sample/")) return sample(Integer.parseInt(uri.substring(12)), w, h);
        byte[] file = bytes(uri);
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(file, 0, file.length, o);
        if (o.outWidth <= 0 || o.outHeight <= 0) throw new IOException("not a picture Android can read");
        o.inJustDecodeBounds = false;
        o.inSampleSize = 1;
        while (o.outWidth / (o.inSampleSize * 2) >= w && o.outHeight / (o.inSampleSize * 2) >= h) o.inSampleSize *= 2;
        Bitmap from = BitmapFactory.decodeByteArray(file, 0, file.length, o);
        if (from == null) throw new IOException("not a picture Android can read");
        // Fills the box and cuts what is over, evenly on both sides.
        float scale = Math.max((float) w / from.getWidth(), (float) h / from.getHeight());
        int cutW = Math.round(w / scale), cutH = Math.round(h / scale);
        int x = (from.getWidth() - cutW) / 2, y = (from.getHeight() - cutH) / 2;
        Bitmap to = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        new Canvas(to).drawBitmap(from, new Rect(x, y, x + cutW, y + cutH), new Rect(0, 0, w, h),
                new Paint(Paint.FILTER_BITMAP_FLAG));
        from.recycle();
        return to;
    }

    /** A made-up cover for the controls page of test builds. */
    private static Bitmap sample(int i, int w, int h) {
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        c.drawColor(Color.HSVToColor(new float[] {i * 47 % 360, 0.5f, 0.6f}));
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(Color.WHITE);
        p.setTextAlign(Paint.Align.CENTER);
        p.setTextSize(h / 4f);
        c.drawText(String.valueOf(i + 1), w / 2f, h * 0.58f, p);
        return b;
    }

    private static byte[] bytes(String uri) throws IOException {
        // "plugin:<id> <address>": the plugin says how its site wants to be asked.
        if (uri.startsWith("plugin:")) return Native.call("plugins.image", uri.substring(7).getBytes(StandardCharsets.UTF_8));
        if (uri.startsWith("http://") || uri.startsWith("https://")) return web(uri);
        if (uri.startsWith("content://")) {
            try (InputStream in = Shell.context().getContentResolver().openInputStream(Uri.parse(uri))) {
                if (in == null) throw new IOException("nothing there");
                return readAll(in);
            }
        }
        String path = uri.startsWith("file://") ? Uri.parse(uri).getPath() : uri;
        try (InputStream in = new FileInputStream(path)) { return readAll(in); }
    }

    private static byte[] web(String url) throws IOException {
        File kept = new File(folder(), name(url));
        if (kept.isFile()) {
            kept.setLastModified(System.currentTimeMillis());
            try (InputStream in = new FileInputStream(kept)) { return readAll(in); }
        }
        byte[] body = fetch(url);
        keep(kept, body);
        return body;
    }

    /** Goes where it is sent itself: HttpURLConnection stops where http turns into https or back. */
    private static byte[] fetch(String url) throws IOException {
        URL at = new URL(url);
        for (int hop = 0; hop <= HOPS; hop++) {
            if (!at.getProtocol().equals("http") && !at.getProtocol().equals("https")) throw new IOException("sent out of the web");
            HttpURLConnection c = (HttpURLConnection) at.openConnection();
            try {
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(15_000);
                c.setReadTimeout(15_000);
                int status = c.getResponseCode();
                if (status == 200) {
                    try (InputStream in = c.getInputStream()) { return readAll(in); }
                }
                String next = c.getHeaderField("Location");
                boolean sent = status == 300 || status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
                if (!sent || next == null) throw new IOException("status " + status);
                at = new URL(at, next);
            } finally {
                c.disconnect();
            }
        }
        throw new IOException("sent on more than " + HOPS + " times");
    }

    private static File folder() {
        File f = new File(Shell.context().getCacheDir(), "covers");
        f.mkdirs();
        return f;
    }

    private static String name(String url) {
        try {
            byte[] sum = MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8));
            StringBuilder s = new StringBuilder();
            for (byte b : sum) s.append(String.format("%02x", b));
            return s.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new AssertionError(e); // Every Android has SHA-256.
        }
    }

    /** Written beside and renamed, so a reader never sees half a file. */
    private static synchronized void keep(File to, byte[] body) {
        File part = new File(to.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(body);
        } catch (IOException e) {
            Log.w(TAG, "cover not kept: " + e); // A full phone still shows the cover it has in hand.
            part.delete();
            return;
        }
        part.renameTo(to);
        File[] all = to.getParentFile().listFiles();
        if (all == null) return;
        long size = 0;
        for (File f : all) size += f.length();
        if (size <= CACHE_LIMIT) return;
        Arrays.sort(all, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File f : all) {
            if (size <= CACHE_LIMIT) return;
            size -= f.length();
            f.delete();
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[16 << 10];
        for (int n; (n = in.read(part)) != -1; ) {
            if (out.size() + n > BODY_LIMIT) throw new IOException("over " + BODY_LIMIT + " bytes");
            out.write(part, 0, n);
        }
        return out.toByteArray();
    }
}
