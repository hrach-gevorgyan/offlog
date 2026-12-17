// "Copy diagnostics" (Settings → Advanced, both shells): one plain text a
// person can paste into a problem report. It says what Offlog knows about its
// own state, never what is in it: counts, not task names, notes or tags; no
// passwords, keys or server addresses. Built only when asked and handed to the
// person; nothing is sent anywhere (privacy.md).

import { invokeTauri, isTauri, isNativePlatform, isSyncEnabled, getSyncUrl, getPairedHostUuid, isAppLockEnabled, getNotificationsEnabled } from '../config';
import { syncState, storageState, getStorageBreakdown } from './db';

const ERRORS_KEY = 'offlog_recent_errors';
const MAX_ERRORS = 40;
const MAX_LENGTH = 300;

// Text in quotes is a name the person typed (a task, a project), and an
// address names their server; the report keeps the message without either.
const scrub = (s: string) => s
  .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, '"…"')
  .replace(/\b(https?|file):\/\/\S+/gi, '<address>')
  .slice(0, MAX_LENGTH);

/** Keeps the last errors this device showed or hit, on this device only. */
export function noteError(message: string): void {
  try {
    const list: { at: string; msg: string }[] = JSON.parse(localStorage.getItem(ERRORS_KEY) ?? '[]');
    list.push({ at: new Date().toISOString(), msg: scrub(message) });
    localStorage.setItem(ERRORS_KEY, JSON.stringify(list.slice(-MAX_ERRORS)));
  } catch { /* storage full or unreadable: the report goes without */ }
}

function recentErrors(): { at: string; msg: string }[] {
  try { return JSON.parse(localStorage.getItem(ERRORS_KEY) ?? '[]'); } catch { return []; }
}

async function appVersion(): Promise<string> {
  try {
    if (isTauri()) return await (await import('@tauri-apps/api/app')).getVersion();
    if (isNativePlatform()) return (await (await import('@capacitor/app')).App.getInfo()).version;
  } catch { /* unknown */ }
  return 'unknown';
}

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toISOString() : 'never');

export async function collectDiagnostics(): Promise<string> {
  const lines: string[] = ['Offlog diagnostics', `Made: ${new Date().toISOString()}`, ''];
  lines.push(`Version: ${await appVersion()}`);
  lines.push(`App: ${isTauri() ? 'Windows' : isNativePlatform() ? 'Android' : 'browser'}`);
  lines.push(`Engine: ${navigator.userAgent}`);
  lines.push(`Screen: ${innerWidth}x${innerHeight} at ${devicePixelRatio}x`);
  lines.push('');

  const kind = !isSyncEnabled() ? 'off' : getPairedHostUuid() ? 'paired computer' : getSyncUrl() ? 'own server' : 'this computer hosts';
  lines.push(`Sync: ${kind}`);
  lines.push(`Sync status: ${syncState.status}${syncState.unreachable ? ', not answering' : ''}${syncState.hostHere ? `, computer here but ${syncState.hostHere}` : ''}`);
  lines.push(`Last synced: ${when(syncState.lastSynced)}`);
  if (syncState.error) lines.push(`Sync error: ${scrub(syncState.error)} (${when(syncState.lastErrorAt)})`);
  lines.push(`Conflicts waiting: ${syncState.conflictCount}; refused items: ${syncState.rejected}; tasks moved to Unsorted: ${syncState.rehomed}`);
  lines.push('');

  try {
    const s = await getStorageBreakdown();
    lines.push(`Tasks: ${s.activeTasks} active, ${s.archivedTasks} archived, ${s.deletedTasks} in the Recycle bin`);
    lines.push(`History entries: ${s.logEntries}; files: ${s.attachmentCount} (${Math.round(s.attachmentBytes / 1024)} KB)`);
  } catch (e) {
    lines.push(`Tasks: could not be counted (${scrub(String(e))})`);
  }
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.usage !== undefined && est.quota) lines.push(`Storage: ${Math.round(est.usage / 1048576)} MB of ${Math.round(est.quota / 1048576)} MB`);
  } catch { /* not offered here */ }
  if (storageState.lost) lines.push('Storage: closed after a failed write (restart needed)');
  lines.push(`Reminders: ${getNotificationsEnabled() ? 'on' : 'off'}; app lock: ${isAppLockEnabled() ? 'on' : 'off'}`);
  lines.push('');

  const errors = recentErrors();
  lines.push(`Recent errors (${errors.length}):`);
  for (const e of errors) lines.push(`  ${e.at}  ${e.msg}`);

  if (isTauri()) {
    try {
      const pc = await invokeTauri<{ log_tail: string; crash_times: number[] }>('get_diagnostics');
      lines.push('', `Engine crashes kept on this PC: ${pc.crash_times.length}${pc.crash_times.length ? ` (last ${new Date(pc.crash_times.at(-1)!).toISOString()})` : ''}`);
      lines.push('', 'Log (end):', pc.log_tail || '(empty)');
    } catch {
      lines.push('', 'Log: could not be read');
    }
  }
  return lines.join('\n');
}
