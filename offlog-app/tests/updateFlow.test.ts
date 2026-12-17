import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The desktop update flow's phases against a mocked updater plugin: progress
// from download events, the relaunch marker around install, and the rule
// that a check never replaces an update being downloaded or ready.
const up = vi.hoisted(() => ({ check: vi.fn(), relaunch: vi.fn(), invoke: vi.fn(), mark: vi.fn(), auto: true }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: () => up.check() }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: () => up.relaunch() }));
vi.mock('../src/config', () => ({
  isTauri: () => true,
  getAutoUpdateCheckEnabled: () => up.auto,
  invokeTauri: (c: string) => up.invoke(c),
  markUpdateRelaunch: (on: boolean) => up.mark(on),
}));

type Ev = { event: string; data: { contentLength?: number; chunkLength?: number } };
function fakeUpdate(events: Ev[] = [], opts: { downloadFails?: boolean; installFails?: boolean } = {}) {
  return {
    version: '9.9.9', body: 'notes',
    close: vi.fn(async () => {}),
    download: vi.fn(async (cb: (e: Ev) => void) => {
      for (const e of events) cb(e);
      if (opts.downloadFails) throw new Error('net');
    }),
    install: vi.fn(async () => { if (opts.installFails) throw new Error('locked'); }),
  };
}
async function load() {
  vi.resetModules();
  return import('../src/lib/desktop/updateChecker');
}

beforeEach(() => {
  up.check.mockReset(); up.relaunch.mockReset().mockResolvedValue(undefined);
  up.invoke.mockReset().mockResolvedValue(undefined); up.mark.mockReset(); up.auto = true;
});
afterEach(() => { vi.useRealTimers(); });

