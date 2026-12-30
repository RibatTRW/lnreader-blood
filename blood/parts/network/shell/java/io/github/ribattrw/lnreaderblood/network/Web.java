package io.github.ribattrw.lnreaderblood.network;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.http.SslError;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * A WebView that tells its page's life in the order react-native-webview does. LNReader's rules
 * lean on that order: a failed load first finishes, then fails.
 */
@SuppressLint({"ViewConstructor", "SetJavaScriptEnabled"})
final class Web extends FrameLayout {
    interface Heard {
        default void moved(String url, boolean loading) {}
        default void finished() {}
        default void failed(String why) {}
        default void httpError(int status, String url, String text) {}
        default void said(String text) {}
        default void progress(double done) {}
        /** Android ended the page's process, and this WebView is of no more use. */
        void gone();
        boolean mayGo(String url);
    }

    final WebView page;
    private final Heard heard;
    private LinearLayout fault;
    private boolean failed;
    private boolean ended;

    /** {@code injected} runs after every load that did not fail. */
    Web(Context context, String agent, String injected, Heard heard) {
        super(context);
        this.heard = heard;
        page = new WebView(context);
        addView(page, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        // A page made for a wide screen opens zoomed out to fit.
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportMultipleWindows(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(agent.isEmpty() ? Settings.userAgent() : agent);
        CookieManager.getInstance().setAcceptThirdPartyCookies(page, true);
        page.addJavascriptInterface(new Channel(), "ReactNativeWebView");
        page.setWebChromeClient(new Chrome());
        page.setWebViewClient(new Client(injected));
    }

    void run(String script) { if (!ended) page.evaluateJavascript(script, null); }

    void end() {
        if (ended) return;
        ended = true;
        if (getParent() != null) ((android.view.ViewGroup) getParent()).removeView(this);
        removeView(page);
        page.destroy();
    }

    /** The page's side of {@code window.ReactNativeWebView}; Android calls it on a thread of its own. */
    private final class Channel {
        @JavascriptInterface public void postMessage(String text) { Desk.main.post(() -> heard.said(text)); }
    }

    class Chrome extends WebChromeClient {
        @Override public void onProgressChanged(WebView v, int percent) { heard.progress((float) percent / 100); }
    }

    private final class Client extends WebViewClient {
        private final String injected;

        Client(String injected) { this.injected = injected; }

        private boolean loading() { return !failed && page.getProgress() != 100; }

        private void finish(String url) {
            heard.finished();
            heard.moved(url, loading());
        }

        @Override public void onPageStarted(WebView v, String url, Bitmap icon) { failed = false; }

        @Override public void doUpdateVisitedHistory(WebView v, String url, boolean again) {
            showFault(null, 0);
            heard.moved(url, loading());
        }

        @Override public void onPageFinished(WebView v, String url) {
            if (CookieManager.getInstance().getCookie(url) != null) CookieManager.getInstance().flush();
            if (failed) return;
            if (injected != null) run("(function() {\n" + injected + ";\n})();");
            finish(url);
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return !heard.mayGo(r.getUrl().toString());
        }

        // Android calls this older form for the page itself only, never for a picture or script in it.
        @SuppressWarnings("deprecation")
        @Override public void onReceivedError(WebView v, int code, String why, String url) {
            failed = true;
            finish(url);
            showFault(why, code);
            heard.failed(why);
        }

        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse a) {
            if (r.isForMainFrame()) heard.httpError(a.getStatusCode(), r.getUrl().toString(), a.getReasonPhrase());
        }

        @Override public void onReceivedSslError(WebView v, SslErrorHandler handler, SslError e) {
            String at = v.getUrl();
            handler.cancel();
            if (at != null && at.equalsIgnoreCase(e.getUrl())) {
                onReceivedError(v, e.getPrimaryError(), "SSL error: " + words(e.getPrimaryError()), e.getUrl());
            }
        }

        /** Unanswered, Android would end the whole app with the page. */
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            end();
            heard.gone();
            return true;
        }
    }

    private static String words(int code) {
        switch (code) {
            case SslError.SSL_DATE_INVALID: return "The date of the certificate is invalid";
            case SslError.SSL_EXPIRED: return "The certificate has expired";
            case SslError.SSL_IDMISMATCH: return "Hostname mismatch";
            case SslError.SSL_INVALID: return "A generic error occurred";
            case SslError.SSL_NOTYETVALID: return "The certificate is not yet valid";
            case SslError.SSL_UNTRUSTED: return "The certificate authority is not trusted";
            default: return "Unknown SSL Error";
        }
    }

    /** Covers a page that did not load, in the words LNReader shows; no reason takes it away again. */
    private void showFault(String why, int code) {
        if (fault != null) removeView(fault);
        fault = null;
        if (why == null) return;
        fault = new LinearLayout(getContext());
        fault.setOrientation(LinearLayout.VERTICAL);
        fault.setGravity(Gravity.CENTER);
        fault.setBackgroundColor(Color.WHITE);
        String[] lines = {"Error loading page", "Domain: undefined", "Error Code: " + code, "Description: " + why};
        for (int i = 0; i < lines.length; i++) {
            TextView line = new TextView(getContext());
            line.setText(lines[i]);
            line.setTextColor(Color.BLACK);
            line.setTextSize(i == 0 ? 15 : 14);
            line.setGravity(Gravity.CENTER);
            line.setPadding(0, 0, 0, Look.dp(getContext(), i == 0 ? 10 : 2));
            fault.addView(line);
        }
        addView(fault, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }
}
