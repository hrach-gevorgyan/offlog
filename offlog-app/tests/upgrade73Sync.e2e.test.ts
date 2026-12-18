// A 7.3.0 device and this version syncing end-to-end encrypted through one
// real NyxDB, both ways, as happens while one of a user's devices has updated
// and the other not yet. The 7.3.0 side is that release's own encryptedFetch
// and syncCrypto (tests/fixtures/v7.3.0/), its data the 7.3.0 database
// fixture (see upgrade73.test.ts). Needs the NyxDB binary, like
// encryptedSync.e2e.test.ts: NYXDB_BIN, or the vendored one; skips without it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';
import { importSyncKey, encryptedDbName } from '../src/lib/syncCrypto';
import { encryptedFetch } from '../src/lib/db/encryptedFetch';
import { removePhantomConflicts } from '../src/lib/db';
import { importSyncKey as importSyncKey73 } from './fixtures/v7.3.0/syncCrypto';
import { encryptedFetch as encryptedFetch73 } from './fixtures/v7.3.0/encryptedFetch';

const PouchDB = (globalThis as { PouchDB?: PouchDB.Static }).PouchDB!;
const BIN = process.env.NYXDB_BIN || path.resolve(__dirname, '../../offlog-desktop/vendor/nyxdb-win/nyxdb.exe');
if (process.env.NYXDB_BIN && !fs.existsSync(BIN)) throw new Error('NYXDB_BIN does not exist: ' + BIN);
const USER = 'e2e', PASS = 'e2e-pass-' + process.pid;
const AUTH = 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64');
const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i * 11 % 256)).toString('base64');
const dump = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'v7.3.0', 'database.json'), 'utf8')) as Record<string, any>[];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(what: string, check: () => Promise<boolean>, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) { try { if (await check()) return; } catch {} if (Date.now() > end) throw new Error('timed out waiting for ' + what); await sleep(150); }
}
type Db = PouchDB.Database;

