import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The mDNS halves discovery.test.ts leaves out: how advertisements become
// found hosts, the scan's automatic stop, and the background re-resolve that
// heals a paired phone after the PC's address changes.
type Cb = (r: unknown) => void;
const zc = vi.hoisted(() => ({ cb: null as Cb | null, watch: vi.fn(), unwatch: vi.fn() }));
vi.mock('capacitor-zeroconf', () => ({ ZeroConf: { watch: (o: unknown, cb: Cb) => zc.watch(o, cb), unwatch: (o: unknown) => zc.unwatch(o) } }));
vi.mock('../src/lib/store', () => ({ showError: vi.fn() }));
vi.mock('../src/lib/localNetwork', () => ({ allowLan: async () => true, LAN_REFUSED: 'refused' }));
const cfg = vi.hoisted(() => ({ url: 'http://10.0.0.5:5984/offlog-e1', uuid: 'pc-uuid' as string | null, key: 'k', setSyncUrl: vi.fn() }));
vi.mock('../src/config', () => ({
  PLAIN_DB: 'offlog',
  setSyncUrl: (u: string) => { cfg.setSyncUrl(u); cfg.url = u; },
  getSyncUrl: () => cfg.url, getSyncKey: () => cfg.key,
  setSyncCredentials: vi.fn(), setPairedHostUuid: vi.fn(), setPairedHostName: vi.fn(), setSyncKey: vi.fn(),
  getPairedHostUuid: () => cfg.uuid,
}));
const sync = vi.hoisted(() => ({ startSync: vi.fn(), state: { status: 'idle', error: null as string | null, listeners: new Set<() => void>() } }));
vi.mock('../src/lib/db', () => ({
  startSync: () => sync.startSync(),
  clearLocalSeedBeforeFirstPair: vi.fn(),
  syncState: sync.state,
}));

async function load() {
  vi.resetModules();
  return import('../src/lib/discovery');
}
const svc = (o: { uuid?: string; name?: string; txtName?: string; ip?: string; port?: number; pairing?: string }) => ({
  name: o.name ?? 'DESKTOP-1', port: o.port ?? 5984,
  ipv4Addresses: o.ip === undefined ? ['10.0.0.9'] : o.ip ? [o.ip] : [],
  txtRecord: { ...(o.uuid ? { uuid: o.uuid } : {}), ...(o.txtName !== undefined ? { name: o.txtName } : {}), ...(o.pairing ? { pairing_port: o.pairing } : {}) },
});
const fail = (msg: string) => { sync.state.status = 'error'; sync.state.error = msg; for (const l of sync.state.listeners) l(); };

beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
  zc.cb = null;
  zc.watch.mockReset().mockImplementation(async (_o: unknown, cb: Cb) => { zc.cb = cb; return 'w1'; });
  zc.unwatch.mockReset().mockResolvedValue(undefined);
  cfg.url = 'http://10.0.0.5:5984/offlog-e1'; cfg.uuid = 'pc-uuid'; cfg.key = 'k'; cfg.setSyncUrl.mockReset();
  sync.startSync.mockReset().mockResolvedValue(undefined);
  sync.state.listeners.clear(); sync.state.status = 'idle'; sync.state.error = null;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete (window as { Capacitor?: unknown }).Capacitor; });

