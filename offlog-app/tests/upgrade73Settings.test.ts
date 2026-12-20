import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../src/config';
import * as T from '../src/lib/theme';
import * as B from '../src/lib/autoBackup';
import { loadFocusLock } from '../src/lib/focusLock';

// This device's settings as Offlog 7.3.0 (c9048bd9) left them, read by this
// version. settings.json was written by 7.3.0's own config.ts, theme.ts,
// autoBackup.ts and focusLock.ts run from a checkout of that commit (web
// platform, as here):
//   defaults: what 7.3.0 read from an empty storage, and what reading wrote;
//   changed:  storage after every setting was moved off its default through
//             7.3.0's own setters, what 7.3.0 then read, its App Lock PIN and
//             recovery code, and the sync password it saved.
// A key renamed, or a value read differently, without a migration shows up
// here as a user's choice silently changed by the update.
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'v7.3.0', 'settings.json'), 'utf8'));

const read = () => ({
  getSyncKey: C.getSyncKey(), getSyncUrl: C.getSyncUrl(), hasSavedSyncUrl: C.hasSavedSyncUrl(), getDeviceName: C.getDeviceName(),
  hasShownNamePrompt: C.hasShownNamePrompt(), isSyncEnabled: C.isSyncEnabled(), getDefaultReminderTime: C.getDefaultReminderTime(),
  getNotificationsEnabled: C.getNotificationsEnabled(), getQuietHours: C.getQuietHours(), getAutoUpdateCheckEnabled: C.getAutoUpdateCheckEnabled(),
  getWeekStartsMonday: C.getWeekStartsMonday(), getCalendarDots: C.getCalendarDots(), getTimeFormat24h: C.getTimeFormat24h(),
  isHapticsEnabled: C.isHapticsEnabled(), isAppLockEnabled: C.isAppLockEnabled(), getAppLockHint: C.getAppLockHint(),
  hasAppLockRecoveryCode: C.hasAppLockRecoveryCode(), isAppLockBiometricEnabled: C.isAppLockBiometricEnabled(),
  getAppLockTimeoutMinutes: C.getAppLockTimeoutMinutes(), isPrivacyScreenEnabled: C.isPrivacyScreenEnabled(),
  getPairedHostUuid: C.getPairedHostUuid(), getPairedHostName: C.getPairedHostName(),
  getThemeMode: T.getThemeMode(), getHighContrast: T.getHighContrast(), getReduceMotion: T.getReduceMotion(), getReduceTransparency: T.getReduceTransparency(),
  isAutoBackupEnabled: B.isAutoBackupEnabled(), getLastAutoBackupAt: B.getLastAutoBackupAt(),
  loadFocusLock: loadFocusLock(),
});
// A developer's own .env can name a sync server; 7.3.0's default is the one without it.
// An untouched install's week start and clock follow the machine's region in
// both versions, so they are this machine's, not the one that wrote the fixture.
const defaults = () => ({
  ...fixture.defaults.read, getSyncUrl: import.meta.env.VITE_SYNC_URL || fixture.defaults.read.getSyncUrl,
  getWeekStartsMonday: C.localeWeekStartsMonday(), getTimeFormat24h: C.localeTimeFormat24h(),
});
const seed = (storage: Record<string, string>) => { for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); };

// Focus picks count only on their own day, so the clock stands on the day the fixture was written.
const fixtureDay: string = fixture.changed.read.loadFocusLock.date;
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${fixtureDay}T12:00:00`));
});
afterEach(() => { vi.useRealTimers(); });

describe("7.3.0's settings, read by this version", () => {
  it('every choice a user made reads the same', async () => {
    seed(fixture.changed.storage);
    expect(read()).toEqual(fixture.changed.read);
    expect(await C.getSyncCredentials()).toEqual(fixture.changed.credentials);
  });

  it('the App Lock PIN and recovery code set on 7.3.0 still unlock', async () => {
    seed(fixture.changed.storage);
    expect(await C.verifyAppLockPin(fixture.changed.pin)).toBe(true);
    expect(await C.verifyAppLockPin('0000')).toBe(false);
    expect(await C.verifyAppLockRecoveryCode(fixture.changed.recoveryCode)).toBe(true);
  });

  it('a user who never changed a setting keeps the same defaults', () => {
    expect(read()).toEqual(defaults());
  });

  it('defaults 7.3.0 had already written read the same', () => {
    seed(fixture.defaults.storageAfterRead);
    expect(read()).toEqual(defaults());
  });
});
