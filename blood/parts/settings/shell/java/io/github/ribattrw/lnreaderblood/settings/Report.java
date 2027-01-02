package io.github.ribattrw.lnreaderblood.settings;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import android.webkit.WebView;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import io.github.ribattrw.lnreaderblood.system.Crash;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The report LNReader's "Share crash logs" writes, with the same limits.
 */
public final class Report {
    private static final int MOST_LETTERS = 256 * 1024;
    private static final int MOST_LOG = 512 * 1024;
    private static final Pattern HEADER = Pattern.compile("(?im)(authorization|cookie|set-cookie)(\\s*[:=]\\s*).*$");
    private static final Pattern QUERY = Pattern.compile("(?i)(https?:(?:\\\\*/){2}[^\\s?#]+)\\?[^\\s#\"')\\]]+");
    /** JSON inside a text has its quotes escaped, so a value ends at a quote escaped as its name's, or where the line was cut. */
    private static final Pattern JSON = Pattern.compile("(?im)((?:token|authorization|cookie)(\\\\*)\"\\s*:\\s*\\2\").*?(?=(?<!\\\\)\\2\"|$)");
    /** From a list's first text to its last, also over several lines. A text the log cut off ends it, and so does a line for HEADER. */
    private static final Pattern LIST = Pattern.compile("(?im)((?:token|authorization|cookie)s?(\\\\*)\"\\s*:\\s*\\[)(?:(?<=[\\[\"])(?![^\\]\"]*(?:authorization|cookie)\\s*[:=])[^\\]\"]*?\\2\".*?(?:(?<!\\\\)\\2\"|$))++");
    /** In a form body, after a URL's #, or in an address of the app's own. "Unexpected token = in" holds no token. */
    private static final Pattern TOKEN = Pattern.compile("(?i)(token=)[^\\s&\"']+(?<!\\\\)");

    private Report() {}

    /**
     * {@code about} holds the plugin lists {@code installed} and {@code available} as LNReader keeps them, and the
     * {@code exception} on the error screen when that asks.
     */
    public static void share(JSONObject about, Unlock.Answer then) {
        Native.start("report", () -> {
            try {
                Context app = Shell.context();
                File file = ReportFile.of(app);
                Files.createDirectories(file.getParentFile().toPath());
                String words = text(app, about);
                words = redacted(words.substring(0, Math.min(words.length(), MOST_LETTERS)).replaceAll("\\s+$", ""));
                Files.write(file.toPath(), (words + "\n\n[App-accessible logcat]\n" + logcat(app)).getBytes(StandardCharsets.UTF_8));
                Uri uri = Uri.parse("content://" + app.getPackageName() + ".crash-logs/" + file.getName());
                Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri("LNReader crash logs", uri));
                app.startActivity(Intent.createChooser(send, "Share crash logs").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                then.told(true, "");
            } catch (Exception e) {
                Log.e("LNReaderBlood", "the crash report could not be shared", e);
                then.told(false, e.toString());
            }
        });
    }

    public static String redacted(String s) {
        String words = LIST.matcher(JSON.matcher(s).replaceAll("$1[REDACTED]")).replaceAll("$1[REDACTED]");
        words = QUERY.matcher(HEADER.matcher(words).replaceAll("$1$2[REDACTED]")).replaceAll("$1?[REDACTED]");
        return TOKEN.matcher(words).replaceAll("$1[REDACTED]");
    }

