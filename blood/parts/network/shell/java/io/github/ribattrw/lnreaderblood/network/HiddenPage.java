package io.github.ribattrw.lnreaderblood.network;

import android.app.Activity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import io.github.ribattrw.lnreaderblood.Shell;

/** The one page read out of sight. It needs a place in a window, or Android would not run it fully. */
final class HiddenPage {
    private static Web web;
    private static long id;
    /** Android ends its web process with the last WebView, and a new one costs a page up to half a second. */
    private static WebView spare;
    private static final long SPARE_MS = 30_000;
    private static final Runnable letGo = HiddenPage::endSpare;

    private HiddenPage() {}

    static void load(long page, String url, String agent) {
        if (web != null) drop(id);
        id = page;
        Desk.main.removeCallbacks(letGo);
        if (spare == null) makeSpare();
        web = new Web(Shell.context(), agent, null, new Web.Heard() {
            @Override public void moved(String at, boolean loading) {
                Desk.tell(Desk.event("page_moved", "id", page, "url", at, "loading", loading));
            }
            @Override public void finished() { Desk.tell(Desk.event("page_loaded", "id", page)); }
            @Override public void failed(String why) { Desk.tell(Desk.event("page_failed", "id", page, "text", why)); }
            @Override public void httpError(int status, String at, String text) {
                Desk.tell(Desk.event("page_http_error", "id", page, "status", status, "url", at, "text", text));
            }
            @Override public void said(String text) { Desk.tell(Desk.event("page_said", "id", page, "text", text)); }
            @Override public void gone() { failed(""); }
            @Override public boolean mayGo(String to) {
                return Desk.mayGo(Desk.event("page_may_go", "id", page, "url", to));
            }
        });
        web.setAlpha(0);
        web.setFocusable(false);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        web.page.setFocusable(false);
        attach(Front.top);
        web.page.loadUrl(url);
    }

    /** Follows the person from screen to screen, since only a screen in front keeps a page at full speed. */
    static void attach(Activity to) {
        if (web == null || to == null) return;
        if (web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
        ((ViewGroup) to.findViewById(android.R.id.content)).addView(web, new FrameLayout.LayoutParams(1, 1));
    }

    static void leave(Activity from) {
        if (web != null && web.getParent() == from.findViewById(android.R.id.content)) {
            ((ViewGroup) web.getParent()).removeView(web);
            attach(Front.top);
        }
    }

    static void run(long page, String script) { if (web != null && id == page) web.run(script); }

    static void drop(long page) {
        if (web == null || id != page) return;
        web.end();
        web = null;
        Desk.main.postDelayed(letGo, SPARE_MS);
    }

    private static void makeSpare() {
        spare = new WebView(Shell.context());
        spare.setWebViewClient(new WebViewClient() {
            // Unanswered, Android would end the whole app with the page.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                endSpare();
                return true;
            }
        });
        spare.loadUrl("about:blank");
    }

    private static void endSpare() {
        if (spare != null) spare.destroy();
        spare = null;
    }
}
