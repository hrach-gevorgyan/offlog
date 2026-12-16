// Where this device syncs: the address, the key, on or off, and the computer it
// is paired with. The password is in credentials.ts.
import { writable } from 'svelte/store';
import { encryptedDbName } from '../lib/syncCrypto';
import { setSyncCredentials } from './credentials';
import { envUrl } from './env';
import { invokeTauri, isNativePlatform, isTauri } from './platform';

// Never hardcode a LAN IP as the fallback: it goes stale the moment the sync
// host's address changes, and a reinstall wipes localStorage, silently
// reverting to that wrong address with no sign anything is misconfigured.
//
// Three distinct cases:
//   - Android/native: no way to guess a working address — falls back to ''
//     ("not configured"). startSync()/syncNow() treat that as a no-op, and
//     Settings' Sync tab shows "Not connected to another device yet".
//   - Plain desktop web: the PC is the host, so a manually-installed sync
//     server runs on the same machine as the browser tab on the standard
//     CouchDB-protocol port — loopback:5984 is structurally correct.
//   - Tauri desktop: easy to conflate with desktop web since both are "not
//     Capacitor", but its embedded NyxDB sidecar binds a random port chosen
//     fresh per install, never 5984. Falling through to the desktop-web
//     branch would point it at whatever else is listening on 5984 and report
//     "synced" against the wrong database. No synchronous default is possible
//     (the real port is only knowable via the async get_sync_info Tauri
//     command), so it falls back to '' like Android and is resolved by
//     initTauriSyncDefaults() below before the first sync attempt.
const DEFAULT_SYNC_URL = envUrl ?? (typeof window !== 'undefined' && !isNativePlatform() && !isTauri() ? 'http://127.0.0.1:5984/offlog' : '');

// Called at every app boot (store.ts's initApp(), before startSync()). While
// the Tauri desktop app syncs with its own embedded sidecar, its URL and
// credentials are re-read from get_sync_info each time: the sidecar can move
// to a new port, or get a new identity when its file was unreadable, and a
// copy saved once would then sync nowhere without a word. Never overrides an
// explicit choice (a manually configured server); the URL the sidecar was
// last given is remembered to tell the two apart. An install from before that
// key existed counts as following the sidecar when its URL is a loopback
// /offlog address, which only the sidecar ever wrote.
const SIDECAR_URL_KEY = 'offlog_sidecar_url';

export async function initTauriSyncDefaults(): Promise<void> {
  if (!isTauri()) return;
  const saved = localStorage.getItem('offlog_sync_url');
  const lastSidecar = localStorage.getItem(SIDECAR_URL_KEY);
  const followsSidecar = !saved || saved === 'http://127.0.0.1:5984/offlog' || saved === lastSidecar
    || (lastSidecar === null && /^http:\/\/127\.0\.0\.1:\d+\/offlog(-e-[0-9a-f]+)?$/.test(saved));
  if (!followsSidecar) return;
  try {
    const info = await invokeTauri<{ port: number; user: string; password: string; key?: string }>('get_sync_info');
    // With a key, the sidecar's encrypted database. Moving off the readable
    // one marks it to be pulled in and deleted (retirePlainServer in
    // db/sync.ts) — only then: it is pulled unchecked, so it must never be
    // something anyone with the password could recreate later.
    const url = `http://127.0.0.1:${info.port}/${info.key ? await encryptedDbName(info.key) : PLAIN_DB}`;
    if (info.key && saved && /\/offlog$/.test(saved)) localStorage.setItem(PLAIN_SERVER_TO_RETIRE_KEY, `http://127.0.0.1:${info.port}/${PLAIN_DB}`);
    setSyncKey(info.key ?? '');
    setSyncUrl(url);
    localStorage.setItem(SIDECAR_URL_KEY, url);
    await setSyncCredentials(info.user, info.password);
  } catch {
    // sidecar not ready yet or invoke failed — leave whatever was
    // there (possibly the stale 5984 default); next launch retries.
  }
}

// This Windows app syncs with its own embedded server, i.e. it is the host
// phones pair with (not a client of a server set by hand).
export function syncsWithOwnSidecar(): boolean {
  const url = getSyncUrl();
  return isTauri() && !!url && url === localStorage.getItem(SIDECAR_URL_KEY);
}

// The desktop app's embedded sidecar spawns its own host without checking
// whether another Offlog host already exists on the LAN, so two PCs on one
// network become two independent islands. This does not change that (a
// "join as client instead" mode is deliberately not built); it only surfaces
// what the Rust side's one-time startup scan found so Settings can warn.
// Polled a few times after launch rather than once immediately: the scan
// only runs after the embedded NyxDB has finished booting, and calling too
// early returns an empty list, which is not the same as "no other host".
export const otherHostsDetected = writable<{ uuid: string; name: string }[]>([]);

