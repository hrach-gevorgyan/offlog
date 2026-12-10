import { describe, it, expect, beforeAll, vi } from 'vitest';
import { importSyncKey, encryptId, encryptDoc, encryptAttachment, sealLocal, type SyncKeys } from '../src/lib/syncCrypto';
import { encryptedFetch } from '../src/lib/db/encryptedFetch';

// The endpoints encryptedFetch.test.ts leaves out: every response path that
// maps sealed ids back, and every pass-through that must stay untouched.
const DB = 'http://pc:5984/offlog-e';
let k: SyncKeys;
beforeAll(async () => { k = await importSyncKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))); });
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
const body = (init?: RequestInit) => JSON.parse(String(init!.body));

describe('encryptedFetch: pass-through', () => {
  it('the server root GET and the database info go out unchanged', async () => {
    const inner = vi.fn(async () => json({ uuid: 'u' }));
    const f = encryptedFetch(DB, k, () => {}, inner);
    await f('http://pc:5984/');
    await f(DB);
    await f(DB, { method: 'HEAD' });
    await f(DB, { method: 'PUT' });
    expect(inner.mock.calls.map(c => [c[0], (c[1] as RequestInit | undefined)?.method ?? 'GET'])).toEqual([
      ['http://pc:5984/', 'GET'], [DB, 'GET'], [DB, 'HEAD'], [DB, 'PUT'],
    ]);
  });

  it('a non-root path on another server, and a write to the root, are refused', async () => {
    const inner = vi.fn(async () => json({}));
    const f = encryptedFetch(DB, k, () => {}, inner);
    await expect(f('http://pc:5984/', { method: 'PUT' })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f('http://other:5984/offlog-e')).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    await expect(f(DB, { method: 'PUT', body: '{}' })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    expect(inner).not.toHaveBeenCalled();
  });

  it('an error response from the server is returned as is on every endpoint', async () => {
    const f = encryptedFetch(DB, k, () => {}, async () => json({ error: 'unauthorized' }, 401));
    const calls: [string, RequestInit?][] = [
      [DB + '/_local/x'],
      [DB + '/_bulk_docs', { method: 'POST', body: JSON.stringify({ new_edits: false, docs: [] }) }],
      [DB + '/_revs_diff', { method: 'POST', body: JSON.stringify({ 'task:1': ['1-a'] }) }],
      [DB + '/_bulk_get', { method: 'POST', body: JSON.stringify({ docs: [{ id: 'task:1' }] }) }],
      [DB + '/_changes?since=0'],
      [DB + '/_all_docs'],
      [DB + '/task%3A1'],
      [DB + '/task%3A1/att%3A1'],
    ];
    for (const [u, i] of calls) {
      const res = await f(u, i);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('a checkpoint request other than GET or PUT is refused', async () => {
    const inner = vi.fn(async () => json({}));
    const f = encryptedFetch(DB, k, () => {}, inner);
    await expect(f(DB + '/_local/x', { method: 'DELETE' })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    expect(inner).not.toHaveBeenCalled();
  });
});

describe('encryptedFetch: id mapping', () => {
  it('_revs_diff seals the ids going out and maps them back coming in', async () => {
    const sid = await encryptId(k, 'task:1');
    const inner = vi.fn(async (_u: string, init?: RequestInit) => {
      const sent = body(init);
      return json(Object.fromEntries(Object.keys(sent).map(id => [id, { missing: sent[id] }])));
    });
    const f = encryptedFetch(DB, k, () => {}, inner);
    const out = await (await f(DB + '/_revs_diff', { method: 'POST', body: JSON.stringify({ 'task:1': ['1-a', '2-b'] }) })).json();
    expect(Object.keys(body(inner.mock.calls[0][1]))).toEqual([sid]);
    expect(out).toEqual({ 'task:1': { missing: ['1-a', '2-b'] } });
  });

  it('_bulk_get sends sealed ids, keeps error entries, and drops a row whose id is forged', async () => {
    const sid = await encryptId(k, 'task:1');
    const onRejected = vi.fn();
    const inner = vi.fn(async () => json({ results: [
      { id: sid, docs: [{ error: { id: sid, rev: '9-z', error: 'not_found' } }] },
      { id: 'task:planted', docs: [{ ok: { _id: 'task:planted', _rev: '1-a' } }] },
    ] }));
    const f = encryptedFetch(DB, k, onRejected, inner);
    const out = await (await f(DB + '/_bulk_get', { method: 'POST', body: JSON.stringify({ docs: [{ id: 'task:1', rev: '9-z' }] }) })).json();
    expect(body(inner.mock.calls[0][1]).docs).toEqual([{ id: sid, rev: '9-z' }]);
    expect(out.results).toEqual([{ id: 'task:1', docs: [{ error: { id: sid, rev: '9-z', error: 'not_found' } }] }]);
    expect(onRejected).toHaveBeenCalledWith(1);
  });

  it('_changes with include_docs opens each doc, and drops a row whose doc does not open', async () => {
    const a = await encryptId(k, 'task:a');
    const b = await encryptId(k, 'task:b');
    const sealedA = await encryptDoc(k, { _id: 'task:a', _rev: '1-a', title: 'A' });
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async () => json({ results: [
      { id: a, seq: 1, changes: [{ rev: '1-a' }], doc: sealedA },
      { id: b, seq: 2, changes: [{ rev: '1-b' }], doc: { _id: b, _rev: '1-b', title: 'plain' } },
    ], last_seq: 2 }));
    const out = await (await f(DB + '/_changes?include_docs=true')).json();
    expect(out.last_seq).toBe(2);
    expect(out.results).toEqual([{ id: 'task:a', seq: 1, changes: [{ rev: '1-a' }], doc: { _id: 'task:a', _rev: '1-a', title: 'A' } }]);
    expect(onRejected).toHaveBeenCalledWith(1);
  });

  it('_all_docs maps ids and keys back, opens docs, and drops forged rows', async () => {
    const a = await encryptId(k, 'task:a');
    const b = await encryptId(k, 'task:b');
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async () => json({ total_rows: 3, rows: [
      { id: a, key: a, value: { rev: '1-a' }, doc: await encryptDoc(k, { _id: 'task:a', _rev: '1-a', n: 1 }) },
      { id: 'task:planted', key: 'task:planted', value: { rev: '1-p' } },
      { id: b, key: b, value: { rev: '1-b' }, doc: { _id: b, _rev: '1-b' } },
    ] }));
    const out = await (await f(DB + '/_all_docs?include_docs=true')).json();
    expect(out.total_rows).toBe(3);
    expect(out.rows).toEqual([{ id: 'task:a', key: 'task:a', value: { rev: '1-a' }, doc: { _id: 'task:a', _rev: '1-a', n: 1 } }]);
    expect(onRejected).toHaveBeenCalledTimes(2);
  });

  it('a POST to _all_docs is refused', async () => {
    const inner = vi.fn(async () => json({}));
    const f = encryptedFetch(DB, k, () => {}, inner);
    await expect(f(DB + '/_all_docs', { method: 'POST', body: '{}' })).rejects.toMatchObject({ name: 'EncryptedSyncError' });
    expect(inner).not.toHaveBeenCalled();
  });
});

describe('encryptedFetch: single documents', () => {
  it('a GET goes to the sealed id, keeps the query, and comes back opened', async () => {
    const sid = await encryptId(k, 'task:1');
    const inner = vi.fn(async () => json(await encryptDoc(k, { _id: 'task:1', _rev: '2-b', title: 'T' })));
    const f = encryptedFetch(DB, k, () => {}, inner);
    const out = await (await f(DB + '/task%3A1?revs=true')).json();
    expect(inner.mock.calls[0][0]).toBe(`${DB}/${encodeURIComponent(sid)}?revs=true`);
    expect(out).toEqual({ _id: 'task:1', _rev: '2-b', title: 'T' });
  });

  it('a document that does not open reads as missing and is reported', async () => {
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async () => json({ _id: 'x', _rev: '1-a', title: 'plain' }));
    const res = await f(DB + '/task%3A1');
    expect(res.status).toBe(404);
    expect(onRejected).toHaveBeenCalledWith(1);
  });

  it('an open_revs list keeps error entries and drops the revisions that do not open', async () => {
    const onRejected = vi.fn();
    const good = await encryptDoc(k, { _id: 'task:1', _rev: '2-b' });
    const f = encryptedFetch(DB, k, onRejected, async () => json([{ ok: good }, { missing: '3-c' }, { ok: { _id: 'x', _rev: '4-d' } }]));
    const out = await (await f(DB + '/task%3A1?open_revs=all')).json();
    expect(out).toEqual([{ ok: { _id: 'task:1', _rev: '2-b' } }, { missing: '3-c' }]);
    expect(onRejected).toHaveBeenCalledWith(1);
  });

  it('a HEAD is sent to the sealed id and returned without reading the body', async () => {
    const sid = await encryptId(k, 'task:1');
    const inner = vi.fn(async () => new Response(null, { status: 200 }));
    const f = encryptedFetch(DB, k, () => {}, inner);
    const res = await f(DB + '/task%3A1', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(inner.mock.calls[0][0]).toBe(`${DB}/${encodeURIComponent(sid)}`);
  });

  it('a design document keeps its own slash when sealed', async () => {
    const sid = await encryptId(k, '_design/x');
    const inner = vi.fn(async () => json(await encryptDoc(k, { _id: '_design/x', _rev: '1-a' })));
    const f = encryptedFetch(DB, k, () => {}, inner);
    expect(await (await f(DB + '/_design/x')).json()).toEqual({ _id: '_design/x', _rev: '1-a' });
    expect(inner.mock.calls[0][0]).toBe(`${DB}/${encodeURIComponent(sid)}`);
  });

  it('an attachment that does not open reads as missing and is reported once per revision', async () => {
    const onRejected = vi.fn();
    const f = encryptedFetch(DB, k, onRejected, async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));
    expect((await f(DB + '/task%3A1/att%3A1?rev=1-a')).status).toBe(404);
    expect((await f(DB + '/task%3A1/att%3A1?rev=1-a')).status).toBe(404);
    expect((await f(DB + '/task%3A1/att%3A1?rev=2-b')).status).toBe(404);
    expect(onRejected.mock.calls).toEqual([[1], [1]]);
  });

  it('an attachment with no type is served as octet-stream with its exact bytes', async () => {
    const sid = await encryptId(k, 'task:1');
    const sealed = await encryptAttachment(k, sid, 'att:1', new Uint8Array([7, 8, 9]), '');
    const f = encryptedFetch(DB, k, () => {}, async () => new Response(sealed, { status: 200 }));
    const res = await f(DB + '/task%3A1/att%3A1');
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([7, 8, 9]);
  });

  it('a checkpoint already sealed under this key opens on GET', async () => {
    const sealed = await sealLocal(k, { _id: '_local/r', last_seq: '42' });
    const f = encryptedFetch(DB, k, () => {}, async () => json({ ...sealed, _rev: '0-3' }));
    expect(await (await f(DB + '/_local/r')).json()).toMatchObject({ _id: '_local/r', last_seq: '42' });
  });
});