    private static String text(Context app, JSONObject about) throws IOException, PackageManager.NameNotFoundException {
        AppBuild b = AppBuild.of(app);
        PackageInfo me = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
        String exception = about.optString("exception");
        String crash = Crash.pending();
        PackageInfo web = WebView.getCurrentWebViewPackage();
        return String.join("\n",
                "LNReader diagnostic report",
                "Generated: " + Instant.now().truncatedTo(ChronoUnit.MILLIS),
                "",
                "[Application]",
                "Package: " + app.getPackageName(),
                "Version: " + me.versionName + " (" + me.getLongVersionCode() + ")",
                "Build type: " + known(b.type),
                "Commit: " + known(b.commit),
                "Release date: " + known(b.date),
                "JavaScript engine: QuickJS",
                "",
                "[Device]",
                "Operating system: Android " + Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + "; build " + Build.ID + ")",
                "Brand: " + Build.BRAND,
                "Manufacturer: " + Build.MANUFACTURER,
                "Model: " + Build.MODEL + " (" + Build.BOARD + ")",
                "ABIs: " + known(String.join(", ", Build.SUPPORTED_ABIS)),
                "WebView: " + (web == null ? "Unknown" : web.versionName),
                "",
                "[Problematic plugins]",
                problems(list(about, "installed"), list(about, "available")),
                section("Current exception", exception) + section("Previous fatal crash", crash.equals(exception) ? "" : crash)
                        + section("Recent non-fatal errors", Crash.errors()),
                "[Privacy notice]",
                "This report does not intentionally include library data, cookies, plugin settings, or browsing history. "
                        + "Logcat may still contain data written by app or system components; review the file before sending it.");
    }

    /** Ends in a line of its own, so the next heading follows an empty one. */
    private static String section(String title, String words) { return words.isEmpty() ? "" : "\n[" + title + "]\n" + words + "\n"; }

    private static String known(String s) { return s.isEmpty() ? "Unknown" : s; }

    /** As LNReader, a list that cannot be read counts as empty: the report matters more. */
    private static JSONArray list(JSONObject plugins, String which) {
        try {
            return new JSONArray(plugins.getString(which));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static String problems(JSONArray installed, JSONArray available) {
        Map<String, String> versions = new HashMap<>();
        for (int i = 0; i < available.length(); i++) {
            JSONObject p = available.optJSONObject(i);
            if (p != null) versions.put(p.optString("id"), p.optString("version"));
        }
        List<String> out = new ArrayList<>();
        for (int i = 0; i < installed.length(); i++) {
            JSONObject p = installed.optJSONObject(i);
            if (p == null) continue;
            String version = versions.get(p.optString("id"));
            List<String> wrong = new ArrayList<>();
            if (p.optBoolean("hasUpdate")) wrong.add("Update available");
            if (!versions.isEmpty() && version == null) wrong.add("Not present in the latest repository snapshot");
            if (wrong.isEmpty()) continue;
            out.add("- " + p.optString("name") + " (" + p.optString("id") + ", " + p.optString("lang") + ")\n  Installed: "
                    + p.optString("version") + (version == null || version.isEmpty() ? "" : " / Available: " + version)
                    + "\n  Status: " + String.join(", ", wrong));
        }
        return out.isEmpty() ? "None detected." : String.join("\n", out);
    }

    private static String logcat(Context app) throws IOException {
        File out = File.createTempFile("lnreader-logcat-", ".tmp", app.getCacheDir());
        try {
            Process p = new ProcessBuilder("logcat", "-d", "-t", "2000", "-v", "year", "-v", "zone", "*:E")
                    .redirectErrorStream(true).redirectOutput(out).start();
            if (!p.waitFor(2, TimeUnit.SECONDS)) p.destroyForcibly();
            return tail(out);
        } catch (IOException | InterruptedException e) {
            return "Logcat unavailable: " + e.getMessage();
        } finally {
            Files.deleteIfExists(out.toPath());
        }
    }

    private static String tail(File file) throws IOException {
        try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
            long size = in.length();
            if (size == 0) return "No accessible logcat entries.";
            byte[] last = new byte[(int) Math.min(size, MOST_LOG)];
            in.seek(size - last.length);
            in.readFully(last);
            String words = redacted(new String(last, StandardCharsets.UTF_8));
            return size > MOST_LOG ? "[Older logcat entries truncated]\n" + words : words;
        }
    }
}
