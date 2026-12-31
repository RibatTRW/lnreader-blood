package io.github.ribattrw.lnreaderblood.novel;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Bundle;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Shows Android's own picker and runs the job that waits for it. The job travels in the intent, so it is
 * still there when Android ended the app behind the picker.
 */
public final class PickActivity extends Activity {
    static final String WHAT = "what";
    static final String JOB = "job";

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Android made this screen again; the picker it opened still answers to it.
        if (saved != null) return;
        Intent picker = isFolder() ? new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                : new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE);
        try {
            startActivityForResult(picker, 1);
        } catch (ActivityNotFoundException e) {
            end(null, "No app on this phone can pick " + (isFolder() ? "a folder" : "a picture") + ".");
        }
    }

    private boolean isFolder() { return "pick_folder".equals(getIntent().getStringExtra(WHAT)); }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        end(result == RESULT_OK && data != null && data.getData() != null ? data.getData().toString() : null, "");
    }

    private void end(String picked, String why) {
        try {
            JSONObject job = new JSONObject(getIntent().getStringExtra(JOB)).put("why", why);
            if (picked != null) job.put(isFolder() ? "folder" : "uri", picked);
            byte[] text = job.toString().getBytes(StandardCharsets.UTF_8);
            // Leaving the folder picker is told as a cover that was not saved; leaving the picture picker is not told.
            if (picked != null) Calls.start(text); else if (isFolder() || !why.isEmpty()) Calls.answer(text);
        } catch (JSONException e) {
            throw new AssertionError(e); // Blood wrote it.
        }
        finish();
    }
}
