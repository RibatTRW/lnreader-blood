package io.github.ribattrw.lnreaderblood.network;

import android.content.Context;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.io.PushbackInputStream;
import java.net.InetAddress;
import java.net.MalformedURLException;
import java.net.URL;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.zip.GZIPInputStream;
import okhttp3.Cache;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.CookieJar;
import okhttp3.Headers;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.dnsoverhttps.DnsOverHttps;
import okhttp3.internal.http.HttpHeaders;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Sends what Blood has shaped, over the library LNReader uses. What it means is decided in Blood. */
public final class Http {
    private static final long CACHE = 10L << 20;
    /** LNReader names a local file so; its answers show it. */
    private static final String FILES = "http://filesystem.local";
    /** What LNReader says when a request is given up before its answer began. */
    private static final String CANCELED = "Fetch request has been canceled";
    private static final String ASSETS = "/android_asset/";
    /** How long a cover waits for its site or for the DNS provider. LNReader has no limit, but here few load at once. */
    private static final int PATIENCE = 15;

    /** Read once: a new choice waits for the next start, as in LNReader. */
    private static volatile int provider;
    private static OkHttpClient pages;
    private static OkHttpClient files;
    private static OkHttpClient pictures;

    private Http() {}

    static void start(Context context) { provider = Settings.dnsProvider(context); }

    private static OkHttpClient.Builder plain() {
        return new OkHttpClient.Builder().connectTimeout(0, TimeUnit.MILLISECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS).writeTimeout(0, TimeUnit.MILLISECONDS);
    }

    private static synchronized OkHttpClient pages() throws IOException {
        if (pages == null) prepare();
        return pages;
    }

    /** For files: their own line, and neither a limit in time nor one in size. */
    public static synchronized OkHttpClient files() throws IOException {
        if (files == null) prepare();
        return files;
    }

    private static synchronized OkHttpClient pictures() throws IOException {
        if (pictures == null) prepare();
        return pictures;
    }

    private static void prepare() throws IOException {
        OkHttpClient.Builder b = plain().cookieJar(new Cookies())
                .cache(new Cache(new File(Shell.context().getCacheDir(), "http-cache"), CACHE));
        String servers = Native.ask("network.dns_servers", Integer.toString(provider));
        if (!servers.isEmpty()) b.dns(resolver(servers, plain().build()));
        OkHttpClient first = b.build();
        // Each has its own line of at most five requests per site, so downloads never hold up a page.
        files = first.newBuilder().dispatcher(new okhttp3.Dispatcher()).build();
        OkHttpClient.Builder p = first.newBuilder().connectTimeout(PATIENCE, TimeUnit.SECONDS).readTimeout(PATIENCE, TimeUnit.SECONDS);
        // No limit of the client itself reaches into its search for the site's address.
        if (!servers.isEmpty()) {
            // Each search is two requests to the provider, and the limit does not run while one waits in line.
            okhttp3.Dispatcher line = new okhttp3.Dispatcher();
            line.setMaxRequestsPerHost(line.getMaxRequests());
            p.dns(resolver(servers, plain().dispatcher(line).callTimeout(PATIENCE, TimeUnit.SECONDS).build()));
        }
        pictures = p.build();
        pages = first;
    }

