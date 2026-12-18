import { get, writable } from 'svelte/store';
import { isSyncEnabled, getPairedHostName, setSyncUrl, getSyncUrl, setSyncCredentials, getPairedHostUuid, setPairedHostUuid, setPairedHostName, getSyncKey, setSyncKey, PLAIN_DB } from '../config';
import { encryptedDbName } from './syncCrypto';
import { startSync, syncNow, syncOnResume, clearLocalSeedBeforeFirstPair, syncState, setHostHere, markAway, forgetHostTrouble, getSyncHostRecord, subscribe } from './db';
import { showError } from './store';
import { normalizePairingCode } from './pairingCode';
import { isLocalAddress, type PairingOffer } from './pairingQr';
import { allowLan, LAN_REFUSED } from './localNetwork';

// Device-side half of "no human ever types an IP": listens for the PC app's
// `_offlog._tcp` mDNS broadcast and surfaces found hosts so Settings can
// offer "Found '<name>' — Connect?" instead of a blank URL field.
//
// mDNS carries no credentials. pairWithHost() below completes the handshake
// by hitting the PC's one-shot pairing endpoint with a code the user reads
// off the PC's own screen.

const SERVICE_TYPE = '_offlog._tcp.';
const DOMAIN = 'local.';

export interface DiscoveredHost {
  name: string;
  url: string;
  uuid: string;
  address: string;
  pairingPort: number | null;
}

export const discoveredHosts = writable<DiscoveredHost[]>([]);
export const isScanning = writable(false);

const isNative = () => !!window.Capacitor?.isNativePlatform?.();

let stopTimer: ReturnType<typeof setTimeout> | null = null;
let endScan: (() => Promise<void>) | null = null;

// The plugin keeps one browser: a watch() before close() is ignored and its
// results never come, and only close() lets go of Wi-Fi multicast listening.
// So searches take turns, and each one ends with close().
const TURN_WAIT_MS = 20_000;
let turn: Promise<void> = Promise.resolve();
async function takeTurn(): Promise<() => Promise<void>> {
  const before = turn;
  let done!: () => void;
  turn = new Promise<void>(r => { done = r; });
  await Promise.race([before, new Promise<void>(r => { setTimeout(r, TURN_WAIT_MS); })]);
  let ended = false;
  return async () => {
    if (ended) return;
    ended = true;
    try {
      const { ZeroConf } = await import('capacitor-zeroconf');
      await ZeroConf.unwatch({ type: SERVICE_TYPE, domain: DOMAIN }).catch(() => {});
      await ZeroConf.close().catch(() => {});
    } finally { done(); }
  };
}

function upsert(host: DiscoveredHost) {
  discoveredHosts.update((hosts) => {
    const rest = hosts.filter((h) => h.uuid !== host.uuid);
    return [...rest, host];
  });
}

function remove(uuid: string) {
  discoveredHosts.update((hosts) => hosts.filter((h) => h.uuid !== uuid));
}

// Scans for 10 seconds and stops automatically — a one-shot "Find my server"
// action, not a permanent background listener: Settings is the only place
// this is relevant, and a full-time listener would drain battery.
export async function scanForHosts(): Promise<void> {
  if (!isNative()) return;
  // Set before the dynamic import below, which is a real await point (even
  // on a warm cache) -- setting these after it left a gap where Settings'
  // "scan found nothing" state (scanAttempted && !isScanning && zero hosts)
  // was briefly true, flashing that warning before the scan had even started.
  discoveredHosts.set([]);
  isScanning.set(true);

  if (!(await allowLan())) {
    isScanning.set(false);
    showError(LAN_REFUSED);
    return;
  }
  // "Look again" starts the search over.
  await endScan?.();
  endScan = null;
  const end = await takeTurn();
  // Left the screen while a background look had the turn.
  if (!get(isScanning)) { await end(); return; }
  endScan = end;
  // A failed start must clear isScanning, or Settings shows "Scanning" forever.
  try {
    await startWatch();
  } catch {
    endScan = null;
    await end();
    isScanning.set(false);
    showError('Could not search the network for your PC. Check that Wi-Fi is on and try again.');
    return;
  }

  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = setTimeout(() => { stopScan().catch(() => {}); }, 10_000);
}

