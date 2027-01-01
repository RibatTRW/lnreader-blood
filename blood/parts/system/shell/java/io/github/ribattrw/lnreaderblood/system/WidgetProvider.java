package io.github.ribattrw.lnreaderblood.system;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** Android asks for a widget here. Each entry of the phone's widget picker needs a class of its own. */
public abstract class WidgetProvider extends AppWidgetProvider {
    static final String REFRESH = "io.github.ribattrw.lnreaderblood.system.REFRESH";

    public static final class ContinueSmall extends WidgetProvider {}
    public static final class ContinueMedium extends WidgetProvider {}
    public static final class ContinueLarge extends WidgetProvider {}
    public static final class UpdatesMedium extends WidgetProvider {}
    public static final class UpdatesLarge extends WidgetProvider {}
    public static final class Stats extends WidgetProvider {}
    public static final class Actions extends WidgetProvider {}

    @Override public void onReceive(Context context, Intent intent) {
        if (REFRESH.equals(intent.getAction())) work(Widgets::updateLibrary); else super.onReceive(context, intent);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) { work(Widgets::refresh); }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) { work(Widgets::refresh); }

    /** Android may end the process as soon as a receiver is done, so it is done only after {@code step}. */
    private void work(Runnable step) {
        PendingResult pending = goAsync();
        Widgets.queue(() -> {
            try {
                step.run();
            } finally {
                pending.finish();
            }
        });
    }
}
