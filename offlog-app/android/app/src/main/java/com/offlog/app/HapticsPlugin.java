package com.offlog.app;

import android.os.Build;
import android.view.HapticFeedbackConstants;
import android.view.View;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Touch feedback through the system's own clicks (View.performHapticFeedback),
// tuned by the phone maker for its motor and following the phone's Touch
// feedback setting. @capacitor/haptics instead runs the motor for 43-100 ms,
// which reads as a buzz. Each kind falls back to the nearest constant an
// older Android has.
@CapacitorPlugin(name = "OfflogHaptics")
public class HapticsPlugin extends Plugin {

    static int constantFor(String kind, int sdk) {
        switch (kind) {
            case "confirm": return sdk >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
            case "reject": return sdk >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
            case "on": return sdk >= 34 ? HapticFeedbackConstants.TOGGLE_ON : HapticFeedbackConstants.CONTEXT_CLICK;
            case "off": return sdk >= 34 ? HapticFeedbackConstants.TOGGLE_OFF : HapticFeedbackConstants.CLOCK_TICK;
            case "hold": return HapticFeedbackConstants.LONG_PRESS;
            case "pickup": return sdk >= 34 ? HapticFeedbackConstants.DRAG_START : sdk >= 30 ? HapticFeedbackConstants.GESTURE_START : HapticFeedbackConstants.LONG_PRESS;
            case "drop": return sdk >= 30 ? HapticFeedbackConstants.GESTURE_END : HapticFeedbackConstants.CONTEXT_CLICK;
            case "slot": return sdk >= 34 ? HapticFeedbackConstants.SEGMENT_TICK : HapticFeedbackConstants.CLOCK_TICK;
            case "dial": return HapticFeedbackConstants.CLOCK_TICK;
            case "edge": return sdk >= 34 ? HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE : HapticFeedbackConstants.CONTEXT_CLICK;
            case "unedge": return sdk >= 34 ? HapticFeedbackConstants.GESTURE_THRESHOLD_DEACTIVATE : HapticFeedbackConstants.CLOCK_TICK;
            default: return -1;
        }
    }

    @PluginMethod
    public void perform(PluginCall call) {
        int constant = constantFor(call.getString("kind", ""), Build.VERSION.SDK_INT);
        if (constant < 0) { call.resolve(); return; }
        getActivity().runOnUiThread(() -> {
            View view = getBridge().getWebView();
            if (view != null) view.performHapticFeedback(constant);
            call.resolve();
        });
    }
}
