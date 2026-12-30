package io.github.ribattrw.lnreaderblood.words;

import android.icu.text.DateFormat;
import android.icu.text.SimpleDateFormat;
import android.icu.util.TimeZone;
import android.icu.util.ULocale;
import android.os.LocaleList;
import java.nio.charset.StandardCharsets;
import java.util.Date;

/** Answers {@code words.*} from Android. */
public final class Calls {
    private static String made = "";
    private static DateFormat format;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "device": return bytes(LocaleList.getDefault().get(0).toLanguageTag());
            case "short_date": {
                int space = text.indexOf(' ');
                return bytes(shortDate(text.substring(space + 1), Long.parseLong(text.substring(0, space))));
            }
            default: throw new IllegalArgumentException("words has no " + name);
        }
    }

    private static byte[] bytes(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    /** Making a format costs far more than using one, and lists show many dates in a row. */
    private static synchronized String shortDate(String tag, long ms) {
        String wanted = TimeZone.getDefault().getID() + " " + tag;
        if (!wanted.equals(made)) {
            format = shortFormat(tag);
            made = wanted;
        }
        return format.format(new Date(ms));
    }

    /**
     * The steps of {@code Intl.DateTimeFormat(tag, {dateStyle: 'short'})} in Hermes, LNReader's
     * JavaScript engine. It hands Android's short pattern back to Android as a list of wanted fields,
     * which changes the order or the marks in some languages. Throws for a tag that is no language.
     */
    private static DateFormat shortFormat(String tag) {
        ULocale asked = new ULocale.Builder().setLanguageTag(tag).build();
        ULocale plain = new ULocale.Builder().setLocale(asked).clearExtensions().build();
        boolean[] none = new boolean[1];
        ULocale found = ULocale.acceptLanguage(new ULocale[] {plain}, ULocale.getAvailableLocales(), none);
        if (none[0] || found == null) {
            found = ULocale.getDefault(ULocale.Category.FORMAT);
        } else {
            ULocale.Builder kept = new ULocale.Builder().setLocale(found);
            for (String key : new String[] {"ca", "nu"}) {
                String value = asked.getUnicodeLocaleType(key);
                if (value != null) kept.setUnicodeLocaleKeyword(key, value);
            }
            found = kept.build();
        }
        String fields = ((SimpleDateFormat) DateFormat.getDateInstance(DateFormat.SHORT, found)).toLocalizedPattern();
        return DateFormat.getPatternInstance(fields, found);
    }
}
