package com.offlog.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "FocusCard")
public class FocusCardPlugin extends Plugin {
    private static WeakReference<FocusCardPlugin> live = new WeakReference<>(null);

    @Override
    public void load() {
        live = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (live.get() == this) live.clear();
    }

    // A button on the card was used while the app is alive.
    static void changed() {
        FocusCardPlugin plugin = live.get();
        if (plugin != null) plugin.notifyListeners("changed", new JSObject());
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(new JSObject().put("on", FocusCard.isOn(getContext())).put("blocked", FocusCard.isBlocked(getContext())).put("stopped", FocusCard.isStopped(getContext())).put("done", FocusCard.done(getContext())));
    }

    // Without force, a card stopped today stays gone.
    @PluginMethod
    public void show(PluginCall call) {
        JSONObject data;
        try {
            data = new JSONObject(call.getString("data", ""));
            JSONArray tasks = data.getJSONArray("tasks"), done = FocusCard.done(getContext());
            for (int i = 0; i < tasks.length(); i++)
                for (int j = 0; j < done.length(); j++)
                    if (done.getJSONObject(j).optString("id").equals(tasks.getJSONObject(i).optString("id"))) tasks.getJSONObject(i).put("done", true);
        } catch (JSONException e) {
            call.reject("data is not readable");
            return;
        }
        if (call.getBoolean("force", false) || !FocusCard.isStopped(getContext())) FocusCard.show(getContext(), data);
        call.resolve();
    }

    @PluginMethod
    public void hide(PluginCall call) {
        FocusCard.hide(getContext());
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        FocusCard.stop(getContext(), null);
        call.resolve();
    }

    @PluginMethod
    public void saved(PluginCall call) {
        String id = call.getString("id");
        if (id != null) FocusCard.forgetDone(getContext(), id);
        call.resolve();
    }
}
