package io.github.ribattrw.lnreaderblood.cloud_backup;

import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;

/** What Blood asks of this part: {@code bridge.call("cloud_backup.name", bytes)} arrives here. */
public final class Calls {
    /** What jobs answered, until the screen takes it: an event carries only a job's number. */
    private static final Map<String, byte[]> ANSWERS = new ConcurrentHashMap<>();
    private static final AtomicInteger jobs = new AtomicInteger();

    private Calls() {}

    public static byte[] call(String name, byte[] arg) throws Exception {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "start": Native.start("cloud backup", () -> done(Native.call("cloud_backup.job", arg))); break;
            case "take": {
                byte[] out = ANSWERS.remove(text);
                if (out == null) throw new IllegalArgumentException("no job " + text);
                return out;
            }
            case "begin": return bytes(Integer.toString(Transfer.begin(new JSONObject(text))));
            case "wait": return bytes(Transfer.look(Integer.parseInt(text)));
            case "stop": Transfer.stop(Integer.parseInt(text)); break;
            case "keep_secret": {
                JSONObject ask = new JSONObject(text);
                Secrets.keep(ask.getString("key"), ask.getString("value"));
                break;
            }
            case "secret": return bytes(Secrets.read(text));
            case "drop_secret": Secrets.drop(text); break;
            case "sign_in": AccountActivity.open(); break;
            case "account": return bytes(Account.email());
            case "sign_out": Account.forget(); break;
            case "token": return bytes(Account.token(text));
            default: throw new IllegalArgumentException("the cloud backup part has no " + name);
        }
        return new byte[0];
    }

    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    /** Hands a finished job to the screen. */
    static void done(byte[] job) {
        String number = Integer.toString(jobs.incrementAndGet());
        ANSWERS.put(number, job);
        Shell.post(Shell.CLOUD, bytes(number));
    }
}
