package io.github.ribattrw.lnreaderblood.network;

import android.content.Intent;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** What Blood asks of this part: {@code bridge.call("network.name", bytes)} arrives here. */
public final class Calls {
    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = text(arg);
        switch (name) {
            case "send": return Http.send(arg);
            case "download": return bytes(Http.download(arg));
            case "decode": return decode(arg);
            case "user_agent": return bytes(Settings.userAgent());
            case "set_user_agent": Settings.setUserAgent(text); return new byte[0];
            case "site_checks": return bytes(Settings.siteChecks() ? "1" : "0");
            case "set_site_checks": Settings.setSiteChecks(text.equals("1")); return new byte[0];
            case "dns_provider": return bytes(Integer.toString(Settings.dnsProvider()));
            case "set_dns_provider": Settings.setDnsProvider(Integer.parseInt(text)); return new byte[0];
            case "desk": return bytes(Desk.ask(new JSONObject(text)).toString());
            case "open_page": open(text); return new byte[0];
            case "kept": return bytes(Settings.kept(text));
            default: throw new IllegalArgumentException("the network part has no " + name);
        }
    }

    static String text(byte[] b) { return new String(b, StandardCharsets.UTF_8); }

    static byte[] bytes(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    private static byte[] decode(byte[] arg) throws Exception {
        Frame f = new Frame(arg);
        String charset = f.head.getString("charset");
        return charset.isEmpty() ? f.body : bytes(new String(f.body, Charset.forName(charset)));
    }

    private static void open(String asked) {
        Front.open(new Intent().putExtra(WebActivity.ASKED, asked), WebActivity.class);
    }
}
