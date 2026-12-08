package com.offlog.app;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// The camera is for one pairing scan, so the app gives the permission back:
// Android takes it away once the app's process has ended, and the next scan
// asks again. Before Android 13 there is no way to, and it stays.
@CapacitorPlugin(name = "CameraPermission")
public class CameraPermissionPlugin extends Plugin {
    @PluginMethod
    public void release(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().revokeSelfPermissionOnKill(Manifest.permission.CAMERA);
        }
        call.resolve();
    }
}
