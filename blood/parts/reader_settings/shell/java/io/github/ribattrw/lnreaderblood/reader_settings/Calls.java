package io.github.ribattrw.lnreaderblood.reader_settings;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Fragment;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.Layout;
import android.text.TextWatcher;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import io.github.ribattrw.lnreaderblood.Native;
import io.github.ribattrw.lnreaderblood.Shell;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/** What the custom code pages ask of Android: LNReader's own code tools, and a file with code. */
public final class Calls {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private static Tools tools;

    private Calls() {}

    public static byte[] call(String name, byte[] arg) {
        String text = new String(arg, StandardCharsets.UTF_8);
        switch (name) {
            case "tool": MAIN.post(() -> {
                if (tools == null) tools = new Tools();
                tools.ask(text);
            }); break;
            case "plain": MAIN.post(Calls::plain); break;
            case "close": MAIN.post(() -> { unwatch(); close(); }); break;
            case "pick": MAIN.post(() -> pick(text)); break;
            default: throw new IllegalArgumentException("the reader's settings have no " + name);
        }
        return new byte[0];
    }

    /** Keeps the keyboard from changing code. Blood's only editor of several lines always asks for corrections. */
    private static void plain() {
        ViewGroup view = Shell.screen();
        if (view == null) return;
        for (int i = 0; i < view.getChildCount(); i++) {
            if (!(view.getChildAt(i) instanceof EditText)) continue;
            EditText field = (EditText) view.getChildAt(i);
            // A restart loses keys that are on their way and may move the keyboard, which would bring us back here.
            if (quiet(field)) field.getContext().getSystemService(InputMethodManager.class).restartInput(field);
            if (quieted == field) return;
            unwatch();
            quieted = field;
            field.addTextChangedListener(QUIET);
            return;
        }
    }

    /** Makes a field of several lines one for code, and tells whether corrections were on. */
    private static boolean quiet(EditText field) {
        int type = field.getInputType();
        if ((type & InputType.TYPE_TEXT_FLAG_MULTI_LINE) == 0) return false;
        // The code below the field breaks its lines this way too, as all of LNReader's texts and fields do.
        if (field.getBreakStrategy() != Layout.BREAK_STRATEGY_HIGH_QUALITY) field.setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY);
        int still = type & ~InputType.TYPE_TEXT_FLAG_AUTO_CORRECT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
        if (type == still) return false;
        field.setRawInputType(still);
        return true;
    }

    /**
     * Blood turns corrections on, gives the field its words and starts the keyboard, all in one go. Turned off only
     * after that, Android has begun to check the spelling, and the restart loses what is typed meanwhile.
     */
    private static final TextWatcher QUIET = new TextWatcher() {
        @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { quiet(quieted); }
        @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
        @Override public void afterTextChanged(Editable s) {}
    };

    /** The field QUIET listens to. Blood uses one field for every page, so leaving the code has to let go of it. */
    private static EditText quieted;

    private static void unwatch() {
        if (quieted != null) {
            quieted.removeTextChangedListener(QUIET);
            quieted.setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE);
        }
        quieted = null;
    }

    private static void close() {
        if (tools == null) return;
        tools.web.destroy();
        tools = null;
    }

    private static void tell(String on, Object... more) {
        try {
            JSONObject event = new JSONObject().put("on", on);
            for (int i = 0; i + 1 < more.length; i += 2) event.put((String) more[i], more[i + 1]);
            Shell.post(Shell.ADJUST, event.toString().getBytes(StandardCharsets.UTF_8));
        } catch (JSONException e) {
            throw new AssertionError(e); // Only a number that is not finite is refused.
        }
    }

    private static byte[] read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[1 << 16];
        for (int n; (n = in.read(part)) >= 0; ) out.write(part, 0, n);
        return out.toByteArray();
    }

    /** A page that is never shown. A worker in it runs the tools, so a long text holds up neither the page nor the app. */
    @SuppressLint("SetJavaScriptEnabled")
    private static final class Tools {
        final WebView web = new WebView(Shell.context());
        /** Questions asked before the page was there. */
        private List<String> waiting = new ArrayList<>();

        Tools() {
            web.getSettings().setJavaScriptEnabled(true);
            web.getSettings().setBlockNetworkLoads(true);
            web.addJavascriptInterface(this, "app");
            web.setWebViewClient(new WebViewClient() {
                /** Unanswered, Android would end the whole app with the page. */
                @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                    if (tools == Tools.this) close(); else v.destroy();
                    tell("lost");
                    return true;
                }
            });
            Native.start("code tools", () -> {
                String code;
                try (InputStream in = Shell.context().getAssets().open("code_tools.txt")) {
                    code = new String(read(in), StandardCharsets.UTF_8);
                } catch (IOException e) {
                    throw new AssertionError(e); // The file is part of the app.
                }
                String page = "<script type=\"text/plain\" id=\"code\">" + code + "</script><script>"
                        + "const w = new Worker(URL.createObjectURL(new Blob([document.getElementById('code').textContent])));"
                        + "w.onmessage = e => app.answer(JSON.stringify(e.data)); app.ready()</script>";
                MAIN.post(() -> { if (tools == Tools.this) web.loadDataWithBaseURL("https://tools.invalid", page, "text/html", "UTF-8", null); });
            });
        }

        void ask(String question) {
            if (waiting != null) waiting.add(question); else web.evaluateJavascript("w.postMessage(" + question + ")", null);
        }

        @JavascriptInterface public void ready() {
            MAIN.post(() -> {
                if (tools != this || waiting == null) return;
                List<String> all = waiting;
                waiting = null;
                for (String question : all) ask(question);
            });
        }

        @JavascriptInterface public void answer(String said) { tell("tool", "said", said); }
    }

    private static void pick(String type) {
        Activity now = Shell.activity();
        if (now == null) return;
        Picker picker = new Picker();
        Bundle given = new Bundle();
        given.putString("type", type);
        picker.setArguments(given);
        now.getFragmentManager().beginTransaction().add(picker, "code file").commitAllowingStateLoss();
    }

    /** Asks the person for a file. A fragment hears the answer without the shell's activity knowing of it. */
    @SuppressWarnings("deprecation") // The replacement is a library this app does not have.
    public static final class Picker extends Fragment {
        private static final int PICK = 1;

        @Override public void onCreate(Bundle saved) {
            super.onCreate(saved);
            if (saved != null) return;
            // LNReader asks for application/javascript alone, while Android calls a .js file text/javascript.
            String[] types = getArguments().getString("type").split(" ");
            Intent ask = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(types.length == 1 ? types[0] : "*/*").putExtra(Intent.EXTRA_MIME_TYPES, types);
            try {
                startActivityForResult(ask, PICK);
            } catch (ActivityNotFoundException e) {
                tell("file", "failed", "No app opens files");
                leave();
            }
        }

        @Override public void onActivityResult(int request, int result, Intent data) {
            Uri at = result == Activity.RESULT_OK && data != null ? data.getData() : null;
            if (at != null) {
                Native.start("code file", () -> {
                    try (InputStream in = Shell.context().getContentResolver().openInputStream(at)) {
                        if (in == null) throw new IOException("The file has gone");
                        tell("file", "text", new String(read(in), StandardCharsets.UTF_8));
                    } catch (IOException | SecurityException e) {
                        tell("file", "failed", String.valueOf(e.getMessage()));
                    }
                });
            }
            leave();
        }

        private void leave() { getFragmentManager().beginTransaction().remove(this).commitAllowingStateLoss(); }
    }
}
