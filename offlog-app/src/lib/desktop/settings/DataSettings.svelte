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

  export let storageAvailable: boolean;
  export let storagePercent: number;
  export let storageInfo: string;
  export let backupUsage: { count: number; bytes: number } | null = null;
  export let breakdown: StorageBreakdown | null;
  export let autoBackupEnabled: boolean;
  export let toggleAutoBackup: () => void;
  export let lastAutoBackupAt: string | null;
  export let backupScope: string;
  export let backupScopeOptions: { value: string; label: string }[];
  export let doBackup: () => void;
  export let doExportCSV: () => void;
  export let importStatus: string;
  export let handleImport: () => void;
  export let importBusy: boolean;
  export let autoBackups: AutoBackupFile[] = [];
  export let openAutoBackup: (b: AutoBackupFile) => void;

  const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  $: holds = breakdown ? [
    count(breakdown.activeTasks + breakdown.archivedTasks, 'task'),
    breakdown.attachmentCount && count(breakdown.attachmentCount, 'file'),
    backupUsage?.count && count(backupUsage.count, 'backup'),
  ].filter(Boolean).join(' · ') : '';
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
                  <button class="toggle-btn" class:on={autoBackupEnabled} on:click={toggleAutoBackup} aria-label="Toggle automatic backups" role="switch" aria-checked={autoBackupEnabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                <p class="setting-hint">
                  {#if lastAutoBackupAt}
                    Last saved: {fmtLastSynced(lastAutoBackupAt)}. This stays on your device, so it won't
                    help if your device is lost or breaks — use "Back up" below for a copy you can keep
                    somewhere else too.
                  {:else}
                    Saves a safety copy on your device every day, automatically. This won't help if your
                    device is lost or breaks — use "Back up" below for a copy you can keep somewhere else too.
                  {/if}
                </p>
                {#each autoBackups as b (b.name)}
                  <div class="setting-row">
                    <span class="setting-label">{fmtDay(new Date(b.at), { weekday: true })}, {fmtTime(new Date(b.at))}</span>
                    <span class="storage-info">{formatAttachmentSize(b.bytes)}</span>
                    <button class="export-btn" on:click={() => openAutoBackup(b)} disabled={importBusy} aria-label="Restore the copy from {fmtDay(new Date(b.at), { weekday: true })}, {fmtTime(new Date(b.at))}">Restore…</button>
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
                  <button class="export-btn" on:click={doBackup}>Back up</button>
                </div>
                <div class="setting-row">
                  <span class="storage-info">Every task, one row, for a spreadsheet (one-way, can't be restored)</span>
                  <button class="export-btn" on:click={doExportCSV}>Export CSV</button>
                </div>
              </div>

              <div class="setting-group">
                <div class="setting-section-title">Restore</div>
                <div class="setting-row">
                  <span class="storage-info">{importStatus || 'Restore from a backup file'}</span>
                  <button class="export-btn" on:click={handleImport} disabled={importBusy}>Choose backup file</button>
                </div>
              </div>
