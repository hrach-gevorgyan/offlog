// Android 17's permission to reach other devices on the Wi-Fi, which sync with
// the computer needs. Android calls it "Nearby devices", so Offlog says what it
// is for before Android asks. Granted everywhere else.
import { get, writable } from 'svelte/store';
import { registerPlugin } from '@capacitor/core';
import { getSyncUrl, isSyncEnabled } from '../config';
import { confirmAction } from './confirm';
import { startSync } from './db';
import { isLocalAddress } from './pairingQr';

type Asked = { state: string };
const LocalNetwork = registerPlugin<{ check(): Promise<Asked>; request(): Promise<Asked>; openSettings(): Promise<void> }>('LocalNetwork');

export const LAN_WHY = 'Android asks before an app can reach your computer over Wi-Fi. It calls this “Nearby devices”.';
export const LAN_REFUSED = 'Offlog may not reach your computer. Allow “Nearby devices” for Offlog in Android’s settings, then try again.';

/** Android's page for Offlog, with its permissions and notifications. */
export const openAppSettings = (): Promise<void> => LocalNetwork.openSettings().catch(() => {});

export const lanAllowed = writable(true);

// Android never says whether it showed a permission question. An answer faster
// than a person could give means it didn't: refused twice, or switched off.
const NO_QUESTION_MS = 500;
export const wasNotShown = (askedAt: number) => Date.now() - askedAt < NO_QUESTION_MS;

const onAndroid = () => window.Capacitor?.getPlatform?.() === 'android' && !!window.Capacitor.isNativePlatform?.();

async function ask(how: 'check' | 'request'): Promise<string> {
  if (!onAndroid()) return 'granted';
  // An unknown answer must not stop sync: at worst it fails to connect.
  const state = await LocalNetwork[how]().then(r => r.state, () => 'granted');
  lanAllowed.set(state === 'granted');
  return state;
}

/** Re-reads it, e.g. after a visit to Android's settings. */
export async function checkLan(): Promise<boolean> {
  return (await ask('check')) === 'granted';
}

/** Asks if it has to. Where Android won't show the question any more, opens its settings. */
export async function allowLan(): Promise<boolean> {
  if (await checkLan()) return true;
  const asked = Date.now();
  if ((await ask('request')) === 'granted') return true;
  if (wasNotShown(asked)) await openAppSettings();
  return false;
}

/** Sync is on with a computer on this network (a server on the internet needs no permission). */
export function syncsOverLan(): boolean {
  if (!isSyncEnabled()) return false;
  try {
    const host = new URL(getSyncUrl()).hostname;
    return isLocalAddress(host) || host.endsWith('.local') || !host.includes('.');
  } catch {
    return false;
  }
}

const ASKED_KEY = 'offlog_lan_asked_at';
const ASK_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;

/** At startup: a phone paired before Android 17 would otherwise just stop syncing. */
export async function offerLan(): Promise<void> {
  if (!syncsOverLan() || (await checkLan())) return;
  if (Date.now() - Number(localStorage.getItem(ASKED_KEY) ?? 0) < ASK_AGAIN_MS) return;
  localStorage.setItem(ASKED_KEY, String(Date.now()));
  if (await confirmAction(`Keep syncing with your computer?\n\n${LAN_WHY}`, { confirmLabel: 'Continue', cancelLabel: 'Not now' })) await allowLanAndSync();
}

export async function allowLanAndSync(): Promise<void> {
  if (await allowLan()) startSync().catch(() => {});
}

/** Back from Android's settings with a yes: sync at once. */
export function watchLan(): void {
  if (!onAndroid()) return;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || get(lanAllowed)) return;
    checkLan().then(ok => { if (ok) startSync().catch(() => {}); }, () => {});
  });
}
