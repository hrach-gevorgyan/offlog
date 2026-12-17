import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as native from '../src/lib/syncCrypto';

// Older Android WebViews have no Uint8Array.toBase64/fromBase64, so the
// string-building fallback is what they run. Both paths must produce the
// same bytes, or a phone and the PC could not read each other's documents.
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i * 7)));
const proto = Uint8Array.prototype as { toBase64?: unknown };
const ctor = Uint8Array as { fromBase64?: unknown };
const saved = { to: proto.toBase64, from: ctor.fromBase64 };

async function loadFallback(): Promise<typeof native> {
  delete proto.toBase64;
  delete ctor.fromBase64;
  vi.resetModules();
  const mod = await import('../src/lib/syncCrypto');
  if (saved.to) proto.toBase64 = saved.to;
  if (saved.from) ctor.fromBase64 = saved.from;
  return mod;
}
afterEach(() => {
  if (saved.to) proto.toBase64 = saved.to;
  if (saved.from) ctor.fromBase64 = saved.from;
});

describe('base64 fallback', () => {
  let fb: typeof native;
  beforeAll(async () => { fb = await loadFallback(); });

  it('the fallback and native paths read each other\'s documents and attachments', async () => {
    const kn = await native.importSyncKey(KEY);
    const kf = await fb.importSyncKey(KEY);
    // Bigger than one 0x8000 chunk, so the chunked fallback is exercised.
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 31) & 0xff);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    const doc = { _id: 'task:1', _rev: '1-a', title: 'Ü ✓', _attachments: { 'att:1': { content_type: 'image/png', digest: 'md5-x', data: btoa(bin) } } };
    const sealedByFallback = await fb.encryptDoc(kf, doc);
    expect(await native.decryptDoc(kn, sealedByFallback)).toEqual({ _id: 'task:1', _rev: '1-a', title: 'Ü ✓', _attachments: { 'att:1': { content_type: 'image/png', digest: 'md5-x', data: btoa(bin) } } });
    const sealedByNative = await native.encryptDoc(kn, doc);
    expect(await fb.decryptDoc(kf, sealedByNative)).toEqual(await native.decryptDoc(kn, sealedByNative));
    expect(await fb.encryptId(kf, 'task:1')).toBe(await native.encryptId(kn, 'task:1'));
  });

  it('a key of the wrong length is refused on either path', async () => {
    const short = btoa('short');
    await expect(fb.importSyncKey(short)).rejects.toThrow('A sync key is 32 bytes.');
    await expect(native.importSyncKey(short)).rejects.toThrow('A sync key is 32 bytes.');
  });
});

describe('malformed server input reads as missing, never throws', () => {
  let k: native.SyncKeys;
  beforeAll(async () => { k = await native.importSyncKey(KEY); });

  it('documents', async () => {
    const good = await native.encryptDoc(k, { _id: 'task:1', _rev: '1-a', n: 1 });
    expect(await native.decryptDoc(k, { ...good, e: '%%%not base64' })).toBeNull();
    expect(await native.decryptDoc(k, { ...good, _id: 'x:%%%' })).toBeNull();
    expect(await native.decryptDoc(k, { ...good, e: 42 })).toBeNull();
    expect(await native.decryptDoc(k, { ...good, _attachments: { a: { stub: true } } })).toBeNull();
  });

  it('a sealed body naming a different id is refused', async () => {
    const other = await native.encryptDoc(k, { _id: 'task:2', _rev: '1-a' });
    const sid1 = await native.encryptId(k, 'task:1');
    expect(await native.decryptDoc(k, { ...other, _id: sid1 })).toBeNull();
  });

  // The case above already fails on the sealed id; this one passes every
  // other check, so only the id inside the body can refuse it.
  it('a body sealed for this server id but naming another document is refused', async () => {
    const subtle = globalThis.crypto.subtle;
    const master = await subtle.importKey('raw', Uint8Array.from(atob(KEY), c => c.charCodeAt(0)), 'HKDF', false, ['deriveKey']);
    const docKey = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('offlog sync v1 doc') },
      master, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const sid1 = await native.encryptId(k, 'task:1');
    const seal = async (i: string) => {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const body = new TextEncoder().encode(JSON.stringify({ i, d: { n: 1 }, a: {} }));
      const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`offlog-doc-v1\n${sid1}\n1-a\n0`) }, docKey, body));
      return btoa(String.fromCharCode(...iv, ...ct));
    };
    expect(await native.decryptDoc(k, { _id: sid1, _rev: '1-a', e: await seal('task:1') })).toEqual({ _id: 'task:1', _rev: '1-a', n: 1 });
    expect(await native.decryptDoc(k, { _id: sid1, _rev: '1-a', e: await seal('task:2') })).toBeNull();
  });

  it('a stub attachment comes back as a stub with its revpos', async () => {
    const sealed = await native.encryptDoc(k, { _id: 'task:1', _rev: '2-b', _attachments: { a: { content_type: 'text/plain', digest: 'md5-1', data: btoa('hi') } } });
    const stubbed = { ...sealed, _attachments: { a: { stub: true, revpos: 2 } } };
    expect((await native.decryptDoc(k, stubbed))!._attachments).toEqual({ a: { content_type: 'text/plain', digest: 'md5-1', stub: true, revpos: 2 } });
  });

  it('an attachment without its data cannot be sealed', async () => {
    await expect(native.encryptDoc(k, { _id: 'task:1', _attachments: { a: { stub: true } } })).rejects.toThrow('must carry its data');
  });

  it('attachments too short or with a lying type length', async () => {
    const sid = await native.encryptId(k, 'task:1');
    expect(await native.decryptAttachment(k, sid, 'a', new Uint8Array(5))).toBeNull();
    const empty = await native.encryptAttachment(k, sid, 'a', new Uint8Array(0), '');
    expect(await native.decryptAttachment(k, sid, 'a', empty)).toEqual({ type: '', bytes: new Uint8Array(0) });
    expect(await native.decryptAttachment(k, sid, 'b', empty)).toBeNull();
  });

  it('checkpoints', async () => {
    const good = await native.sealLocal(k, { _id: '_local/r', _rev: '0-1', last_seq: '5' });
    expect(await native.openLocal(k, { ...good, e: '%%%' })).toBeNull();
    expect(await native.openLocal(k, { _id: '_local/r' })).toBeNull();
    expect(await native.openLocal(k, { ...good, _id: '_local/other' })).toBeNull();
    expect(await native.openLocal(k, good)).toEqual({ _id: '_local/r', _rev: '0-1', last_seq: '5' });
  });
});
