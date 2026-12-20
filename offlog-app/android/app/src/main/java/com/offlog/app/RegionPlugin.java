package com.offlog.app;

import android.icu.util.Calendar;
import android.icu.util.TimeZone;
import android.icu.util.ULocale;
import android.text.format.DateFormat;
import androidx.core.text.util.LocalePreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

// The phone's own first day of the week and 12/24-hour clock. The WebView's
// Intl sees only the language, not Settings → System → Regional preferences
// (Android 14+) or the 24-hour switch, so a phone set to English (US) with
// Monday first would otherwise get Sunday.
@CapacitorPlugin(name = "OfflogRegion")
public class RegionPlugin extends Plugin {

    // Only Sunday and Monday exist in Offlog: any other first day is Monday,
    // as in config/display.ts.
    static boolean mondayFirst(String firstDay) {
        return !LocalePreferences.FirstDayOfWeek.SUNDAY.equals(firstDay);
    }

    // A first day set in Regional preferences rides on the locale as its "fw"
    // extension and wins. Without one, the language's region is a poor guess
    // (English (US) is used everywhere), so the country of the phone's time
    // zone decides: Yerevan gives Monday, New York Sunday. A calendar app's own
    // setting is private to that app and can't be read.
    static boolean phoneMondayFirst() {
        Locale format = Locale.getDefault(Locale.Category.FORMAT);
        if (format.getUnicodeLocaleType("fw") != null) return mondayFirst(LocalePreferences.getFirstDayOfWeek());
        String region = TimeZone.getRegion(java.util.TimeZone.getDefault().getID());
        if (region != null && region.length() == 2) {
            return Calendar.getInstance(new ULocale("und_" + region)).getFirstDayOfWeek() != Calendar.SUNDAY;
        }
        return mondayFirst(LocalePreferences.getFirstDayOfWeek());
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject ret = new JSObject();
        boolean monday;
        try {
            monday = phoneMondayFirst();
        } catch (RuntimeException e) {
            // ICU throws on a zone id it doesn't know; the locale's answer still stands.
            monday = mondayFirst(LocalePreferences.getFirstDayOfWeek());
        }
        ret.put("monday", monday);
        ret.put("h24", DateFormat.is24HourFormat(getContext()));
        call.resolve(ret);
    }
}
