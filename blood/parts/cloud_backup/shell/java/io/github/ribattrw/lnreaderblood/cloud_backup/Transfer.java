package io.github.ribattrw.lnreaderblood.cloud_backup;

import io.github.ribattrw.lnreaderblood.network.Http;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.CookieJar;
import okhttp3.Dispatcher;
import okhttp3.Headers;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okio.BufferedSink;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** One request whose body or answer may be a file of any size. Blood looks at how far it is and can stop it. */
final class Transfer implements Callback {
    /** What an answer's text may take. A list of thousands of backups stays far below. */
    private static final int MOST_TEXT = 16 << 20;
    private static final int MOST_ERROR = 64 << 10;
    /** How long one look waits for news. */
    private static final long LOOK_MS = 250;

    private static final Map<Integer, Transfer> RUNNING = new ConcurrentHashMap<>();
    private static final AtomicInteger count = new AtomicInteger();
    private static OkHttpClient client;

    private final String method;
    /** Where a good answer goes; empty for an answer that is read as text. */
    private final String into;
    private Call call;
    private volatile long moved;
    private volatile long total = -1;
    private JSONObject end;

    private Transfer(JSONObject ask) throws JSONException {
        method = ask.getString("method");
        into = ask.getString("into");
    }

    private static synchronized OkHttpClient client() throws IOException {
        // A line of its own, so that a backup never waits for a site's downloads. A server may think for
        // minutes about a large file before it answers.
        if (client == null) {
            client = Http.files().newBuilder().dispatcher(new Dispatcher()).cookieJar(CookieJar.NO_COOKIES).cache(null)
                    .connectTimeout(30, TimeUnit.SECONDS).readTimeout(5, TimeUnit.MINUTES).writeTimeout(2, TimeUnit.MINUTES).build();
        }
        return client;
    }

    static int begin(JSONObject ask) throws JSONException, IOException {
        Transfer t = new Transfer(ask);
        Headers.Builder headers = new Headers.Builder();
        JSONArray given = ask.getJSONArray("headers");
        for (int i = 0; i < given.length(); i++) {
            headers.addUnsafeNonAscii(given.getJSONObject(i).getString("name"), given.getJSONObject(i).getString("value"));
        }
        Headers all = headers.build();
        Request request = new Request.Builder().url(HttpUrl.get(ask.getString("url"))).headers(all)
                .method(t.method, t.body(ask, all.get("Content-Type"))).build();
        t.call = client().newBuilder().callTimeout(ask.getLong("timeout_ms"), TimeUnit.MILLISECONDS).build().newCall(request);
        int number = count.incrementAndGet();
        RUNNING.put(number, t);
        t.call.enqueue(t);
        return number;
    }

    private RequestBody body(JSONObject ask, String type) throws JSONException {
        MediaType media = type == null ? null : MediaType.parse(type);
        String path = ask.getString("file");
        if (path.isEmpty()) {
            String text = ask.getString("text");
            boolean needs = method.equals("POST") || method.equals("PUT") || method.equals("PATCH");
            // Given as bytes: the library would add a charset to the type of a text, which a signature does not know.
            return text.isEmpty() && !needs ? null : RequestBody.create(text.getBytes(StandardCharsets.UTF_8), media);
        }
        File file = new File(path);
        total = file.length();
        return new RequestBody() {
            @Override public MediaType contentType() { return media; }
            @Override public long contentLength() { return total; }
            @Override public void writeTo(BufferedSink sink) throws IOException {
                // The library sends the body again after a redirect or a broken connection.
                moved = 0;
                try (InputStream in = new FileInputStream(file)) {
                    byte[] part = new byte[64 << 10];
                    for (int n; (n = in.read(part)) != -1; moved += n) sink.write(part, 0, n);
                }
            }
        };
    }

    @Override public void onFailure(Call c, IOException e) { ended(failed(e)); }

    @Override public void onResponse(Call c, Response r) {
        try (Response answer = r) {
            // On some redirects the library goes on with a GET. Its success says nothing about what was asked for.
            Response own = answer;
            while (!own.request().method().equals(method) && own.priorResponse() != null) own = own.priorResponse();
            JSONObject said = new JSONObject().put("status", own.code()).put("reason", own.message());
            if (own != answer) {
                ended(said);
                return;
            }
            InputStream in = answer.body().byteStream();
            if (answer.isSuccessful() && !into.isEmpty()) {
                moved = 0;
                total = answer.body().contentLength();
                save(in);
            } else {
                said.put("text", text(in, answer.isSuccessful()));
            }
            ended(said);
        } catch (IOException | RuntimeException e) {
            ended(failed(e));
        } catch (JSONException e) {
            throw new AssertionError(e);
        }
    }

    private void save(InputStream in) throws IOException {
        try (OutputStream out = new FileOutputStream(into)) {
            byte[] part = new byte[64 << 10];
            for (int n; (n = in.read(part)) != -1; moved += n) out.write(part, 0, n);
        }
    }

    private static String text(InputStream in, boolean good) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[16 << 10];
        for (int n; (n = in.read(part)) != -1; ) {
            out.write(part, 0, n);
            if (!good && out.size() >= MOST_ERROR) break;
            if (out.size() > MOST_TEXT) throw new IOException("The server's answer is too long");
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static JSONObject failed(Exception e) {
        try {
            return new JSONObject().put("late", e instanceof InterruptedIOException && "timeout".equals(e.getMessage()))
                    .put("why", e.getMessage() == null ? e.toString() : e.getMessage());
        } catch (JSONException x) {
            throw new AssertionError(x);
        }
    }

    private synchronized void ended(JSONObject how) {
        if (end == null) end = how;
        notifyAll();
    }

    /** How far it is. The look that sees the end is the last one. */
    static String look(int number) throws JSONException, InterruptedException {
        Transfer t = RUNNING.get(number);
        if (t == null) throw new IllegalArgumentException("no transfer " + number);
        JSONObject said;
        synchronized (t) {
            if (t.end == null) t.wait(LOOK_MS);
            said = t.end;
        }
        if (said != null) RUNNING.remove(number);
        return (said == null ? new JSONObject() : said.put("done", true)).put("moved", t.moved).put("total", t.total).toString();
    }

    static void stop(int number) {
        Transfer t = RUNNING.remove(number);
        if (t != null) t.call.cancel();
    }
}