describe('update flow', () => {
  it('download reports progress from the events, capped at 100, then ready', async () => {
    const u = await load();
    up.check.mockResolvedValue(fakeUpdate([
      { event: 'Started', data: { contentLength: 200 } },
      { event: 'Progress', data: { chunkLength: 50 } },
      { event: 'Progress', data: { chunkLength: 250 } },
      { event: 'Finished', data: {} },
    ]));
    const seen: (number | undefined)[] = [];
    u.updateState.subscribe(s => { if (s.phase === 'downloading') seen.push(s.progress); });
    await u.checkForUpdate();
    expect(get(u.updateState)).toEqual({ phase: 'available', version: '9.9.9', body: 'notes' });
    await u.downloadUpdate();
    expect(seen).toEqual([0, 25, 100]);
    expect(get(u.updateState)).toMatchObject({ phase: 'ready', progress: 100, version: '9.9.9' });
  });

  it('saves open editors before installing, which ends the process', async () => {
    const u = await load();
    const order: string[] = [];
    (await import('../src/lib/openEdits')).keepOnLeave(quitting => { order.push(`save ${quitting}`); });
    const upd = fakeUpdate();
    upd.install.mockImplementation(async () => { order.push('install'); });
    up.check.mockResolvedValue(upd);
    await u.checkForUpdate();
    await u.installUpdate();
    expect(order).toEqual(['save true', 'install']);
  });

  it('without a content length, progress is unknown rather than a wrong number', async () => {
    const u = await load();
    up.check.mockResolvedValue(fakeUpdate([{ event: 'Started', data: {} }, { event: 'Progress', data: { chunkLength: 10 } }]));
    await u.checkForUpdate();
    await u.downloadUpdate();
    expect(get(u.updateState).progress).toBeUndefined();
  });

  it('a failed download says so', async () => {
    const u = await load();
    up.check.mockResolvedValue(fakeUpdate([], { downloadFails: true }));
    await u.checkForUpdate();
    await u.downloadUpdate();
    expect(get(u.updateState)).toMatchObject({ phase: 'error', error: 'Could not download the update. Please try again.' });
  });

  it('install marks the relaunch, saves the window, installs, then relaunches', async () => {
    const u = await load();
    const upd = fakeUpdate([{ event: 'Finished', data: {} }]);
    up.check.mockResolvedValue(upd);
    const order: string[] = [];
    up.mark.mockImplementation((on: boolean) => order.push(`mark:${on}`));
    up.invoke.mockImplementation(async (c: string) => { order.push(c); });
    upd.install.mockImplementation(async () => { order.push('install'); });
    up.relaunch.mockImplementation(async () => { order.push('relaunch'); });
    await u.checkForUpdate();
    await u.downloadUpdate();
    await u.installUpdate();
    expect(order).toEqual(['mark:true', 'save_window_state', 'stop_sync_server', 'install', 'relaunch']);
  });

  it('a failed install clears the relaunch marker and says so; a failed window save does not stop it', async () => {
    const u = await load();
    up.check.mockResolvedValue(fakeUpdate([], { installFails: true }));
    up.invoke.mockRejectedValue(new Error('no window'));
    await u.checkForUpdate();
    await u.installUpdate();
    expect(up.mark.mock.calls).toEqual([[true], [false]]);
    expect(get(u.updateState)).toMatchObject({ phase: 'error', error: 'Could not install the update. Please restart Offlog and try again.' });
    expect(up.relaunch).not.toHaveBeenCalled();
  });

  it('a second Restart while installing does nothing, and the modal shows the restart', async () => {
    const u = await load();
    const upd = fakeUpdate([{ event: 'Finished', data: {} }]);
    let finish: () => void = () => {};
    upd.install.mockImplementation(() => new Promise<void>(r => { finish = r; }));
    up.check.mockResolvedValue(upd);
    await u.checkForUpdate();
    await u.downloadUpdate();
    const first = u.installUpdate();
    expect(get(u.updateState).phase).toBe('installing');
    await u.installUpdate();
    await u.checkForUpdate();
    await vi.waitFor(() => expect(upd.install).toHaveBeenCalledTimes(1));
    finish(); await first;
    expect(upd.install).toHaveBeenCalledTimes(1);
    expect(up.check).toHaveBeenCalledTimes(1);
  });

  it('an offer on screen stays through a failed check, and a later answer replaces it', async () => {
    const u = await load();
    up.check.mockResolvedValue(fakeUpdate());
    await u.checkForUpdate();
    const seen: string[] = [];
    const stop = u.updateState.subscribe(s => seen.push(s.phase));
    up.check.mockRejectedValue(new Error('offline'));
    await u.checkForUpdate();
    expect(get(u.updateState)).toMatchObject({ phase: 'available', version: '9.9.9' });
    up.check.mockResolvedValue({ ...fakeUpdate(), version: '9.9.10' });
    await u.checkForUpdate();
    stop();
    expect(seen).toEqual(['available', 'available']);
    expect(get(u.updateState)).toMatchObject({ phase: 'available', version: '9.9.10' });
  });

  it('download and install do nothing before an update is found', async () => {
    const u = await load();
    await u.downloadUpdate();
    await u.installUpdate();
    expect(get(u.updateState)).toEqual({ phase: 'idle' });
    expect(up.mark).not.toHaveBeenCalled();
  });

  it('a check while downloading or ready is skipped; a failed check says so', async () => {
    const u = await load();
    u.updateState.set({ phase: 'ready' });
    await u.checkForUpdate();
    expect(up.check).not.toHaveBeenCalled();
    u.updateState.set({ phase: 'idle' });
    up.check.mockRejectedValue(new Error('offline'));
    await u.checkForUpdate();
    expect(get(u.updateState)).toEqual({ phase: 'error', error: 'Could not check for updates. Please try again.' });
  });
});

describe('background checks', () => {
  it('check at start and every six hours while on; switched off, nothing is checked; started once', async () => {
    vi.useFakeTimers();
    const u = await load();
    up.check.mockResolvedValue(null);
    u.startBackgroundUpdateChecks();
    u.startBackgroundUpdateChecks();
    await vi.advanceTimersByTimeAsync(0);
    expect(up.check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6 * 3600e3);
    expect(up.check).toHaveBeenCalledTimes(2);
    up.auto = false;
    await vi.advanceTimersByTimeAsync(6 * 3600e3);
    expect(up.check).toHaveBeenCalledTimes(2);
  });
});
