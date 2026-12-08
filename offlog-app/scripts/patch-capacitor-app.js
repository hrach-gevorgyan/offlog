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
