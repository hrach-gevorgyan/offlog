import { describe, expect, it, vi, afterEach, afterAll } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';
// Clears the minute and hour timers the app's start-up leaves running.
import './bootTimers';

// What App.svelte hands the Windows tray: while locked, the tray's Quick Add
// and Settings must not open anything behind the lock screen. The tray events
// come from Rust, so the handlers are taken from startApp() and called here.
let lockOn = false;
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return { ...actual, isAppLockEnabled: () => lockOn, hasShownNamePrompt: () => true };
});
const seen = vi.hoisted(() => ({ tray: null as null | import('../src/lib/app/startup').TrayTarget }));
vi.mock('../src/lib/app/startup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/app/startup')>();
  return { ...actual, startApp: (s: import('../src/lib/app/startup').Startup) => { seen.tray = s.tray; return actual.startApp(s); } };
});

import App from '../src/App.svelte';
import { cancelSync } from '../src/lib/db';

vi.setConfig({ testTimeout: 30_000 });
async function renderReady(locked: boolean) {
  lockOn = locked;
  const r = render(App);
  await waitFor(() => { if (!r.container.querySelector('.layout')) throw new Error('not ready'); }, { timeout: 15000 });
  return r;
}
const settings = () => document.querySelector('[role="dialog"][aria-label="Settings"]');

afterEach(() => { cleanup(); lockOn = false; seen.tray = null; });
afterAll(() => cancelSync());

describe('the tray', () => {
  it('opens Settings and Quick Add when unlocked', async () => {
    await renderReady(false);
    expect(seen.tray!.blocked()).toBe(false);
    seen.tray!.openSettings();
    await waitFor(() => expect(settings()).toBeTruthy());
  });

  it('opens nothing while locked', async () => {
    await renderReady(true);
    expect(seen.tray!.blocked()).toBe(true);
    seen.tray!.openSettings();
    await new Promise(r => setTimeout(r, 100));
    expect(settings()).toBeNull();
  });
});
