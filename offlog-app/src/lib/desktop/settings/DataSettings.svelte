<script lang="ts">
  import CustomSelect from '../CustomSelect.svelte';
  import { formatAttachmentSize } from '../../attachments';
  import { fmtLastSynced, fmtDay, fmtTime } from '../../utils';
  import type { AutoBackupFile } from '../../autoBackup';
  import { isNativePlatform, isTauri as isTauriCheck } from '../../../config';
  import type { StorageBreakdown } from '../../db';

  // Only warn once usage is close enough to the browser-assigned quota to
  // matter; below this the storage line stays a quiet fact, not a nag.
  const STORAGE_WARN_THRESHOLD = 0.8;

  interface Props {
    storageAvailable: boolean;
    storagePercent: number;
    storageInfo: string;
    backupUsage?: { count: number; bytes: number } | null;
    breakdown: StorageBreakdown | null;
    autoBackupEnabled: boolean;
    toggleAutoBackup: () => void;
    lastAutoBackupAt: string | null;
    backupScope: string;
    backupScopeOptions: { value: string; label: string }[];
    doBackup: () => void;
    doExportCSV: () => void;
    importStatus: string;
    handleImport: () => void;
    importBusy: boolean;
    autoBackups?: AutoBackupFile[];
    openAutoBackup: (b: AutoBackupFile) => void;
  }

  let {
    storageAvailable,
    storagePercent,
    storageInfo,
    backupUsage = null,
    breakdown,
    autoBackupEnabled,
    toggleAutoBackup,
    lastAutoBackupAt,
    backupScope = $bindable(),
    backupScopeOptions,
    doBackup,
    doExportCSV,
    importStatus,
    handleImport,
    importBusy,
    autoBackups = [],
    openAutoBackup
  }: Props = $props();

  const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  let holds = $derived(breakdown ? [
    count(breakdown.activeTasks + breakdown.archivedTasks, 'task'),
    breakdown.attachmentCount && count(breakdown.attachmentCount, 'file'),
    backupUsage?.count && count(backupUsage.count, 'backup'),
  ].filter(Boolean).join(' · ') : '');
</script>

              <div class="setting-group">
                <div class="setting-section-title">Storage</div>
                <div class="storage-summary">
                  {#if !storageAvailable}
                    <span class="storage-headline">Storage info not available in this browser</span>
                  {:else if storagePercent >= STORAGE_WARN_THRESHOLD}
                    <span class="storage-headline storage-headline-warn">Storage is getting full ({(storagePercent * 100).toFixed(0)}%)</span>
                    <span class="storage-detail">{storageInfo}</span>
                  {:else}
                    <span class="storage-headline">{storageInfo ? `Using ${storageInfo.split(' used')[0]}` : 'Calculating…'}</span>
                  {/if}
                  {#if holds}<span class="storage-detail">{holds}</span>{/if}
                </div>
                {#if storageAvailable && storagePercent >= STORAGE_WARN_THRESHOLD}
                  <p class="setting-hint setting-hint-warn">
                    Try the maintenance tools in Advanced (prune old history, empty the Recycle bin), or free up
                    space on this device — once storage is truly full, new changes would stop saving.
                  </p>
                {/if}
              </div>

              {#if isNativePlatform() || isTauriCheck()}
              <div class="setting-group">
                <div class="setting-section-title">Automatic backups</div>
                <div class="setting-row">
                  <span class="setting-label">Back up automatically</span>
                  <button class="toggle-btn" class:on={autoBackupEnabled} onclick={toggleAutoBackup} aria-label="Toggle automatic backups" role="switch" aria-checked={autoBackupEnabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                <p class="setting-hint">
                  Saves a copy on this device every day{lastAutoBackupAt ? `, last at ${fmtLastSynced(lastAutoBackupAt)}` : ''}.
                  For a copy to keep somewhere else, use Back up below.
                </p>
                {#each autoBackups as b (b.name)}
                  <div class="setting-row">
                    <span class="setting-label">Daily copy, {fmtDay(new Date(b.at), { weekday: true })}, {fmtTime(new Date(b.at))} <span class="storage-info">· {formatAttachmentSize(b.bytes)}</span></span>
                    <button class="export-btn" onclick={() => openAutoBackup(b)} disabled={importBusy} aria-label="Restore the copy from {fmtDay(new Date(b.at), { weekday: true })}, {fmtTime(new Date(b.at))}">Restore…</button>
                  </div>
                {/each}
              </div>
              {/if}

              <div class="setting-group">
                <div class="setting-section-title">Back up</div>
                <p class="setting-hint">Everything, or just one project — either can be restored later.</p>
                <div class="setting-row">
                  <div class="project-export-select">
                    <CustomSelect options={backupScopeOptions} bind:value={backupScope} />
                  </div>
                  <button class="export-btn" onclick={doBackup}>Back up</button>
                </div>
                <div class="setting-row">
                  <span class="storage-info">Every task, one row, for a spreadsheet (one-way, can't be restored)</span>
                  <button class="export-btn" onclick={doExportCSV}>Export CSV</button>
                </div>
              </div>

              <div class="setting-group">
                <div class="setting-section-title">Restore</div>
                <div class="setting-row">
                  <span class="storage-info">{importStatus || 'Restore from a backup file'}</span>
                  <button class="export-btn" onclick={handleImport} disabled={importBusy}>Choose backup file</button>
                </div>
              </div>
