package io.github.ribattrw.lnreaderblood.plugins;

import android.icu.math.BigDecimal;
import android.icu.text.Collator;
import android.icu.text.CompactDecimalFormat;
import android.icu.text.DateFormat;
import android.icu.text.DecimalFormat;
import android.icu.text.NumberFormat;
import android.icu.text.NumberingSystem;
import android.icu.text.RuleBasedCollator;
import android.icu.text.SimpleDateFormat;
import android.icu.util.Calendar;
import android.icu.util.Currency;
import android.icu.util.TimeZone;
import android.icu.util.ULocale;
import java.text.AttributedCharacterIterator;
import java.text.Format;
import java.util.Date;
import java.util.HashMap;
import java.util.IllformedLocaleException;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * JavaScript's {@code Intl} for plugins, asked by {@code runtime/intl.js}. LNReader's engine, Hermes, puts
 * the same questions to the same Android library.
 */
final class Words {
    /** One collator per thread and setup: making one costs far more than using it, and none may be shared. */
    private static final ThreadLocal<Map<String, Collator>> ORDERS = ThreadLocal.withInitial(HashMap::new);
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private Words() {}

    // ---- languages ----

    private static ULocale tag(String s) {
        try {
            return new ULocale.Builder().setLanguageTag(s).build();
        } catch (IllformedLocaleException e) {
            throw new IllegalArgumentException("Incorrect locale information provided");
        }
    }

    /** The first asked language that Android has, or the phone's own. */
    private static ULocale found(JSONObject ask) throws JSONException {
        JSONArray asked = ask.optJSONArray("locales");
        for (int i = 0; asked != null && i < asked.length(); i++) {
            ULocale one = tag(asked.getString(i));
            ULocale plain = new ULocale.Builder().setLocale(one).clearExtensions().build();
            boolean[] none = new boolean[1];
            ULocale best = ULocale.acceptLanguage(new ULocale[] {plain}, ULocale.getAvailableLocales(), none);
            if (none[0] || best == null) continue;
            ULocale.Builder kept = new ULocale.Builder().setLocale(best);
            for (String key : new String[] {"ca", "nu", "hc"}) {
                String value = one.getUnicodeLocaleType(key);
                if (value != null) kept.setUnicodeLocaleKeyword(key, value);
            }
            return kept.build();
        }
        return ULocale.getDefault(ULocale.Category.FORMAT);
    }

    static String locale(JSONObject ask) throws JSONException { return found(ask).toLanguageTag(); }

    static String letterCase(JSONObject ask) throws JSONException {
        java.util.Locale in = java.util.Locale.forLanguageTag(ask.getString("locale"));
        String text = ask.getString("text");
        return ask.getString("op").equals("upper") ? text.toUpperCase(in) : text.toLowerCase(in);
    }

    // ---- order ----

    /** Two texts stand in the order of their keys, compared as texts. */
    static String sortKey(JSONObject ask) throws JSONException {
        String text = ask.getString("text");
        ask.remove("text");
        String setup = ask.toString();
        Collator order = ORDERS.get().get(setup);
        if (order == null) {
            order = order(ask);
            ORDERS.get().put(setup, order);
        }
        return hex(order.getCollationKey(text).toByteArray());
    }

    static JSONArray sortKeys(JSONArray texts) throws JSONException {
        Collator order = order(new JSONObject());
        JSONArray out = new JSONArray();
        for (int i = 0; i < texts.length(); i++) out.put(hex(order.getCollationKey(texts.getString(i)).toByteArray()));
        return out;
    }

    private static Collator order(JSONObject ask) throws JSONException {
        RuleBasedCollator c = (RuleBasedCollator) Collator.getInstance(found(ask)).cloneAsThawed();
        c.setDecomposition(Collator.CANONICAL_DECOMPOSITION);
        switch (ask.optString("sensitivity", "variant")) {
            case "base": c.setStrength(Collator.PRIMARY); break;
            case "accent": c.setStrength(Collator.SECONDARY); break;
            case "case": c.setStrength(Collator.PRIMARY); c.setCaseLevel(true); break;
            default: c.setStrength(Collator.TERTIARY);
        }
        c.setNumericCollation(ask.optBoolean("numeric"));
        c.setAlternateHandlingShifted(ask.optBoolean("ignorePunctuation"));
        switch (ask.optString("caseFirst", "false")) {
            case "upper": c.setUpperCaseFirst(true); break;
            case "lower": c.setLowerCaseFirst(true); break;
            default: break;
        }
        return c;
    }

    private static String hex(byte[] b) {
        char[] out = new char[b.length * 2];
        for (int i = 0; i < b.length; i++) {
            out[2 * i] = HEX[(b[i] >> 4) & 15];
            out[2 * i + 1] = HEX[b[i] & 15];
        }
        return new String(out);
    }

