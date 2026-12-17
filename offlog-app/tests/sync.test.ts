import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import db, { describeSyncError, attachSyncHandlers, startSync, syncNow, cancelSync, syncState, setHostHere, markAway } from '../src/lib/db';
import { setSyncEnabled, setSyncUrl, getSyncUrl } from '../src/config';

// Offline-queue robustness for sync. There's no CI-reachable
// CouchDB in this project to genuinely drop mid-replication against, so this
// covers the deterministic pieces that decide how a flaky/dropped connection
// is classified and recovered from, without any real network I/O:
//   1. describeSyncError() — what a given failure is actually told to the user.
//   2. attachSyncHandlers()'s settle-once guard — the fix that stopped
//      syncNow() from ever running two concurrent replications against the
//      same remote (a real bug this project shipped and fixed once already).
//   3. startSync() respecting the pause toggle — the one branch of
//      startSync() that's fully testable without touching the network, since
//      it returns before ever calling db.sync().
describe('describeSyncError', () => {
  // markError()'s offline branch only fires when navigator.onLine is false,
  // which it is NOT when you are on the right WiFi and the host PC is simply
  // powered off. The message must therefore not assert the network is wrong.
  it('does not blame the network for an unreachable host', () => {
    const msg = describeSyncError({ status: 0, message: 'Could not fetch' });
    expect(msg).not.toMatch(/check you'?re on the same network/i);
    expect(msg).toMatch(/switched off/i);
    expect(msg).toMatch(/address/i); // still names the other possible cause
  });

  it('classifies 401/403 as an auth failure: pair again when paired, check credentials otherwise', () => {
    localStorage.setItem('offlog_paired_host_uuid', 'h1');
    expect(describeSyncError({ status: 401 })).toMatch(/pair it again/i);
    expect(describeSyncError({ status: 403 })).toMatch(/pair it again/i);
    localStorage.removeItem('offlog_paired_host_uuid');
    expect(describeSyncError({ status: 401 })).toMatch(/did not accept the sync password/i);
  });

  it('a refusal by the encryption layer says so, never "cannot reach"', async () => {
    const { encryptedFetch } = await import('../src/lib/db/encryptedFetch');
    const { importSyncKey } = await import('../src/lib/syncCrypto');
    const f = encryptedFetch('http://pc:5984/offlog-e-x', await importSyncKey(btoa('k'.repeat(32))), () => {}, vi.fn());
    const err = await f('http://pc:5984/offlog-e-x/_find', { method: 'POST', body: '{}' }).catch(e => e);
    expect(describeSyncError(err)).toMatch(/^Could not sync securely/);
  });

  it('classifies 404 as the sync database missing', () => {
    expect(describeSyncError({ status: 404 })).toMatch(/database is missing/i);
  });

  it('classifies a network-shaped error (dropped connection) as unreachable', () => {
    expect(describeSyncError({ status: 0 })).toMatch(/could not reach/i);
    expect(describeSyncError({ name: 'TypeError', message: 'Could not fetch' })).toMatch(/could not reach/i);
    expect(describeSyncError({ message: 'network error occurred' })).toMatch(/could not reach/i);
  });

  it('falls back to the error message for anything unrecognized', () => {
    expect(describeSyncError({ message: 'something odd' })).toBe('Something unexpected stopped sync (something odd).');
  });

  it('is always whole sentences: the phone adds its own after them', () => {
    for (const e of [null, { status: 401 }, { status: 404 }, { status: 0 }, { message: 'odd' }, { message: 'Odd. ' }]) expect(describeSyncError(e)).toMatch(/^[A-Z].*[^.\s]\)?\.$/);
  });

  it('handles a falsy error without throwing', () => {
    expect(describeSyncError(null)).toMatch(/unknown/i);
  });
});

