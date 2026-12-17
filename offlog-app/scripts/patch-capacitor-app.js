// Runs on `npm install` (postinstall). @capacitor/app's
// applyBackButtonHandlerState() flips its OnBackPressedCallback from the
// plugin thread; androidx then re-registers the window's OnBackInvokedCallback
// off the main thread and Android can keep its own "leave the app" callback on
// top, so Back exits instead of reaching the app. Running the flip on the UI
// thread fixes it. Idempotent; drop this script once the plugin does it itself.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

// capacitor-zeroconf's build file names a ProGuard default the Android Gradle
// plugin 9 removed, which stops the whole build.
const zeroconf = 'node_modules/capacitor-zeroconf/android/build.gradle';
if (existsSync(zeroconf)) {
  const gradle = readFileSync(zeroconf, 'utf8');
  if (gradle.includes("'proguard-android.txt'")) writeFileSync(zeroconf, gradle.replace("'proguard-android.txt'", "'proguard-android-optimize.txt'"));
}

// capacitor-zeroconf reads the phone's addresses once, when the app starts, and
// listens only on those: after a move to another Wi-Fi it never hears the PC.
// Read them again whenever a new search starts (discovery.ts closes the old one).
const zcJava = 'node_modules/capacitor-zeroconf/android/src/main/java/io/trik/capacitor/zeroconf/ZeroConf.java';
if (existsSync(zcJava)) {
  const java = readFileSync(zcJava, 'utf8').replace(/\r\n/g, '\n');
  const anchor = 'Log.d(TAG, "Watch " + type + domain);\n\n        if (browserManager == null) {\n';
  if (!java.includes('refreshAddresses()')) {
    if (java.split(anchor).length !== 2) {
      console.error('patch-capacitor-app: capacitor-zeroconf watchService changed upstream; update or remove its patch.');
      process.exit(1);
    }
    const method = `
    private void refreshAddresses() {
        try {
            List<InetAddress> all = new CopyOnWriteArrayList<>();
            List<InetAddress> v6 = new CopyOnWriteArrayList<>();
            List<InetAddress> v4 = new CopyOnWriteArrayList<>();
            for (NetworkInterface networkInterface : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!networkInterface.isUp() || !networkInterface.supportsMulticast()) continue;
                for (InetAddress address : Collections.list(networkInterface.getInetAddresses())) {
                    if (address.isLoopbackAddress()) continue;
                    if (address instanceof Inet6Address) { all.add(address); v6.add(address); }
                    else if (address instanceof Inet4Address) { all.add(address); v4.add(address); }
                }
            }
            addresses = all;
            ipv6Addresses = v6;
            ipv4Addresses = v4;
        } catch (Exception e) {
            Log.e(TAG, e.getMessage(), e);
        }
    }

    public void watchService(`;
    writeFileSync(zcJava, java.replace(anchor, anchor + '            refreshAddresses();\n').replace('\n    public void watchService(', method));
    console.log('patch-capacitor-app: capacitor-zeroconf reads the addresses again on every search');
  }
}

// @capacitor/local-notifications can't tell a one-time reminder that rang from
// one that came due while the phone was off, so after a restart it shows
// neither. Note each one as it rings; after a restart, ring those from the
// last 24 hours that never rang (the PC's catch-up window).
const ln = 'node_modules/@capacitor/local-notifications/android/src/main/kotlin/com/capacitorjs/plugins/localnotifications/';
if (existsSync(ln + 'TimedNotificationPublisher.kt')) {
  const patchKt = (name, from, to) => {
    const kt = readFileSync(ln + name, 'utf8');
    if (kt.includes('offlog_rang')) return;
    if (kt.split(from).length !== 2) {
      console.error(`patch-capacitor-app: ${name} changed upstream; update or remove its missed-reminder patch.`);
      process.exit(1);
    }
    writeFileSync(ln + name, kt.replace(from, to));
  };
  patchKt('TimedNotificationPublisher.kt',
    '        notificationManager.notify(id, notification)\n',
    '        notificationManager.notify(id, notification)\n' +
    '        context.getSharedPreferences("offlog_rang", Context.MODE_PRIVATE).edit().putLong(id.toString(), System.currentTimeMillis()).apply()\n');
  patchKt('LocalNotificationRestoreReceiver.kt',
    '                if (!schedule.isPerpetual() && notification.isTriggered()) {\n                    if (notification.cancelled) storage.deleteNotification(id)\n                    continue\n                }\n',
    '                if (!schedule.isPerpetual() && notification.isTriggered()) {\n' +
    '                    val due = schedule.at\n' +
    '                    val rang = context.getSharedPreferences("offlog_rang", Context.MODE_PRIVATE).getLong(id, 0L)\n' +
    '                    val missed = !notification.cancelled && due != null && rang < due.time && Date().time - due.time < 24L * 60 * 60 * 1000\n' +
    '                    if (!missed) {\n' +
    '                        if (notification.cancelled) storage.deleteNotification(id)\n' +
    '                        continue\n' +
    '                    }\n' +
    '                }\n');
}

const file = 'node_modules/@capacitor/app/android/src/main/java/com/capacitorjs/plugins/app/AppPlugin.java';
if (!existsSync(file)) process.exit(0);

const src = readFileSync(file, 'utf8');
const flip = 'this.onBackPressedCallback.setEnabled(backButtonHandlerEnabled && !edgeGestureHandlerEnabled);';
const at = src.indexOf('private void applyBackButtonHandlerState()');
// Already on the UI thread (ours, or upstream's own fix in any formatting):
// leave it alone rather than nest a second runOnUiThread.
if (at >= 0 && src.slice(at, at + 400).includes('runOnUiThread')) process.exit(0);
// Fails the install rather than warning: a warning scrolls past in CI, and
// the release APK would quietly exit the app on Back again.
if (at < 0 || src.split(flip).length !== 2) {
  console.error('patch-capacitor-app: applyBackButtonHandlerState changed upstream and the patch no longer applies. Check whether @capacitor/app now runs it on the UI thread, then update or remove this script.');
  process.exit(1);
}
writeFileSync(file, src.replace(flip, `getActivity().runOnUiThread(() -> ${flip.slice(0, -1)});`));
console.log('patch-capacitor-app: the Back handler now flips on the UI thread');
