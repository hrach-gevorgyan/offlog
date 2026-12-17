import { get } from 'svelte/store';
import db, { importJSON, analyzeImport, exportProjectDocs, exportTasksCSV, getStorageBreakdown, type StorageBreakdown, type ImportedDoc } from '../../db';
import { isAutoBackupEnabled, setAutoBackupEnabled, getLastAutoBackupAt, getAutoBackupUsage, listAutoBackups, readAutoBackup, type AutoBackupFile } from '../../autoBackup';
import { downloadBlob, formatStorageEstimate, parseBackup, restoreSummary, backupFileName, pickBackupFile } from '../settingsHelpers';
import { showError, projects } from '../../store';
import { fmtLastSynced, localDateStr } from '../../utils';

// Backup & restore on both shells: storage figures, backing up, and the
// guided restore (the PC's ImportPreviewModal or the phone's sheet shows its
// preview). Methods are arrow fields: the pages receive them as plain
// callbacks.
export class BackupSettings {
  private onRestored?: (summary: string) => void;
  /** onRestored: a restore finished; the phone also says so in a toast. */
  constructor(opts: { onRestored?: (summary: string) => void } = {}) {
    this.onRestored = opts.onRestored;
    listAutoBackups().then(l => (this.autoBackups = l), () => {});
  }


  breakdown = $state.raw<StorageBreakdown | null>(null);
  // Kept backups are not in navigator.storage's estimate -- they live outside
  // IndexedDB -- so without this the storage section can call the data "tiny"
  // while several times that sits in the backup folder.
  backupUsage = $state.raw<{ count: number; bytes: number } | null>(null);
  loadBreakdown = async () => {
    // Fires unawaited on open and on every single subscribeDb() change
    // event -- during active sync that can be rapid-fire, so a real query
    // failure here must not become an unhandled rejection (main.ts's
    // crash-net toast) on every one of them.
    try {
      this.breakdown = await getStorageBreakdown();
      this.backupUsage = await getAutoBackupUsage();
    } catch {
      showError('Could not load storage usage. Please try again.');
    }
  };

  // Explain what the quota number actually means (a browser-assigned ceiling based
  // on free disk space, not an Offlog-imposed limit — most users have never
  // seen this number before), and only actually warn once usage is close
  // enough to it to matter. At personal-task-list scale this essentially
  // never fires — PouchDB/IndexedDB storage for one person's tasks is tiny
  // relative to typical quotas — so the default state stays a plain, quiet
  // fact rather than a constant nag.
  storageInfo = $state('');
  // The phone's "Storage used" figure.
  storageUsed = $state('');
  storagePercent = $state(0);
  storageAvailable = $state(true);
  loadStorage = async () => {
    // Fires unawaited on open -- a rejecting estimate() (some
    // WebView/sandboxed contexts refuse it) must not become an unhandled
    // rejection, same reasoning as loadBreakdown() above.
    try {
      if (navigator.storage?.estimate) {
        const { usage = 0, quota = 0 } = await navigator.storage.estimate();
        ({ info: this.storageInfo, percent: this.storagePercent } = formatStorageEstimate(usage, quota));
        this.storageUsed = `${(usage / 1048576).toFixed(1)} MB`;
        this.storageAvailable = true;
      } else { this.storageInfo = 'Not available'; this.storageAvailable = false; }
    } catch {
      this.storageInfo = 'Not available'; this.storageAvailable = false;
    }
  };

  // Guided import: parse + preview counts before writing anything,
  // instead of importing the instant a file is picked. `pendingImportDocs`
  // holds the parsed array between "file chosen" and "user confirms."
  importStatus = $state('');
  pendingImportDocs: ImportedDoc[] | null = null;
  importPreview = $state.raw<{ toCreate: number; toSkip: number; byType: Record<string, number> } | null>(null);
  // Backup filenames already carry the scope/date by convention (doBackup()
  // below writes `offlog-<name>-<date>.json`) -- showing the picked file's
  // own name and last-modified time is the only way this preview screen
  // can confirm "yes, this is the file you meant," given the app happily
  // produces several similarly-named backups on the same device (today's
  // auto-backup vs. last week's manual export).
  importFileName = $state('');
  importFileModified = $state('');

  // A passing message clears itself; a newer status cancels its timer, so it
  // cannot wipe a restore's result.
  private importStatusTimer: ReturnType<typeof setTimeout> | undefined;
  private flashImportStatus = (message: string) => {
    clearTimeout(this.importStatusTimer);
    this.importStatus = message;
    this.importStatusTimer = setTimeout(() => { this.importStatus = ''; }, 4000);
  };

