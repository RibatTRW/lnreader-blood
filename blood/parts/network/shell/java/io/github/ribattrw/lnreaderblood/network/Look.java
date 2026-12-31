package io.github.ribattrw.lnreaderblood.network;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.util.TypedValue;
import android.view.View;
import android.widget.ImageView;
import android.widget.TextView;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import org.json.JSONException;
import org.json.JSONObject;

final class Look {
    final boolean rtl, dark;
    final int background, surface, onSurface, onSurfaceVariant, onSurfaceDisabled, surfaceVariant, surface2, primary, ripple;
    final String back, close, menu, checkTitle, checkHint, refresh, share, browse, clear, dataDeleted;

    private Look(JSONObject app) throws JSONException {
        rtl = app.getBoolean("rtl");
        dark = app.getBoolean("dark");
        background = colour(app, "background");
        surface = colour(app, "surface");
        onSurface = colour(app, "on_surface");
        onSurfaceVariant = colour(app, "on_surface_variant");
        onSurfaceDisabled = colour(app, "on_surface_disabled");
        surfaceVariant = colour(app, "surface_variant");
        surface2 = colour(app, "surface2");
        primary = colour(app, "primary");
        ripple = colour(app, "ripple");
        back = app.getString("back");
        close = app.getString("close");
        menu = app.getString("menu");
        checkTitle = app.getString("check_title");
        checkHint = app.getString("check_hint");
        refresh = app.getString("refresh");
        share = app.getString("share");
        browse = app.getString("browse");
        clear = app.getString("clear");
        dataDeleted = app.getString("data_deleted");
    }

    static Look read(String site) {
        try {
            return new Look(new JSONObject(Native.ask("app.web_look", site)));
        } catch (JSONException invalid) {
            throw new IllegalStateException("Unreadable app web appearance", invalid);
        }
    }

    private static int colour(JSONObject app, String role) throws JSONException {
        return Integer.rotateRight((int) app.getLong(role), 8); // Blood sends RGBA; Android takes ARGB.
    }

    int direction() { return rtl ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR; }

    static int dp(Context c, float n) { return Math.round(n * c.getResources().getDisplayMetrics().density); }

    static TextView text(Context c, int sp, int colour) {
        TextView v = new TextView(c);
        // React Native rounds scaled text up to a whole pixel before shaping. Widening the
        // gaps by a fixed amount instead would change the metrics at other densities and font scales.
        float pixels = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, c.getResources().getDisplayMetrics());
        v.setTextSize(TypedValue.COMPLEX_UNIT_PX, (float) Math.ceil(pixels));
        v.setLetterSpacing(0);
        v.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        v.setTextColor(colour);
        return v;
    }

    /** A round 48 dp button with a 24 dp icon. */
    ImageView button(Activity a, String icon, String words, Runnable pressed) {
        ImageView v = new ImageView(a);
        v.setImageResource(a.getResources().getIdentifier("network_" + icon, "drawable", Shell.PACKAGE));
        v.setContentDescription(words);
        int space = dp(a, 12);
        v.setPadding(space, space, space, space);
        GradientDrawable round = new GradientDrawable();
        round.setShape(GradientDrawable.OVAL);
        round.setColor(Color.WHITE);
        v.setBackground(new RippleDrawable(ColorStateList.valueOf(ripple), null, round));
        enable(v, true);
        v.setOnClickListener(x -> pressed.run());
        return v;
    }

    void enable(ImageView v, boolean on) {
        v.setEnabled(on);
        v.setImageTintList(ColorStateList.valueOf(on ? onSurface : onSurfaceDisabled));
    }

    /** Fills as the page loads and keeps its place, unseen, once it has. */
    static final class Bar extends View {
        private final Paint paint = new Paint();
        private final Look look;
        private float done;

        Bar(Context c, Look look) {
            super(c);
            this.look = look;
        }

        void show(double progress) {
            done = (float) progress;
            setVisibility(progress == 1 ? INVISIBLE : VISIBLE);
            invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            canvas.drawColor(look.surfaceVariant);
            paint.setColor(look.primary);
            float width = getWidth();
            float filled = width * done;
            canvas.drawRect(look.rtl ? width - filled : 0, 0, look.rtl ? width : filled, getHeight(), paint);
        }
    }
}