async function startWatch(): Promise<void> {
  const { ZeroConf } = await import('capacitor-zeroconf');

  // The plugin calls back once with no result when the watch starts.
  await ZeroConf.watch({ type: SERVICE_TYPE, domain: DOMAIN }, (result) => {
    if (!result?.service) return;
    const { action, service } = result;
    const uuid = service.txtRecord?.uuid;
    if (!uuid) return;
    if (action === 'removed') {
      remove(uuid);
      return;
    }
    const address = service.ipv4Addresses?.[0];
    if (!address) return;
    const name = service.txtRecord?.name || service.name;
    const pairingPortStr = service.txtRecord?.pairing_port;
    upsert({
      name,
      uuid,
      address,
      url: `http://${address}:${service.port}/offlog`,
      pairingPort: pairingPortStr ? Number(pairingPortStr) : null,
    });
  });
}

interface PairResponse {
  port: number;
  user: string;
  password: string;
  uuid: string;
  // The end-to-end sync key; absent from a PC from before encryption, which
  // then syncs readable data as before.
  key?: string;
}

// Mirrors pairing.rs exactly -- same tag strings, round count, and key
// sizes -- so this and the Rust side derive identical keys from the same
// (code, nonce) without either value crossing the network. See that
// module's own comment for the full protocol and why the code's length,
// not the round count, is what holds against an offline attacker.
const PBKDF2_ROUNDS = 210_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveBits(code: string, nonce: Uint8Array, tag: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const salt = new Uint8Array(nonce.length + tag.length);
  salt.set(nonce);
  salt.set(encoder.encode(tag), nonce.length);
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ROUNDS, hash: 'SHA-256' }, keyMaterial, 256);
  return new Uint8Array(bits);
}

// Nothing answered at that address, as opposed to a computer saying no.
class HostUnreachableError extends Error {}

