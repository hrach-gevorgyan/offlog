package com.offlog.app;

import android.text.format.DateFormat;
import androidx.core.text.util.LocalePreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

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

    @PluginMethod
    public void get(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("monday", mondayFirst(LocalePreferences.getFirstDayOfWeek()));
        ret.put("h24", DateFormat.is24HourFormat(getContext()));
        call.resolve(ret);
    }
}
