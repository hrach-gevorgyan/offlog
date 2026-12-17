import { beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Socket } from 'node:net';
import { syncNow, cancelSync } from '../src/lib/db';

// A server that takes the connection and never answers. "Sync now" waited on
// a replication that was then canceled, and stayed on "Syncing…" for good.
beforeAll(() => {
  const g = globalThis as { PouchDB: PouchDB.Static };
  const Real = g.PouchDB;
  g.PouchDB = new Proxy(Real, { construct: (T, [at, o]) => new T(at, /^http/.test(String(at)) ? { ...o, adapter: 'http' } : o) });
});

describe('Sync now', () => {
  for (const how of ['canceled', 'overtaken by another'] as const) {
    it(`finishes when its run is ${how}`, async () => {
      const socks: Socket[] = [];
      const srv = createServer(s => { socks.push(s); s.on('error', () => {}); });
      await new Promise<void>(r => srv.listen(0, () => r()));
      localStorage.setItem('offlog_sync_url', `http://127.0.0.1:${(srv.address() as { port: number }).port}/offlog`);
      let state = 'waiting';
      syncNow().then(() => { state = 'done'; }, () => { state = 'failed'; });
      await new Promise(r => setTimeout(r, 300));
      if (how === 'canceled') cancelSync(); else syncNow(true).catch(() => {});
      await new Promise(r => setTimeout(r, 300));
      expect(state).not.toBe('waiting');
      cancelSync();
      socks.forEach(s => s.destroy());
      srv.close();
      localStorage.removeItem('offlog_sync_url');
    }, 10_000);
  }
});

// On another Wi-Fi the phone said "Up to date" before reaching the computer:
// the status stayed idle until the first answer.
describe('starting sync', () => {
  it('says it is syncing until the computer answers', async () => {
    const { startSync, syncState } = await import('../src/lib/db');
    const { setSyncEnabled } = await import('../src/config');
    const srv = createServer(s => { s.on('error', () => {}); });
    await new Promise<void>(r => srv.listen(0, () => r()));
    localStorage.setItem('offlog_sync_url', `http://127.0.0.1:${(srv.address() as { port: number }).port}/offlog`);
    setSyncEnabled(true);
    syncState.status = 'idle'; syncState.unreachable = false;
    startSync().catch(() => {});
    await new Promise(r => setTimeout(r, 300));
    expect(syncState.status).toBe('syncing');
    cancelSync();
    srv.close();
    localStorage.removeItem('offlog_sync_url');
  }, 10_000);
});