describe.skipIf(!fs.existsSync(BIN))('a 7.3.0 device and this version, encrypted, through a real NyxDB', () => {
  let child: ChildProcess, data: string, base: string, url: string;
  let rejected73 = 0, rejectedNew = 0;
  let n = 0;

  beforeAll(async () => {
    data = fs.mkdtempSync(path.join(os.tmpdir(), 'nyx-up73-'));
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    base = `http://127.0.0.1:${port}`;
    child = spawn(BIN, [], { env: { ...process.env, NYXDB_ADDR: `127.0.0.1:${port}`, NYXDB_DATA: data, NYXDB_USER: USER, NYXDB_PASSWORD: PASS }, stdio: 'ignore' });
    await until('NyxDB', async () => (await fetch(base + '/')).ok);
  }, 30000);

  afterAll(async () => {
    child?.kill();
    await new Promise(r => (child?.exitCode !== null ? r(null) : child.once('exit', r)));
    fs.rmSync(data, { recursive: true, force: true });
  });

  // One encrypted database per test; both versions name it the same way.
  async function freshServer() {
    const name = await encryptedDbName(KEY);
    url = `${base}/${name}`;
    await fetch(url, { method: 'DELETE', headers: { Authorization: AUTH } });
    await fetch(url, { method: 'PUT', headers: { Authorization: AUTH } });
  }
  // Built the way each version's db/sync.ts remote() builds it.
  const remote73 = async () => new PouchDB(url, { adapter: 'http', auth: { username: USER, password: PASS }, fetch: encryptedFetch73(url, await importSyncKey73(KEY), (k: number) => { rejected73 += k; }) } as PouchDB.Configuration.RemoteDatabaseConfiguration);
  // `seen` collects every URL this version asks the server for.
const remoteNew = async (seen: string[] = []) => new PouchDB(url, { adapter: 'http', auth: { username: USER, password: PASS }, fetch: encryptedFetch(url, await importSyncKey(KEY), k => { rejectedNew += k; }, (u, i) => { seen.push(u); return fetch(u, i); }) } as PouchDB.Configuration.RemoteDatabaseConfiguration);
  const device = (name: string) => new PouchDB(`${name}-${n++}`, { adapter: 'memory' });
  const sync = async (local: Db, server: Db) => { await local.replicate.to(server); await local.replicate.from(server); };

  // Every doc's winner, its losing leaves and its attachment bytes.
  async function state(d: Db) {
    const r = await d.allDocs({ include_docs: true, conflicts: true, attachments: true });
    return Object.fromEntries(r.rows.filter(x => !x.id.startsWith('_')).map(x => {
      const doc = x.doc as Record<string, any>;
      const atts = Object.fromEntries(Object.entries(doc._attachments ?? {}).map(([k, a]: [string, any]) => [k, a.data]));
      return [x.id, { rev: doc._rev, conflicts: [...(doc._conflicts ?? [])].sort(), atts, body: { ...doc, _rev: undefined, _conflicts: undefined, _attachments: undefined } }];
    }));
  }

  it('a 7.3.0 database reaches this version whole, and edits on both sides converge', async () => {
    await freshServer();
    rejected73 = 0; rejectedNew = 0;
    const old = device('old-phone'), neu = device('new-pc');
    await old.bulkDocs(dump as never[], { new_edits: false });
    const r73 = await remote73(), rNew = await remoteNew();

    await sync(old, r73);
    await sync(neu, rNew);
    expect(await state(neu)).toEqual(await state(old));

    // Each side edits, adds and deletes; both edit one task apart.
    const task = (await old.allDocs({ startkey: 'task:', endkey: 'task:￰', include_docs: true })).rows.map(r => r.doc as any).filter(t => !t.deleted);
    const [shared, onlyOld, onlyNew, gone] = task;
    await old.put({ ...await old.get(shared._id), title: 'From the old phone' });
    await neu.put({ ...await neu.get(shared._id), title: 'From the new PC' });
    await old.put({ ...await old.get(onlyOld._id), body: 'old edit' });
    await neu.put({ ...await neu.get(onlyNew._id), body: 'new edit', pinned: true });
    await neu.put({ _id: 'task:made-on-new', type: 'task', title: 'Made on 7.5', project_id: shared.project_id, space_id: shared.space_id, column_id: shared.column_id, body: '', priority: 2, due_date: null, reminder_at: null, tags: ['new'], position: 99999, deleted: false, created_at: '2026-12-18T00:00:00.000Z', updated_at: '2026-12-18T00:00:00.000Z', source: 'pc',
      _attachments: { 'att:n': { content_type: 'text/plain', data: Buffer.from('from 7.5').toString('base64') } } });
    await old.put({ _id: 'task:made-on-old', type: 'task', title: 'Made on 7.3', project_id: shared.project_id, space_id: shared.space_id, column_id: shared.column_id, body: '', priority: 1, due_date: null, reminder_at: null, tags: [], position: 88888, deleted: false, created_at: '2026-12-18T00:00:00.000Z', updated_at: '2026-12-18T00:00:00.000Z', source: 'phone' });
    await neu.put({ ...await neu.get(gone._id), deleted: true });
    await old.remove(await old.get('tag:urgent'));

    for (let i = 0; i < 2; i++) { await sync(old, r73); await sync(neu, rNew); }

    const a = await state(old), b = await state(neu);
    expect(b).toEqual(a);
    expect(a['task:made-on-new'].atts['att:n']).toBe(Buffer.from('from 7.5').toString('base64'));
    expect(a['task:made-on-old'].body.title).toBe('Made on 7.3');
    expect(a[gone._id].body.deleted).toBe(true);
    expect(a['tag:urgent']).toBeUndefined();
    // The split edit is a conflict on both, the same one, for the user to settle.
    expect(a[shared._id].conflicts.length).toBe(1);
    expect(rejected73).toBe(0);
    expect(rejectedNew).toBe(0);

    // This version's one-time phantom clean-up keeps real conflicts.
    expect(await removePhantomConflicts(neu, rNew)).toBe(true);
    expect((await state(neu))[shared._id].conflicts.length).toBe(1);

    // The old side settles it; the new side follows.
    const doc = await old.get(shared._id, { conflicts: true }) as any;
    for (const rev of doc._conflicts) await old.remove(shared._id, rev);
    await sync(old, r73); await sync(neu, rNew);
    expect((await state(neu))[shared._id].conflicts).toEqual([]);
    expect(await state(neu)).toEqual(await state(old));
  }, 120000);

  it('an updated device keeps its place: no download from scratch, its unsent edits go up', async () => {
    await freshServer();
    rejected73 = 0; rejectedNew = 0;
    const other = device('other'), me = device('me');
    await other.bulkDocs(dump as never[], { new_edits: false });
    await sync(other, await remote73());
    // This device on 7.3.0, synced up.
    await sync(me, await remote73());
    // Edited offline, then the app updates before the next sync.
    const t = (await me.allDocs({ startkey: 'task:', endkey: 'task:￰', include_docs: true })).rows.map(r => r.doc as any).find(x => !x.deleted)!;
    await me.put({ ...t, title: 'Edited before the update' });
    await me.put({ ...(await me.get('meta:focus')), taskIds: [t._id] });

    const seen: string[] = [];
    const rNew = await remoteNew(seen);
    const up = await me.replicate.to(rNew);
    const down = await me.replicate.from(rNew);
    expect(up.docs_written).toBe(2);
    expect(down.docs_read).toBe(0);
    // Read on from 7.3.0's checkpoint, not the whole feed again.
    const feeds = seen.filter(u => u.includes('/_changes'));
    expect(feeds.length).toBeGreaterThan(0);
    expect(feeds.filter(u => /[?&]since=0(&|$)/.test(u))).toEqual([]);
    expect(rejectedNew).toBe(0);

    // And the 7.3.0 device still reads what this one wrote.
    await sync(other, await remote73());
    expect((await other.get(t._id) as any).title).toBe('Edited before the update');
    expect(rejected73).toBe(0);
  }, 120000);

  it("a 7.3.0 device keeps its place after this version has used the server", async () => {
    await freshServer();
    rejected73 = 0; rejectedNew = 0;
    const neu = device('new'), old = device('old');
    await neu.bulkDocs(dump as never[], { new_edits: false });
    await sync(neu, await remoteNew());
    await sync(old, await remote73());
    await neu.put({ ...(await neu.get('meta:focus')), taskIds: [] });
    await sync(neu, await remoteNew());
    const down = await old.replicate.from(await remote73());
    expect(down.docs_written).toBe(1);
    expect(rejected73).toBe(0);
    expect(await state(old)).toEqual(await state(neu));
  }, 120000);
});
