package com.offlog.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

// From Android 17 an app must be allowed to reach other devices on the Wi-Fi;
// without it, every connection to the computer just times out. Before that
// there is nothing to ask, and the permission doesn't exist.
@CapacitorPlugin(name = "LocalNetwork", permissions = @Permission(alias = "lan", strings = "android.permission.ACCESS_LOCAL_NETWORK"))
public class LocalNetworkPlugin extends Plugin {
    private static final int ANDROID_17 = 37;

    private JSObject state() {
        boolean free = Build.VERSION.SDK_INT < ANDROID_17;
        return new JSObject().put("state", free ? "granted" : getPermissionState("lan").toString());
    }

    @PluginMethod
    public void check(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void request(PluginCall call) {
        if ("granted".equals(state().getString("state"))) call.resolve(state());
        else requestPermissionForAlias("lan", call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        call.resolve(state());
    }

    // Refused twice, Android no longer shows the question.
    @PluginMethod
    public void openSettings(PluginCall call) {
        Uri app = Uri.fromParts("package", getContext().getPackageName(), null);
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app));
        call.resolve();
    }
}