    /** Asks the provider at its own addresses through {@code client}, which has no cookies and no cache. */
    private static DnsOverHttps resolver(String servers, OkHttpClient client) throws UnknownHostException {
        try {
            JSONObject told = new JSONObject(servers);
            JSONArray given = told.getJSONArray("addresses");
            List<InetAddress> addresses = new ArrayList<>();
            for (int i = 0; i < given.length(); i++) addresses.add(InetAddress.getByName(given.getString(i)));
            return new DnsOverHttps.Builder().client(client)
                    .url(HttpUrl.get(told.getString("url"))).bootstrapDnsHosts(addresses).build();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Headers headers(JSONArray given) throws JSONException {
        Headers.Builder b = new Headers.Builder();
        for (int i = 0; i < given.length(); i++) {
            b.add(given.getJSONObject(i).getString("name"), given.getJSONObject(i).getString("value"));
        }
        return b.build();
    }

    static byte[] send(byte[] arg) throws JSONException, InterruptedException {
        Frame f = new Frame(arg);
        JSONObject told = new JSONObject();
        byte[] body = new byte[0];
        boolean local;
        Request request;
        String redirect = f.head.getString("redirect");
        try {
            URL url = new URL(f.head.getString("url"));
            local = url.getProtocol().equals("file");
            request = request(f, HttpUrl.get(local ? FILES + url.getPath() : url.toString()));
        } catch (MalformedURLException e) {
            return refused("Call to function 'NativeRequest.start' has been rejected.\n\u2192 Caused by: The 2nd argument cannot"
                    + " be cast to type class java.net.URL (received class java.lang.String)\n\u2192 Caused by: " + e);
        } catch (IllegalArgumentException e) {
            return refused("Call to function 'NativeRequest.start' has been rejected.\n\u2192 Caused by: " + e);
        }
        if (local) return local(request);
        try {
            OkHttpClient.Builder b = pages().newBuilder();
            if (!f.head.getBoolean("cookies")) b.cookieJar(CookieJar.NO_COOKIES);
            if (!redirect.equals("follow")) b.followRedirects(false).followSslRedirects(false);
            long most = f.head.getLong("timeout_ms");
            b.callTimeout(most, TimeUnit.MILLISECONDS);
            Call call = b.build().newCall(request);
            try (Response r = wait(call)) {
                if (r.isRedirect() && redirect.equals("error")) {
                    return refused("Redirect is not allowed when redirect mode is 'error'");
                }
                describe(told, r);
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try {
                    copy(r.body().byteStream(), out);
                } catch (IOException e) {
                    told.put("broken", e.toString());
                }
                body = out.toByteArray();
            }
        } catch (InterruptedIOException late) {
            return refused(late.getMessage() != null && late.getMessage().equals("timeout") ? CANCELED : late.toString());
        } catch (IOException | RuntimeException e) {
            return refused(e.toString());
        }
        return Frame.of(told, body);
    }

    /** A cover's bytes as they arrive, asked for as LNReader's picture library asks. The caller closes them. */
    public static InputStream picture(String url) throws IOException {
        // A phone's name may hold letters that no header can carry.
        String agent = System.getProperty("http.agent", "").replaceAll("[^\\t\\x20-\\x7e]", "?");
        Response r = pictures().newCall(new Request.Builder().url(url).header("User-Agent", agent).build()).execute();
        if (r.isSuccessful()) return r.body().byteStream();
        r.close();
        throw new IOException("status " + r.code());
    }

    /** In the words LNReader's plugins get to see, which some of them show or match. */
    private static byte[] refused(String why) throws JSONException {
        return Frame.of(new JSONObject().put("error", why), new byte[0]);
    }

    private static Request request(Frame f, HttpUrl url) throws JSONException {
        Headers headers = headers(f.head.getJSONArray("headers"));
        String method = f.head.getString("method");
        String type = headers.get("Content-Type");
        MediaType media = type == null ? null : MediaType.parse(type);
        RequestBody body = null;
        // The library refuses these three without a body, which JavaScript's fetch allows.
        boolean needs = method.equals("POST") || method.equals("PUT") || method.equals("PATCH");
        if (f.head.getBoolean("has_body") || needs) body = RequestBody.create(f.body, media);
        Request.Builder b = new Request.Builder().url(url).headers(headers).method(method, body);
        if (headers.get("Accept-Encoding") == null) b.header("Accept-Encoding", "zstd, br, gzip");
        return b.build();
    }

    /** Through the library's own queue, which lets five requests at a time reach one site. */
    private static Response wait(Call call) throws IOException, InterruptedException {
        CompletableFuture<Response> answer = new CompletableFuture<>();
        call.enqueue(new Callback() {
            @Override public void onFailure(Call c, IOException e) { answer.completeExceptionally(e); }
            @Override public void onResponse(Call c, Response r) { answer.complete(r); }
        });
        try {
            return answer.get();
        } catch (InterruptedException e) {
            call.cancel();
            throw e;
        } catch (ExecutionException e) {
            throw (IOException) e.getCause();
        }
    }

    private static void describe(JSONObject told, Response r) throws JSONException {
        JSONArray headers = new JSONArray();
        for (int i = 0; i < r.headers().size(); i++) {
            headers.put(new JSONObject().put("name", r.headers().name(i)).put("value", r.headers().value(i)));
        }
        told.put("status", r.code()).put("status_text", r.message()).put("url", r.request().url().toString())
                .put("redirected", r.isRedirect()).put("headers", headers).put("has_body", HttpHeaders.promisesBody(r));
    }

    /** Only an address the caller wrote as {@code file:} comes here; a site cannot redirect to one. */
    private static byte[] local(Request request) throws JSONException {
        String path = request.url().toString().substring(FILES.length());
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int status = 200;
        String text = "OK";
        try (InputStream in = path.startsWith(ASSETS)
                ? Shell.context().getAssets().open(path.substring(ASSETS.length())) : new FileInputStream(path)) {
            copy(in, out);
        } catch (IOException e) {
            status = 404;
            text = "File not found";
            out.reset();
            byte[] words = Calls.bytes(text);
            out.write(words, 0, words.length);
        }
        return Frame.of(new JSONObject().put("status", status).put("status_text", text)
                .put("url", request.url().toString()).put("has_body", false), out.toByteArray());
    }

    /** Empty when the file was written, otherwise why not. */
    static String download(byte[] arg) throws JSONException, InterruptedException {
        Frame f = new Frame(arg);
        String path = f.head.getString("path");
        try {
            Request.Builder b = new Request.Builder().url(f.head.getString("url"))
                    .headers(headers(f.head.getJSONArray("headers")));
            if (!f.head.getString("method").equalsIgnoreCase("get") && f.head.getBoolean("has_body")) {
                b.post(RequestBody.create(f.body, null));
            }
            CompletableFuture<String> end = new CompletableFuture<>();
            Call call = files().newBuilder().callTimeout(f.head.getLong("timeout_ms"), TimeUnit.MILLISECONDS).build()
                    .newCall(b.build());
            call.enqueue(new Callback() {
                @Override public void onFailure(Call c, IOException e) { end.complete(why(e, "Download failed")); }

                // The copy runs here, so a file still counts as one of its site's five while it arrives.
                @Override public void onResponse(Call c, Response r) {
                    try (Response answer = r) {
                        end.complete(answer.isSuccessful() ? save(answer, path) : "Failed to download: " + answer.code());
                    }
                }
            });
            try {
                return end.get();
            } catch (InterruptedException e) {
                call.cancel();
                throw e;
            }
        } catch (IOException | RuntimeException | ExecutionException e) {
            return why(e, "Download error");
        }
    }

    private static String save(Response r, String path) {
        try (InputStream in = opened(r.body().byteStream()); OutputStream out = new FileOutputStream(path)) {
            copy(in, out);
            return "";
        } catch (IOException | RuntimeException e) {
            return why(e, "Download error");
        }
    }

    private static String why(Exception e, String otherwise) {
        return e.getMessage() == null ? otherwise : e.getMessage();
    }

    /** By its first bytes, not its headers: asked for gzip by name, the library leaves it packed. */
    private static InputStream opened(InputStream raw) throws IOException {
        PushbackInputStream in = new PushbackInputStream(raw, 2);
        byte[] first = new byte[2];
        int n = in.read(first);
        if (n == -1) return in;
        in.unread(first, 0, n);
        return first[0] == 0x1f && first[1] == (byte) 0x8b ? new GZIPInputStream(in) : in;
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] part = new byte[64 << 10];
        for (int n; (n = in.read(part)) != -1; ) out.write(part, 0, n);
    }
}
