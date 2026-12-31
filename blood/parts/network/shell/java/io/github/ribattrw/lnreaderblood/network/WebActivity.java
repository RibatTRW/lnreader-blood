package io.github.ribattrw.lnreaderblood.network;

import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import io.github.ribattrw.lnreaderblood.Native;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The WebView screen. It draws what rules/screen.blood remembers and does what it answers. */
public final class WebActivity extends PageActivity {
    static final String ASKED = "asked";
    private static final String STORAGE =
            "window.ReactNativeWebView.postMessage(JSON.stringify({localStorage, sessionStorage}))";

    /** Only the deciding thread touches it. */
    private String state = "";
    /** Its last value the main thread has seen, for drawing. */
    private JSONObject seen = new JSONObject();
    private boolean keeps;
    private boolean lost;
    /** What the page's storages held at its last load, or none yet. */
    private volatile String storages;
    private TextView title;
    private TextView address;
    private ImageView back;
    private ImageView forward;
    private Look.Bar bar;
    private View menu;
    private int top;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        JSONObject asked;
        try {
            asked = new JSONObject(getIntent().getStringExtra(ASKED));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        keeps = !asked.optString("keep_for").isEmpty();
        String url = asked.optString("url");
        show(made(), "", () -> {
            tell(Desk.event("open", "url", url, "title", asked.optString("title"), "keep_for", asked.optString("keep_for")));
            web.page.loadUrl(url);
        });
    }

    private Web made() {
        Web made = new Web(this, "", keeps ? STORAGE : null, new Web.Heard() {
            @Override public void moved(String url, boolean loading) {
                tell(Desk.event("moved", "loading", loading, "title", web.page.getTitle(), "url", url,
                        "can_back", web.page.canGoBack(), "can_forward", web.page.canGoForward()));
            }
            @Override public void progress(double done) { tell(Desk.event("progress", "progress", done)); }
            @Override public void said(String text) { if (keeps) hold(text); }
            @Override public void gone() { renew(); }
            @Override public boolean mayGo(String url) { return Links.stays(WebActivity.this, url); }
        });
        made.page.getSettings().setBuiltInZoomControls(false);
        made.page.getSettings().setDisplayZoomControls(true);
        return made;
    }

    /**
     * An empty page in place of the lost one, whose history went with it. It loads when the person comes
     * back or asks for Refresh, never by itself: a page that ends its process would do so again.
     */
    private void renew() {
        lost = true;
        show(made(), "", null);
        tell(Desk.event("moved", "loading", true, "url", seen.optString("url")));
        tell(Desk.event("progress", "progress", 1));
    }

    private void reload() {
        if (lost) web.page.loadUrl(seen.optString("url")); else web.page.reload();
        lost = false;
    }

    @Override protected void onRestart() {
        super.onRestart();
        if (lost) reload();
    }

    /** On the deciding thread, so that leaving finds what the page said last. */
    private void hold(String text) {
        Desk.brain.post(() -> {
            String told = Native.ask("network.storage", text);
            if (!told.isEmpty()) storages = told;
        });
    }

