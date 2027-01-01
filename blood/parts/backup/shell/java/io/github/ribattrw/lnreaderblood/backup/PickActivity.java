package io.github.ribattrw.lnreaderblood.backup;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.widget.Toast;
import io.github.ribattrw.lnreaderblood.Shell;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Shows Android's own picker and does what was wanted with the answer. What that is travels in the intent, so it is
 * still there when Android ended the app behind the picker. Leaving the picker changes nothing.
 */
public final class PickActivity extends Activity {
    private static final String JOB = "job";

    static void open(String job) {
        Context app = Shell.context();
        app.startActivity(new Intent(app, PickActivity.class).putExtra(JOB, job).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private JSONObject job() throws JSONException { return new JSONObject(getIntent().getStringExtra(JOB)); }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Android made this screen again; the picker it opened still answers to it.
        if (saved != null) return;
        try {
            startActivityForResult(picker(job().getString("what")), 1);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(Shell.context(), "No app on this phone can pick files.", Toast.LENGTH_LONG).show();
            finish();
        } catch (JSONException e) {
            throw new AssertionError(e); // Blood wrote it.
        }
    }

    private static Intent picker(String what) {
        switch (what) {
            case "create": {
                String now = new SimpleDateFormat("yyyy-MM-dd_HH_mm", Locale.US).format(new Date());
                return new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/zip")
                        .putExtra(Intent.EXTRA_TITLE, "lnreader_backup_" + now + ".zip");
            }
            case "restore": return new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/zip");
            default: return new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (result == RESULT_OK && data != null && data.getData() != null) {
            try {
                picked(data.getData(), data.getFlags());
            } catch (Exception e) {
                Toast.makeText(Shell.context(), String.valueOf(e.getMessage()), Toast.LENGTH_LONG).show();
            }
        }
        finish();
    }

    private void picked(Uri uri, int flags) throws Exception {
        // Otherwise the permission would end with this screen, before the task has its turn.
        try {
            getContentResolver().takePersistableUriPermission(uri, flags & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION));
        } catch (SecurityException e) { /* Some apps give it only for now. */ }
        JSONObject job = job();
        if (job.getString("what").equals("folder")) {
            BackupJob.schedule(job.put("folder", uri.toString()).put("name", folderName(uri)));
            return;
        }
        JSONObject task = job.getJSONObject("task");
        task.getJSONObject("data").put(job.getString("what").equals("create") ? "destinationUri" : "sourceUri", uri.toString());
        String ask = new JSONObject().put("payloads", new JSONArray().put(task.toString())).put("told", true).toString();
        io.github.ribattrw.lnreaderblood.tasks.Calls.call("enqueue", ask.getBytes(StandardCharsets.UTF_8));
    }

    private static String folderName(Uri tree) {
        String id = DocumentsContract.getTreeDocumentId(tree);
        String path = id.substring(id.lastIndexOf(':') + 1);
        String name = path.substring(path.lastIndexOf('/') + 1);
        return name.isEmpty() ? "Selected folder" : name;
    }
}
