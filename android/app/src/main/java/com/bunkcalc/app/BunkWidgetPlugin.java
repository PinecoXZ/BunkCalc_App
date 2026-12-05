package com.bunkcalc.app;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BunkWidget")
public class BunkWidgetPlugin extends Plugin {

  @PluginMethod
  public void refreshWidgets(PluginCall call) {
    try {
      WidgetDataReader.refreshAllWidgets(getContext());
      JSObject res = new JSObject();
      res.put("ok", true);
      call.resolve(res);
    } catch (Exception err) {
      call.reject("Failed to refresh Android widgets: " + err.getMessage());
    }
  }

  @PluginMethod
  public void getWidgetSupport(PluginCall call) {
    AppWidgetManager manager = AppWidgetManager.getInstance(getContext());
    boolean canPin =
        manager != null
            && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && manager.isRequestPinAppWidgetSupported();

    int compactCount = 0;
    int scheduleCount = 0;
    if (manager != null) {
      compactCount =
          manager.getAppWidgetIds(
                  new ComponentName(getContext(), AttendanceCompactWidgetProvider.class))
              .length;
      scheduleCount =
          manager.getAppWidgetIds(
                  new ComponentName(getContext(), TodayScheduleWidgetProvider.class))
              .length;
    }

    JSObject res = new JSObject();
    res.put("canPin", canPin);
    res.put("compactCount", compactCount);
    res.put("scheduleCount", scheduleCount);
    call.resolve(res);
  }

  @PluginMethod
  public void requestPinWidget(PluginCall call) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      call.reject("In-app widget pinning requires Android 8.0 or newer.");
      return;
    }
    AppWidgetManager manager = AppWidgetManager.getInstance(getContext());
    if (manager == null || !manager.isRequestPinAppWidgetSupported()) {
      call.reject("Your launcher does not support in-app widget pinning. Long-press your home screen to add BunkCalc widgets.");
      return;
    }

    String kind = call.getString("type", "schedule");
    ComponentName provider =
        "compact".equals(kind)
            ? new ComponentName(getContext(), AttendanceCompactWidgetProvider.class)
            : new ComponentName(getContext(), TodayScheduleWidgetProvider.class);

    WidgetDataReader.refreshAllWidgets(getContext());
    boolean requested = manager.requestPinAppWidget(provider, null, null);
    JSObject res = new JSObject();
    res.put("requested", requested);
    call.resolve(res);
  }
}
