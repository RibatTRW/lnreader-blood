package io.github.ribattrw.lnreaderblood.network;

import android.webkit.CookieManager;
import java.net.CookieHandler;
import java.net.URI;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import okhttp3.Cookie;
import okhttp3.CookieJar;
import okhttp3.Headers;
import okhttp3.HttpUrl;
import okhttp3.JavaNetCookieJar;

/** Requests and WebViews share the one cookie store Android's WebView keeps. */
final class Cookies extends CookieHandler implements CookieJar {
    private final CookieJar jar = new JavaNetCookieJar(this);

    /** Android has no store when its WebView is missing or being updated. */
    private static CookieManager store() {
        try {
            return CookieManager.getInstance();
        } catch (RuntimeException e) {
            return null;
        }
    }

    @Override public Map<String, List<String>> get(URI uri, Map<String, List<String>> headers) {
        CookieManager store = store();
        String cookies = store == null ? null : store.getCookie(uri.toString());
        if (cookies == null || cookies.isEmpty()) return Collections.emptyMap();
        return Collections.singletonMap("Cookie", Collections.singletonList(cookies));
    }

    @Override public void put(URI uri, Map<String, List<String>> headers) {
        CookieManager store = store();
        if (store == null) return;
        for (Map.Entry<String, List<String>> h : headers.entrySet()) {
            if (!"Set-Cookie".equalsIgnoreCase(h.getKey()) && !"Set-Cookie2".equalsIgnoreCase(h.getKey())) continue;
            for (String cookie : h.getValue()) store.setCookie(uri.toString(), cookie, null);
            store.flush();
        }
    }

    @Override public void saveFromResponse(HttpUrl url, List<Cookie> cookies) { jar.saveFromResponse(url, cookies); }

    /** A page's script may set a cookie no header can carry, which would otherwise fail every request. */
    @Override public List<Cookie> loadForRequest(HttpUrl url) {
        List<Cookie> sendable = new ArrayList<>();
        for (Cookie c : jar.loadForRequest(url)) {
            try {
                new Headers.Builder().add(c.name(), c.value());
                sendable.add(c);
            } catch (IllegalArgumentException e) {
                continue;
            }
        }
        return sendable;
    }
}
