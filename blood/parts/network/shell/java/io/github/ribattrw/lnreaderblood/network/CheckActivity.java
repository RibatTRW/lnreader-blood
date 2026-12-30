package io.github.ribattrw.lnreaderblood.network;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Shows a site's own check to the person, until the desk hears that the site has opened. */
public final class CheckActivity extends PageActivity {
    /** The check on screen or on its way there. Android may bring this screen back without one. */
    private static long wanted;
    private static CheckActivity shown;

    private long id;
    private String site;
    private Look.Bar bar;
    private double progress;

    static void show(long check, String url, String agent, String site) {
        wanted = check;
        Front.open(new Intent().putExtra("id", check).putExtra("url", url).putExtra("agent", agent)
                .putExtra("site", site), CheckActivity.class);
    }

    static void hide(long check) {
        if (wanted == check) wanted = 0;
        if (shown != null && shown.id == check) shown.finish();
    }

    static void run(long check, String script) { if (shown != null && shown.id == check) shown.web.run(script); }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        id = getIntent().getLongExtra("id", 0);
        if (id == 0 || id != wanted) {
            finish();
            return;
        }
        shown = this;
        site = getIntent().getStringExtra("site");
        show(new Web(this, getIntent().getStringExtra("agent"), null, new Web.Heard() {
            @Override public void finished() { Desk.tell(Desk.event("check_loaded", "id", id)); }
            @Override public void said(String text) { Desk.tell(Desk.event("check_said", "id", id, "text", text)); }
            @Override public void progress(double done) { bar.show(progress = done); }
            @Override public void gone() { heard("close"); }
            @Override public boolean mayGo(String url) { return Links.stays(CheckActivity.this, url); }
        }));
        web.page.loadUrl(getIntent().getStringExtra("url"));
    }

    @Override void drawTop(LinearLayout top, Look look) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackgroundColor(look.surface);
        int side = Look.dp(this, 5.5f);
        row.setPadding(side, 0, side, 0);
        int size = Look.dp(this, 48);
        row.addView(look.button(this, "arrow_left", Look.BACK, () -> heard("close")), size, size);
        TextView title = new TextView(this);
        title.setText(Look.CHECK_TITLE);
        title.setTextSize(22);
        title.setTextColor(look.onSurface);
        title.setPadding(Look.dp(this, 14), 0, 0, 0);
        row.addView(title);
        top.addView(row, ViewGroup.LayoutParams.MATCH_PARENT, Look.dp(this, 64));
        TextView hint = new TextView(this);
        hint.setText(Look.hint(site));
        hint.setTextSize(14);
        hint.setTextColor(look.onSurfaceVariant);
        hint.setPadding(Look.dp(this, 16), 0, Look.dp(this, 16), Look.dp(this, 8));
        top.addView(hint);
        bar = new Look.Bar(this, look);
        bar.show(progress);
        top.addView(bar, ViewGroup.LayoutParams.MATCH_PARENT, Look.dp(this, 4));
    }

    /** Every way out of this page is a no, and the desk closes it. */
    @Override void heard(String event) { Desk.tell(Desk.event("check_closed", "id", id)); }

    @Override protected void onDestroy() {
        if (shown == this) {
            shown = null;
            // Android can end the screen by itself; a check nobody can see any more is over.
            if (wanted == id) heard("close");
        }
        super.onDestroy();
    }
}
