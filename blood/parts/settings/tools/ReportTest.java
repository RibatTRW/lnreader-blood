import io.github.ribattrw.lnreaderblood.settings.Report;

/** The build runs this: what the shared crash report hides, and what it leaves readable. */
final class ReportTest {
    private static final String[][] ROWS = {
        {"Authorization: Bearer secret\nCookie=secret\nmessage", "Authorization: [REDACTED]\nCookie=[REDACTED]\nmessage"},
        {"Request failed: https://example.com/chapter?id=12&token=secret", "Request failed: https://example.com/chapter?[REDACTED]"},
        {"{\"access_token\":\"secret\",\"token_type\":\"Bearer\",\"refreshToken\" : \"a\\\"secret\"}",
                "{\"access_token\":\"[REDACTED]\",\"token_type\":\"Bearer\",\"refreshToken\" : \"[REDACTED]\"}"},
        {"{\"headers\":{\"Authorization\":\"Bearer secret\",\"Cookie\":\"a=secret\"},\"status\":401}",
                "{\"headers\":{\"Authorization\":\"[REDACTED]\",\"Cookie\":\"[REDACTED]\"},\"status\":401}"},
        {"{\"body\":\"{\\\"accessToken\\\":\\\"a\\\\\\\"secret\\\",\\\"meta\\\":null}\"}",
                "{\"body\":\"{\\\"accessToken\\\":\\\"[REDACTED]\\\",\\\"meta\\\":null}\"}"},
        {"{\"url\":\"https:\\/\\/example.com\\/a?access_token=secret\",\"status\":401}",
                "{\"url\":\"https:\\/\\/example.com\\/a?[REDACTED]\",\"status\":401}"},
        {"{\"access_token\":\"secr\nmessage", "{\"access_token\":\"[REDACTED]\nmessage"},
        {"Unexpected token \"<\" in {\"error\":\"token expired\"}", "Unexpected token \"<\" in {\"error\":\"token expired\"}"},
    };

    public static void main(String[] args) {
        for (String[] row : ROWS) {
            String got = Report.redacted(row[0]);
            if (!got.equals(row[1])) throw new AssertionError("the crash report made of\n" + row[0] + "\nthis\n" + got + "\nand not\n" + row[1]);
        }
    }
}
