import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cfg = vi.hoisted(() => ({ on: true, minutes: 5 }));
vi.mock('../src/config', () => ({ isAppLockEnabled: () => cfg.on, getAppLockTimeoutMinutes: () => cfg.minutes, syncPrivacyScreen: vi.fn() }));
vi.mock('../src/lib/theme', () => ({ refreshStatusBar: vi.fn() }));
const cap = vi.hoisted(() => ({ back: null as ((e: { canGoBack: boolean }) => void) | null, minimize: vi.fn() }));
vi.mock('@capacitor/app', () => ({ App: { addListener: (n: string, cb: never) => { if (n === 'backButton') cap.back = cb; }, minimizeApp: cap.minimize, toggleBackButtonHandler: async () => {} } }));
vi.mock('../src/lib/discovery', () => ({ backInReach: vi.fn() }));
import { LockGate } from '../src/lib/app/lockGate.svelte';
import { setupBackButton } from '../src/lib/app/backButton';

beforeEach(() => { cfg.on = true; cfg.minutes = 5; });

describe('the Windows window going away', () => {
  it.each([
    ['closed to the tray', true, 5, true], ['minimized', false, 5, false], ['minimized, with Immediately', false, 0, true],
  ])('%s', (_n, closed, minutes, locks) => {
    cfg.minutes = minutes;
    const g = new LockGate();
    g.away(closed);
    expect(g.locked).toBe(locks);
  });
  it('without a PIN nothing locks', () => {
    cfg.on = false;
    const g = new LockGate();
    g.away(true);
    expect(g.locked).toBe(false);
  });
});

describe('Android Back', () => {
  afterEach(() => { delete (window as { Capacitor?: unknown }).Capacitor; });
  it('on the lock screen only leaves the app; what is open behind it stays', async () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    let locked = true;
    await setupBackButton({ locked: () => locked, sidebarOpen: () => false, closeSidebar: () => {}, sethandler: () => {} });
    cap.back!({ canGoBack: true });
    expect(back).not.toHaveBeenCalled();
    expect(cap.minimize).toHaveBeenCalledTimes(1);
    locked = false;
    cap.back!({ canGoBack: true });
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });
});