describe('scanForHosts', () => {
  it('turns advertisements into hosts, replacing by uuid and dropping removed ones', async () => {
    const d = await load();
    await d.scanForHosts();
    expect(zc.watch.mock.calls[0][0]).toEqual({ type: '_offlog._tcp.', domain: 'local.' });
    zc.cb!({ action: 'added', service: svc({ uuid: 'a', txtName: 'Home PC', ip: '10.0.0.2', port: 5984, pairing: '5985' }) });
    zc.cb!({ action: 'added', service: svc({ uuid: 'b', name: 'LAPTOP', txtName: '', ip: '10.0.0.3' }) });
    zc.cb!({ action: 'resolved', service: svc({ uuid: 'a', txtName: 'Home PC', ip: '10.0.0.4', port: 6000, pairing: '5985' }) });
    expect(get(d.discoveredHosts)).toEqual([
      { name: 'LAPTOP', uuid: 'b', address: '10.0.0.3', url: 'http://10.0.0.3:5984/offlog', pairingPort: null },
      { name: 'Home PC', uuid: 'a', address: '10.0.0.4', url: 'http://10.0.0.4:6000/offlog', pairingPort: 5985 },
    ]);
    zc.cb!({ action: 'removed', service: svc({ uuid: 'b' }) });
    expect(get(d.discoveredHosts).map(h => h.uuid)).toEqual(['a']);
  });

  it('ignores an advertisement with no uuid or no address', async () => {
    const d = await load();
    await d.scanForHosts();
    zc.cb!(undefined);
    zc.cb!({ action: 'added', service: svc({}) });
    zc.cb!({ action: 'added', service: svc({ uuid: 'a', ip: '' }) });
    expect(get(d.discoveredHosts)).toEqual([]);
  });

  it('stops by itself after ten seconds and unwatches', async () => {
    vi.useFakeTimers();
    const d = await load();
    await d.scanForHosts();
    expect(get(d.isScanning)).toBe(true);
    await vi.advanceTimersByTimeAsync(9_900);
    expect(zc.unwatch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(get(d.isScanning)).toBe(false);
    expect(zc.unwatch).toHaveBeenCalledWith({ type: '_offlog._tcp.', domain: 'local.' });
  });

  it('a manual stop unwatches once; stopping again does nothing', async () => {
    const d = await load();
    await d.scanForHosts();
    await d.stopScan();
    await d.stopScan();
    expect(zc.unwatch).toHaveBeenCalledTimes(1);
  });

  it('does nothing off a phone', async () => {
    delete (window as { Capacitor?: unknown }).Capacitor;
    const d = await load();
    await d.scanForHosts();
    d.watchForStaleHost();
    expect(zc.watch).not.toHaveBeenCalled();
    expect(sync.state.listeners.size).toBe(0);
  });
});

describe('pairWithHost', () => {
  it('a host from an older desktop app (no pairing port) is refused before any request', async () => {
    const d = await load();
    const f = vi.spyOn(globalThis, 'fetch');
    await expect(d.pairWithHost({ name: 'PC', url: '', uuid: 'u', address: '10.0.0.2', pairingPort: null }, '123456')).rejects.toThrow(/older version/);
    expect(f).not.toHaveBeenCalled();
    f.mockRestore();
  });

  it('a rejected code reads as incorrect or expired', async () => {
    const d = await load();
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 403 }));
    await expect(d.pairWithHost({ name: 'PC', url: '', uuid: 'u', address: '10.0.0.2', pairingPort: 5985 }, '123456')).rejects.toThrow('Incorrect or expired code.');
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://10.0.0.2:5985/pair');
    expect(JSON.parse(String(init.body))).toMatchObject({ v: 3 });
    f.mockRestore();
  });
});

// The PC's side of /prove: it signs for the address and port it knows itself by.
function pcAnswers(d: Awaited<ReturnType<typeof load>>, key: string, knownAs: string) {
  const f = vi.fn(async (_url: string, init: RequestInit) => new Response(JSON.stringify({ proof: await d.hostProof(key, JSON.parse(String(init.body)).nonce, knownAs) })));
  vi.stubGlobal('fetch', f);
  return f;
}

