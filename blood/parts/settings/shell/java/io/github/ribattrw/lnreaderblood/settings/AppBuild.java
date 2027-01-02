package io.github.ribattrw.lnreaderblood.settings;

import android.content.Context;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/** What build.sh wrote about this build. */
final class AppBuild {
    /** Empty where build.sh could not tell, as in a source archive without Git. */
    final String type, commit, date;

    private AppBuild(String type, String commit, String date) { this.type = type; this.commit = commit; this.date = date; }

    static AppBuild of(Context app) throws IOException {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(
                app.getAssets().open("settings_build.txt"), StandardCharsets.UTF_8))) {
            return new AppBuild(line(in), line(in), line(in));
        }
    }

    private static String line(BufferedReader in) throws IOException {
        String s = in.readLine();
        return s == null ? "" : s;
    }

    /** The version as LNReader's About page words it. */
    static String about(Context app, String version) throws IOException {
        AppBuild b = of(app);
        if (b.type.isEmpty() || b.commit.isEmpty() || b.date.isEmpty()) return "Custom build " + version;
        String words = b.type + " " + version + " (" + b.date + ")";
        return b.type.equals("Release") ? words : words + " Commit: " + b.commit;
    }

    /** What follows the version on LNReader's error screen. */
    String made() { return (type.isEmpty() ? "Custom build" : type) + (commit.isEmpty() ? "" : " · " + commit); }
}
