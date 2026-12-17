import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// scripts/patch-capacitor-app.js runs on install; the Android build compiles
// these plugin files straight from node_modules, so a patch that didn't land
// ships the old fault.
const read = (p: string) => readFileSync('node_modules/' + p, 'utf8');
const LN = '@capacitor/local-notifications/android/src/main/kotlin/com/capacitorjs/plugins/localnotifications/';

describe('plugin patches are in place', () => {
  it('discovery reads the phone addresses again on every search', () => {
    const java = read('capacitor-zeroconf/android/src/main/java/io/trik/capacitor/zeroconf/ZeroConf.java');
    expect(java).toMatch(/if \(browserManager == null\) \{\n\s+refreshAddresses\(\);/);
  });

  it('a reminder that came due while the phone was off still rings after the restart', () => {
    expect(read(LN + 'TimedNotificationPublisher.kt')).toContain('"offlog_rang"');
    expect(read(LN + 'LocalNotificationRestoreReceiver.kt')).toMatch(/val missed = [^\n]*rang < due\.time/);
  });
});
