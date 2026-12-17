import { writable } from 'svelte/store';
import { syncNow, syncState } from '../../db';
import { lookForHost } from '../../discovery';
import { showError } from '../../store';
import { getSyncUrl, getPairedHostUuid } from '../../../config';
import { showToast } from '../nav';

// One "Sync now" for the Settings card and the Sync page. syncNow() settles
// on the first pause of a fresh replication. Another restart of sync (going
// online, re-resolving the host, the Sync toggle) cancels that replication
// without settling it, so the wait is capped and the button comes back.
export const syncing = writable(false);
const CAP_MS = 30000;
export async function runSyncNow() {
  syncing.set(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const done = await Promise.race([
      syncNow().then(() => true),
      new Promise<false>(r => { timer = setTimeout(() => r(false), CAP_MS); }),
    ]);
    showToast(done ? 'Synced' : 'Still syncing in the background');
  } catch {
    // Away from the computer is no failure. If it is on this network after
    // all, the look finds it, and the card says what is wrong.
    if (syncState.status === 'offline') {
      // A typed address with no pairing is the user's own server: no computer to look for.
      if (getSyncUrl() && !getPairedHostUuid()) showToast("Your server isn't in reach. This syncs by itself when it is.");
      else { showToast("Your computer isn't in reach. This syncs by itself when it is."); lookForHost().catch(() => {}); }
    }
    else showError('Could not sync. Please try again.');
  } finally {
    clearTimeout(timer);
    syncing.set(false);
  }
}
