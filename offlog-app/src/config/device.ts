// Which device this is: its name and its fixed id.
import { invokeTauri, isNativePlatform, isTauri } from './platform';

// `source` on every doc is a free-form per-device name, generated once on
// first run and editable in Settings. Kept in its own localStorage key
// rather than alongside the sync config, since it identifies the device
// rather than configuring where it syncs to.
const DEVICE_NAME_KEY = 'offlog_device_name';

function defaultDeviceName(): string {
  const isAndroid = window.Capacitor?.getPlatform?.() === 'android';
  return isAndroid ? 'Android phone' : 'PC';
}

export function getDeviceName(): string {
  const stored = localStorage.getItem(DEVICE_NAME_KEY);
  if (stored) return stored;
  const generated = defaultDeviceName();
  localStorage.setItem(DEVICE_NAME_KEY, generated);
  return generated;
}

// Cleared, it goes back to the device's own name when one was found
// (initDeviceName), not to "PC" or "Android phone".
export function setDeviceName(name: string) {
  const trimmed = name.trim();
  localStorage.setItem(DEVICE_NAME_KEY, trimmed || localStorage.getItem(DEVICE_NAME_AUTO_KEY) || defaultDeviceName());
}

// The device's own name (Android's device name, else its model; Windows'
// computer name) replaces the generic default, once, and only while nobody
// has chosen a name. It still counts as unchosen for the sync name question.
const DEVICE_NAME_AUTO_KEY = 'offlog_device_name_auto';

export async function initDeviceName(): Promise<void> {
  if (localStorage.getItem(DEVICE_NAME_AUTO_KEY) !== null) return;
  const stored = localStorage.getItem(DEVICE_NAME_KEY);
  if (stored && stored !== defaultDeviceName()) return;
  let found = '';
  try {
    if (isTauri()) found = await invokeTauri<string>('get_device_name');
    else if (isNativePlatform()) {
      const { Device } = await import('@capacitor/device');
      const info = await Device.getInfo();
      found = info.name || info.model || '';
    }
  } catch { return; }
  found = found.trim();
  if (!found) return;
  // Re-checked: a name chosen while the lookup was in flight wins.
  const now = localStorage.getItem(DEVICE_NAME_KEY);
  if (now && now !== defaultDeviceName()) return;
  localStorage.setItem(DEVICE_NAME_KEY, found);
  localStorage.setItem(DEVICE_NAME_AUTO_KEY, found);
}

// Turning Sync on asks for this device's name once, ever (the name only
// labels synced edits, so nothing asks for it before then).
const SYNC_NAME_ASKED_KEY = 'offlog_sync_name_asked';

export function shouldAskDeviceNameForSync(): boolean {
  if (localStorage.getItem(SYNC_NAME_ASKED_KEY) === '1') return false;
  // Someone who already chose a name (an older version asked at first run)
  // is not asked again.
  const stored = localStorage.getItem(DEVICE_NAME_KEY);
  return !stored || stored === defaultDeviceName() || stored === localStorage.getItem(DEVICE_NAME_AUTO_KEY);
}

export function markDeviceNameAskedForSync() {
  localStorage.setItem(SYNC_NAME_ASKED_KEY, '1');
}

// The display name is user-editable, so it can't identify a device on its
// own — renaming it would make old and new log entries look like two
// separate devices. This id is generated once, persisted, and never changes
// even if the name does; logChange() stamps it on every log doc as
// `source_id`, and lookups group by this id first, falling back to the
// literal `source` string for log entries written before it existed.
const DEVICE_ID_KEY = 'offlog_device_id';

export function getDeviceId(): string {
  const stored = localStorage.getItem(DEVICE_ID_KEY);
  if (stored) return stored;
  const generated = crypto.randomUUID();
  localStorage.setItem(DEVICE_ID_KEY, generated);
  return generated;
}