// Where the desktop moved its sync server's data after the server could not
// open it (sync_host.rs DamagedStore), or null. It happens a minute or so
// into a run, so the event is listened for as well as asked once.
export const syncDataSetAside = writable<string | null>(null);

export async function watchSyncDataSetAside(): Promise<void> {
  if (!isTauri()) return;
  try {
    const path = await invokeTauri<string | null>('get_sync_data_set_aside');
    if (path) syncDataSetAside.set(path);
  } catch {
    // command unavailable (older build) -- nothing to show.
  }
  try {
    const { listen } = await import('@tauri-apps/api/event');
    await listen<string>('sync-data-set-aside', e => syncDataSetAside.set(e.payload));
  } catch {
    // no event bridge (tests, a non-Tauri host).
  }
}

export async function checkForOtherHosts(): Promise<void> {
  if (!isTauri()) return;
  try {
    const hosts = await invokeTauri<{ uuid: string; name: string }[]>('get_detected_other_hosts');
    if (hosts.length) otherHostsDetected.set(hosts);
  } catch {
    // command unavailable (older build) or invoke failed -- non-critical,
    // just skip the warning this launch.
  }
}

// The end-to-end sync key (lib/syncCrypto.ts), base64; '' syncs without
// encryption (a manually set up server, or a PC from before encryption). Kept
// in app storage beside this device's own readable data: whoever can read
// one can read the other, so a separate secure store would protect nothing
// more.
const SYNC_KEY_KEY = 'offlog_sync_key';
export const PLAIN_DB = 'offlog';
export const PLAIN_SERVER_TO_RETIRE_KEY = 'offlog_plain_server_to_retire';
export function getSyncKey(): string { return localStorage.getItem(SYNC_KEY_KEY) ?? ''; }
export function setSyncKey(key: string) {
  if (key) localStorage.setItem(SYNC_KEY_KEY, key); else localStorage.removeItem(SYNC_KEY_KEY);
}

export function getSyncUrl(): string {
  return localStorage.getItem('offlog_sync_url') ?? DEFAULT_SYNC_URL;
}

export function setSyncUrl(url: string) {
  localStorage.setItem('offlog_sync_url', url);
}

// A server set by pairing, the desktop's own sidecar or by hand, as opposed
// to the plain web build's loopback default that may sync with nothing.
export function hasSavedSyncUrl(): boolean {
  return !!localStorage.getItem('offlog_sync_url');
}

// Explicit sync on/off, independent of the configured URL — clearing the URL
// to "pause" sync would also drop the server config, which isn't what "stop
// syncing for a while" should mean.
const SYNC_ENABLED_KEY = 'offlog_sync_enabled';

export function isSyncEnabled(): boolean {
  const stored = localStorage.getItem(SYNC_ENABLED_KEY);
  if (stored !== null) return stored !== 'false';
  // Default to enabled only where there is actually something to sync with
  // (a real saved URL, or desktop/web's structural loopback default). An
  // unconditional `true` would make a never-paired native device — whose
  // getSyncUrl() is '' — show a misleading "Sync enabled" toggle and a
  // "Save & restart sync" button for something never configured.
  return !!getSyncUrl();
}

export function setSyncEnabled(enabled: boolean) {
  localStorage.setItem(SYNC_ENABLED_KEY, String(enabled));
}

// The sync server's own `uuid` (returned by the pairing handshake, also
// broadcast unauthenticated in the mDNS TXT record) is a stable identity for
// "the PC I paired with" that survives an IP/port change, unlike the stored
// `sync_url`. Persisted alongside credentials so discovery.ts can re-resolve
// the current address for the same uuid when the stored URL stops working,
// instead of the device being stuck on a stale LAN address.
const PAIRED_HOST_UUID_KEY = 'offlog_paired_host_uuid';

export function getPairedHostUuid(): string | null {
  return localStorage.getItem(PAIRED_HOST_UUID_KEY);
}

// The paired computer's name as it announced itself at pairing time, for
// display only. Phones paired before it was kept have none.
const PAIRED_HOST_NAME_KEY = 'offlog_paired_host_name';

export function getPairedHostName(): string | null {
  return localStorage.getItem(PAIRED_HOST_NAME_KEY);
}

export function setPairedHostName(name: string) {
  localStorage.setItem(PAIRED_HOST_NAME_KEY, name);
}

// A server typed in by hand replaces the paired computer. Forgetting the
// computer's uuid also stops discovery.ts from "re-resolving" the address
// back to that computer when the typed server is unreachable.
// The sync key belongs to the paired PC: a server set up by hand gets
// readable documents, never ones sealed for a PC it isn't.
export function clearPairedHost() {
  localStorage.removeItem(PAIRED_HOST_UUID_KEY);
  localStorage.removeItem(PAIRED_HOST_NAME_KEY);
  setSyncKey('');
}

export function setPairedHostUuid(uuid: string) {
  localStorage.setItem(PAIRED_HOST_UUID_KEY, uuid);
}
