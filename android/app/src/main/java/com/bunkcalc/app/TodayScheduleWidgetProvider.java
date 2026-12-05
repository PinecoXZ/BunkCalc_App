package com.bunkcalc.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

public class TodayScheduleWidgetProvider extends AppWidgetProvider {
  static final String ACTION_REFRESH = "com.bunkcalc.app.ACTION_REFRESH_SCHEDULE_WIDGET";

  @Override
  public void onUpdate(
      Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
    for (int appWidgetId : appWidgetIds) {
      WidgetDataReader.updateScheduleWidget(context, appWidgetManager, appWidgetId);
    }
  }

  @Override
  public void onReceive(Context context, Intent intent) {
    super.onReceive(context, intent);
    if (intent != null && ACTION_REFRESH.equals(intent.getAction())) {
      AppWidgetManager manager = AppWidgetManager.getInstance(context);
      if (manager != null) {
        int[] ids =
            manager.getAppWidgetIds(
                new ComponentName(context, TodayScheduleWidgetProvider.class));
        for (int id : ids) {
          WidgetDataReader.updateScheduleWidget(context, manager, id);
        }
      }
    }
  }
}