    private void keep() {
        if (storages == null) return;
        try {
            JSONObject s = new JSONObject(storages);
            Settings.keep(seen.optString("keep_for"), s.getString("local"), s.getString("session"));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @Override void heard(String event) { tell(Desk.event(event)); }

    private void tell(JSONObject e) {
        Desk.brain.post(() -> {
            String told = Native.ask("network.screen", state + "\n" + e);
            int cut = told.indexOf('\n');
            state = told.substring(0, cut);
            try {
                JSONObject now = new JSONObject(state);
                JSONArray acts = new JSONObject(told.substring(cut + 1)).getJSONArray("acts");
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    seen = now;
                    update();
                    for (int i = 0; i < acts.length(); i++) act(acts.optJSONObject(i));
                });
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        });
    }

    private void act(JSONObject a) {
        String text = a.optString("text");
        switch (a.optString("act")) {
            case "back": web.page.goBack(); break;
            case "forward": web.page.goForward(); break;
            case "reload": reload(); break;
            case "clear_cache": web.page.clearCache(true); break;
            case "data_cleared": Toast.makeText(this, look.dataDeleted, Toast.LENGTH_SHORT).show(); break;
            case "share":
                startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_TEXT, text), null));
                break;
            case "browse": Links.browse(this, text); break;
            case "keep": keep(); break;
            case "close": finish(); break;
            default: throw new IllegalStateException("the WebView screen has no act " + a);
        }
    }

    @Override void drawTop(LinearLayout into, Look look) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        int side = Look.dp(this, 4);
        row.setPadding(side, 0, side, 0);
        int size = Look.dp(this, 48);
        row.addView(look.button(this, "close", look.close, () -> heard("close")), size, size);
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPadding(Look.dp(this, 8), 0, Look.dp(this, 8), 0);
        title = line(18, look.onSurface, words);
        address = line(12, look.onSurfaceVariant, words);
        row.addView(words, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        back = look.button(this, "arrow_left", look.back, () -> heard("back"));
        forward = look.button(this, "arrow_right", "Forward", () -> heard("forward"));
        LinearLayout.LayoutParams apart = new LinearLayout.LayoutParams(size, size);
        apart.setMarginStart(side);
        row.addView(back, apart);
        row.addView(forward, size, size);
        row.addView(look.button(this, "dots_vertical", look.menu, () -> heard("menu")), size, size);
        row.setMinimumHeight(Look.dp(this, 64));
        into.setBackgroundColor(look.surface);
        into.addView(row);
        bar = new Look.Bar(this, look);
        into.addView(bar, ViewGroup.LayoutParams.MATCH_PARENT, Look.dp(this, 4));
        menu = null;
        update();
    }

    private TextView line(int size, int colour, LinearLayout into) {
        TextView v = Look.text(this, size, colour);
        v.setSingleLine();
        v.setEllipsize(TextUtils.TruncateAt.END);
        into.addView(v);
        return v;
    }

    private void update() {
        if (title == null) return;
        title.setText(seen.optString("title"));
        address.setText(seen.optString("url"));
        look.enable(back, seen.optBoolean("can_back"));
        look.enable(forward, seen.optBoolean("can_forward"));
        bar.show(seen.optDouble("progress", 0));
        boolean open = seen.optBoolean("menu");
        if (open == (menu != null)) return;
        if (open) {
            openMenu();
        } else {
            ((ViewGroup) menu.getParent()).removeView(menu);
            menu = null;
        }
    }

    @Override void inset(int top) {
        this.top = top;
        if (menu != null) {
            View list = ((FrameLayout) menu).getChildAt(0);
            FrameLayout.LayoutParams at = (FrameLayout.LayoutParams) list.getLayoutParams();
            if (at.topMargin != top) {
                at.topMargin = top;
                list.setLayoutParams(at);
            }
        }
    }

    private void openMenu() {
        FrameLayout all = new FrameLayout(this);
        all.setLayoutDirection(look.direction());
        all.setOnClickListener(v -> heard("menu_away"));
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setBackgroundColor(look.surface2);
        menuItem(list, look.refresh, "refresh");
        menuItem(list, look.share, "share");
        menuItem(list, look.browse, "browse");
        menuItem(list, look.clear, "clear");
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.END);
        at.topMargin = top;
        all.addView(list, at);
        menu = all;
        addContentView(all, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void menuItem(LinearLayout list, String label, String event) {
        TextView v = Look.text(this, 14, look.onSurface);
        v.setText(label);
        v.setGravity(Gravity.START);
        int space = Look.dp(this, 15);
        v.setPadding(space, space, space, space);
        v.setOnClickListener(x -> heard(event));
        list.addView(v, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }
}
