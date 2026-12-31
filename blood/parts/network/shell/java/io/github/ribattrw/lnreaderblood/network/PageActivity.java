package io.github.ribattrw.lnreaderblood.network;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.LinearLayout;
import android.widget.Toast;
import io.github.ribattrw.lnreaderblood.Native;

/** What the site-check page and the WebView screen have in common around their WebView. */
abstract class PageActivity extends Activity {
    private static final int FILES = 1;
    private static final int STORAGE = 2;

    Web web;
    Look look;
    private LinearLayout all;
    private String site;
    private Runnable firstLoad;
    private int appearanceRequest;
    private ValueCallback<Uri[]> chosen;
    private DownloadManager.Request wanted;

    /** The bar and whatever else stands above the page, in {@code look}'s colours. */
    abstract void drawTop(LinearLayout into, Look look);

    /** An event for Blood, or none. */
    abstract void heard(String event);

    /** Also takes the place of one Android has ended. */
    final void show(Web made, String site, Runnable load) {
        web = made;
        this.site = site;
        web.page.setWebChromeClient(web.new Chrome() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> to, FileChooserParams asked) {
                if (chosen != null) chosen.onReceiveValue(null);
                chosen = to;
                try {
                    startActivityForResult(asked.createIntent(), FILES);
                } catch (ActivityNotFoundException e) {
                    chosen = null;
                    return false;
                }
                return true;
            }
        });
        web.page.setDownloadListener((url, agent, disposition, type, size) -> save(url, agent, disposition, type));
        Window w = getWindow();
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (look == null) {
            firstLoad = load;
            readLook();
        } else {
            draw();
            if (load != null) load.run();
        }
    }

    private void readLook() {
        int request = ++appearanceRequest;
        String shownSite = site;
        Native.start("web appearance", () -> {
            Look next = Look.read(shownSite);
            runOnUiThread(() -> {
                if (request != appearanceRequest || isFinishing() || isDestroyed()) return;
                look = next;
                draw();
                if (firstLoad != null) {
                    Runnable load = firstLoad;
                    firstLoad = null;
                    load.run();
                }
            });
        });
    }

    private void draw() {
        if (all != null) all.removeView(web);
        all = new LinearLayout(this);
        all.setOrientation(LinearLayout.VERTICAL);
        all.setBackgroundColor(look.background);
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.VERTICAL);
        top.setLayoutDirection(look.direction());
        all.addView(top);
        all.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        fitAndColour(top);
        // The toolbar can reopen a menu above this root after a configuration change.
        setContentView(all);
        drawTop(top, look);
        HiddenPage.attach(this);
    }

    // The newer calls need Android 11, and this app installs from Android 9.
    @SuppressWarnings("deprecation")
    private void fitAndColour(LinearLayout top) {
        int icons = look.dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        getWindow().getDecorView().setSystemUiVisibility(icons | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        all.setOnApplyWindowInsetsListener((v, insets) -> {
            inset(insets.getSystemWindowInsetTop());
            top.setPadding(0, insets.getSystemWindowInsetTop(), 0, 0);
            // Only the keyboard takes room from the page; it runs on under the navigation bar.
            int bottom = insets.getSystemWindowInsetBottom();
            v.setPadding(0, 0, 0, bottom > insets.getStableInsetBottom() ? bottom : 0);
            return insets.consumeSystemWindowInsets();
        });
    }

    void inset(int top) {}

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (web != null) readLook();
    }

    @Override public void onBackPressed() { heard("system_back"); }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != FILES || chosen == null) return;
        chosen.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        chosen = null;
    }

    private void save(String url, String agent, String disposition, String type) {
        DownloadManager.Request r;
        try {
            r = new DownloadManager.Request(Uri.parse(url));
        } catch (IllegalArgumentException notHttp) {
            return;
        }
        String name = URLUtil.guessFileName(url, disposition, type).replaceAll("[\\\\/%\"]", "_");
        String cookies = CookieManager.getInstance().getCookie(url);
        if (cookies != null) r.addRequestHeader("Cookie", cookies);
        r.addRequestHeader("User-Agent", agent);
        r.setTitle(name);
        r.setDescription("Downloading " + name);
        r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
        wanted = r;
        boolean asks = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED;
        if (asks) requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, STORAGE);
        else download();
    }

    private void download() {
        getSystemService(DownloadManager.class).enqueue(wanted);
        wanted = null;
        Toast.makeText(this, "Downloading", Toast.LENGTH_LONG).show();
    }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] answers) {
        super.onRequestPermissionsResult(request, names, answers);
        if (request != STORAGE || wanted == null) return;
        if (answers.length > 0 && answers[0] == PackageManager.PERMISSION_GRANTED) {
            download();
            return;
        }
        wanted = null;
        Toast.makeText(this, "Cannot download files as permission was denied. Please provide permission to write"
                + " to storage, in order to download files.", Toast.LENGTH_LONG).show();
    }

    @Override protected void onDestroy() {
        if (web != null) web.end();
        super.onDestroy();
    }
}
