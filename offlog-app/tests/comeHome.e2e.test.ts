// A phone's day, against a real NyxDB: away from the computer, next to it
// again, the computer off and on. Away must read as offline, and being back
// must sync by itself. Same binary and skip rule as encryptedSync.e2e.test.ts.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';

// The test server sits on this computer; the app must see a home network.
vi.mock('../src/lib/pairingQr', async orig => ({ ...await orig<typeof import('../src/lib/pairingQr')>(), isLanUrl: () => true }));

const BIN = process.env.NYXDB_BIN || path.resolve(__dirname, '../../offlog-desktop/vendor/nyxdb-win/nyxdb.exe');
if (process.env.NYXDB_BIN && !fs.existsSync(BIN)) throw new Error('NYXDB_BIN does not exist: ' + BIN);
const USER = 'e2e', PASS = 'e2e-pass-' + process.pid;
const AUTH = 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64');
const KEY = Buffer.from(new Uint8Array(32).fill(9)).toString('base64');

describe.skipIf(!fs.existsSync(BIN))('away and back, with a real sync server', () => {
  let child: ChildProcess | null = null, data = '', port = 0, name = '';
  let app: typeof import('../src/lib/db');
  const base = () => `http://127.0.0.1:${port}`;

  async function computerOn() {
    child = spawn(BIN, [], { env: { ...process.env, NYXDB_ADDR: `127.0.0.1:${port}`, NYXDB_DATA: data, NYXDB_USER: USER, NYXDB_PASSWORD: PASS }, stdio: 'ignore' });
    await vi.waitFor(async () => expect((await fetch(base() + '/')).ok).toBe(true), { timeout: 20_000, interval: 100 });
    await fetch(`${base()}/${name}`, { method: 'PUT', headers: { Authorization: AUTH } });
  }
  async function computerOff() {
    const c = child;
    child = null;
    if (!c) return;
    c.kill();
    await new Promise(r => (c.exitCode !== null ? r(null) : c.once('exit', r)));
  }
  const status = (want: string, timeout: number) => vi.waitFor(() => expect(app.syncState.status).toBe(want), { timeout, interval: 50 });
  const onServer = async () => (await (await fetch(`${base()}/${name}`, { headers: { Authorization: AUTH } })).json()).doc_count as number;

  beforeAll(async () => {
    data = fs.mkdtempSync(path.join(os.tmpdir(), 'nyx-home-'));
    port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    // setup.ts keeps every database in memory, web addresses too.
    const g = globalThis as { PouchDB?: PouchDB.Static }, Memory = g.PouchDB!;
    g.PouchDB = new Proxy(Memory, { construct: (T, [at, o]) => new T(at, /^http/.test(String(at)) ? { ...o, adapter: 'http' } : o) });
    const cfg = await import('../src/config');
    name = await (await import('../src/lib/syncCrypto')).encryptedDbName(KEY);
    await cfg.setSyncCredentials(USER, PASS);
    cfg.setSyncKey(KEY);
    cfg.setSyncEnabled(true);
    cfg.setSyncUrl(`${base()}/${name}`);
    app = await import('../src/lib/db');
  }, 30_000);
  afterAll(async () => { app?.cancelSync(); await computerOff(); fs.rmSync(data, { recursive: true, force: true }); });

  it('with the computer out of reach it is offline, and keeps every change', async () => {
    await app.default.put({ _id: 'task:away', type: 'task', title: 'Written on the bus' } as never);
    app.startSync().catch(() => {});
    await status('offline', 10_000);
    expect(app.syncState.error).toBeNull();
  }, 20_000);

  it('once the computer is there it syncs by itself, with the app just left open', async () => {
    await new Promise(r => setTimeout(r, 8000)); // long enough for the waits to have grown
    await computerOn();
    await status('idle', 35_000);
    expect(app.syncState).toMatchObject({ unreachable: false, hostHere: null, error: null });
    expect(await onServer()).toBeGreaterThan(0);
  }, 70_000);

  it('the computer going off is offline again, not an error', async () => {
    await computerOff();
    await app.default.put({ _id: 'task:later', type: 'task', title: 'Written later' } as never);
    await status('offline', 30_000);
    expect(app.syncState.error).toBeNull();
  }, 40_000);

  it('opening the app next to the computer syncs within seconds', async () => {
    await computerOn();
    const before = await onServer(), at = Date.now();
    app.syncOnResume();
    await status('idle', 5000);
    expect(Date.now() - at).toBeLessThan(5000);
    expect(await onServer()).toBeGreaterThan(before);
  }, 40_000);

  it('back with nothing new to send, it still notices and says it is in step', async () => {
    await computerOff();
    app.syncOnResume();
    await status('offline', 30_000);
    await computerOn();
    await status('idle', 35_000);
  }, 90_000);
});
