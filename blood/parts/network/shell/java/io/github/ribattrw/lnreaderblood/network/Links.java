package io.github.ribattrw.lnreaderblood.network;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

/** Where a tapped link goes. */
final class Links {
    private Links() {}

    /** A page stays in its WebView; what is no page, such as {@code mailto:}, goes to an app that has it. */
    static boolean stays(Activity from, String url) {
        if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("about:blank")) return true;
        browse(from, url);
        return false;
    }

    static void browse(Activity from, String url) {
        try {
            from.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException | SecurityException nobodyOpensIt) {
            return;
        }
    }
}
