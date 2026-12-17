<script lang="ts">
  import CustomSelect from '../CustomSelect.svelte';
  import { formatAttachmentSize } from '../../attachments';
  import { fmtLastSynced, fmtDay, fmtTime } from '../../utils';
  import { today } from '../../today';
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
    backupStatus: string;
    csvStatus: string;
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
    backupStatus,
    csvStatus,
    handleImport,
    importBusy,
    autoBackups = [],
    openAutoBackup
  }: Props = $props();

  const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  let holds = $derived(breakdown ? [
    count(breakdown.activeTasks + breakdown.archivedTasks + breakdown.deletedTasks, 'task'),
    breakdown.attachmentCount && count(breakdown.attachmentCount, 'file'),
    backupUsage?.count && count(backupUsage.count, 'backup'),
  ].filter(Boolean).join(' · ') : '');
</script>

              {#if isNativePlatform() || isTauriCheck()}
              <div class="setting-group">
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">Daily backup</span><span class="setting-hint">Keeps the last 7 on this PC{lastAutoBackupAt ? `, last at ${fmtLastSynced(lastAutoBackupAt, $today)}` : ''}.</span></span>
                  <button class="toggle-btn" class:on={autoBackupEnabled} onclick={toggleAutoBackup} aria-label="Daily backup" role="switch" aria-checked={autoBackupEnabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                {#each autoBackups as b (b.name)}
                  <div class="setting-row">
                    <span class="set-text"><span class="setting-label">{fmtDay(new Date(b.at), { weekday: true })}, {fmtTime(new Date(b.at))}</span><span class="setting-hint">{formatAttachmentSize(b.bytes)}</span></span>
                    <button class="export-btn" onclick={() => openAutoBackup(b)} disabled={importBusy} aria-label="Restore the copy from {fmtDay(new Date(b.at), { weekday: true })}, {fmtTime(new Date(b.at))}">Restore…</button>
                  </div>
                {/each}
              </div>
              {/if}

              <div class="setting-group">
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">Back up now</span><span class="setting-hint" role="status">{backupStatus || 'A file to keep anywhere.'}</span></span>
                  <div class="set-select"><CustomSelect options={backupScopeOptions} bind:value={backupScope} /></div>
                  <button class="export-btn" onclick={doBackup}>Back up</button>
                </div>
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">Restore</span><span class="setting-hint" role="status">{importStatus || 'From a backup file. You see what is inside first.'}</span></span>
                  <button class="export-btn" onclick={handleImport} disabled={importBusy}>Choose backup file</button>
                </div>
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">Spreadsheet</span><span class="setting-hint" role="status">{csvStatus || "Every task as a CSV. It can't be restored."}</span></span>
                  <button class="export-btn" onclick={doExportCSV}>Export CSV</button>
                </div>
              </div>

              <div class="setting-group">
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
                    Use Check and repair in Advanced, or free up space.
                  </p>
                {/if}
              </div>
