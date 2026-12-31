package io.github.ribattrw.lnreaderblood.reader;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.os.Message;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONException;
import org.json.JSONObject;

/** The WebView with LNReader's page, set up as LNReader's own is. Everything here belongs to the main thread. */
@SuppressLint({"SetJavaScriptEnabled", "ViewConstructor"})
final class Page {
    /** How long react-native-webview lets the app think about a link before the page follows it. */
    private static final long THINK_MS = 250;

    final WebView web;
    /** The number Blood gave the document it loaded last; news of an older one is of no use. */
    private int doc;
    private boolean ended;

    Page(Context context) {
        web = new WebView(context);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportMultipleWindows(true);
        s.setAllowFileAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setVerticalScrollBarEnabled(false);
        web.addJavascriptInterface(new Channel(), "ReactNativeWebView");
        web.setWebChromeClient(new Chrome());
        web.setWebViewClient(new Client());
    }

    void load(int doc, String base, String html, int background) {
        this.doc = doc;
        web.setBackgroundColor(background);
        web.loadDataWithBaseURL(base, html, "text/html", "UTF-8", null);
    }

    void run(int doc, String script) { if (!ended && doc == this.doc) web.evaluateJavascript(script, null); }

    void end() {
        if (ended) return;
        ended = true;
        web.destroy();
    }

    /** Sends an event to the reader in Blood. {@code more} is names and values in turn. */
    static void tell(String on, Object... more) {
        try {
            JSONObject event = new JSONObject().put("on", on);
            for (int i = 0; i + 1 < more.length; i += 2) event.put((String) more[i], more[i + 1]);
            Shell.post(Shell.READER, event.toString().getBytes(StandardCharsets.UTF_8));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
    }

    /** Whether the app takes {@code url} itself. Without an answer in time the page follows it. */
    private static boolean takes(String url) {
        AtomicReference<String> said = new AtomicReference<>("");
        Thread asking = Native.start("reader link", () -> said.set(Native.ask("reader.takes", url)));
        try {
            asking.join(THINK_MS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return said.get().equals("1");
    }

    /** The page's side of {@code window.ReactNativeWebView}; Android calls it on a thread of its own. */
    private final class Channel {
        @JavascriptInterface public void postMessage(String text) {
            web.post(() -> { if (!ended) tell("page", "doc", doc, "text", text); });
        }
    }

    private static final class Chrome extends WebChromeClient {
        /** Android gives the address of a new window only to a WebView that starts to open it. */
        @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean gesture, Message to) {
            WebView blank = new WebView(v.getContext());
            blank.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                    tell("window", "url", r.getUrl().toString());
                    w.post(w::destroy);
                    return true;
                }
            });
            ((WebView.WebViewTransport) to.obj).setWebView(blank);
            to.sendToTarget();
            return true;
        }

        // Without a picture of its own Android draws a grey play button over a video.
        @Override public Bitmap getDefaultVideoPoster() { return Bitmap.createBitmap(50, 50, Bitmap.Config.ARGB_8888); }
    }

    private final class Client extends WebViewClient {
        @Override public void onPageFinished(WebView v, String url) { if (!ended) tell("loaded", "doc", doc); }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String url = r.getUrl().toString();
            if (!takes(url)) return false;
            tell("link", "url", url);
            return true;
        }

        /** Unanswered, Android would end the whole app with the page. */
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            Calls.lost(Page.this);
            return true;
        }
    }

}
