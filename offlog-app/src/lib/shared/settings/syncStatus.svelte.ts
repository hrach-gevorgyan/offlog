import { syncState, getConflicts, getCustomFieldDefs, getDeviceLastSeen, resolveConflict, type ConflictInfo, type ConflictVersion } from '../../db';
import { showError } from '../../store';
import { confirmAction } from '../../confirm';
import { keepVersionPrompt } from '../conflictPrompt';

// What Settings shows about sync while it is open, on both shells: the live
// status, the conflicts behind its badge, and the devices seen recently.
// Follows syncState until stop().
export class SyncStatus {
  status = $state.raw(syncState.status);
  lastSynced = $state.raw(syncState.lastSynced);
  error = $state.raw(syncState.error);
  lastErrorAt = $state.raw(syncState.lastErrorAt);
  conflictCount = $state.raw(syncState.conflictCount);
  rejected = $state.raw(syncState.rejected);
  hostHere = $state.raw(syncState.hostHere);
  private onChange?: (lastSyncedMoved: boolean) => void;

  private onSyncChange = () => {
    const moved = syncState.lastSynced !== this.lastSynced;
    this.status = syncState.status;
    this.lastSynced = syncState.lastSynced;
    this.error = syncState.error;
    this.lastErrorAt = syncState.lastErrorAt;
    this.conflictCount = syncState.conflictCount;
    this.rejected = syncState.rejected;
    this.hostHere = syncState.hostHere;
    this.onChange?.(moved);
  };

  /** onChange: after every sync change; the phone re-reads the server and the paired computer there. */
  constructor(opts: { onChange?: (lastSyncedMoved: boolean) => void } = {}) {
    this.onChange = opts.onChange;
    syncState.listeners.add(this.onSyncChange);
  }
  stop = () => { syncState.listeners.delete(this.onSyncChange); };

  conflictList = $state.raw<ConflictInfo[]>([]);
  loadingConflicts = $state(false);
  // Tracks which conflictCount the last load attempt was for -- not just
  // whether one is in flight. Without this, a failed getConflicts() left
  // conflictList empty and loadingConflicts false, and the reactive
  // trigger re-fired on every tick forever: a real query failure
  // here span an infinite retry loop that pegs the main thread solid
  // (reproduced: a single rejection OOM'd the whole process under test).
  conflictsAttemptedFor = $state(-1);
  // Custom values are keyed by field id, so the ids have to be resolved to
  // names or the diff reads as gibberish. Loaded alongside the conflicts.
  conflictFieldNames = $state.raw<Record<string, string>>({});
  loadConflicts = async () => {
    this.loadingConflicts = true;
    try {
      this.conflictList = await getConflicts();
      const defs = await getCustomFieldDefs();
      this.conflictFieldNames = Object.fromEntries(defs.map(d => [d.id, d.name]));
    } catch {
      // Same reasoning as loadDeviceLastSeen() -- this also fires from a
      // reactive statement with nothing awaiting it.
      showError('Could not load sync conflicts. Please try again.');
    } finally { this.loadingConflicts = false; }
  };
  /** For a watch on conflictCount, conflictsAttemptedFor and loadingConflicts: loads once per new count. */
  loadConflictsIfDue = () => {
    if (this.conflictCount > 0 && this.conflictCount !== this.conflictsAttemptedFor && !this.loadingConflicts) {
      this.conflictsAttemptedFor = this.conflictCount;
      this.loadConflicts();
    }
  };

  /** Keeps one version after asking; true once no conflict is left, so the shell can close its list. */
  resolve = async (c: ConflictInfo, v: ConflictVersion): Promise<boolean> => {
    const ok = await confirmAction(
      keepVersionPrompt(c, v),
      { confirmLabel: 'Keep this one', danger: true },
    );
    if (!ok) return false;
    try {
      await resolveConflict(c.docId, v.isCurrent ? 'current' : 'other', v.rev, c.versions.map(x => x.doc._rev));
      await this.loadConflicts();
      return !this.conflictList.length;
    } catch (e) {
      if ((e as Error)?.name !== 'ConflictChangedError') { showError('Could not resolve conflict. Please try again.'); return false; }
      showError((e as Error).message);
      await this.loadConflicts();
      return false;
    }
  };

  deviceLastSeen = $state.raw<{ device: string; lastSeen: string; id: string }[]>([]);
  deviceLastSeenLoaded = $state(false);
  loadDeviceLastSeen = async () => {
    this.deviceLastSeenLoaded = true; // set before the await — a genuinely-empty result must not retrigger this every reactive tick
    try {
      this.deviceLastSeen = await getDeviceLastSeen();
    } catch {
      // Fired from a reactive statement with nothing awaiting it -- an
      // uncaught rejection here becomes the generic crash-net toast
      // (main.ts's unhandledrejection listener) instead of a message that
      // says what actually failed.
      showError('Could not load recent devices. Please try again.');
    }
  };
}