// Posts a proof of the code the user read off the PC's "Pair a device"
// screen to its one-shot pairing endpoint (pairing.rs) — on success,
// decrypts and stores the real per-install credentials it returns and
// starts syncing. The PC side invalidates the code the instant this
// succeeds (single-use), so this can't be replayed even by someone who
// saw it once.
//
// Neither the code nor the credentials it unlocks ever cross the network
// in the clear: a fresh nonce plus the code (typed here, never sent)
// derives an auth proof and a separate response-decryption key, matching
// what the PC side derives from the same nonce and its own copy of the
// code.
export async function pairWithHost(host: DiscoveredHost, code: string, timeoutMs?: number): Promise<void> {
  if (!host.pairingPort) throw new Error('This computer is running an older version of the Offlog desktop app — update it and try again.');
  if (!isLocalAddress(host.address) && host.address !== '127.0.0.1') throw new Error('Could not pair: that address is not on your home network.');
  if (!(await allowLan())) throw new Error(LAN_REFUSED);
  const trimmedCode = normalizePairingCode(code);
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  const proof = await deriveBits(trimmedCode, nonce, 'auth');

  let res: Response;
  const abort = timeoutMs ? new AbortController() : undefined;
  const timer = abort && setTimeout(() => abort.abort(), timeoutMs);
  try {
    res = await fetch(`http://${host.address}:${host.pairingPort}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // v: pairing protocol 3 -- reads the sync key, takes the long code (pairing.rs).
      body: JSON.stringify({ nonce: toBase64(nonce), proof: toBase64(proof), v: 3 }),
      signal: abort?.signal,
    });
  } catch {
    // fetch() itself rejects (not a non-ok response) when the host is
    // unreachable -- off Wi-Fi, firewalled, asleep -- with a raw
    // TypeError ("Failed to fetch" / "NetworkError...") that means
    // nothing to a non-technical reader. The caller's catch block just
    // shows e.message verbatim, so the friendly text has to originate
    // here, not there.
    throw new HostUnreachableError("Could not reach your computer. Check that Offlog is open there and both use the same Wi-Fi. If so, Windows Firewall may be blocking it: on the computer, open Windows Security, Firewall & network protection, Allow an app through firewall, and allow Offlog and nyxdb.");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 426) throw new Error('That computer needs a newer Offlog on this device. Update the app, then pair again.');
  if (!res.ok) throw new Error('Incorrect or expired code.');

  const envelope = (await res.json()) as { iv: string; ciphertext: string };
  const encKeyBits = await deriveBits(trimmedCode, nonce, 'enc');
  // lib.dom.d.ts types Uint8Array as generic over its backing buffer;
  // a plain `new Uint8Array(n)` infers Uint8Array<ArrayBufferLike>, which
  // BufferSource's stricter `ArrayBufferView<ArrayBuffer>` no longer
  // structurally accepts even though every one of these is a real,
  // ArrayBuffer-backed Uint8Array at runtime. Casts, not a real type gap.
  const encKey = await crypto.subtle.importKey('raw', encKeyBits as BufferSource, 'AES-GCM', false, ['decrypt']);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv) as BufferSource }, encKey, fromBase64(envelope.ciphertext) as BufferSource);
  } catch {
    // A wrong code produces a wrong key, which AES-GCM's auth tag check
    // rejects outright rather than silently returning garbage -- the
    // built-in "did the wrong code even come back as noise" case reads
    // identically to a rejected/expired one from the user's side, so it
    // gets the same message.
    throw new Error('Incorrect or expired code.');
  }
  const data = JSON.parse(new TextDecoder().decode(plaintext)) as PairResponse;
  // Before anything is saved: the computer at this address must hold the key
  // it just sent. Something on the Wi-Fi relaying the pairing to the real PC
  // can't pass this, since the PC signs for the address it was reached at,
  // and would otherwise receive this phone's sync password from now on.
  const answer = data.key ? await askHostProof(host.address, host.pairingPort, data.port, data.key) : 'ours';
  // Offlog 7.3 and older on the PC has no /prove: its pairing server refuses
  // everything once the code is spent. Never paired anyway (a relay could
  // answer the same), only told why.
  if (answer === 'old') throw new Error('Could not pair: Offlog on your computer is older than on this phone. Update Offlog there, then pair again.');
  if (answer !== 'ours') {
    throw new Error('Could not confirm this is your computer. Check that this phone is on the same Wi-Fi as it, then try again.');
  }
  // A freshly-installed device's own default seed (space:unsorted/personal/
  // work, project:draft — fixed ids, not per-install-random) collides with
  // the PC's independently-seeded copies the moment sync starts, producing a
  // conflict per doc. Clearing this device's pristine (zero-task) seed first
  // lets the upcoming pull adopt the host's versions cleanly. See
  // clearLocalSeedBeforeFirstPair() in db.ts.
  await clearLocalSeedBeforeFirstPair();
  // Name first: key and address change together, so a sync starting in
  // between never pairs the new key with the old database.
  const dbName = data.key ? await encryptedDbName(data.key) : PLAIN_DB;
  await setSyncCredentials(data.user, data.password);
  setSyncKey(data.key ?? '');
  setSyncUrl(`http://${host.address}:${data.port}/${dbName}`);
  setPairedHostUuid(data.uuid);
  setPairedHostName(host.name);
  // The red "connect again" card stayed through the whole first sync.
  staleHostAlert.set(null);
  forgetHostTrouble();
  startSync().catch(() => {});
}

// Pairing from the PC's QR. A PC on Wi-Fi and Ethernet, or with a virtual
// adapter, lists several addresses and only some are reachable from here; the
// code is spent only by the computer that answers, so trying each is safe.
export async function pairFromQr(offer: PairingOffer): Promise<void> {
  for (const [i, address] of offer.addresses.entries()) {
    try {
      return await pairWithHost({ name: offer.name, uuid: '', url: '', address, pairingPort: offer.port }, offer.code, 4000);
    } catch (e) {
      if (!(e instanceof HostUnreachableError) || i === offer.addresses.length - 1) throw e;
    }
  }
}

// mDNS is scanned again after pairing, not only at pairing time: a
// DHCP-renewed LAN IP (or a PC-side port change from a fresh install) would
// otherwise silently break sync until someone manually re-pairs. Matching on
// the server's stable `uuid` rather than its IP lets a fresh scan confirm
// "still the same PC, just at a different address" and self-heal.
//
// Also reports the paired PC seen but not confirmed, and another Offlog PC of
// the same name: that is this one reinstalled, with a new uuid. Any other
// PC is somebody else's, at work or at a friend's, and none of our business.
interface HostResolveResult {
  address: string | null;
  seen: boolean;
  otherHost: { uuid: string; name: string } | null;
}

// Every sync request carries the password, so the address may only move to a
// computer that shows it holds this phone's sync key (pairing.rs host_proof):
// anyone can announce the paired PC's uuid. A phone paired before the key
// existed, or a PC too old to answer, stays where it is; pairing again fixes both.
async function isPairedHost(address: string, pairingPort: number, port: number, key = getSyncKey()): Promise<boolean> {
  return (await askHostProof(address, pairingPort, port, key)) === 'ours';
}

// 'old': a pairing server with no /prove (7.3 and older answer 403 or 404).
async function askHostProof(address: string, pairingPort: number, port: number, key: string): Promise<'ours' | 'not' | 'old'> {
  if (!key || !pairingPort) return 'not';
  const nonce = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  try {
    const res = await fetch(`http://${address}:${pairingPort}/prove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce }),
      signal: AbortSignal.timeout(4000),
    });
    if (res.status === 403 || res.status === 404) return 'old';
    if (!res.ok) return 'not';
    const { proof } = (await res.json()) as { proof?: string };
    return proof === await hostProof(key, nonce, `${address}:${port}`) ? 'ours' : 'not';
  } catch {
    return 'not';
  }
}

/** Exported for the fixture test shared with pairing.rs. */
export async function hostProof(key: string, nonce: string, address: string): Promise<string> {
  const utf8 = new TextEncoder();
  const material = await crypto.subtle.importKey('raw', utf8.encode(key), 'PBKDF2', false, ['deriveBits']);
  const salt = utf8.encode(`offlog-host|${nonce}|${address}`);
  return toBase64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 1, hash: 'SHA-256' }, material, 256)));
}

// A short one-shot scan, same 10s window as scanForHosts()'s user-facing
// one, but headless — doesn't touch the discoveredHosts/isScanning UI
// stores, since this runs in the background, not from the pairing screen.
async function findPairedHostAddress(uuid: string): Promise<HostResolveResult> {
  const { ZeroConf } = await import('capacitor-zeroconf');
  const end = await takeTurn();
  const name = getPairedHostName();
  // Same database as now, only the address moves.
  let dbPath = '/' + PLAIN_DB;
  try { dbPath = new URL(getSyncUrl()).pathname; } catch { /* never synced */ }
  return new Promise((resolve) => {
    let settled = false, seen = false;
    let otherHost: { uuid: string; name: string } | null = null;
    const asked = new Set<string>();
    const finish = (address: string | null) => {
      if (settled) return;
      settled = true;
      void end();
      resolve({ address, seen, otherHost });
    };
    ZeroConf.watch({ type: SERVICE_TYPE, domain: DOMAIN }, (result) => {
      if (!result?.service) return;
      const { action, service } = result;
      if (action === 'removed') return;
      const seenUuid = service.txtRecord?.uuid;
      if (!seenUuid) return;
      if (seenUuid !== uuid) {
        const other = service.txtRecord?.name || service.name;
        if (other === name) otherHost = { uuid: seenUuid, name: other };
        return;
      }
      seen = true;
      const pairingPort = Number(service.txtRecord?.pairing_port ?? 0);
      for (const address of (service.ipv4Addresses ?? []).filter(isLocalAddress)) {
        const url = `http://${address}:${service.port}${dbPath}`;
        if (url === getSyncUrl()) { finish(url); return; }
        if (asked.has(url)) continue;
        asked.add(url);
        isPairedHost(address, pairingPort, service.port).then(ours => { if (ours) finish(url); });
      }
    }).catch(() => finish(null));
    setTimeout(() => finish(null), 10_000);
  });
}

