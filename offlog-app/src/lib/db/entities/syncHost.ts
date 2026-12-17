import { db, currentSource, now } from '../core';

// Which device hosts sync, by its Offlog name: the phone knows the PC only by
// the network name it paired with. Written by the Windows app that hosts
// sync, only when something changed; bookkeeping, so no History entry (as
// with tag colors).
export const SYNC_HOST_DOC_ID = 'meta:sync-host';
export interface SyncHostRecord { device_id: string; name: string }

export async function getSyncHostRecord(): Promise<SyncHostRecord | null> {
  try {
    const d = await db.get<SyncHostRecord & { _id: string }>(SYNC_HOST_DOC_ID);
    return typeof d.device_id === 'string' && typeof d.name === 'string' ? { device_id: d.device_id, name: d.name } : null;
  } catch { return null; }
}

// The host writing is the truth, so any other version (a phone carrying the
// record of the PC it paired with before) is removed rather than left as a
// conflict to resolve by hand.
export async function putSyncHostRecord(deviceId: string, name: string): Promise<void> {
  let current: (SyncHostRecord & { _rev: string; _conflicts?: string[] }) | null = null;
  try { current = await db.get(SYNC_HOST_DOC_ID, { conflicts: true }); } catch { /* first write */ }
  if (!current || current.device_id !== deviceId || current.name !== name) {
    await db.put({ _id: SYNC_HOST_DOC_ID, _rev: current?._rev, type: 'meta', device_id: deviceId, name, updated_at: now(), source: currentSource() });
  }
  // Every losing revision needs its own remove (CLAUDE.md).
  for (const rev of current?._conflicts ?? []) await db.remove(SYNC_HOST_DOC_ID, rev).catch(() => {});
}
