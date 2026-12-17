import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Everything the Android app may ask for, plugins included: a package update
// can add one without anyone here typing it. A new line needs docs/privacy.md,
// docs/security.md and Play's Data safety form changed first.
const ALLOWED = [
  'ACCESS_LOCAL_NETWORK', 'ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'CAMERA', 'CHANGE_WIFI_MULTICAST_STATE',
  'INTERNET', 'POST_NOTIFICATIONS', 'POST_PROMOTED_NOTIFICATIONS', 'RECEIVE_BOOT_COMPLETED', 'SCHEDULE_EXACT_ALARM',
  'USE_BIOMETRIC', 'VIBRATE', 'WAKE_LOCK',
];

it('the app and its plugins declare exactly the permissions written down', () => {
  const deps = Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).dependencies);
  const manifests = ['android/app/src/main/AndroidManifest.xml',
    ...deps.map(d => `node_modules/${d}/android/src/main/AndroidManifest.xml`), 'node_modules/@capacitor/android/capacitor/src/main/AndroidManifest.xml'].filter(existsSync);
  expect(manifests.length).toBeGreaterThan(5);
  const found = manifests.flatMap(f => [...readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '').matchAll(/<uses-permission[^>]*android:name="android\.permission\.(\w+)"/g)].map(m => m[1]));
  expect([...new Set(found)].sort()).toEqual(ALLOWED);
  expect(readdirSync('node_modules/@capacitor').length).toBeGreaterThan(5);
});

// Without these Android rebuilds the activity on rotation or a window resize,
// and the WebView reloads: an open editor and its unsaved text are gone.
it('the main screen survives rotation and resizing', () => {
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const main = /<activity\b[^>]*android:name="\.MainActivity"[^>]*>/.exec(manifest)?.[0] ?? '';
  const changes = /android:configChanges="([^"]*)"/.exec(main)?.[1].split('|') ?? [];
  expect(changes).toEqual(expect.arrayContaining(['orientation', 'screenSize', 'smallestScreenSize', 'screenLayout']));
});
