package io.github.ribattrw.lnreaderblood.system;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateUtils;
import android.util.Log;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import io.github.ribattrw.lnreaderblood.MainActivity;
import io.github.ribattrw.lnreaderblood.Shell;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Draws what Blood answered into the layouts of {@code res/layout}. The sizes are LNReader's. */
final class Painter {
    private static final float WIDE = 250;
    private static final float TALL_CONTINUE = 280;
    private static final float TALL_UPDATES = 400;
    private static final int HEADER = 56;
    private static final int FOOTER = 52;
    private static final int MOST_UPDATES = 6;
    /** Android takes no more sizes of one widget. */
    private static final int MOST_SIZES = 16;

    private final Context app;
    private final JSONObject shown;
    private final JSONObject texts;
    private final boolean hidden;
    /** Null while no library update runs. */
    private final JSONObject update;
    private final Map<String, Bitmap> covers;

    Painter(Context app, JSONObject shown, JSONObject update, Map<String, Bitmap> covers) throws JSONException {
        this.app = app;
        this.shown = shown;
        this.update = update;
        this.covers = covers;
        texts = shown.getJSONObject("texts");
        hidden = shown.getBoolean("incognito");
    }

    /** Hands Android the widget in every size it may take on this home screen. */
    void show(Widgets.Kind kind, int id) throws JSONException {
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        Bundle options = manager.getAppWidgetOptions(id);
        RemoteViews views = null;
        if (Build.VERSION.SDK_INT >= 31) {
            ArrayList<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                Map<SizeF, RemoteViews> all = new LinkedHashMap<>();
                for (SizeF s : sizes.subList(0, Math.min(sizes.size(), MOST_SIZES))) all.put(s, draw(kind, s.getWidth(), s.getHeight()));
                views = new RemoteViews(all);
            }
        }
        if (views == null) {
            float density = app.getResources().getDisplayMetrics().density;
            AppWidgetProviderInfo about = manager.getAppWidgetInfo(id);
            if (about == null) return; // It was just removed.
            float leastW = size(options, AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, about.minWidth / density);
            float leastH = size(options, AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, about.minHeight / density);
            float mostW = size(options, AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, leastW);
            float mostH = size(options, AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, leastH);
            views = new RemoteViews(draw(kind, mostW, leastH), draw(kind, leastW, mostH));
        }
        try {
            manager.updateAppWidget(id, views);
        } catch (IllegalArgumentException e) {
            Log.e(Widgets.TAG, "Android refused widget " + id, e);
        }
    }

    private static float size(Bundle options, String name, float otherwise) {
        int said = options.getInt(name);
        return said > 0 ? said : otherwise;
    }

    private RemoteViews draw(Widgets.Kind kind, float w, float h) throws JSONException {
        RemoteViews root = views("root");
        RemoteViews page;
        switch (kind) {
            case CONTINUE: page = reading(w, h); break;
            case UPDATES: page = updates(h); break;
            case STATS: page = stats(w); break;
            default: page = actions(); break;
        }
        root.removeAllViews(android.R.id.background);
        root.addView(android.R.id.background, page);
        // Not every launcher cuts a widget's corners itself.
        if (Build.VERSION.SDK_INT >= 31) {
            root.setBoolean(android.R.id.background, "setClipToOutline", true);
            root.setViewOutlinePreferredRadiusDimen(android.R.id.background, android.R.dimen.system_app_widget_background_radius);
        }
        return root;
    }

    // ---- the four widgets ----

    private RemoteViews reading(float w, float h) throws JSONException {
        boolean wide = w >= WIDE;
        boolean tall = h >= TALL_CONTINUE;
        JSONArray rows = shown.getJSONArray("reading");
        if (hidden || rows.length() == 0) {
            Message m = hidden ? incognito() : new Message("auto_stories", "nothingRead", "nothingReadDesc", "browse", "browse", "browse");
            return wide ? wide(m, !tall, tall ? header("continueReading", null) : null) : compact(m);
        }
        JSONObject first = rows.getJSONObject(0);
        if (wide && tall) {
            RemoteViews list = views("list");
            put(list, "header", header("continueReading", "history"));
            list.removeAllViews(id("rows"));
            int fit = Math.max(1, Math.min(4, (int) ((h - HEADER - 12) / 64)));
            for (int i = 0; i < Math.min(fit, rows.length()); i++) {
                JSONObject r = rows.getJSONObject(i);
                RemoteViews v = views("reading");
                text(v, "title", r.getString("name"));
                text(v, "chapter", r.getString("line"));
                bar(v, r);
                thumb(v, r, 36, 6);
                click(v, "page", chapter(r));
                list.addView(id("rows"), v);
            }
            return list;
        }
        RemoteViews v = views(wide ? "detail" : "cover");
        text(v, "title", first.getString("name"));
        text(v, "chapter", first.getString(wide ? "chapter" : "label"));
        bar(v, first);
        click(v, "page", chapter(first));
        Bitmap hero = cover(Covers.HERO, first);
        if (wide) {
            text(v, "progress", first.getString("progress"));
            text(v, "action", texts.getString("resume"));
            click(v, "button", chapter(first));
            float high = Math.max(h - 24, 1);
            float across = Math.max(Math.min(high * 2 / 3, (w - 24) * 0.4f), 1);
            if (hero == null) hero = cover(Covers.THUMB, first);
            v.setViewVisibility(id("icon"), hero == null ? View.VISIBLE : View.GONE);
            v.setImageViewBitmap(id("cover"), sized(hero, across, high, 14));
        } else if (hero != null) {
            v.setContentDescription(id("cover"), first.getString("name"));
            // From Android 12 the widget's page cuts the picture.
            v.setImageViewBitmap(id("cover"), Build.VERSION.SDK_INT >= 31 ? hero : sized(hero, w, h, 24));
        }
        return v;
    }

    private RemoteViews updates(float h) throws JSONException {
        boolean tall = h >= TALL_UPDATES;
        int count = shown.getInt("count");
        JSONArray rows = shown.getJSONArray("updates");
        RemoteViews header = header("newChapters", "updates");
        if (!hidden) {
            header.setViewVisibility(id("refresh"), View.VISIBLE);
            header.setContentDescription(id("refresh"), texts.getString("update"));
            click(header, "refresh", refresh());
            spin(header);
            if (update != null) {
                header.setViewVisibility(id("updating"), View.VISIBLE);
                int total = update.getInt("total");
                text(header, "updating", total == 0 ? texts.getString("updating") : texts.getString("updatingProgress")
                        .replace("{done}", "" + update.getInt("done")).replace("{total}", "" + total));
            } else if (count > 0) {
                header.setViewVisibility(id("count"), View.VISIBLE);
                text(header, "count", count > 99 ? "99+" : "" + count);
            }
        }
        if (hidden || rows.length() == 0) {
            return wide(hidden ? incognito() : new Message("done_all", "caughtUp", "caughtUpDesc", "openLibrary", "library", "updates"), !tall, header);
        }
        int row = tall ? 54 : 48;
        boolean more = tall && count > Math.min((int) ((h - HEADER - 8) / row), Math.min(rows.length(), MOST_UPDATES));
        int fit = Math.max(1, Math.min(MOST_UPDATES, (int) ((h - HEADER - (more ? FOOTER : 8)) / row)));
        int drawn = Math.min(fit, rows.length());
        RemoteViews list = views("updates");
        put(list, "header", header);
        list.removeAllViews(id("rows"));
        for (int i = 0; i < drawn; i++) {
            JSONObject r = rows.getJSONObject(i);
            RemoteViews v = views(tall ? "update_high" : "update");
            text(v, "title", r.getString("name"));
            text(v, "chapter", r.getString("line"));
            text(v, "time", ago(r.getLong("updatedAt")));
            thumb(v, r, 26, 5);
            click(v, "page", chapter(r));
            list.addView(id("rows"), v);
        }
        if (more && count > drawn) {
            list.setViewVisibility(id("footer"), View.VISIBLE);
            text(list, "more", texts.getString("more").replace("{remaining}", "" + (count - drawn)));
            click(list, "button", open("updates"));
        }
        return list;
    }

    private RemoteViews stats(float w) throws JSONException {
        JSONObject week = shown.getJSONObject("week");
        if (hidden || week.getInt("chapters") == 0) {
            Message m = hidden ? incognito() : new Message("local_fire_department", "noChaptersThisWeek", "nothingReadDesc", "browse", "browse", "history");
            return w >= WIDE ? wide(m, true, null) : compact(m);
        }
        RemoteViews v = views("stats");
        click(v, "page", open("history"));
        text(v, "title", texts.getString("chaptersThisWeek"));
        text(v, "number", "" + week.getInt("chapters"));
        v.removeAllViews(id("rows"));
        DateTimeFormatter letter = DateTimeFormatter.ofPattern("EEEEE", Locale.getDefault());
        JSONArray days = week.getJSONArray("days");
        for (int i = 0; i < days.length(); i++) {
            JSONObject day = days.getJSONObject(i);
            RemoteViews d = views("day");
            text(d, "title", LocalDate.parse(day.getString("day")).format(letter));
            d.setImageViewResource(id("dot"), res("drawable", day.getBoolean("read") ? "widget_dot_read" : "widget_dot_empty"));
            if (i == days.length() - 1) {
                d.setInt(id("ring"), "setBackgroundResource", res("drawable", "widget_dot_today"));
                int ring = Math.round(2 * app.getResources().getDisplayMetrics().density);
                d.setViewPadding(id("dot"), ring, ring, ring, ring);
            }
            v.addView(id("rows"), d);
        }
        String streak = week.getString("streak");
        v.setViewVisibility(id("footer"), streak.isEmpty() ? View.GONE : View.VISIBLE);
        text(v, "streak", streak);
        return v;
    }

    private RemoteViews actions() throws JSONException {
        RemoteViews v = views("actions");
        for (String name : new String[] {"search", "random", "downloads"}) {
            text(v, name + "_title", texts.getString(name));
            click(v, name, open(name));
        }
        text(v, "update_title", texts.getString(update == null ? "update" : "updating"));
        spin(v);
        click(v, "update", refresh());
        return v;
    }

    // ---- what they share ----

    /** {@code to} is where the button leads, {@code all} where the rest of the widget does. */
    private static final class Message {
        final String icon, title, subtitle, action, to, all;
        Message(String icon, String title, String subtitle, String action, String to, String all) {
            this.icon = icon; this.title = title; this.subtitle = subtitle; this.action = action; this.to = to; this.all = all;
        }
    }

    private static Message incognito() { return new Message("visibility_off", "incognito", "incognitoDesc", null, null, "library"); }

    private RemoteViews compact(Message m) throws JSONException { return said(views("compact"), m); }

    private RemoteViews wide(Message m, boolean beside, RemoteViews header) throws JSONException {
        RemoteViews v = said(views(beside ? "wide" : "high"), m);
        text(v, "subtitle", texts.getString(m.subtitle));
        if (header != null) put(v, "header", header);
        return v;
    }

    private RemoteViews said(RemoteViews v, Message m) throws JSONException {
        v.setImageViewResource(id("icon"), res("drawable", "widget_ic_" + m.icon));
        text(v, "title", texts.getString(m.title));
        click(v, "page", open(m.all));
        if (m.action == null) {
            v.setViewVisibility(id("button"), View.GONE);
        } else {
            text(v, "action", texts.getString(m.action));
            click(v, "button", open(m.to));
        }
        return v;
    }

    private RemoteViews header(String title, String to) throws JSONException {
        RemoteViews v = views("header");
        text(v, "title", texts.getString(title));
        if (to != null) click(v, "heading", open(to));
        return v;
    }

    private void spin(RemoteViews v) {
        v.setViewVisibility(id("icon"), update == null ? View.VISIBLE : View.GONE);
        v.setViewVisibility(id("spinner"), update == null ? View.GONE : View.VISIBLE);
    }

    private void bar(RemoteViews v, JSONObject row) throws JSONException {
        v.setProgressBar(id("bar"), 1000, (int) Math.round(row.getDouble("bar") * 1000), false);
    }

    private Bitmap cover(int width, JSONObject row) {
        return row.isNull("cover") ? null : covers.get(Widgets.key(width, row.optString("cover")));
    }

    private void thumb(RemoteViews v, JSONObject row, int width, int corner) {
        Bitmap b = cover(Covers.THUMB, row);
        if (b != null) v.setImageViewBitmap(id("cover"), sized(b, width, width * 3 / 2f, corner));
    }

    /**
     * The picture cut to {@code w} by {@code h} dp, without a cover an empty one. Its density gives it that size
     * on the screen, since Android 9 to 11 let nobody set the size of a widget's view.
     */
    private static Bitmap sized(Bitmap from, float w, float h, float corner) {
        float scale = from == null ? 1 : Math.min(from.getWidth() / w, 4);
        int width = Math.max(1, Math.round(w * scale));
        int height = Math.max(1, Math.round(h * scale));
        Bitmap out = from == null ? Bitmap.createBitmap(width, height, Bitmap.Config.ALPHA_8) : Covers.shaped(from, width, height, corner * scale);
        out.setDensity(Math.max(1, Math.round(160 * scale)));
        return out;
    }

    private static String ago(long time) {
        return time <= 0 ? "" : DateUtils.getRelativeTimeSpanString(time, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS, DateUtils.FORMAT_ABBREV_RELATIVE).toString();
    }

    private PendingIntent chapter(JSONObject row) throws JSONException {
        return open("chapter?novelId=" + row.getLong("novelId") + "&chapterId=" + row.getLong("chapterId"));
    }

    private PendingIntent open(String target) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("lnreader://widget/" + target), app, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(app, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private PendingIntent refresh() {
        Intent intent = new Intent(WidgetProvider.REFRESH).setClass(app, WidgetProvider.Actions.class);
        return PendingIntent.getBroadcast(app, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private RemoteViews views(String layout) { return new RemoteViews(app.getPackageName(), res("layout", "widget_" + layout)); }

    private void put(RemoteViews v, String place, RemoteViews inner) {
        v.removeAllViews(id(place));
        v.addView(id(place), inner);
    }

    private void text(RemoteViews v, String id, String words) { v.setTextViewText(id(id), words); }

    private void click(RemoteViews v, String id, PendingIntent to) { v.setOnClickPendingIntent(id(id), to); }

    private int id(String name) { return res("id", name); }

    private int res(String type, String name) {
        int id = app.getResources().getIdentifier("system_" + name, type, Shell.PACKAGE);
        if (id == 0) throw new IllegalStateException("no " + type + " system_" + name);
        return id;
    }
}