  handleImport = () => {
    if (this.importBusy) return;
    pickBackupFile(this.previewBackup, this.flashImportStatus);
  };

  private previewBackup = (docs: ImportedDoc[], name: string, modifiedIso: string) => {
    this.pendingImportDocs = docs;
    this.importPreview = analyzeImport(docs);
    this.importFileName = name;
    this.importFileModified = modifiedIso ? fmtLastSynced(modifiedIso) : '';
  };

  // The daily safety copies kept on this device, newest first; one opens in
  // the same preview as a picked file.
  autoBackups = $state.raw<AutoBackupFile[]>([]);
  openAutoBackup = async (b: AutoBackupFile) => {
    if (this.importBusy) return;
    try {
      this.previewBackup(parseBackup(await readAutoBackup(b.name)), 'Daily backup', b.at);
    } catch (e) {
      this.flashImportStatus(e instanceof Error && e.message.startsWith('That') ? e.message : 'Could not open that backup. Please try again.');
    }
  };

  cancelImport = () => { this.pendingImportDocs = null; this.importPreview = null; this.importFileName = ''; this.importFileModified = ''; };

  // Closing the preview modal doesn't wait on importJSON() -- it's fire-
  // and-forget from here so the UI doesn't hang on a big restore. Without
  // this flag, "Choose backup file" stayed clickable underneath while that
  // import was still running, letting a second one start concurrently.
  importBusy = $state(false);
  // close takes the preview away. The phone passes its sheet's close, which
  // plays the exit and clears the preview through cancelImport afterwards,
  // so the docs are taken first.
  confirmImport = async (close: () => void = this.cancelImport) => {
    const docs = this.pendingImportDocs;
    if (!docs) return;
    close();
    this.importBusy = true;
    clearTimeout(this.importStatusTimer);
    try {
      this.importStatus = 'Restoring…';
      const { ok, skipped } = await importJSON(docs);
      this.importStatus = restoreSummary(ok, skipped);
      this.onRestored?.(this.importStatus);
    } catch {
      this.importStatus = 'Could not restore. Please try again.';
      showError('Could not restore. Please try again.');
    }
    // The outcome stays until the next restore: a timed-out line was easy to miss.
    this.importBusy = false;
  };

  // Two groups: "Back up" (scope — everything vs one project — is a
  // single control, not implied by which button you tap) and "Restore".
  // CSV stays a separate, clearly-labeled one-way export: it isn't
  // round-trippable, so it doesn't belong in the Back up / Restore pair.
  autoBackupEnabled = $state.raw(isAutoBackupEnabled());
  lastAutoBackupAt = getLastAutoBackupAt();
  toggleAutoBackup = () => {
    this.autoBackupEnabled = !this.autoBackupEnabled;
    setAutoBackupEnabled(this.autoBackupEnabled);
  };

  backupScope = $state(''); // '' = everything
  // One export at a time: a second click while the save dialog or a large
  // backup is still being prepared would write the file twice, and on the
  // phone backup and CSV share one cache folder that each share empties
  // first, so a second tap would delete the file being shared.
  private exportBusy = false;
  // Where the last file went; it stays until the next one.
  backupStatus = $state('');
  csvStatus = $state('');
  doBackup = async () => {
    if (this.exportBusy) return;
    this.exportBusy = true;
    try {
      const docs = this.backupScope
        ? await exportProjectDocs(this.backupScope)
        // attachments inlined as base64 rather than left as stubs -- see
        // autoBackup.ts's collectBackupJson() for why a stub makes the
        // whole restore fail, not just lose the file.
        : (await db.allDocs({ include_docs: true, attachments: true, binary: false })).rows.map(r => r.doc).filter(d => !!d && !d._id.startsWith('_'));
      const saved = await downloadBlob(JSON.stringify(docs, null, 2), 'application/json', backupFileName(this.backupScope, get(projects)));
      if (saved) this.backupStatus = `Backup saved as ${saved}`;
    } catch {
      showError('Could not back up. Please try again.');
    } finally {
      this.exportBusy = false;
    }
  };

  doExportCSV = async () => {
    if (this.exportBusy) return;
    this.exportBusy = true;
    try {
      const csv = await exportTasksCSV();
      const saved = await downloadBlob(csv, 'text/csv', `offlog-tasks-${localDateStr(new Date())}.csv`);
      if (saved) this.csvStatus = `Saved as ${saved}`;
    } catch {
      showError('Could not export CSV. Please try again.');
    } finally {
      this.exportBusy = false;
    }
  };

}
