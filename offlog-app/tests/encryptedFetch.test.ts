import { describe, it, expect, beforeAll, vi } from 'vitest';
import { importSyncKey, encryptId, encryptDoc, decryptDoc, encryptAttachment, type SyncKeys } from '../src/lib/syncCrypto';
import { encryptedFetch } from '../src/lib/db/encryptedFetch';

// The translator against a scripted server: what leaves is sealed, what comes
// back is opened, and every refused item is reported once.
const DB = 'http://pc:5984/offlog-e';
let k: SyncKeys;
beforeAll(async () => { k = await importSyncKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(5)))); });
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('encryptedFetch', () => {
  it('seals documents on the way out', async () => {
    const inner = vi.fn(async (_u: string, init?: RequestInit) => json(JSON.parse(String(init!.body)).docs.map((d: { _id: string }) => ({ ok: true, id: d._id, rev: '1-a' }))));
    const f = encryptedFetch(DB, k, () => {}, inner);
    const res = await f(DB + '/_bulk_docs', { method: 'POST', body: JSON.stringify({ new_edits: false, docs: [{ _id: 'task:1', _rev: '1-a', title: 'Secret' }] }) });
    const sent = JSON.parse(String(inner.mock.calls[0][1]!.body));
    expect(JSON.stringify(sent)).not.toContain('Secret');
    expect(sent.docs[0]._id).toBe(await encryptId(k, 'task:1'));
    expect(await decryptDoc(k, sent.docs[0])).toEqual({ _id: 'task:1', _rev: '1-a', title: 'Secret' });
    expect((await res.json())[0].id).toBe('task:1');
  });

  it('a change row with a forged id is dropped and reported', async () => {
    const good = await encryptId(k, 'task:1');
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async () => json({ results: [{ id: good, seq: 1, changes: [] }, { id: 'task:planted', seq: 2, changes: [] }], last_seq: 2 }));
    const out = await (await f(DB + '/_changes?since=0')).json();
    expect(out.results.map((r: { id: string }) => r.id)).toEqual(['task:1']);
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it('a checkpoint planted in a listing is dropped and reported, never stored', async () => {
    const good = await encryptId(k, 'task:1');
    const planted = { _id: '_local/offlog_seed', _rev: '0-1', revs: { planted: 'not sealed' } };
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async (u: string) => u.includes('_bulk_get')
      ? json({ results: [{ id: planted._id, docs: [{ ok: planted }] }] })
      : json({ results: [{ id: good, seq: 1, changes: [] }, { id: planted._id, seq: 2, changes: [{ rev: '0-1' }], doc: planted }], last_seq: 2 }));
    const out = await (await f(DB + '/_changes?since=0&include_docs=true')).json();
    expect(out.results.map((r: { id: string }) => r.id)).toEqual(['task:1']);
    const got = await (await f(DB + '/_bulk_get?revs=true', { method: 'POST', body: JSON.stringify({ docs: [{ id: planted._id, rev: '0-1' }] }) })).json();
    expect(got.results).toEqual([]);
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it('a fetched document that does not open is dropped and reported', async () => {
    const sid = await encryptId(k, 'task:1');
    const sealed = await encryptDoc(k, { _id: 'task:1', _rev: '2-b', title: 'ok' });
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async () => json({ results: [{ id: sid, docs: [{ ok: sealed }, { ok: { _id: sid, _rev: '3-c', _deleted: true } }] }] }));
    const out = await (await f(DB + '/_bulk_get?revs=true', { method: 'POST', body: JSON.stringify({ docs: [{ id: 'task:1', rev: '2-b' }, { id: 'task:1', rev: '3-c' }] }) })).json();
    expect(out.results[0].id).toBe('task:1');
    expect(out.results[0].docs).toEqual([{ ok: { _id: 'task:1', _rev: '2-b', title: 'ok' } }]);
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  // Chromium takes a Response's blob() type from its headers at construction;
  // Node reads them later, so the type is checked where it is set.
  it('a pulled attachment is built with its real type from the start', async () => {
    const sid = await encryptId(k, 'task:1');
    const sealed = await encryptAttachment(k, sid, 'att:1', new Uint8Array([1, 2, 3]), 'image/svg+xml');
    const f = encryptedFetch(DB, k, () => {}, async () => new Response(sealed, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } }));
    const Real = globalThis.Response;
    const built: (string | null)[] = [];
    vi.stubGlobal('Response', class extends Real {
      constructor(body?: BodyInit | null, init?: ResponseInit) { super(body, init); built.push(new Headers(init?.headers).get('content-type')); }
    });
    await f(DB + '/task%3A1/att%3A1');
    vi.unstubAllGlobals();
    expect(built.at(-1)).toBe('image/svg+xml');
  });

  it('checkpoints are sealed on the way out, and a forged one reads as missing', async () => {
    let stored: Record<string, unknown> = {};
    const inner = vi.fn(async (_u: string, init?: RequestInit) => {
      if (init?.method === 'PUT') { stored = JSON.parse(String(init.body)); return json({ ok: true, id: '_local/abc', rev: '0-1' }); }
      return json({ ...stored, _rev: '0-1' });
    });
    const f = encryptedFetch(DB, k, () => {}, inner);
    await f(DB + '/_local/abc', { method: 'PUT', body: JSON.stringify({ _id: '_local/abc', last_seq: 'seq-marker-57', session_id: 's' }) });
    expect(JSON.stringify(stored)).not.toContain('seq-marker');
    expect(await (await f(DB + '/_local/abc')).json()).toMatchObject({ last_seq: 'seq-marker-57', session_id: 's' });
    stored = { _id: '_local/abc', last_seq: '999', session_id: 's' };
    expect((await f(DB + '/_local/abc')).status).toBe(404);
  });

  it('counts each refused revision once, however often the server sends it', async () => {
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async () => json({ results: [{ id: 'task:planted', seq: 1, changes: [{ rev: '1-a' }] }], last_seq: 1 }));
    await f(DB + '/_changes?since=0');
    await f(DB + '/_changes?since=0');
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it('fails closed: another address, or a write that is not a replication, is never sent', async () => {
    const inner = vi.fn(async () => json({ ok: true }));
    const f = encryptedFetch(DB, k, () => {}, inner);
    await expect(f('http://pc:5984/offlog/task%3A1')).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f('http://pc:5984/offlog-e-other/_changes')).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/_bulk_docs', { method: 'POST', body: JSON.stringify({ docs: [{ _id: 'task:1', title: 'Secret' }] }) })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/task%3A1', { method: 'PUT', body: JSON.stringify({ title: 'Secret' }) })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/task%3A1?rev=1-a', { method: 'DELETE' })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/task%3A1/att%3A1', { method: 'PUT', body: 'bytes' })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB, { method: 'POST', body: JSON.stringify({ title: 'Secret' }) })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/_find', { method: 'POST', body: '{}' })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/_security')).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/_changes?filter=_doc_ids', { method: 'POST', body: JSON.stringify({ doc_ids: ['task:1'] }) })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB + '/_all_docs?startkey=%22task%3A%22')).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    expect(inner).not.toHaveBeenCalled();
  });

  it('recognises its database however the address is spelled', async () => {
    const good = await encryptId(k, 'task:1');
    const f = encryptedFetch('http://PC:5984/offlog-e/', k, () => {}, async () => json({ results: [{ id: good, seq: 1, changes: [] }], last_seq: 1 }));
    const out = await (await f('http://pc:5984/offlog-e/_changes?since=0')).json();
    expect(out.results[0].id).toBe('task:1');
  });
});
