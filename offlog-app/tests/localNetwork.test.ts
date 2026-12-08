import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';

const m = vi.hoisted(() => ({ url: 'http://192.168.1.20:5984/offlog-e-1', on: true, check: vi.fn(), request: vi.fn(), openSettings: vi.fn(), startSync: vi.fn(), confirm: vi.fn() }));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ check: m.check, request: m.request, openSettings: m.openSettings }) }));
vi.mock('../src/config', () => ({ getSyncUrl: () => m.url, isSyncEnabled: () => m.on }));
vi.mock('../src/lib/db', () => ({ startSync: m.startSync }));
vi.mock('../src/lib/confirm', () => ({ confirmAction: m.confirm }));
import { allowLan, checkLan, lanAllowed, offerLan, syncsOverLan, watchLan } from '../src/lib/localNetwork';

const says = (f: typeof m.check, state: string) => f.mockResolvedValue({ state });
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.removeItem('offlog_lan_asked_at');
  m.url = 'http://192.168.1.20:5984/offlog-e-1'; m.on = true;
  m.startSync.mockResolvedValue(undefined);
  m.openSettings.mockResolvedValue(undefined);
  window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true } as unknown as typeof window.Capacitor;
});
afterEach(() => { delete window.Capacitor; });

describe('local network permission', () => {
  it('off Android there is nothing to ask', async () => {
    delete window.Capacitor;
    expect(await allowLan()).toBe(true);
    expect(m.check).not.toHaveBeenCalled();
  });

  it('is needed for a computer on this network, not for a server on the internet', () => {
    expect(syncsOverLan()).toBe(true);
    for (const [url, needed] of [['http://my-pc:5984/offlog', true], ['http://pc.local:5984/offlog', true], ['https://sync.example.com/offlog', false], ['http://8.8.8.8/offlog', false], ['', false]] as const) {
      m.url = url;
      expect(syncsOverLan(), url).toBe(needed);
    }
    m.url = 'http://192.168.1.20:5984/x'; m.on = false;
    expect(syncsOverLan()).toBe(false);
  });

  it('asks, and remembers the answer', async () => {
    says(m.check, 'prompt'); says(m.request, 'granted');
    expect(await allowLan()).toBe(true);
    expect(get(lanAllowed)).toBe(true);
    m.request.mockImplementation(() => new Promise(r => setTimeout(() => r({ state: 'denied' }), 600)));
    expect(await allowLan()).toBe(false);
    expect(get(lanAllowed)).toBe(false);
    // Someone read the question and said no: that is their answer.
    expect(m.openSettings).not.toHaveBeenCalled();
  });

  it('opens Android’s settings once it no longer shows the question', async () => {
    says(m.check, 'prompt'); says(m.request, 'denied');
    expect(await allowLan()).toBe(false);
    expect(m.openSettings).toHaveBeenCalledTimes(1);
  });

  it('a plugin that fails never stops sync', async () => {
    m.check.mockRejectedValue(new Error('not implemented'));
    expect(await checkLan()).toBe(true);
  });

  it('at startup explains, asks, then syncs; not again for a week', async () => {
    says(m.check, 'prompt'); says(m.request, 'granted'); m.confirm.mockResolvedValue(true);
    await offerLan();
    expect(m.confirm.mock.calls[0][0]).toMatch(/Nearby devices/);
    expect(m.startSync).toHaveBeenCalledTimes(1);
    says(m.check, 'prompt');
    await offerLan();
    expect(m.confirm).toHaveBeenCalledTimes(1);
  });

  it('Not now asks nothing of Android', async () => {
    says(m.check, 'prompt'); m.confirm.mockResolvedValue(false);
    await offerLan();
    expect(m.request).not.toHaveBeenCalled();
    expect(m.startSync).not.toHaveBeenCalled();
  });

  it('never bothers someone who doesn’t sync, or already said yes', async () => {
    m.on = false; says(m.check, 'prompt');
    await offerLan();
    m.on = true; says(m.check, 'granted');
    await offerLan();
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it('syncs on coming back from Android’s settings with a yes', async () => {
    says(m.check, 'denied');
    await checkLan();
    watchLan();
    says(m.check, 'granted');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(m.startSync).toHaveBeenCalledTimes(1));
  });
});
