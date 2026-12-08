import { registerPlugin } from '@capacitor/core';

const CameraPermission = registerPlugin<{ release(): Promise<void> }>('CameraPermission');

/** Hands the camera permission back to Android (CameraPermissionPlugin.java). */
export function releaseCameraPermission(): void {
  if (window.Capacitor?.isNativePlatform?.()) CameraPermission.release().catch(() => {});
}
