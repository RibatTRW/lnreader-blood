package io.github.ribattrw.lnreaderblood.system;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Shader;
import android.net.Uri;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Comparator;

/** The widgets' covers: cropped to 2:3 and small, since the launcher refuses a widget with too large pictures. */
final class Covers {
    static final int HERO = 300;
    static final int THUMB = 108;
    private static final int MOST_BYTES = 10 << 20;
    private static final int MOST_FILES = 120;
    private static final String BROWSER =
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";

    private Covers() {}

    /** The stored picture of {@code width}, or null. */
    static Bitmap stored(Context c, String uri, int width) {
        File file = file(c, uri, width);
        Bitmap b = BitmapFactory.decodeFile(file.getPath());
        if (b != null) file.setLastModified(System.currentTimeMillis());
        return b;
    }

    /** Fetches and stores the picture. Answers whether there is one now. */
    static boolean fetch(Context c, String uri, int width) {
        File file = file(c, uri, width);
        File part = new File(file.getPath() + ".part");
        try {
            byte[] bytes = read(c, uri);
            Bitmap b = bytes == null ? null : cropped(bytes, width);
            if (b == null) return false;
            try (OutputStream out = new FileOutputStream(part)) { b.compress(Bitmap.CompressFormat.JPEG, 88, out); }
            if (!part.renameTo(file)) throw new IOException("the cover could not be stored");
            prune(file.getParentFile());
            return true;
        } catch (IOException | RuntimeException e) {
            Log.i("LNReaderBlood", "a widget's cover could not be loaded: " + e.getClass().getSimpleName());
            part.delete();
            return false;
        }
    }

    private static byte[] read(Context c, String uri) throws IOException {
        if (uri.startsWith("http://") || uri.startsWith("https://")) return download(uri);
        if (uri.startsWith("content://")) {
            try (InputStream in = c.getContentResolver().openInputStream(Uri.parse(uri))) { return in == null ? null : all(in); }
        }
        String path = uri.startsWith("file://") ? Uri.parse(uri).getPath() : uri;
        if (path == null || !path.startsWith("/")) return null;
        try (InputStream in = new FileInputStream(path)) { return all(in); }
    }

    private static byte[] download(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(8_000);
            c.setReadTimeout(12_000);
            c.setRequestProperty("User-Agent", BROWSER);
            c.setRequestProperty("Accept", "image/avif,image/webp,image/*,*/*;q=0.8");
            if (c.getResponseCode() / 100 != 2) return null;
            try (InputStream in = c.getInputStream()) { return all(in); }
        } finally {
            c.disconnect();
        }
    }

    private static byte[] all(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[16 << 10];
        for (int n; (n = in.read(part)) != -1; ) {
            if (out.size() + n > MOST_BYTES) return null;
            out.write(part, 0, n);
        }
        return out.toByteArray();
    }

    private static Bitmap cropped(byte[] bytes, int width) {
        int height = width * 3 / 2;
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
        if (o.outWidth <= 0 || o.outHeight <= 0) return null;
        o.inSampleSize = 1;
        while (o.outWidth / (o.inSampleSize * 2) >= width && o.outHeight / (o.inSampleSize * 2) >= height) o.inSampleSize *= 2;
        o.inJustDecodeBounds = false;
        Bitmap whole = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
        return whole == null ? null : shaped(whole, width, height, 0);
    }

    /** The middle of {@code from} in a picture of {@code width} by {@code height} pixels with round corners. */
    static Bitmap shaped(Bitmap from, int width, int height, float corner) {
        float scale = Math.max((float) width / from.getWidth(), (float) height / from.getHeight());
        Matrix place = new Matrix();
        place.setScale(scale, scale);
        place.postTranslate((width - from.getWidth() * scale) / 2, (height - from.getHeight() * scale) / 2);
        BitmapShader skin = new BitmapShader(from, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        skin.setLocalMatrix(place);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setShader(skin);
        Bitmap out = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        new Canvas(out).drawRoundRect(0, 0, width, height, corner, corner, paint);
        return out;
    }

    private static void prune(File folder) {
        File[] files = folder.listFiles();
        if (files == null || files.length <= MOST_FILES) return;
        // The times are read once: another widget's picture may be used while this sorts.
        long[][] ages = new long[files.length][];
        for (int i = 0; i < files.length; i++) ages[i] = new long[] {files[i].lastModified(), i};
        Arrays.sort(ages, Comparator.comparingLong(a -> a[0]));
        for (int i = 0; i < files.length - MOST_FILES; i++) files[(int) ages[i][1]].delete();
    }

    private static File file(Context c, String uri, int width) {
        File folder = new File(c.getCacheDir(), "lnreader_widget_covers");
        folder.mkdirs();
        StringBuilder name = new StringBuilder();
        try {
            for (byte b : MessageDigest.getInstance("SHA-1").digest(uri.getBytes(StandardCharsets.UTF_8))) name.append(String.format("%02x", b));
        } catch (NoSuchAlgorithmException e) {
            throw new AssertionError(e); // Every Android has it.
        }
        return new File(folder, name + "_" + width + ".jpg");
    }
}
