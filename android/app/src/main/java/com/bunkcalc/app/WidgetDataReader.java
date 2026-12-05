package com.bunkcalc.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.content.ContextCompat;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

final class WidgetDataReader {
  private static final String PREFS_NAME = "CapacitorStorage";
  private static final String KEY_WIDGET_DATA = "bunkcalc_widget_data";
  private static final String KEY_SUBJECTS = "subjects";
  private static final String KEY_RECORDS = "attendance_records";
  private static final String KEY_SETTINGS = "app_settings";

  static final class ClassEntry {
    final String subjectName;
    final String time24;
    final int timeMinutes;
    final boolean isLab;
    final String room;
    String status;

    ClassEntry(
        String subjectName,
        String time24,
        int timeMinutes,
        boolean isLab,
        String room,
        String status) {
      this.subjectName = subjectName;
      this.time24 = time24;
      this.timeMinutes = timeMinutes;
      this.isLab = isLab;
      this.room = room;
      this.status = status;
    }
  }

  static final class WidgetSnapshot {
    boolean hasData;
    double overallPercentage;
    int totalSafeBunks;
    boolean isSafe;
    String statusColorHex = "#3b82f6";
    String emptyMessage = "No classes scheduled today.";
    final List<ClassEntry> todayClasses = new ArrayList<>();
  }

  private WidgetDataReader() {}

  static WidgetSnapshot readSnapshot(Context context) {
    WidgetSnapshot snapshot = new WidgetSnapshot();
    SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

    String widgetJson = prefs.getString(KEY_WIDGET_DATA, null);
    String subjectsJson = prefs.getString(KEY_SUBJECTS, null);
    String settingsJson = prefs.getString(KEY_SETTINGS, null);
    String recordsJson = prefs.getString(KEY_RECORDS, null);

    Calendar now = Calendar.getInstance();
    String todayStr = formatIsoDate(now);
    int nowMinutes = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
    int jsDayOfWeek = now.get(Calendar.DAY_OF_WEEK) - 1; // 0 = Sun .. 6 = Sat

    boolean hasSubjects = hasNonEmptyJsonArray(subjectsJson);
    boolean usedWidgetClasses = false;

    if (widgetJson != null && !widgetJson.trim().isEmpty()) {
      try {
        JSONObject obj = new JSONObject(widgetJson);
        snapshot.overallPercentage = obj.optDouble("overallPercentage", 0.0);
        snapshot.totalSafeBunks = obj.optInt("totalSafeBunks", 0);
        snapshot.isSafe = obj.optBoolean("isSafe", true);
        snapshot.statusColorHex = obj.optString("statusColorHex", "#22c55e");
        snapshot.hasData = hasSubjects || obj.has("overallPercentage");

        String lastUpdated = obj.optString("lastUpdated", "");
        String lastLocalDay = extractLocalIsoDate(lastUpdated);
        if (todayStr.equals(lastLocalDay)) {
          JSONArray classesArr = obj.optJSONArray("todayClasses");
          if (classesArr != null) {
            for (int i = 0; i < classesArr.length(); i++) {
              JSONObject cObj = classesArr.optJSONObject(i);
              if (cObj == null) continue;
              String name = cObj.optString("subjectName", "").trim();
              String time = cObj.optString("time", "09:00").trim();
              if (name.isEmpty()) continue;
              boolean isLab = cObj.optBoolean("isLab", false);
              String room = cObj.optString("room", "").trim();
              String status = cObj.optString("status", "upcoming").trim();
              int slotMinutes = parseMinutes(time);
              status = evaluateDynamicStatus(status, slotMinutes, isLab, nowMinutes);
              snapshot.todayClasses.add(
                  new ClassEntry(name, time, slotMinutes, isLab, room, status));
            }
            usedWidgetClasses = true;
          }
        }
      } catch (Exception ignored) {
        // Fallback below if JSON is malformed
      }
    }

    if (!snapshot.hasData && !hasSubjects) {
      snapshot.emptyMessage = "Open BunkCalc to add your timetable.";
      return snapshot;
    }
    snapshot.hasData = true;

    // Crossed midnight or widget cache not yet generated -> build today's classes directly
    if (!usedWidgetClasses && hasSubjects) {
      populateTodayClassesFromSubjects(
          snapshot, subjectsJson, settingsJson, recordsJson, todayStr, jsDayOfWeek, nowMinutes);
    }

    if (snapshot.todayClasses.isEmpty() && snapshot.emptyMessage.equals("No classes scheduled today.")) {
      snapshot.emptyMessage = resolveHolidayOrEmptyMessage(settingsJson, todayStr);
    }

    Collections.sort(
        snapshot.todayClasses,
        new Comparator<ClassEntry>() {
          @Override
          public int compare(ClassEntry a, ClassEntry b) {
            return Integer.compare(a.timeMinutes, b.timeMinutes);
          }
        });

    // Collapse any adjacent 1-hour lab entries (<110 min apart) for the same lab into one 2-hour block
    List<ClassEntry> merged = new ArrayList<>();
    for (ClassEntry item : snapshot.todayClasses) {
      if (item.isLab) {
        boolean mergedIntoPrev = false;
        for (int i = merged.size() - 1; i >= 0; i--) {
          ClassEntry prev = merged.get(i);
          if (prev.isLab && prev.subjectName.equalsIgnoreCase(item.subjectName)) {
            int gap = item.timeMinutes - prev.timeMinutes;
            if (gap >= 0 && gap < 110) {
              mergedIntoPrev = true;
              break;
            }
          }
        }
        if (mergedIntoPrev) continue;
      }
      merged.add(item);
    }
    snapshot.todayClasses.clear();
    snapshot.todayClasses.addAll(merged);

    return snapshot;
  }

