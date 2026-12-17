import { describe, expect, it, vi } from 'vitest';

const cfg = vi.hoisted(() => ({ lock: true, privacy: true }));
vi.mock('../src/config', () => ({
  isAppLockEnabled: () => cfg.lock, setAppLockPin: vi.fn(), clearAppLockPin: vi.fn(),
  getAppLockTimeoutMinutes: () => 5, setAppLockTimeoutMinutes: vi.fn(), getAppLockHint: () => '',
  isAppLockBiometricEnabled: () => false, setAppLockBiometricEnabled: vi.fn(),
  syncPrivacyScreen: vi.fn(), isPrivacyScreenEnabled: () => cfg.privacy, setPrivacyScreenEnabled: vi.fn(),
}));
import { AppLockSettings } from '../src/lib/desktop/settings/appLockSettings.svelte';

describe('AppLockSettings refresh', () => {
  // "Forgot PIN?" on the lock screen turns the privacy switch off as well.
  it('re-reads the privacy switch along with the lock', () => {
    const s = new AppLockSettings();
    expect(s.privacyScreenEnabled).toBe(true);
    cfg.lock = false; cfg.privacy = false;
    s.refresh();
    expect(s.enabled).toBe(false);
    expect(s.privacyScreenEnabled).toBe(false);
  });
});
