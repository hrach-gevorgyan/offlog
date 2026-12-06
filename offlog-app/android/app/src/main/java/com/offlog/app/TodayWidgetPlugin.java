package com.offlog.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// todayWidget.ts hands over the tasks; they are kept for the widget to draw,
// in app-private storage.
@CapacitorPlugin(name = "TodayWidget")
public class TodayWidgetPlugin extends Plugin {
    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("data is missing");
            return;
        }
        TodayWidgetProvider.save(getContext(), data);
        call.resolve();
    }
}