  private static boolean hasNonEmptyJsonArray(String json) {
    if (json == null || json.trim().isEmpty()) return false;
    try {
      return new JSONArray(json).length() > 0;
    } catch (Exception e) {
      return false;
    }
  }

  private static String resolveHolidayOrEmptyMessage(String settingsJson, String todayStr) {
    if (settingsJson == null || settingsJson.trim().isEmpty()) {
      return "No classes scheduled today.";
    }
    try {
      JSONObject settings = new JSONObject(settingsJson);
      if (settings.optBoolean("holidayMode", false)) {
        return "Holiday mode is active.";
      }
      String endDate = settings.optString("semesterEndDate", "");
      if (!endDate.isEmpty() && todayStr.compareTo(endDate) > 0) {
        return "Semester completed.";
      }
      JSONArray holidays = settings.optJSONArray("holidays");
      if (holidays != null) {
        for (int i = 0; i < holidays.length(); i++) {
          JSONObject h = holidays.optJSONObject(i);
          if (h == null) continue;
          String start = h.optString("startDate", "");
          String end = h.optString("endDate", "");
          if (!start.isEmpty() && !end.isEmpty()
              && todayStr.compareTo(start) >= 0 && todayStr.compareTo(end) <= 0) {
            return "No classes today (break/holiday).";
          }
        }
      }
    } catch (Exception ignored) {
      // ignore
    }
    return "No classes scheduled today.";
  }

