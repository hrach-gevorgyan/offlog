import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';
// Clears the minute and hour timers the app's start-up leaves running.
import './bootTimers';

const h = vi.hoisted(() => ({ locked: false, launch: '', quickAdd: vi.fn(), listener: null as null | ((e: { url: string }) => void) }));
vi.mock('@capacitor/app', () => ({ App: {
  getLaunchUrl: async () => (h.launch ? { url: h.launch } : undefined),
  addListener: async (name: string, fn: (e: { url: string }) => void) => { if (name === 'appUrlOpen') h.listener = fn; return { remove() {} }; },
  toggleBackButtonHandler: async () => {}, minimizeApp: async () => {}, getInfo: async () => ({ version: '0' }),
} }));
vi.mock('../src/lib/phone/nav', async (importOriginal) => {
  const { writable } = await import('svelte/store');
  return { ...await importOriginal<typeof import('../src/lib/phone/nav')>(), isPhone: writable(true) };
});
vi.mock('../src/lib/phone/PhoneApp.svelte', () => ({ default: () => {} }));
vi.mock('../src/lib/phone/PhoneLock.svelte', () => ({ default: () => {} }));
vi.mock('../src/config', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/config')>(), isAppLockEnabled: () => h.locked, hasShownNamePrompt: () => true,
}));

// Loading it later would replace the window.Capacitor set below.
import '@capacitor/core';
import App from '../src/App.svelte';
import { actions } from '../src/lib/phone/nav';

const link = (n: number, text: string) => `com.offlog.app://share?n=${n}&subject=&text=${encodeURIComponent(text)}`;
async function start() {
  const r = render(App);
  await waitFor(() => { if (!r.container.querySelector('.layout') || !h.listener) throw new Error('not ready'); }, { timeout: 15000 });
  return r;
}
beforeEach(() => {
  sessionStorage.clear();
  h.locked = false; h.launch = ''; h.listener = null; h.quickAdd.mockReset();
  actions.quickAdd = h.quickAdd;
  (window as any).Capacitor = { ...(window as any).Capacitor, isNativePlatform: () => true };
});
afterEach(() => { cleanup(); delete (window as any).Capacitor; });

describe('sharing text into Offlog', () => {
  it('a share that starts the app opens Quick add once, though Android reports it twice', async () => {
    h.launch = link(1, 'Call the plumber');
    await start();
    await waitFor(() => expect(h.quickAdd).toHaveBeenCalledWith(null, { title: 'Call the plumber', body: '' }));
    h.listener!({ url: h.launch });
    await new Promise(r => setTimeout(r, 100));
    expect(h.quickAdd).toHaveBeenCalledTimes(1);
  }, 20000);

  it('a share into the running app opens Quick add', async () => {
    await start();
    h.listener!({ url: link(2, 'Second') });
    await waitFor(() => expect(h.quickAdd).toHaveBeenCalledWith(null, { title: 'Second', body: '' }));
  }, 20000);

  it('waits behind App Lock', async () => {
    h.locked = true; h.launch = link(3, 'Secret');
    await start();
    await new Promise(r => setTimeout(r, 200));
    expect(h.quickAdd).not.toHaveBeenCalled();
  }, 20000);
});