    // ---- dates ----

    static JSONObject date(JSONObject ask) throws JSONException {
        return parts(format(ask).formatToCharacterIterator(new Date((long) ask.getDouble("at"))));
    }

    static JSONObject dateOptions(JSONObject ask) throws JSONException {
        DateFormat f = format(ask);
        ULocale in = found(ask);
        String calendar = f.getCalendar().getType();
        return new JSONObject()
                .put("locale", in.toLanguageTag())
                .put("calendar", calendar.equals("gregorian") ? "gregory" : calendar)
                .put("numberingSystem", NumberingSystem.getInstance(in).getName())
                .put("timeZone", f.getTimeZone().getID());
    }

    private static DateFormat format(JSONObject ask) throws JSONException {
        ULocale in = found(ask);
        JSONObject o = ask.getJSONObject("options");
        if (o.has("calendar") || o.has("numberingSystem")) {
            ULocale.Builder b = new ULocale.Builder().setLocale(in);
            if (o.has("calendar")) b.setUnicodeLocaleKeyword("ca", o.getString("calendar"));
            if (o.has("numberingSystem")) b.setUnicodeLocaleKeyword("nu", o.getString("numberingSystem"));
            in = b.build();
        }
        DateFormat f;
        if (o.has("dateStyle") || o.has("timeStyle")) {
            int day = style(o.optString("dateStyle")), time = style(o.optString("timeStyle"));
            DateFormat plain = time < 0 ? DateFormat.getDateInstance(day, in)
                    : day < 0 ? DateFormat.getTimeInstance(time, in) : DateFormat.getDateTimeInstance(day, time, in);
            // Hermes hands the pattern back as a list of wanted fields, which moves marks in some languages.
            f = DateFormat.getPatternInstance(((SimpleDateFormat) plain).toLocalizedPattern(), in);
        } else {
            f = DateFormat.getPatternInstance(fields(o), in);
        }
        String zone = o.optString("timeZone");
        f.setTimeZone(zone.isEmpty() ? TimeZone.getDefault() : zone(zone));
        return f;
    }

    private static TimeZone zone(String asked) {
        for (String id : TimeZone.getAvailableIDs()) if (id.equalsIgnoreCase(asked)) return TimeZone.getTimeZone(id);
        throw new IllegalArgumentException("Invalid time zone specified: " + asked);
    }

    private static int style(String said) {
        switch (said) {
            case "": return -1;
            case "full": return DateFormat.FULL;
            case "long": return DateFormat.LONG;
            case "medium": return DateFormat.MEDIUM;
            case "short": return DateFormat.SHORT;
            default: throw new IllegalArgumentException("Invalid style: " + said);
        }
    }

    /** The options as Android's list of wanted fields. */
    private static String fields(JSONObject o) {
        StringBuilder s = new StringBuilder();
        s.append(text(o.optString("weekday"), "EEE", "EEEE", "EEEEE"));
        s.append(text(o.optString("era"), "G", "GGGG", "GGGGG"));
        s.append(digits(o.optString("year"), "yyyy", "yy"));
        String month = o.optString("month");
        s.append(text(month, "MMM", "MMMM", "MMMMM")).append(digits(month, "M", "MM"));
        s.append(digits(o.optString("day"), "d", "dd"));
        s.append(text(o.optString("dayPeriod"), "B", "BBBB", "BBBBB"));
        String cycle = o.optString("hourCycle");
        String h = o.has("hour12") ? (o.optBoolean("hour12") ? "h" : "H")
                : cycle.equals("h12") ? "h" : cycle.equals("h23") ? "H" : cycle.equals("h11") ? "K" : cycle.equals("h24") ? "k" : "j";
        s.append(digits(o.optString("hour"), h, h + h));
        s.append(digits(o.optString("minute"), "m", "mm"));
        s.append(digits(o.optString("second"), "s", "ss"));
        for (int i = o.optInt("fractionalSecondDigits"); i > 0; i--) s.append('S');
        s.append(text(o.optString("timeZoneName"), "z", "zzzz", "z"));
        return s.toString();
    }

    private static String text(String said, String small, String large, String narrow) {
        return said.equals("short") ? small : said.equals("long") ? large : said.equals("narrow") ? narrow : "";
    }

    private static String digits(String said, String plain, String two) {
        return said.equals("numeric") ? plain : said.equals("2-digit") ? two : "";
    }

    // ---- numbers ----

