import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The mDNS halves discovery.test.ts leaves out: how advertisements become
// found hosts, the scan's automatic stop, and the background re-resolve that
// heals a paired phone after the PC's address changes.
type Cb = (r: unknown) => void;
// Like the real plugin: one browser, and a watch() before close() is ignored.
const zc = vi.hoisted(() => ({ cb: null as Cb | null, open: false, watch: vi.fn(), unwatch: vi.fn(), close: vi.fn() }));
vi.mock('capacitor-zeroconf', () => ({ ZeroConf: { watch: (o: unknown, cb: Cb) => zc.watch(o, cb), unwatch: (o: unknown) => zc.unwatch(o), close: () => zc.close() } }));
const net = vi.hoisted(() => ({ type: 'wifi', cb: null as ((s: { connectionType: string }) => void) | null }));
vi.mock('@capacitor/network', () => ({ Network: { getStatus: async () => ({ connectionType: net.type }), addListener: async (_e: string, cb: typeof net.cb) => { net.cb = cb; } } }));
vi.mock('../src/lib/store', () => ({ showError: vi.fn() }));
vi.mock('../src/lib/localNetwork', () => ({ allowLan: async () => true, LAN_REFUSED: 'refused' }));
const cfg = vi.hoisted(() => ({ url: 'http://10.0.0.5:5984/offlog-e1', uuid: 'pc-uuid' as string | null, key: 'k', on: true, setSyncUrl: vi.fn(), setName: vi.fn() }));
vi.mock('../src/config', () => ({
  PLAIN_DB: 'offlog',
  setSyncUrl: (u: string) => { cfg.setSyncUrl(u); cfg.url = u; },
  getSyncUrl: () => cfg.url, getSyncKey: () => cfg.key,
  setSyncCredentials: vi.fn(), setPairedHostUuid: vi.fn(), setPairedHostName: (n: string) => cfg.setName(n), setSyncKey: vi.fn(),
  getPairedHostUuid: () => cfg.uuid, getPairedHostName: () => 'HOME-PC', isSyncEnabled: () => cfg.on,
}));
type S = { status: string; unreachable: boolean; hostHere: string | null; listeners: Set<() => void> };
const sync = vi.hoisted(() => ({
  state: { status: 'idle', unreachable: false, hostHere: null, listeners: new Set<() => void>() } as S,
  startSync: vi.fn(), syncNow: vi.fn(), resume: vi.fn(), away: vi.fn(), here: vi.fn(),
  host: vi.fn(async () => null as { device_id: string; name: string } | null), feed: null as null | (() => void),
}));
vi.mock('../src/lib/db', () => ({
  startSync: () => sync.startSync(), syncNow: (q?: boolean) => sync.syncNow(q), syncOnResume: () => sync.resume(),
  markAway: () => sync.away(), setHostHere: (h: string | null) => sync.here(h),
  clearLocalSeedBeforeFirstPair: vi.fn(), forgetHostTrouble: vi.fn(),
  getSyncHostRecord: () => sync.host(), subscribe: (cb: () => void) => { sync.feed = cb; return () => {}; },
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
const say = () => { for (const l of sync.state.listeners) l(); };
const lost = () => { sync.state.status = 'offline'; sync.state.unreachable = true; say(); };

beforeEach(() => {
  // watchForHost() looks every minute; a real interval would outlive the file
  // and run against the next one's globals.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
  zc.cb = null; zc.open = false;
  zc.watch.mockReset().mockImplementation(async (_o: unknown, cb: Cb) => { if (!zc.open) { zc.open = true; zc.cb = cb; } return 'w1'; });
  zc.unwatch.mockReset().mockResolvedValue(undefined);
  zc.close.mockReset().mockImplementation(async () => { zc.open = false; });
  cfg.url = 'http://10.0.0.5:5984/offlog-e1'; cfg.uuid = 'pc-uuid'; cfg.key = 'k'; cfg.on = true; net.type = 'wifi'; net.cb = null; cfg.setSyncUrl.mockReset();
  for (const f of [sync.startSync, sync.syncNow, sync.resume, sync.away, sync.here]) f.mockReset().mockResolvedValue(undefined);
  sync.state.listeners.clear(); Object.assign(sync.state, { status: 'idle', unreachable: false, hostHere: null });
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

  it('"Look again" finds the PC, not "no computer found"', async () => {
    const d = await load();
    await d.scanForHosts();
    await d.stopScan();
    zc.cb = null;
    await d.scanForHosts();
    await d.scanForHosts();
    expect(zc.cb).not.toBeNull();
    zc.cb!({ action: 'added', service: svc({ uuid: 'a', ip: '10.0.0.2' }) });
    expect(get(d.discoveredHosts).map(h => h.uuid)).toEqual(['a']);
    expect(zc.close).toHaveBeenCalledTimes(2);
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
    await d.watchForHost();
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

const seen = (o: Parameters<typeof svc>[0]) => zc.cb!({ action: 'added', service: svc({ uuid: 'pc-uuid', port: 5984, pairing: '5985', ...o }) });
const scanning = () => vi.waitFor(() => expect(zc.cb).not.toBeNull());
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
const FAKE = { toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const };
const fake = () => vi.useFakeTimers({ toFake: [...FAKE.toFake] });

describe('away from the computer', () => {
  it('mobile data is offline at once, and nothing is searched', async () => {
    fake();
    net.type = 'cellular';
    const d = await load();
    await d.watchForHost();
    expect(sync.away).toHaveBeenCalledTimes(1);
    lost();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(zc.watch).not.toHaveBeenCalled();
  });

  it('over Tailscale mobile data still reaches it', async () => {
    net.type = 'cellular'; cfg.url = 'http://100.101.1.2:25984/offlog-e1';
    const d = await load();
    await d.watchForHost();
    expect(sync.away).not.toHaveBeenCalled();
  });

  it('on another Wi-Fi it looks, finds nobody or a stranger\'s Offlog, and says nothing', async () => {
    fake();
    const d = await load();
    await d.watchForHost();
    lost();
    await scanning();
    zc.cb!({ action: 'added', service: svc({ uuid: 'stranger', txtName: 'WORK-PC' }) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sync.here).toHaveBeenLastCalledWith(null);
    expect(get(d.staleHostAlert)).toBeNull();
    expect(cfg.setSyncUrl).not.toHaveBeenCalled();
  });
});

describe('back with the computer', () => {
  it('mobile data giving way to Wi-Fi syncs at once; the signal changing does not', async () => {
    net.type = 'cellular';
    const d = await load();
    await d.watchForHost();
    net.cb!({ connectionType: 'wifi' });
    expect(sync.resume).toHaveBeenCalledTimes(1);
    net.cb!({ connectionType: 'wifi' });
    expect(sync.resume).toHaveBeenCalledTimes(1);
    net.cb!({ connectionType: 'cellular' });
    expect(sync.away).toHaveBeenCalledTimes(2);
  });

  it('opening the app syncs at once, and looks for the PC only if it does not answer', async () => {
    fake();
    const d = await load();
    d.backInReach();
    expect(sync.resume).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(zc.watch).not.toHaveBeenCalled();
    sync.state.unreachable = true;
    d.backInReach();
    await vi.advanceTimersByTimeAsync(3000);
    await scanning();
  });

  it('a PC switched on while the app is open is found within a minute, again and again', async () => {
    fake();
    const d = await load();
    await d.watchForHost();
    lost();
    await scanning();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(zc.watch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(zc.watch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(zc.watch).toHaveBeenCalledTimes(3);
    sync.state.unreachable = false;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(zc.watch).toHaveBeenCalledTimes(3);
  });

  it('a later look still hears the PC, and each look lets go of Wi-Fi listening', async () => {
    fake();
    const d = await load();
    pcAnswers(d, 'k', '10.0.0.88:5984');
    await d.watchForHost();
    lost();
    await scanning();
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    expect(zc.close).toHaveBeenCalledTimes(1);
    zc.cb = null;
    await vi.advanceTimersByTimeAsync(50_000);
    await scanning();
    seen({ ip: '10.0.0.88' });
    await vi.waitFor(() => expect(cfg.setSyncUrl).toHaveBeenCalledWith('http://10.0.0.88:5984/offlog-e1'));
  });

  it('follows the PC to a new address, keeping the database, and syncs', async () => {
    const d = await load();
    const f = pcAnswers(d, 'k', '10.0.0.77:5990');
    await d.watchForHost();
    lost();
    await scanning();
    seen({ ip: '10.0.0.77', port: 5990 });
    await vi.waitFor(() => expect(sync.syncNow).toHaveBeenCalledWith(true));
    expect(f.mock.calls[0][0]).toBe('http://10.0.0.77:5985/prove');
    expect(cfg.setSyncUrl).toHaveBeenCalledWith('http://10.0.0.77:5990/offlog-e1');
    await flush();
    expect(sync.here).not.toHaveBeenCalled();
  });

  it('the PC is here at the same address and answers now: synced, nothing said', async () => {
    const d = await load();
    await d.watchForHost();
    lost();
    await scanning();
    seen({ ip: '10.0.0.5' });
    await vi.waitFor(() => expect(sync.syncNow).toHaveBeenCalledWith(true));
    await flush();
    expect(cfg.setSyncUrl).not.toHaveBeenCalled();
    expect(sync.here).not.toHaveBeenCalled();
  });

  it.each([['refuses', () => Promise.reject(new Error('x'))], ['never answers', () => new Promise(() => {})]])('the PC is here but its sync server %s: that is a fault, and said', async (_n, answer) => {
    fake();
    sync.syncNow.mockImplementation(answer);
    const d = await load();
    await d.watchForHost();
    lost();
    await scanning();
    seen({ ip: '10.0.0.5' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sync.here).toHaveBeenLastCalledWith('blocked');
  });

  it('this PC set up again, with a new id under the same name, asks to connect again, until sync works', async () => {
    fake();
    const d = await load();
    await d.watchForHost();
    lost();
    await scanning();
    zc.cb!({ action: 'removed', service: svc({ uuid: 'pc-uuid' }) });
    zc.cb!({ action: 'added', service: svc({ uuid: 'fresh', txtName: 'HOME-PC' }) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(get(d.staleHostAlert)).toEqual({ uuid: 'fresh', name: 'HOME-PC' });
    sync.state.unreachable = false;
    say();
    expect(get(d.staleHostAlert)).toBeNull();
  });

  it.each([
    ['does not hold this phone\'s key', 'other-key', '10.0.0.77:5990', '10.0.0.77', 'k'],
    ['passed the question on to the real PC', 'k', '10.0.0.5:5990', '10.0.0.77', 'k'],
    ['is not on the local network', 'k', '203.0.113.9:5990', '203.0.113.9', 'k'],
    ['cannot be checked, with no key here', 'k', '10.0.0.77:5990', '10.0.0.77', ''],
  ])('one that announces the paired id but %s never gets the sync address', async (_n, key, knownAs, ip, mine) => {
    fake();
    cfg.key = mine;
    const d = await load();
    const f = pcAnswers(d, key, knownAs);
    await d.watchForHost();
    lost();
    await scanning();
    seen({ ip, port: 5990 });
    if (ip.startsWith('10.') && mine) await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    else expect(f).not.toHaveBeenCalled();
    await flush();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cfg.setSyncUrl).not.toHaveBeenCalled();
    expect(sync.syncNow).not.toHaveBeenCalled();
    expect(sync.here).toHaveBeenLastCalledWith('moved');
  });
});

// The picture said "Office PC" while the text still said "DESKTOP-7F3K2".
describe('the computer renamed in its Settings', () => {
  it('its synced name replaces the one it was paired under', async () => {
    sync.host.mockResolvedValue({ device_id: 'd', name: 'Office PC' });
    const d = await load();
    await d.watchForHost();
    await vi.waitFor(() => expect(cfg.setName).toHaveBeenCalledWith('Office PC'));
    cfg.setName.mockClear();
    sync.host.mockResolvedValue({ device_id: 'd', name: 'Study PC' });
    sync.feed!();
    await vi.waitFor(() => expect(cfg.setName).toHaveBeenCalledWith('Study PC'));
  });
});

describe('when there is nothing to look for', () => {
  it.each([['sync is off', () => { cfg.on = false; }], ['a hand-typed server', () => { cfg.uuid = null; }]])('%s', async (_n, set) => {
    set();
    const d = await load();
    await d.watchForHost();
    lost();
    await flush();
    expect(zc.watch).not.toHaveBeenCalled();
  });
  it('a search that cannot start ends quietly', async () => {
    zc.watch.mockRejectedValue(new Error('multicast'));
    const d = await load();
    await d.watchForHost();
    lost();
    await vi.waitFor(() => expect(zc.watch).toHaveBeenCalled());
    await flush();
    expect(sync.here).toHaveBeenLastCalledWith(null);
  });
});