  private static void populateTodayClassesFromSubjects(
      WidgetSnapshot snapshot,
      String subjectsJson,
      String settingsJson,
      String recordsJson,
      String todayStr,
      int jsDayOfWeek,
      int nowMinutes) {
    String holidayMsg = resolveHolidayOrEmptyMessage(settingsJson, todayStr);
    if (!holidayMsg.equals("No classes scheduled today.")) {
      snapshot.emptyMessage = holidayMsg;
      return;
    }

    try {
      JSONArray subjectsArr = new JSONArray(subjectsJson);
      JSONArray recordsArr =
          recordsJson != null && !recordsJson.trim().isEmpty()
              ? new JSONArray(recordsJson)
              : new JSONArray();

      for (int i = 0; i < subjectsArr.length(); i++) {
        JSONObject sub = subjectsArr.optJSONObject(i);
        if (sub == null) continue;
        String subId = sub.optString("id", "");
        String name = sub.optString("name", "").trim();
        if (name.isEmpty()) continue;
        boolean isLab = sub.optBoolean("isLab", false);
        String defaultRoom = sub.optString("room", "").trim();
        JSONArray schedule = sub.optJSONArray("schedule");
        if (schedule == null) continue;

        for (int j = 0; j < schedule.length(); j++) {
          JSONObject slotObj = schedule.optJSONObject(j);
          if (slotObj == null) continue;
          if (slotObj.optInt("day", -1) != jsDayOfWeek) continue;
          String time = slotObj.optString("slot", "09:00").trim();
          String room = slotObj.optString("room", defaultRoom).trim();
          String recorded = findTodayRecordStatus(recordsArr, subId, time, todayStr);
          int slotMinutes = parseMinutes(time);
          String status = evaluateDynamicStatus(recorded, slotMinutes, isLab, nowMinutes);
          snapshot.todayClasses.add(
              new ClassEntry(name, time, slotMinutes, isLab, room, status));
        }
      }
    } catch (Exception ignored) {
      // ignore
    }
  }

  private static String findTodayRecordStatus(
      JSONArray records, String subjectId, String slot, String todayStr) {
    String fallbackStatus = "";
    for (int i = 0; i < records.length(); i++) {
      JSONObject rec = records.optJSONObject(i);
      if (rec == null) continue;
      if (!todayStr.equals(rec.optString("date", ""))) continue;
      if (!subjectId.equals(rec.optString("subjectId", ""))) continue;
      String recSlot = rec.optString("slot", "");
      if (slot.equals(recSlot)) {
        return rec.optString("status", "upcoming");
      }
      if (recSlot.isEmpty()) {
        fallbackStatus = rec.optString("status", "");
      }
    }
    return fallbackStatus.isEmpty() ? "upcoming" : fallbackStatus;
  }

  private static String evaluateDynamicStatus(
      String baseStatus, int slotMinutes, boolean isLab, int nowMinutes) {
    if ("present".equals(baseStatus)
        || "absent".equals(baseStatus)
        || "cancelled".equals(baseStatus)) {
      return baseStatus;
    }
    int endMinutes = slotMinutes + (isLab ? 120 : 60);
    if (nowMinutes >= slotMinutes && nowMinutes <= endMinutes) {
      return "ongoing";
    }
    if (nowMinutes > endMinutes) {
      return "unmarked";
    }
    return "upcoming";
  }

  private static int parseMinutes(String hhmm) {
    try {
      String[] parts = hhmm.split(":");
      int h = parts.length > 0 ? Integer.parseInt(parts[0].trim()) : 9;
      int m = parts.length > 1 ? Integer.parseInt(parts[1].trim()) : 0;
      return h * 60 + m;
    } catch (Exception e) {
      return 9 * 60;
    }
  }

  private static String formatIsoDate(Calendar cal) {
    SimpleDateFormat df = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    return df.format(cal.getTime());
  }

  private static String extractLocalIsoDate(String isoTimestamp) {
    if (isoTimestamp == null || isoTimestamp.length() < 10) return "";
    try {
      SimpleDateFormat parser =
          new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
      parser.setTimeZone(TimeZone.getTimeZone("UTC"));
      Date parsed = parser.parse(isoTimestamp.substring(0, Math.min(19, isoTimestamp.length())));
      if (parsed != null) {
        SimpleDateFormat localFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        return localFmt.format(parsed);
      }
    } catch (Exception ignored) {
      // Fallback to date prefix below
    }
    return isoTimestamp.substring(0, 10);
  }