describe('attachSyncHandlers settle-once guard', () => {
  // A minimal fake of PouchDB's sync-event-emitter shape — just enough
  // chainable .on() to drive the same dedup logic attachSyncHandlers relies on.
  function fakeHandler() {
    const listeners: Record<string, ((...args: any[]) => void)[]> = {};
    const fake = {
      on(event: string, cb: (...args: any[]) => void) {
        (listeners[event] ??= []).push(cb);
        return fake;
      },
      fire(event: string, ...args: any[]) {
        (listeners[event] ?? []).forEach(cb => cb(...args));
      },
    };
    return fake;
  }

  it('only calls onSettle once even if both "paused" (with error) and "error" fire', () => {
    const handler = fakeHandler();
    const onSettle = vi.fn();
    attachSyncHandlers(handler, onSettle);

    // A dropped connection mid-replication can surface as an error event
    // and then an errored "paused" — exactly the race this guard exists for.
    handler.fire('error', new Error('dropped'));
    handler.fire('paused', new Error('dropped'));

    expect(onSettle).toHaveBeenCalledOnce();
  });

  it('settles cleanly (no error) on a successful "paused" with no error', () => {
    const handler = fakeHandler();
    const onSettle = vi.fn();
    attachSyncHandlers(handler, onSettle);

    handler.fire('paused', undefined);

    expect(onSettle).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  // Status must not show "synced" when devices
  // aren't actually syncing. Root cause: PouchDB's combined db.sync()
  // object always emits a bare 'paused' (no error) whenever either
  // direction pauses — including pausing to retry after a connection
  // failure under retry:true — because its internal pushPaused()/
  // pullPaused() listeners discard whatever error the underlying push/pull
  // sub-replication's own 'paused' event carried. These tests drive that
  // exact shape directly against handler.push/handler.pull (which real
  // PouchDB exposes as public instance properties on its Sync class).
  function fakeHandlerWithSubReplications() {
    const base = fakeHandler() as ReturnType<typeof fakeHandler> & {
      push: ReturnType<typeof fakeHandler>;
      pull: ReturnType<typeof fakeHandler>;
    };
    base.push = fakeHandler();
    base.pull = fakeHandler();
    return base;
  }

  it('surfaces a push sub-replication error even though the combined "paused" carries none', () => {
    const handler = fakeHandlerWithSubReplications();
    const onSettle = vi.fn();
    attachSyncHandlers(handler, onSettle);

    handler.push.fire('paused', new Error('unreachable'));
    handler.fire('paused', undefined); // PouchDB's combined wrapper — always errorless

    expect(onSettle).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(syncState.status).toBe('error');
  });

  it('surfaces a pull sub-replication error the same way', () => {
    const handler = fakeHandlerWithSubReplications();
    const onSettle = vi.fn();
    attachSyncHandlers(handler, onSettle);

    handler.pull.fire('paused', new Error('unreachable'));
    handler.fire('paused', undefined);

    expect(onSettle).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(syncState.status).toBe('error');
  });

  it('clears a stashed sub-replication error once that direction goes active again', () => {
    const handler = fakeHandlerWithSubReplications();
    const onSettle = vi.fn();
    attachSyncHandlers(handler, onSettle);

    handler.push.fire('paused', new Error('unreachable'));
    handler.push.fire('active'); // reconnected
    handler.push.fire('paused', undefined); // genuinely caught up this time
    handler.fire('paused', undefined);

    expect(onSettle).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(syncState.status).toBe('idle');
  });

  it('going active alone clears the stashed error, before that direction pauses again', () => {
    const handler = fakeHandlerWithSubReplications();
    const onSettle = vi.fn();
    attachSyncHandlers(handler, onSettle);

    handler.push.fire('paused', new Error('unreachable'));
    handler.push.fire('active');
    handler.fire('paused', undefined);

    expect(onSettle).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(syncState.status).toBe('idle');
  });

  it('still marks a genuinely successful sync as synced (no regression)', () => {
    const handler = fakeHandlerWithSubReplications();
    const onSettle = vi.fn();
    attachSyncHandlers(handler, onSettle);

    handler.push.fire('paused', undefined);
    handler.pull.fire('paused', undefined);
    handler.fire('paused', undefined);

    expect(onSettle).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(syncState.status).toBe('idle');
  });
});

// Being away from the computer is how a phone spends its day. Being next to it
// and not syncing is a fault. The status must never mix the two up.
describe('a computer that does not answer', () => {
  const was = getSyncUrl();
  const fail = (err: object) => {
    const on: Record<string, ((e?: unknown) => void)[]> = {};
    const h = { on(ev: string, cb: (e?: unknown) => void) { (on[ev] ??= []).push(cb); return h; } };
    attachSyncHandlers(h as never);
    on.paused.forEach(cb => cb(err));
    return () => on.paused.forEach(cb => cb(undefined));
  };
  beforeEach(() => { cancelSync(); setSyncEnabled(true); setSyncUrl('http://192.168.1.20:25984/offlog-e-x'); });
  afterEach(() => { fail({ status: 500 })(); cancelSync(); setSyncUrl(was); });

  it('on the home network is offline, not an error', () => {
    fail({ status: 0 });
    expect(syncState).toMatchObject({ status: 'offline', error: null, unreachable: true });
  });

  // The PC said "Offline until your computer is in reach" about its own server.
  it('on the PC itself, its own server not answering is a fault, never offline', () => {
    const w = window as { __TAURI_INTERNALS__?: unknown };
    w.__TAURI_INTERNALS__ = {};
    setSyncUrl('http://127.0.0.1:25984/offlog-e-x');
    localStorage.setItem('offlog_sidecar_url', 'http://127.0.0.1:25984/offlog-e-x');
    try {
      fail({ status: 0 });
      expect(syncState).toMatchObject({ status: 'error', unreachable: false });
      expect(syncState.error).toMatch(/sync server on this PC/);
    } finally {
      delete w.__TAURI_INTERNALS__;
      localStorage.removeItem('offlog_sidecar_url');
    }
  });

  // A long catch-up beside the computer was called "blocked" and restarted.
  it('data starting to move clears "not answering" at once', () => {
    const on: Record<string, ((e?: unknown) => void)[]> = {};
    const h = { on(ev: string, cb: (e?: unknown) => void) { (on[ev] ??= []).push(cb); return h; } };
    attachSyncHandlers(h as never);
    on.paused.forEach(cb => cb({ status: 0 }));
    expect(syncState.unreachable).toBe(true);
    on.change.forEach(cb => cb({ direction: 'pull', change: { docs_written: 3 } }));
    expect(syncState).toMatchObject({ unreachable: false, hostHere: null, status: 'syncing' });
  });

  it('is a fault once the computer is known to be here, until it syncs', () => {
    const recover = fail({ status: 0 });
    setHostHere('blocked');
    expect(syncState).toMatchObject({ status: 'error', hostHere: 'blocked' });
    expect(syncState.error).toMatch(/blocking Offlog/);
    fail({ status: 0 }); // the next try failing must not calm it down
    expect(syncState.status).toBe('error');
    recover();
    expect(syncState).toMatchObject({ status: 'idle', error: null, hostHere: null, unreachable: false });
    setHostHere('blocked'); // a look that ends after sync already works
    expect(syncState.status).toBe('idle');
  });

  it('leaving the Wi-Fi is offline at once, whatever was wrong before', () => {
    fail({ status: 0 });
    setHostHere('blocked');
    markAway();
    expect(syncState).toMatchObject({ status: 'offline', error: null, hostHere: null });
  });

  it('a server on the internet, or an answer that says no, is still an error', () => {
    fail({ status: 401 });
    expect(syncState).toMatchObject({ status: 'error', unreachable: false });
    for (const url of ['https://sync.example.com/offlog', 'http://127.0.0.1:25984/offlog']) {
      setSyncUrl(url);
      fail({ status: 0 });
      expect(syncState.status, url).toBe('error');
      markAway();
      expect(syncState.status, url).toBe('error');
    }
  });

  it('retries within half a minute, never after PouchDB\'s ten', async () => {
    const spy = vi.spyOn(db, 'sync').mockImplementation((() => { const h: any = { cancel: vi.fn(), on: () => h }; return h; }) as never);
    await startSync();
    syncNow().catch(() => {});
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    for (const [, opts] of spy.mock.calls as unknown as [unknown, { back_off_function: (n: number) => number }][]) {
      let wait = 0;
      const waits = Array.from({ length: 8 }, () => (wait = opts.back_off_function(wait)));
      expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    }
    spy.mockRestore();
  });
});

describe('startSync() respects the pause toggle', () => {
  beforeEach(() => {
    cancelSync(); // don't let a real handler from another test leak in
  });

  it('does not touch syncState.status (never attempts a connection) when sync is paused', () => {
    setSyncEnabled(false);
    syncState.status = 'error'; // prove startSync() actually short-circuits rather than happening to leave 'idle' already set
    startSync();
    expect(syncState.status).toBe('idle');
    setSyncEnabled(true); // restore default for any other test relying on it
  });
});

// Owner-reported real bug (2026-07-13): a phone reinstall wiped
// localStorage and silently reverted to a hardcoded stale default IP
// instead of showing "not connected" — DEFAULT_SYNC_URL no longer falls
// back to a real address (config.ts), and startSync()/syncNow() must
// both treat "no URL configured" as a no-op rather than attempting
// new PouchDB('', ...).
describe('startSync()/syncNow() treat an unconfigured URL as "nothing to do" (no hardcoded-address fallback)', () => {
  const originalUrl = getSyncUrl();
  beforeEach(() => {
    cancelSync();
    setSyncUrl('');
  });
  afterEach(() => {
    setSyncUrl(originalUrl); // restore whatever was configured before this suite ran
  });

  it('startSync() stays idle and never attaches a handler when no URL is configured', () => {
    syncState.status = 'error'; // prove it actually short-circuits, not happening to already be idle
    startSync();
    expect(syncState.status).toBe('idle');
  });

  it('syncNow() resolves immediately without attempting a connection when no URL is configured', async () => {
    syncState.status = 'error';
    await expect(syncNow()).resolves.toBeUndefined();
    expect(syncState.status).toBe('idle');
  });
});

// Reading credentials is async, so a resume and an 'online' event can start
// sync twice at once; only one live replication may come out of it.
describe('overlapping starts run one replication', () => {
  const originalUrl = getSyncUrl();
  let syncSpy: ReturnType<typeof vi.spyOn>;
  const fakeHandler = () => { const h: any = { cancel: vi.fn(), on: () => h }; return h; };
  beforeEach(() => {
    cancelSync();
    setSyncEnabled(true);
    setSyncUrl('http://192.0.2.1:5984/offlog');
    syncSpy = vi.spyOn(db, 'sync').mockImplementation((() => fakeHandler()) as never);
  });
  afterEach(() => { cancelSync(); syncSpy.mockRestore(); setSyncUrl(originalUrl); });

  it('an encrypted database reached without the key is refused, never synced', async () => {
    setSyncUrl('http://192.0.2.1:5984/offlog-e-0123456789abcdef');
    await expect(startSync()).rejects.toThrow(/holds encrypted data/);
    expect(syncSpy).not.toHaveBeenCalled();
    expect(syncState.error).toMatch(/holds encrypted data/);
  });

  it('two concurrent starts open one replication', async () => {
    await Promise.all([startSync(), startSync()]);
    expect(syncSpy).toHaveBeenCalledTimes(1);
  });

  it('a pause while credentials are read stops the start', async () => {
    const pending = startSync();
    cancelSync();
    await pending;
    expect(syncSpy).not.toHaveBeenCalled();
  });

  it('a restart replaces the replication and reuses the remote connection', async () => {
    await startSync();
    const first = syncSpy.mock.results[0].value;
    await startSync();
    expect(first.cancel).toHaveBeenCalled();
    expect(syncSpy).toHaveBeenCalledTimes(2);
    expect(syncSpy.mock.calls[1][0]).toBe(syncSpy.mock.calls[0][0]);
  });

  it('an overtaken Sync now settles instead of hanging', async () => {
    const a = syncNow();
    const b = startSync();
    await expect(a).resolves.toBeUndefined();
    await b;
    expect(syncSpy).toHaveBeenCalledTimes(1);
  });
});

// A project deleted on one device, tasks kept on the other: after a sync that
// pulled something, they move to Unsorted and the count is announced.
describe('tasks left in a deleted project', () => {
  it('a settled sync moves them to Unsorted', async () => {
    const { getTaskById, getProjects } = await import('../src/lib/db');
    await db.put({ _id: 'task:left-behind', type: 'task', project_id: 'project:deleted-elsewhere', space_id: 'space:unsorted', column_id: 'col:x', title: 'Left behind', body: '', priority: 2, due_date: null, reminder_at: null, tags: [], position: 1, deleted: false, created_at: '', updated_at: '', source: 'phone' });
    const listeners: Record<string, ((...a: unknown[]) => void)[]> = {};
    const h = { on(ev: string, cb: (...a: unknown[]) => void) { (listeners[ev] ??= []).push(cb); return h; } };
    const before = syncState.rehomed;
    attachSyncHandlers(h as never, () => {});
    listeners.change?.forEach(cb => cb({ direction: 'pull', change: { docs_written: 1 } }));
    listeners.paused?.forEach(cb => cb(undefined));
    await vi.waitFor(() => expect(syncState.rehomed).toBe(before + 1), { timeout: 4000 });
    const home = (await getProjects('space:unsorted'))[0];
    expect((await getTaskById('task:left-behind'))!.project_id).toBe(home._id);
  });
});
