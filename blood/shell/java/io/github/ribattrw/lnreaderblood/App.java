package io.github.ribattrw.lnreaderblood;

/** Runs before every activity, job and receiver, so Blood can always reach the app's folder. */
public final class App extends android.app.Application {
    // BloodView's native methods are bound while the library loads, so it loads before any view.
    static { System.loadLibrary("app"); }

    @Override public void onCreate() {
        super.onCreate();
        Shell.start(this);
    }
}
