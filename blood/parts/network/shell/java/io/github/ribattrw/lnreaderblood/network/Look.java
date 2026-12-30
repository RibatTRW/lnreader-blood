package io.github.ribattrw.lnreaderblood.network;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.View;
import android.widget.ImageView;
import io.github.ribattrw.lnreaderblood.Shell;

/** The colours, words and controls of this part's two screens, from LNReader's default theme. */
final class Look {
    static final String CLOSE = "Close";
    static final String BACK = "Back";
    static final String FORWARD = "Forward";
    static final String MENU = "Menu";
    static final String CHECK_TITLE = "Site check";
    private static final String CHECK_HINT =
            "%s wants to confirm you are human. Complete the check below; this page closes once the site opens.";
    /** In the order LNReader lists them, each beside the event it sends. */
    static final String[][] ITEMS = {
            {"Refresh", "refresh"}, {"Share", "share"}, {"Open in browser", "browse"}, {"Clear WebView data", "clear"}};

    final int background, surface, onSurface, onSurfaceVariant, surfaceVariant, surface2, primary;

    Look(Context c) {
        boolean dark = (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        background = surface = dark ? 0xff1b1b1f : 0xfffefbff;
        onSurface = dark ? 0xffe4e2e6 : 0xff1b1b1f;
        onSurfaceVariant = dark ? 0xffc5c6d0 : 0xff44464f;
        surfaceVariant = dark ? 0xff44464f : 0xffe1e2ec;
        primary = dark ? 0xffb1c5ff : 0xff0057ce;
        surface2 = mix(surface, primary, 0.08f);
    }

    private static int mix(int under, int over, float part) {
        return Color.rgb(channel(Color.red(under), Color.red(over), part),
                channel(Color.green(under), Color.green(over), part),
                channel(Color.blue(under), Color.blue(over), part));
    }

    private static int channel(int under, int over, float part) { return Math.round(under * (1 - part) + over * part); }

    static String hint(String site) { return String.format(CHECK_HINT, site); }

    static int dp(Context c, float n) { return Math.round(n * c.getResources().getDisplayMetrics().density); }

    static int alpha(int color, float a) { return color & 0xffffff | Math.round(a * 255) << 24; }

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
        v.setBackground(new RippleDrawable(ColorStateList.valueOf(alpha(primary, 0.12f)), null, round));
        enable(v, true);
        v.setOnClickListener(x -> pressed.run());
        return v;
    }

    void enable(ImageView v, boolean on) {
        v.setEnabled(on);
        v.setImageTintList(ColorStateList.valueOf(on ? onSurface : alpha(onSurface, 0.38f)));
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
            canvas.drawRect(0, 0, getWidth() * done, getHeight(), paint);
        }
    }
}
