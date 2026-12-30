package io.github.ribattrw.lnreaderblood.network;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.WebSettings;
import io.github.ribattrw.lnreaderblood.Shell;

/** This part's few settings. They are kept here because a request may start before Blood's screen does. */
final class Settings {
    /** LNReader's own names, so both apps keep the DNS choice alike. */
    private static final String FILE = "lnreader_network";
    private static final String DNS = "doh_provider";
    private static final String AGENT = "user_agent";
    private static final String CHECKS = "site_check_prompt";
    /** What plugins keep, under LNReader's keys. */
    private static final String PLUGINS = "plugin_db";

    private static volatile String phones;

    private Settings() {}

    private static SharedPreferences of(Context c) { return c.getSharedPreferences(FILE, Context.MODE_PRIVATE); }

    private static SharedPreferences of() { return of(Shell.context()); }

    static int dnsProvider(Context c) { return of(c).getInt(DNS, 0); }

    static int dnsProvider() { return dnsProvider(Shell.context()); }

    /** On disk before it returns: the app restarts right after this. */
    static void setDnsProvider(int id) { of().edit().putInt(DNS, id).commit(); }

    static boolean siteChecks() { return of().getBoolean(CHECKS, true); }

    static void setSiteChecks(boolean on) { of().edit().putBoolean(CHECKS, on).apply(); }

    static String userAgent() {
        String own = of().getString(AGENT, "");
        if (!own.isEmpty()) return own;
        if (phones == null) phones = WebSettings.getDefaultUserAgent(Shell.context());
        return phones;
    }

    static void setUserAgent(String agent) { of().edit().putString(AGENT, agent).apply(); }

    static String kept(String key) {
        return Shell.context().getSharedPreferences(PLUGINS, Context.MODE_PRIVATE).getString(key, "");
    }

    static void keep(String plugin, String local, String session) {
        Shell.context().getSharedPreferences(PLUGINS, Context.MODE_PRIVATE).edit()
                .putString(plugin + "_LocalStorage", local).putString(plugin + "_SessionStorage", session).apply();
    }
}
