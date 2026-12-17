package com.offlog.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// Today's Focus on the lock screen: an ongoing notification that Android 16+
// also shows as a chip in the status bar (a Live Update). The database is out
// of reach here, so Done is noted and focusCard.ts finishes the task: at once
// while the app is alive, else when it next opens.
public class FocusCard extends BroadcastReceiver {
    private static final String PREFS = "focus_card", DATA = "data", DONE = "done", STOPPED = "stopped", CHANNEL = "focus";
    private static final String ACTION_DONE = "com.offlog.app.FOCUS_DONE", ACTION_STOP = "com.offlog.app.FOCUS_STOP";
    private static final int ID = 0x0F0C05;

    @Override
    public void onReceive(Context context, Intent intent) {
        // The task the button was drawn for: a second tap must not finish the next one.
        // A restart wipes every notification: today's card comes back with it.
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            if (isOn(context) && !isStopped(context)) draw(context);
            return;
        }
        if (ACTION_DONE.equals(intent.getAction())) finish(context, intent.getStringExtra("id"));
        else if (ACTION_STOP.equals(intent.getAction())) stop(context, intent.getStringExtra("date"));
        else return;
        FocusCardPlugin.changed();
    }

    // {date, locked, tasks: [{id, t, done}]}; a card of another day is over.
    private static JSONObject load(Context context) {
        try {
            JSONObject data = new JSONObject(prefs(context).getString(DATA, "{}"));
            return today().equals(data.optString("date")) ? data : null;
        } catch (JSONException e) {
            return null;
        }
    }

    static boolean isOn(Context context) {
        return load(context) != null;
    }

    // Drawn, but kept off the screen: notifications, or this kind, are off.
    static boolean isBlocked(Context context) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return true;
        NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    static boolean isStopped(Context context) {
        return today().equals(prefs(context).getString(STOPPED, ""));
    }

    // [{id, date}] finished on the card and not yet in the database.
    static JSONArray done(Context context) {
        try {
            return new JSONArray(prefs(context).getString(DONE, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    static void show(Context context, JSONObject data) {
        prefs(context).edit().putString(DATA, data.toString()).remove(STOPPED).apply();
        draw(context);
    }

    static void hide(Context context) {
        prefs(context).edit().remove(DATA).apply();
        NotificationManagerCompat.from(context).cancel(ID);
    }

    // Away for the rest of `date`, the card's own day: at midnight Android's
    // timeout ends yesterday's card, which says nothing about today's.
    static void stop(Context context, String date) {
        prefs(context).edit().putString(STOPPED, date == null ? today() : date).apply();
        hide(context);
    }

    static void forgetDone(Context context, String id) {
        JSONArray left = new JSONArray(), all = done(context);
        for (int i = 0; i < all.length(); i++) if (!id.equals(all.optJSONObject(i).optString("id"))) left.put(all.optJSONObject(i));
        prefs(context).edit().putString(DONE, left.toString()).apply();
    }

    private static void finish(Context context, String id) {
        JSONObject data = load(context);
        JSONArray tasks = data == null ? null : data.optJSONArray("tasks");
        if (tasks == null || id == null) return;
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject task = tasks.optJSONObject(i);
            if (!id.equals(task.optString("id")) || task.optBoolean("done")) continue;
            try {
                task.put("done", true);
                JSONArray done = done(context).put(new JSONObject().put("id", id).put("date", today()));
                // commit: this process may be gone the moment the broadcast ends.
                prefs(context).edit().putString(DONE, done.toString()).putString(DATA, data.toString()).commit();
            } catch (JSONException e) {
                return;
            }
        }
        draw(context);
    }

    private static void draw(Context context) {
        JSONObject data = load(context);
        JSONArray tasks = data == null ? null : data.optJSONArray("tasks");
        if (tasks == null) return;
        JSONObject now = null, next = null;
        int done = 0;
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject task = tasks.optJSONObject(i);
            if (task.optBoolean("done")) done++;
            else if (now == null) now = task;
            else if (next == null) next = task;
        }
        if (now == null) {
            hide(context);
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, context.getString(R.string.focus_card_channel), NotificationManager.IMPORTANCE_DEFAULT);
        // Quiet by having no sound: a LOW channel is left off many lock screens.
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);

        // With App Lock on, focusCard.ts sends no titles and there is no Done.
        boolean locked = data.optBoolean("locked");
        String count = context.getString(R.string.focus_card_count, done, tasks.length());
        NotificationCompat.ProgressStyle style = new NotificationCompat.ProgressStyle().setProgress(done * 100);
        for (int i = 0; i < tasks.length(); i++) style.addProgressSegment(new NotificationCompat.ProgressStyle.Segment(100));
        NotificationCompat.Builder card = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(locked ? context.getString(R.string.focus_card_locked) : now.optString("t"))
            .setContentText(locked ? count : next == null ? context.getString(R.string.focus_card_last) : context.getString(R.string.focus_card_next, next.optString("t")))
            .setSubText(locked ? null : count)
            .setShortCriticalText(done + "/" + tasks.length())
            .setStyle(style)
            .setOngoing(true)
            .setRequestPromotedOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setTimeoutAfter(untilMidnight())
            .setContentIntent(TodayWidgetProvider.open(context, "focus"))
            // Swiped away counts as Stop, so nothing brings it back.
            .setDeleteIntent(tell(context, ACTION_STOP, null));
        if (!locked) card.addAction(0, context.getString(R.string.focus_card_done), tell(context, ACTION_DONE, now.optString("id")));
        card.addAction(0, context.getString(R.string.focus_card_stop), tell(context, ACTION_STOP, null));
        try {
            NotificationManagerCompat.from(context).notify(ID, card.build());
        } catch (SecurityException e) { /* notifications are off */ }
    }

    private static PendingIntent tell(Context context, String action, String id) {
        Intent intent = new Intent(action, null, context, FocusCard.class).putExtra("id", id).putExtra("date", today());
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    private static long untilMidnight() {
        Calendar c = Calendar.getInstance();
        c.add(Calendar.DAY_OF_MONTH, 1);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return Math.max(1000, c.getTimeInMillis() - System.currentTimeMillis());
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