// The paired PC's name on this network under another uuid: reinstalled, so it
// has to be paired again. Cleared as soon as sync works.
export const staleHostAlert = writable<{ uuid: string; name: string } | null>(null);

// The sync server gets this long to answer once the PC is known to be here.
const ANSWER_MS = 10_000;
// Data starting to move counts: a long catch-up is working, not blocked.
const syncedSoon = () => Promise.race([
  syncNow(true).then(() => true, () => false),
  new Promise<boolean>(r => {
    const moving = () => { if (!syncState.unreachable) { syncState.listeners.delete(moving); r(true); } };
    syncState.listeners.add(moving);
    setTimeout(() => { syncState.listeners.delete(moving); r(false); }, ANSWER_MS);
  }),
]);

// Looks for the paired PC on this network, ten seconds at most. Not there:
// away, or the PC is off; both are normal and stay quiet. There: sync must
// work, so it follows the PC to a new address, or says what is wrong.
let looking = false;
export async function lookForHost(): Promise<void> {
  const uuid = getPairedHostUuid();
  // No uuid: a hand-typed server, which announces nothing.
  if (looking || !uuid || !isSyncEnabled() || !syncState.unreachable || !onWifi) return;
  looking = true;
  try {
    const { address, seen, otherHost } = await findPairedHostAddress(uuid);
    if (!syncState.unreachable) return;
    staleHostAlert.set(address || seen ? null : otherHost);
    if (address && address !== getSyncUrl()) setSyncUrl(address);
    if (address) { if (!await syncedSoon()) setHostHere('blocked'); }
    else setHostHere(seen ? 'moved' : null);
  } finally { looking = false; }
}