    static JSONObject number(JSONObject ask) throws JSONException {
        ULocale in = found(ask);
        JSONObject o = ask.getJSONObject("options");
        NumberFormat f;
        String style = o.optString("style", "decimal");
        int least = 0, most = 3;
        if (o.optString("notation").equals("compact")) {
            f = CompactDecimalFormat.getInstance(in, o.optString("compactDisplay").equals("long")
                    ? CompactDecimalFormat.CompactStyle.LONG : CompactDecimalFormat.CompactStyle.SHORT);
            most = -1;
        } else if (style.equals("percent")) {
            f = NumberFormat.getPercentInstance(in);
            most = 0;
        } else if (style.equals("currency")) {
            Currency c = Currency.getInstance(o.getString("currency"));
            f = NumberFormat.getInstance(in, NumberFormat.CURRENCYSTYLE);
            f.setCurrency(c);
            least = most = c.getDefaultFractionDigits();
        } else {
            f = NumberFormat.getNumberInstance(in);
        }
        if (o.has("minimumIntegerDigits")) f.setMinimumIntegerDigits(o.getInt("minimumIntegerDigits"));
        if (f instanceof DecimalFormat && (o.has("minimumSignificantDigits") || o.has("maximumSignificantDigits"))) {
            DecimalFormat d = (DecimalFormat) f;
            d.setSignificantDigitsUsed(true);
            d.setMinimumSignificantDigits(o.optInt("minimumSignificantDigits", 1));
            d.setMaximumSignificantDigits(o.optInt("maximumSignificantDigits", 21));
        } else if (most >= 0) {
            int low = o.optInt("minimumFractionDigits", Math.min(least, o.optInt("maximumFractionDigits", least)));
            f.setMinimumFractionDigits(low);
            f.setMaximumFractionDigits(o.optInt("maximumFractionDigits", Math.max(most, low)));
        }
        // JavaScript rounds halves away from zero, Android to the even digit.
        f.setRoundingMode(BigDecimal.ROUND_HALF_UP);
        if (o.has("useGrouping")) f.setGroupingUsed(!o.getString("useGrouping").equals("false"));
        String value = ask.getString("value");
        Object n;
        try {
            n = new java.math.BigDecimal(value);
        } catch (NumberFormatException e) {
            n = Double.valueOf(value); // "NaN", "Infinity" and "-Infinity" read the same in Java.
        }
        return parts(f.formatToCharacterIterator(n));
    }

    // ---- parts ----

    private static JSONObject parts(AttributedCharacterIterator it) throws JSONException {
        JSONArray all = new JSONArray();
        StringBuilder s = new StringBuilder();
        for (char c = it.first(); c != AttributedCharacterIterator.DONE; ) {
            int end = it.getRunLimit();
            String type = "literal";
            for (AttributedCharacterIterator.Attribute a : it.getAttributes().keySet()) {
                String named = named((Format.Field) a);
                // A group mark lies inside the whole number, and the mark is what JavaScript calls it.
                if (!type.equals("group")) type = named;
            }
            s.setLength(0);
            for (; it.getIndex() < end; c = it.next()) s.append(c);
            all.put(new JSONObject().put("type", type).put("value", s.toString()));
        }
        return new JSONObject().put("parts", all);
    }

    private static String named(Format.Field f) {
        if (f == DateFormat.Field.YEAR) return "year";
        if (f == DateFormat.Field.MONTH) return "month";
        if (f == DateFormat.Field.DAY_OF_MONTH) return "day";
        if (f == DateFormat.Field.DAY_OF_WEEK) return "weekday";
        if (f == DateFormat.Field.ERA) return "era";
        if (f == DateFormat.Field.AM_PM) return "dayPeriod";
        if (f == DateFormat.Field.HOUR0 || f == DateFormat.Field.HOUR1 || f == DateFormat.Field.HOUR_OF_DAY0
                || f == DateFormat.Field.HOUR_OF_DAY1) return "hour";
        if (f == DateFormat.Field.MINUTE) return "minute";
        if (f == DateFormat.Field.SECOND) return "second";
        if (f == DateFormat.Field.MILLISECOND) return "fractionalSecond";
        if (f == DateFormat.Field.TIME_ZONE) return "timeZoneName";
        if (f == NumberFormat.Field.INTEGER) return "integer";
        if (f == NumberFormat.Field.FRACTION) return "fraction";
        if (f == NumberFormat.Field.DECIMAL_SEPARATOR) return "decimal";
        if (f == NumberFormat.Field.GROUPING_SEPARATOR) return "group";
        if (f == NumberFormat.Field.CURRENCY) return "currency";
        if (f == NumberFormat.Field.PERCENT) return "percentSign";
        if (f == NumberFormat.Field.SIGN) return "minusSign";
        return "literal";
    }
}