  static String formatTime12h(String hhmm) {
    int totalMin = parseMinutes(hhmm);
    int h24 = (totalMin / 60) % 24;
    int m = totalMin % 60;
    String suffix = h24 >= 12 ? "PM" : "AM";
    int h12 = h24 % 12;
    if (h12 == 0) h12 = 12;
    return String.format(Locale.US, "%d:%02d %s", h12, m, suffix);
  }

  static void updateCompactWidget(
      Context context, AppWidgetManager manager, int appWidgetId) {
    WidgetSnapshot data = readSnapshot(context);
    RemoteViews views =
        new RemoteViews(context.getPackageName(), R.layout.widget_attendance_compact);

    views.setOnClickPendingIntent(
        R.id.widget_compact_root,
        createOpenAppPendingIntent(context, "dashboard", 2001));

    Intent refreshIntent = new Intent(context, AttendanceCompactWidgetProvider.class);
    refreshIntent.setAction(AttendanceCompactWidgetProvider.ACTION_REFRESH);
    PendingIntent refreshPending =
        PendingIntent.getBroadcast(
            context,
            2002,
            refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    views.setOnClickPendingIntent(R.id.compact_refresh_btn, refreshPending);

    int ringSize = dpToPx(context, 64);
    int trackColor = ContextCompat.getColor(context, R.color.widget_ring_track);

    if (!data.hasData) {
      int accent = ContextCompat.getColor(context, R.color.widget_accent_blue);
      views.setImageViewBitmap(
          R.id.compact_ring_img, createRingBitmap(context, 0, accent, trackColor, ringSize));
      views.setTextViewText(R.id.compact_pct_text, "--%");
      views.setTextViewText(R.id.compact_status_badge, "SETUP");
      views.setInt(R.id.compact_status_badge, "setBackgroundResource", R.drawable.widget_pill_neutral);
      views.setTextColor(
          R.id.compact_status_badge, ContextCompat.getColor(context, R.color.widget_text_muted));
      views.setTextViewText(R.id.compact_bunk_value, "0");
      views.setTextViewText(R.id.compact_bunk_label, "Add courses");
      views.setTextViewText(R.id.compact_next_class, "Tap to import timetable");
      manager.updateAppWidget(appWidgetId, views);
      return;
    }

    int statusColor = resolveStatusColor(context, data.statusColorHex);
    int badgeBg = resolveStatusPillBg(data.statusColorHex);
    String badgeText = resolveStatusLabel(data.statusColorHex);

    views.setImageViewBitmap(
        R.id.compact_ring_img,
        createRingBitmap(context, data.overallPercentage, statusColor, trackColor, ringSize));

    views.setTextViewText(
        R.id.compact_pct_text, String.format(Locale.US, "%.0f%%", data.overallPercentage));
    views.setTextViewText(R.id.compact_status_badge, badgeText);
    views.setInt(R.id.compact_status_badge, "setBackgroundResource", badgeBg);
    views.setTextColor(R.id.compact_status_badge, statusColor);

    if (data.totalSafeBunks > 0) {
      views.setTextViewText(R.id.compact_bunk_value, "+" + data.totalSafeBunks);
      views.setTextViewText(
          R.id.compact_bunk_label,
          data.totalSafeBunks == 1 ? "safe bunk" : "safe bunks");
    } else if (data.isSafe) {
      views.setTextViewText(R.id.compact_bunk_value, "0");
      views.setTextViewText(R.id.compact_bunk_label, "on target edge");
    } else {
      views.setTextViewText(R.id.compact_bunk_value, "0");
      views.setTextViewText(R.id.compact_bunk_label, "recovery needed");
    }

    views.setTextViewText(R.id.compact_next_class, buildCompactFooterLine(data));
    manager.updateAppWidget(appWidgetId, views);
  }

  private static String buildCompactFooterLine(WidgetSnapshot data) {
    ClassEntry ongoing = null;
    ClassEntry next = null;
    for (ClassEntry entry : data.todayClasses) {
      if ("ongoing".equals(entry.status) && ongoing == null) {
        ongoing = entry;
      } else if ("upcoming".equals(entry.status) && next == null) {
        next = entry;
      }
    }
    if (ongoing != null) {
      return "Live: " + ongoing.subjectName;
    }
    if (next != null) {
      return "Next: " + formatTime12h(next.time24) + " • " + next.subjectName;
    }
    if (!data.todayClasses.isEmpty()) {
      return "Done for today (" + data.todayClasses.size() + ")";
    }
    return data.emptyMessage;
  }

  static void updateScheduleWidget(
      Context context, AppWidgetManager manager, int appWidgetId) {
    WidgetSnapshot data = readSnapshot(context);
    RemoteViews views =
        new RemoteViews(context.getPackageName(), R.layout.widget_today_schedule);

    views.setOnClickPendingIntent(
        R.id.widget_schedule_root,
        createOpenAppPendingIntent(context, "today", 3001));

    Intent refreshIntent = new Intent(context, TodayScheduleWidgetProvider.class);
    refreshIntent.setAction(TodayScheduleWidgetProvider.ACTION_REFRESH);
    PendingIntent refreshPending =
        PendingIntent.getBroadcast(
            context,
            3002,
            refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    views.setOnClickPendingIntent(R.id.schedule_refresh_btn, refreshPending);

    String dateLabel = new SimpleDateFormat("EEE, d MMM", Locale.getDefault()).format(new Date());
    views.setTextViewText(
        R.id.schedule_header_date,
        "TODAY • " + dateLabel.toUpperCase(Locale.getDefault()));

    if (!data.hasData) {
      views.setTextViewText(R.id.schedule_summary_line, "BunkCalc");
      views.setTextViewText(R.id.schedule_overall_pill, "--%");
      views.setInt(
          R.id.schedule_overall_pill, "setBackgroundResource", R.drawable.widget_pill_neutral);
      views.setTextColor(
          R.id.schedule_overall_pill, ContextCompat.getColor(context, R.color.widget_text_muted));
      views.removeAllViews(R.id.schedule_rows_container);
      views.setViewVisibility(R.id.schedule_rows_container, View.GONE);
      views.setViewVisibility(R.id.schedule_empty_view, View.VISIBLE);
      views.setTextViewText(R.id.schedule_empty_view, data.emptyMessage);
      views.setViewVisibility(R.id.schedule_more_footer, View.GONE);
      manager.updateAppWidget(appWidgetId, views);
      return;
    }

    int statusColor = resolveStatusColor(context, data.statusColorHex);
    int pillBg = resolveStatusPillBg(data.statusColorHex);
    views.setTextViewText(
        R.id.schedule_overall_pill,
        String.format(Locale.US, "%.1f%%", data.overallPercentage));
    views.setInt(R.id.schedule_overall_pill, "setBackgroundResource", pillBg);
    views.setTextColor(R.id.schedule_overall_pill, statusColor);

    String summaryLine =
        data.totalSafeBunks > 0
            ? data.totalSafeBunks + " safe bunk" + (data.totalSafeBunks == 1 ? "" : "s") + " left"
            : (data.isSafe ? "On 75% threshold edge" : "Attendance recovery needed");
    views.setTextViewText(R.id.schedule_summary_line, summaryLine);

    views.removeAllViews(R.id.schedule_rows_container);
    if (data.todayClasses.isEmpty()) {
      views.setViewVisibility(R.id.schedule_rows_container, View.GONE);
      views.setViewVisibility(R.id.schedule_empty_view, View.VISIBLE);
      views.setTextViewText(R.id.schedule_empty_view, data.emptyMessage);
      views.setViewVisibility(R.id.schedule_more_footer, View.GONE);
      manager.updateAppWidget(appWidgetId, views);
      return;
    }

    views.setViewVisibility(R.id.schedule_rows_container, View.VISIBLE);
    views.setViewVisibility(R.id.schedule_empty_view, View.GONE);

    List<ClassEntry> visibleRows = selectTopScheduleRows(data.todayClasses, 3);
    for (ClassEntry entry : visibleRows) {
      RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_today_row);
      row.setTextViewText(R.id.row_time, formatTime12h(entry.time24));
      row.setTextViewText(R.id.row_subject, entry.subjectName);

      StringBuilder meta = new StringBuilder();
      if (!entry.room.isEmpty()) meta.append(entry.room);
      if (entry.isLab) {
        if (meta.length() > 0) meta.append(" • ");
        meta.append("Lab (2h)");
      }
      if (meta.length() > 0) {
        row.setViewVisibility(R.id.row_meta, View.VISIBLE);
        row.setTextViewText(R.id.row_meta, meta.toString());
      } else {
        row.setViewVisibility(R.id.row_meta, View.GONE);
      }

      bindRowStatusPill(context, row, entry.status);
      views.addView(R.id.schedule_rows_container, row);
    }

    int remaining = data.todayClasses.size() - visibleRows.size();
    if (remaining > 0) {
      views.setViewVisibility(R.id.schedule_more_footer, View.VISIBLE);
      views.setTextViewText(
          R.id.schedule_more_footer,
          "+" + remaining + " more class" + (remaining == 1 ? "" : "es") + " today");
    } else {
      views.setViewVisibility(R.id.schedule_more_footer, View.GONE);
    }

    manager.updateAppWidget(appWidgetId, views);
  }

  private static List<ClassEntry> selectTopScheduleRows(List<ClassEntry> all, int maxRows) {
    if (all.size() <= maxRows) {
      return all;
    }
    // Start around first active/upcoming/unmarked class so late afternoon doesn't stay stuck on 9 AM
    int startIdx = 0;
    for (int i = 0; i < all.size(); i++) {
      String st = all.get(i).status;
      if ("ongoing".equals(st) || "upcoming".equals(st) || "unmarked".equals(st)) {
        startIdx = Math.max(0, Math.min(i, all.size() - maxRows));
        break;
      }
    }
    return new ArrayList<>(all.subList(startIdx, startIdx + maxRows));
  }

  private static void bindRowStatusPill(Context context, RemoteViews row, String status) {
    switch (status) {
      case "ongoing":
        row.setTextViewText(R.id.row_status, "LIVE");
        row.setInt(R.id.row_status, "setBackgroundResource", R.drawable.widget_pill_live);
        row.setTextColor(R.id.row_status, ContextCompat.getColor(context, R.color.widget_live));
        break;
      case "present":
        row.setTextViewText(R.id.row_status, "PRESENT");
        row.setInt(R.id.row_status, "setBackgroundResource", R.drawable.widget_pill_safe);
        row.setTextColor(R.id.row_status, ContextCompat.getColor(context, R.color.widget_safe));
        break;
      case "absent":
        row.setTextViewText(R.id.row_status, "ABSENT");
        row.setInt(R.id.row_status, "setBackgroundResource", R.drawable.widget_pill_danger);
        row.setTextColor(R.id.row_status, ContextCompat.getColor(context, R.color.widget_danger));
        break;
      case "cancelled":
        row.setTextViewText(R.id.row_status, "CANCELLED");
        row.setInt(R.id.row_status, "setBackgroundResource", R.drawable.widget_pill_neutral);
        row.setTextColor(R.id.row_status, ContextCompat.getColor(context, R.color.widget_text_muted));
        break;
      case "unmarked":
        row.setTextViewText(R.id.row_status, "MARK");
        row.setInt(R.id.row_status, "setBackgroundResource", R.drawable.widget_pill_warn);
        row.setTextColor(R.id.row_status, ContextCompat.getColor(context, R.color.widget_warn));
        break;
      default:
        row.setTextViewText(R.id.row_status, "NEXT");
        row.setInt(R.id.row_status, "setBackgroundResource", R.drawable.widget_pill_neutral);
        row.setTextColor(
            R.id.row_status, ContextCompat.getColor(context, R.color.widget_accent_blue));
        break;
    }
  }

  private static int resolveStatusColor(Context context, String hex) {
    if ("#22c55e".equalsIgnoreCase(hex)) {
      return ContextCompat.getColor(context, R.color.widget_safe);
    }
    if ("#f59e0b".equalsIgnoreCase(hex)) {
      return ContextCompat.getColor(context, R.color.widget_warn);
    }
    if ("#ef4444".equalsIgnoreCase(hex)) {
      return ContextCompat.getColor(context, R.color.widget_danger);
    }
    return ContextCompat.getColor(context, R.color.widget_accent_blue);
  }

  private static int resolveStatusPillBg(String hex) {
    if ("#22c55e".equalsIgnoreCase(hex)) return R.drawable.widget_pill_safe;
    if ("#f59e0b".equalsIgnoreCase(hex)) return R.drawable.widget_pill_warn;
    if ("#ef4444".equalsIgnoreCase(hex)) return R.drawable.widget_pill_danger;
    return R.drawable.widget_pill_neutral;
  }

  private static String resolveStatusLabel(String hex) {
    if ("#22c55e".equalsIgnoreCase(hex)) return "SAFE";
    if ("#f59e0b".equalsIgnoreCase(hex)) return "LOW";
    if ("#ef4444".equalsIgnoreCase(hex)) return "RISK";
    return "SYNC";
  }

  private static PendingIntent createOpenAppPendingIntent(
      Context context, String tab, int requestCode) {
    Intent intent =
        new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("bunkcalc://open?tab=" + tab),
            context,
            MainActivity.class);
    intent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK
            | Intent.FLAG_ACTIVITY_CLEAR_TOP
            | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    return PendingIntent.getActivity(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  private static Bitmap createRingBitmap(
      Context context, double percentage, int arcColor, int trackColor, int sizePx) {
    Bitmap bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888);
    Canvas canvas = new Canvas(bmp);
    float stroke = dpToPx(context, 6);
    float pad = stroke / 2f + dpToPx(context, 2);
    RectF rect = new RectF(pad, pad, sizePx - pad, sizePx - pad);

    Paint trackPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    trackPaint.setStyle(Paint.Style.STROKE);
    trackPaint.setStrokeWidth(stroke);
    trackPaint.setColor(trackColor);
    canvas.drawArc(rect, 0f, 360f, false, trackPaint);

    float clamped = (float) Math.max(0.0, Math.min(100.0, percentage));
    if (clamped > 0f) {
      Paint arcPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
      arcPaint.setStyle(Paint.Style.STROKE);
      arcPaint.setStrokeWidth(stroke);
      arcPaint.setStrokeCap(Paint.Cap.ROUND);
      arcPaint.setColor(arcColor);
      canvas.drawArc(rect, -90f, 360f * (clamped / 100f), false, arcPaint);
    }
    return bmp;
  }

  private static int dpToPx(Context context, int dp) {
    float density = context.getResources().getDisplayMetrics().density;
    return Math.max(1, Math.round(dp * density));
  }

  static void refreshAllWidgets(Context context) {
    AppWidgetManager manager = AppWidgetManager.getInstance(context);
    if (manager == null) return;

    int[] compactIds =
        manager.getAppWidgetIds(
            new ComponentName(context, AttendanceCompactWidgetProvider.class));
    for (int id : compactIds) {
      updateCompactWidget(context, manager, id);
    }

    int[] scheduleIds =
        manager.getAppWidgetIds(
            new ComponentName(context, TodayScheduleWidgetProvider.class));
    for (int id : scheduleIds) {
      updateScheduleWidget(context, manager, id);
    }
  }
}
