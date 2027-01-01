package io.github.ribattrw.lnreaderblood;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import io.github.ribattrw.lnreaderblood.reader.Layers;
import io.github.ribattrw.lnreaderblood.system.Calls;
import org.bloodlang.ui.BloodView;

public final class MainActivity extends Activity {
    private BloodView view;

    /** LNReader ignores Android's "Bold text" adjustment, which clips measured text. */
    @Override protected void attachBaseContext(Context base) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            super.attachBaseContext(base);
            return;
        }
        // Only this one field may be set: any other would stay fixed when the system changes it.
        Configuration only = new Configuration();
        only.fontScale = 0; // Android's "not set"; a new Configuration says 1.
        only.fontWeightAdjustment = 0;
        super.attachBaseContext(base.createConfigurationContext(only));
    }

    @Override protected void onCreate(Bundle saved) {
        // The launch theme draws the splash; this one draws the window behind Blood's first frame.
        setTheme(getResources().getIdentifier("AppTheme", "style", Shell.PACKAGE));
        super.onCreate(saved);
        // An installer can start the app with another intent than its icon does. Android then answers the
        // icon with a second one of these, above the screen the person left.
        if (!isTaskRoot()) {
            finish();
            return;
        }
        if (saved == null) Calls.arrive(getIntent(), true);
        view = new BloodView(this, BloodView.Blending.SRGB, BloodView.SurfaceMode.TRANSLUCENT);
        view.setDarkStatusBarIcons(!Shell.isDark(this));
        drawBehindBars();
        setContentView(new Layers(this, view));
        Shell.show(this, view);
    }

    /** Android 15 does this by itself for apps as new as this one. */
    private void drawBehindBars() {
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) window.setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
        } else {
            View root = window.getDecorView();
            root.setSystemUiVisibility(root.getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Calls.arrive(intent, false);
    }

    @Override protected void onResume() {
        super.onResume();
        Shell.post(Shell.FRONT, new byte[0]);
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        view.postEvent(Shell.DARK, new byte[] {(byte) (Shell.isDark(this) ? 1 : 0)});
    }
}
