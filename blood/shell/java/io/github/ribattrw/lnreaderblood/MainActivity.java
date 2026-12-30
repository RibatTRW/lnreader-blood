package io.github.ribattrw.lnreaderblood;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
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
        setTheme(getResources().getIdentifier("AppTheme", "style", Shell.class.getPackageName()));
        super.onCreate(saved);
        view = new BloodView(this, BloodView.Blending.SRGB);
        view.setDarkStatusBarIcons(!Shell.isDark(this));
        Shell.show(view);
        setContentView(view);
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        boolean dark = Shell.isDark(this);
        view.setDarkStatusBarIcons(!dark);
        view.postEvent(Shell.DARK, new byte[] {(byte) (dark ? 1 : 0)});
    }
}
