// The Windows app's updates.

// Desktop-only: whether updateChecker.ts's unattended background check
// runs at all. On by default, but someone deliberately staying on a
// stable version they like should be able to turn it off entirely — the
// manual "Check for updates" button in Settings always works regardless
// of this setting.
const AUTO_UPDATE_CHECK_KEY = 'offlog_auto_update_check';

export function getAutoUpdateCheckEnabled(): boolean {
  const stored = localStorage.getItem(AUTO_UPDATE_CHECK_KEY);
  return stored === null ? true : stored === 'true';
}

// Set just before an update installs. The installer restarts Offlog with the
// old process's arguments, so a session that began at login would come back
// with --minimized and stay in the tray; the next start reads this instead
// and shows the window.
const UPDATE_RELAUNCH_KEY = 'offlog_update_relaunch';

export function markUpdateRelaunch(on: boolean) {
  if (on) localStorage.setItem(UPDATE_RELAUNCH_KEY, '1');
  else localStorage.removeItem(UPDATE_RELAUNCH_KEY);
}

export function takeUpdateRelaunch(): boolean {
  const was = localStorage.getItem(UPDATE_RELAUNCH_KEY) === '1';
  localStorage.removeItem(UPDATE_RELAUNCH_KEY);
  return was;
}

export function setAutoUpdateCheckEnabled(enabled: boolean) {
  localStorage.setItem(AUTO_UPDATE_CHECK_KEY, String(enabled));
}
