package io.github.ribattrw.lnreaderblood.look;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffColorFilter;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowInsetsController;
import android.widget.Toast;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import org.bloodlang.ui.BloodView;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What the look asks of Android. */
public final class Calls {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        Context app = Shell.context();
        switch (name) {
            case "saved": return text(saved(app));
            case "save": save(app, text); return new byte[0];
            case "phone": return Build.VERSION.SDK_INT >= 31 ? phone(app) : new byte[0];
            case "states": return text(states().toString());
            case "bars": bars(text.equals("dark")); return new byte[0];
            case "toast": MAIN.post(() -> Toast.makeText(app, text, Toast.LENGTH_SHORT).show()); return new byte[0];
            case "logo": return logo(app, arg);
            case "covers": Covers.start(); return new byte[0];
            case "cover": Covers.load(arg); return new byte[0];
            case "cover_pixels": return Covers.take(text);
            case "version": return text(version(app));
            case "test_build": return text(app.getPackageName().equals(Shell.PACKAGE) ? "0" : "1");
            case "start": Startup.run(text); return new byte[0];
            case "share": share(app, text); return new byte[0];
            case "copy": copy(app, text); return new byte[0];
            case "restart": restart(app); return new byte[0];
            default: throw new IllegalArgumentException("the look has no " + name);
        }
    }

    private static byte[] text(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    /** Stands in for the settings store of parts/data, with the same encoded values. */
    private static SharedPreferences store(Context app) {
        return app.getSharedPreferences("settings", Context.MODE_PRIVATE);
    }

    private static String saved(Context app) throws JSONException {
        JSONObject all = new JSONObject();
        for (Map.Entry<String, ?> e : store(app).getAll().entrySet()) all.put(e.getKey(), e.getValue());
        return all.toString();
    }

    /** Takes the changed keys; a null removes its key. */
    private static void save(Context app, String changed) throws JSONException, IOException {
        JSONObject all = new JSONObject(changed);
        SharedPreferences.Editor edit = store(app).edit();
        for (Iterator<String> keys = all.keys(); keys.hasNext(); ) {
            String key = keys.next();
            if (all.isNull(key)) edit.remove(key); else edit.putString(key, all.getString(key));
        }
        if (!edit.commit()) throw new IOException("Android could not write the settings");
    }

    /** The wallpaper's colours in the order {@code kit.Phone.of} reads: 23 light ones, then 23 dark. */
    private static final int[] PHONE = {
        android.R.color.system_accent1_600, android.R.color.system_accent1_0, android.R.color.system_accent1_100, android.R.color.system_accent1_900,
        android.R.color.system_accent2_600, android.R.color.system_accent2_0, android.R.color.system_accent2_100, android.R.color.system_accent2_900,
        android.R.color.system_accent3_600, android.R.color.system_accent3_0, android.R.color.system_accent3_100, android.R.color.system_accent3_900,
        android.R.color.system_neutral1_10, android.R.color.system_neutral1_900, android.R.color.system_neutral1_10, android.R.color.system_neutral1_900,
        android.R.color.system_neutral2_100, android.R.color.system_neutral2_700, android.R.color.system_neutral2_500, android.R.color.system_neutral2_200,
        android.R.color.system_neutral1_800, android.R.color.system_neutral1_50, android.R.color.system_accent1_200,
        android.R.color.system_accent1_200, android.R.color.system_accent1_800, android.R.color.system_accent1_700, android.R.color.system_accent1_100,
        android.R.color.system_accent2_200, android.R.color.system_accent2_800, android.R.color.system_accent2_700, android.R.color.system_accent2_100,
        android.R.color.system_accent3_200, android.R.color.system_accent3_800, android.R.color.system_accent3_700, android.R.color.system_accent3_100,
        android.R.color.system_neutral1_900, android.R.color.system_neutral1_100, android.R.color.system_neutral1_900, android.R.color.system_neutral1_100,
        android.R.color.system_neutral2_700, android.R.color.system_neutral2_200, android.R.color.system_neutral2_400, android.R.color.system_neutral2_700,
        android.R.color.system_neutral1_100, android.R.color.system_neutral1_800, android.R.color.system_accent1_600,
    };

    private static byte[] phone(Context app) {
        ByteBuffer out = ByteBuffer.allocate(PHONE.length * 4);
        for (int id : PHONE) out.putInt(Integer.rotateLeft(app.getColor(id), 8)); // ARGB to RGBA
        return out.array();
    }

    /**
     * Words for a control's state, in the order of {@code kit.Said}. Android has them in every language, but its SDK
     * gives them no constants. All or none, so that no control is read half in one way and half in the other.
     */
    private static JSONArray states() {
        JSONArray out = new JSONArray();
        if (Build.VERSION.SDK_INT < 30) return out;
        Resources own = Resources.getSystem();
        for (String name : new String[] {"capital_on", "capital_off", "checked", "not_checked", "selected"}) {
            int id = own.getIdentifier(name, "string", "android");
            if (id == 0) return new JSONArray();
            out.put(own.getString(id));
        }
        return out;
    }

    /** Light icons over a dark app, in both bars, once the splash no longer lies under them. */
    private static void bars(boolean dark) {
        MAIN.post(() -> Shell.afterSplash(() -> {
            BloodView view = Shell.screen();
            if (view == null) return;
            view.setDarkStatusBarIcons(!dark);
            View root = view.getRootView();
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController bars = root.getWindowInsetsController();
                int mask = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                if (bars != null) bars.setSystemBarsAppearance(dark ? 0 : mask, mask);
            } else {
                int now = root.getSystemUiVisibility();
                int mask = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                root.setSystemUiVisibility(dark ? now & ~mask : now | mask);
            }
        }));
    }

    /** {@code arg} is RGBA and a size in pixels, each four bytes. */
    private static byte[] logo(Context app, byte[] arg) throws IOException {
        ByteBuffer in = ByteBuffer.wrap(arg);
        int ink = Integer.rotateRight(in.getInt(), 8);
        int size = in.getInt();
        try (InputStream png = app.getAssets().open("look_logo.png")) {
            Bitmap from = BitmapFactory.decodeStream(png);
            Bitmap to = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
            paint.setColorFilter(new PorterDuffColorFilter(ink, PorterDuff.Mode.SRC_IN));
            new Canvas(to).drawBitmap(from, null, new Rect(0, 0, size, size), paint);
            return Covers.pixels(to);
        }
    }

    private static String version(Context app) throws PackageManager.NameNotFoundException {
        PackageInfo p = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
        return p.versionName + " (" + p.getLongVersionCode() + ")";
    }

    private static void share(Context app, String report) {
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, report);
        app.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private static void copy(Context app, String words) {
        app.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("LNReader", words));
    }

    private static void restart(Context app) {
        Intent again = app.getPackageManager().getLaunchIntentForPackage(app.getPackageName());
        app.startActivity(Intent.makeRestartActivityTask(again.getComponent()));
        Runtime.getRuntime().exit(0);
    }
}