// Back on a network, or back in the app: try at once, and if the PC doesn't
// answer within a moment, look whether its address changed.
const LOOK_AFTER_MS = 3000;
let backTimer: ReturnType<typeof setTimeout> | undefined;
export function backInReach(): void {
  syncOnResume();
  clearTimeout(backTimer);
  backTimer = setTimeout(() => { lookForHost().catch(() => {}); }, LOOK_AFTER_MS);
}

// Wired once at app startup (store.ts's init()). Away from the PC is how a
// phone spends its day, so nothing here makes a noise about that; what
// matters is that coming home syncs within seconds, by itself.
const LOOK_EVERY_MS = 60_000;
let onWifi = true; // until the plugin says otherwise

export async function watchForHost(): Promise<void> {
  if (!isNative()) return;
  // The name the PC gives itself (renamed in its Settings) arrives by sync and
  // replaces the network name it was paired under, so every message here
  // uses the same one.
  const followName = () => {
    if (!getPairedHostUuid()) return;
    getSyncHostRecord().then(r => { if (r?.name && r.name !== getPairedHostName()) setPairedHostName(r.name); }, () => {});
  };
  followName();
  subscribe(followName);
  let was = false;
  syncState.listeners.add(() => {
    const lost = syncState.unreachable && !was;
    was = syncState.unreachable;
    if (lost) lookForHost().catch(() => {});
    if (!syncState.unreachable) staleHostAlert.set(null);
  });
  // PouchDB reports only the first of a row of failures, so this can't wait
  // for another; a PC switched on while the app is open is found here.
  setInterval(() => { if (!document.hidden) lookForHost().catch(() => {}); }, LOOK_EVERY_MS);

  // The page itself hears of "no network" only: not of mobile data giving way
  // to Wi-Fi, which is what coming home looks like. A Wi-Fi with no internet
  // is still a way to the PC, so only the kind of network counts.
  const { Network } = await import('@capacitor/network');
  let kind = '';
  const changed = (now: string) => {
    if (now === kind) return;
    const first = !kind;
    kind = now;
    onWifi = now !== 'cellular' && now !== 'none';
    // Tailscale and the like reach the PC over mobile data too.
    if (!onWifi && !/^http:\/\/100\./.test(getSyncUrl())) markAway();
    else if (!first) backInReach();
  };
  await Network.addListener('networkStatusChange', s => changed(s.connectionType));
  changed((await Network.getStatus()).connectionType);
}

export async function stopScan(): Promise<void> {
  if (!isNative()) return;
  isScanning.set(false);
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  const end = endScan;
  endScan = null;
  await end?.();
}
