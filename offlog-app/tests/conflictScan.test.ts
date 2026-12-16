import { afterEach, describe, expect, it, vi } from 'vitest';

// After a sync settles, the conflict scan reads every non-log document, so it
// runs only when a pull brought something in: a push can't create a conflict
// here, and on the desktop a sync settles after nearly every edit.
describe('conflict scan after a sync settles', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('scans on the first settle, then only after a pull wrote documents', async () => {
    vi.resetModules();
    const mod = await import('../src/lib/db');
    const spy = vi.spyOn(mod.default, 'allDocs');
    const scans = () => spy.mock.calls.filter(c => (c[0] as { conflicts?: boolean } | undefined)?.conflicts).length;
    const listeners: Record<string, ((e?: unknown) => void)[]> = {};
    const handler = { on(ev: string, cb: (e?: unknown) => void) { (listeners[ev] ??= []).push(cb); return handler; } };
    mod.attachSyncHandlers(handler as never);
    // The scan waits a second after a settle; on a busy computer three real
    // ones plus the work outlast the test's time limit.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const settle = async () => { listeners.paused.forEach(cb => cb(undefined)); await vi.advanceTimersByTimeAsync(1300); await quiet(); };
    // Until the database has nothing more to answer, however slow it is.
    const quiet = async () => { for (let n = -1; n !== scans();) { n = scans(); for (let i = 0; i < 100; i++) await new Promise(r => setImmediate(r)); } };

    await settle();
    const first = scans();
    expect(first).toBeGreaterThan(0);

    listeners.change.forEach(cb => cb({ direction: 'push', change: { docs_written: 3 } }));
    await settle();
    expect(scans()).toBe(first);

    listeners.change.forEach(cb => cb({ direction: 'pull', change: { docs_written: 1 } }));
    await settle();
    expect(scans()).toBeGreaterThan(first);
    spy.mockRestore();
  });
});
