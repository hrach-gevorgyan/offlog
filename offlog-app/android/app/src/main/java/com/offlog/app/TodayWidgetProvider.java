package com.offlog.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.RemoteViews;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// The "Today" widget: how many tasks are left today, how many are overdue, and
// the first few; on a day with none, those of the next day that has some. It draws what todayWidget.ts last saved, sorted into today and
// overdue here, so it can redraw at midnight without the app.
public class TodayWidgetProvider extends AppWidgetProvider {
    private static final String PREFS = "today_widget", KEY = "data";
    private static final String NEW_DAY = "com.offlog.app.TODAY_WIDGET_NEW_DAY";
    // In dp: widget_today.xml's vertical padding and widget_today_row.xml's height, and
    // room for a line of text above the rows.
    private static final int PADDING = 32, ROW = 34, HEADING = 24, MAX_ROWS = 10;
    // Taller than two cells: the tasks start at the top instead of floating in the middle.
    private static final int TALL = 230;

    static void save(Context context, String data) {
        prefs(context).edit().putString(KEY, data).apply();
        refresh(context);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, TodayWidgetProvider.class));
        for (int id : ids) draw(context, manager, id);
        if (ids.length > 0) wakeAtMidnight(context);
    }

    // The launcher asks on placing, after a restart and after an app update.
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        draw(context, manager, id);
    }

    // The clock or time zone moving changes which day it is, too.
    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (NEW_DAY.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) refresh(context);
    }

    @Override
    public void onDisabled(Context context) {
        alarms(context).cancel(newDay(context));
    }

    // Inexact, and never wakes a sleeping phone: it only has to be right by the
    // time someone looks.
    private static void wakeAtMidnight(Context context) {
        Calendar c = Calendar.getInstance();
        c.add(Calendar.DAY_OF_MONTH, 1);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 1);
        alarms(context).set(AlarmManager.RTC, c.getTimeInMillis(), newDay(context));
    }

    private static AlarmManager alarms(Context context) {
        return (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    }

    private static PendingIntent newDay(Context context) {
        Intent intent = new Intent(context, TodayWidgetProvider.class).setAction(NEW_DAY);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void draw(Context context, AppWidgetManager manager, int widgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        List<JSONObject> due = new ArrayList<>(), next = new ArrayList<>();
        String nextDay = null;
        int late = 0;
        boolean locked = false;
        String message = null;
        try {
            String saved = prefs(context).getString(KEY, null);
            if (saved == null) {
                message = context.getString(R.string.widget_today_unset);
            } else {
                JSONObject data = new JSONObject(saved);
                locked = data.optBoolean("locked");
                JSONArray items = data.getJSONArray("items");
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.getJSONObject(i);
                    int when = item.getString("d").compareTo(today);
                    if (when == 0) due.add(item);
                    else if (when < 0) late++;
                    // They come sorted by day, so the first one ahead is the next day.
                    else if (nextDay == null || nextDay.equals(item.getString("d"))) {
                        nextDay = item.getString("d");
                        next.add(item);
                    }
                }
            }
        } catch (JSONException e) {
            message = context.getString(R.string.widget_today_unset);
        }
        boolean ahead = message == null && due.isEmpty() && !next.isEmpty() && !locked;
        if (ahead) message = heading(context, nextDay);
        else if (message == null && due.isEmpty()) message = context.getString(R.string.widget_today_none);
        else if (message == null && locked) message = context.getString(R.string.widget_today_locked);

        int count = due.size();
        views.setTextViewText(R.id.today_count, count > 99 ? "99+" : String.valueOf(count));
        views.setTextViewText(R.id.today_late, context.getString(R.string.widget_today_late, late));
        views.setViewVisibility(R.id.today_late, late > 0 ? View.VISIBLE : View.GONE);
        views.setOnClickPendingIntent(R.id.widget_today_root, open(context, "today"));
        views.setOnClickPendingIntent(R.id.today_late, open(context, "overdue"));

        // Portrait, where a widget is at its tallest.
        int height = manager.getAppWidgetOptions(widgetId).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        views.setInt(R.id.today_side, "setGravity", height > TALL ? Gravity.TOP : Gravity.CENTER_VERTICAL);
        views.removeAllViews(R.id.today_list);
        views.setTextViewText(R.id.today_message, message);
        views.setViewVisibility(R.id.today_message, message != null ? View.VISIBLE : View.GONE);
        views.setTextViewTextSize(R.id.today_message, TypedValue.COMPLEX_UNIT_SP, ahead ? 13 : 15);
        if (message == null || ahead) {
            List<JSONObject> show = ahead ? next : due;
            int room = height - PADDING - (ahead ? HEADING : 0);
            int rows = Math.max(1, Math.min(MAX_ROWS, height > 0 ? room / ROW : 3));
            for (int i = 0; i < Math.min(rows, show.size()); i++) views.addView(R.id.today_list, row(context, show.get(i)));
        }
        manager.updateAppWidget(widgetId, views);
    }

    private static RemoteViews row(Context context, JSONObject item) {
        RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_today_row);
        row.setTextViewText(R.id.today_title, item.optString("t"));
        String time = item.optString("r");
        row.setTextViewText(R.id.today_time, time);
        row.setViewVisibility(R.id.today_time, time.isEmpty() ? View.GONE : View.VISIBLE);
        int color = Color.GRAY;
        try { color = soften(Color.parseColor(item.optString("c"))); } catch (RuntimeException e) { /* no color: gray */ }
        row.setInt(R.id.today_dot, "setColorFilter", color);
        row.setOnClickPendingIntent(R.id.today_row, open(context, "task?id=" + Uri.encode(item.optString("id"))));
        return row;
    }

    // "Tomorrow", else the date as the app writes it.
    private static String heading(Context context, String day) {
        SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        Calendar tomorrow = Calendar.getInstance();
        tomorrow.add(Calendar.DAY_OF_MONTH, 1);
        if (day.equals(iso.format(tomorrow.getTime()))) return context.getString(R.string.widget_today_tomorrow);
        try {
            return new SimpleDateFormat("EEE d MMM", Locale.US).format(iso.parse(day));
        } catch (ParseException e) {
            return day;
        }
    }

    // Muted as the app shows it (tagColors.ts soften()), near enough.
    private static int soften(int color) {
        float[] hsv = new float[3];
        Color.colorToHSV(color, hsv);
        hsv[1] *= 0.8f;
        return Color.HSVToColor(hsv);
    }

    // Each link is its own intent, so one request code serves them all. The
    // flags are OffologWidgetProvider's; see there before changing them.
    private static PendingIntent open(Context context, String link) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("com.offlog.app://" + link), context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
