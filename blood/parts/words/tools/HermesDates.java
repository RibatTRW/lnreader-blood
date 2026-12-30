import com.facebook.hermes.intl.DateTimeFormat;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Prints LNReader's short dates: the times to write, then the languages, come as arguments. */
public final class HermesDates {
    public static void main(String[] args) {
        Map<String, Object> options = new HashMap<>(); // The class refuses any other kind of map.
        options.put("dateStyle", "short");
        for (String tag : args[1].split(",")) {
            StringBuilder line = new StringBuilder();
            for (String ms : args[0].split(",")) {
                String day;
                try {
                    day = new DateTimeFormat(Collections.singletonList(tag), options).format(Double.parseDouble(ms));
                } catch (Exception e) {
                    // LNReader then writes dayjs's "L", which is this in English, the language of an unknown tag.
                    day = new SimpleDateFormat("MM/dd/yyyy", Locale.US).format(Long.parseLong(ms));
                }
                line.append(line.length() == 0 ? "" : " | ").append(day);
            }
            System.out.println(tag + "\t" + line);
        }
    }
}