describe('watchForStaleHost', () => {
  it.each([
    ['does not hold this phone\'s key', 'other-key', '10.0.0.77:5990', '10.0.0.77', 'k'],
    ['passed the question on to the real PC', 'k', '10.0.0.5:5990', '10.0.0.77', 'k'],
    ['is not on the local network', 'k', '203.0.113.9:5990', '203.0.113.9', 'k'],
    ['cannot be checked, with no key here', 'k', '10.0.0.77:5990', '10.0.0.77', ''],
  ])('a computer that announces the paired uuid but %s never gets the sync address', async (_n, key, knownAs, ip, mine) => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    cfg.key = mine;
    const d = await load();
    const f = pcAnswers(d, key, knownAs);
    d.watchForStaleHost();
    fail('Cannot reach sync server');
    await vi.waitFor(() => expect(zc.cb).not.toBeNull());
    zc.cb!({ action: 'added', service: svc({ uuid: 'pc-uuid', ip, port: 5990, pairing: '5985' }) });
    if (ip.startsWith('10.') && mine) await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    else expect(f).not.toHaveBeenCalled();
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cfg.setSyncUrl).not.toHaveBeenCalled();
    expect(sync.startSync).not.toHaveBeenCalled();
  });

  it('on "cannot reach", finds the paired PC at its new address, keeps the database path, and restarts sync', async () => {
    const d = await load();
    const f = pcAnswers(d, 'k', '10.0.0.77:5990');
    d.watchForStaleHost();
    fail('Cannot reach sync server');
    await vi.waitFor(() => expect(zc.cb).not.toBeNull());
    zc.cb!({ action: 'added', service: svc({ uuid: 'other', txtName: 'Someone else' }) });
    zc.cb!({ action: 'added', service: svc({ uuid: 'pc-uuid', ip: '10.0.0.77', port: 5990, pairing: '5985' }) });
    await vi.waitFor(() => expect(f.mock.calls[0]?.[0]).toBe('http://10.0.0.77:5985/prove'));
    await vi.waitFor(() => expect(sync.startSync).toHaveBeenCalledTimes(1));
    expect(cfg.setSyncUrl).toHaveBeenCalledWith('http://10.0.0.77:5990/offlog-e1');
    expect(zc.unwatch).toHaveBeenCalled();
    expect(get(d.staleHostAlert)).toBeNull();
  });

  it('the same address found again changes nothing', async () => {
    const d = await load();
    d.watchForStaleHost();
    fail('cannot reach sync server');
    await vi.waitFor(() => expect(zc.cb).not.toBeNull());
    zc.cb!({ action: 'added', service: svc({ uuid: 'pc-uuid', ip: '10.0.0.5', port: 5984 }) });
    await vi.waitFor(() => expect(zc.unwatch).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 0));
    expect(cfg.setSyncUrl).not.toHaveBeenCalled();
    expect(sync.startSync).not.toHaveBeenCalled();
  });

  it('only another Offlog host in ten seconds raises the re-pair alert', async () => {
    vi.useFakeTimers();
    const d = await load();
    d.watchForStaleHost();
    fail('Cannot reach sync server');
    await vi.advanceTimersByTimeAsync(0);
    zc.cb!({ action: 'removed', service: svc({ uuid: 'pc-uuid' }) });
    zc.cb!({ action: 'added', service: svc({ uuid: 'fresh', name: 'NEW-PC', txtName: '' }) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(get(d.staleHostAlert)).toEqual({ uuid: 'fresh', name: 'NEW-PC' });
    expect(cfg.setSyncUrl).not.toHaveBeenCalled();
  });

  it('other errors, a phone never paired by scan, and a second failure within five minutes do not scan', async () => {
    vi.useFakeTimers();
    const d = await load();
    d.watchForStaleHost();
    fail('Wrong password');
    sync.state.status = 'syncing'; sync.state.error = 'Cannot reach sync server';
    for (const l of sync.state.listeners) l();
    expect(zc.watch).not.toHaveBeenCalled();
    fail('Cannot reach sync server');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(zc.watch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    fail('Cannot reach sync server');
    await vi.advanceTimersByTimeAsync(0);
    expect(zc.watch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    cfg.uuid = null;
    fail('Cannot reach sync server');
    await vi.advanceTimersByTimeAsync(0);
    expect(zc.watch).toHaveBeenCalledTimes(1);
  });

  it('a watch that cannot start ends the re-resolve quietly', async () => {
    zc.watch.mockRejectedValue(new Error('multicast'));
    const d = await load();
    d.watchForStaleHost();
    fail('Cannot reach sync server');
    await vi.waitFor(() => expect(zc.watch).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 0));
    expect(sync.startSync).not.toHaveBeenCalled();
    expect(zc.unwatch).not.toHaveBeenCalled();
  });
});
