<script lang="ts">
  import { watch } from '../../watch.svelte';
  // The phone settings pages. Appearance reuses shared/AppearanceSettings;
  // the settings themselves are the PC's classes in shared/settings/, so
  // every setting keeps its exact behaviour; only the chrome is phone.
  // Multi-step flows (maintenance, restore preview) open as bottom sheets
  // instead of SettingsPanel's mini-modals. Sync has its own page.
  import { onMount, onDestroy } from 'svelte';
  import AppearanceSettings from '../../shared/AppearanceSettings.svelte';
  import BackupPage from './BackupPage.svelte';
  import { summarizeIssues, copyText } from '../../shared/settingsHelpers';
  import { formatAttachmentSize } from '../../attachments';
  import { subscribe as subscribeDb } from '../../db';
  import { projects as projectsStore, showError } from '../../store';
  import { getSyncUrl, getPairedHostUuid, getPairedHostName, isNativePlatform } from '../../../config';
  import { checkExactAlarmPermission } from '../../notifications';
  import { DisplayPrefs } from '../../shared/settings/displayPrefs.svelte';
  import { AppLockSettings } from '../../shared/settings/appLockSettings.svelte';
  import { BackupSettings } from '../../shared/settings/backupSettings.svelte';
  import { MaintenanceRun } from '../../shared/settings/maintenanceRun.svelte';
  import { trapFocus } from '../../focusTrap';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut } from '../../motion';
  import { I } from '../icons';
  import TopBar from '../TopBar.svelte';
  import { importSummary } from '../../shared/importSummary';
  import Sheet from '../Sheet.svelte';
  import Pick from '../task/Pick.svelte';
  import LockPage from './LockPage.svelte';
  import RemindersPage from './RemindersPage.svelte';
  import { push, stack, showToast } from '../nav';
  import { openLink, REPO_URL, FEEDBACK_URL, FEEDBACK_EMAIL, GUIDE_URL } from '../openLink';
  import { collectDiagnostics } from '../../diagnostics';
  import { get } from 'svelte/store';
  import { closeOnBack } from '../../modalStack';
  import { rowTaps } from './rowTaps';

  interface Props {
    page: string;
  }

  let { page }: Props = $props();

  const TITLE: Record<string, string> = {
    appearance: 'Appearance', notifications: 'Notifications',
    data: 'Backup & restore', security: 'App lock', advanced: 'Advanced',
  };

  // ── Appearance and Notifications ──
  const prefs = new DisplayPrefs();
  async function copyDiagnostics() {
    if (await copyText(await collectDiagnostics())) showToast('Diagnostics copied. Paste them into your report.');
    else showError('Could not copy the diagnostics. Please try again.');
  }
  async function copyFeedbackEmail() {
    if (await copyText(FEEDBACK_EMAIL)) showToast('Email address copied');
    else showError('Could not copy the address. Please try again.');
  }

  const isAndroid = window.Capacitor?.getPlatform?.() === 'android';
  // Re-checked on every open: the user may have just come back from the OS
  // "Alarms & reminders" screen.
  onMount(() => { if (isAndroid && page === 'notifications') checkExactAlarmPermission(); });

  // ── App lock ──
  // The PIN sheet is closing through Back as a new code arrives; the code's
  // own Back guard is armed once that has landed (onPinFormClosed), or the
  // two history steps cross.
  const lock = new AppLockSettings({ onRecoveryCode: () => { recoveryCopied = false; armRecovery = true; } });
  onMount(lock.listen);
  let recoveryCopied = $state(false);

  async function copyRecoveryCode() {
    if (!lock.recoveryCode || !(await copyText(lock.recoveryCode))) return;
    recoveryCopied = true;
    setTimeout(() => { recoveryCopied = false; }, 2000);
  }

  // Sharing hands the code to an app the person picks (a password manager,
  // notes); it never leaves the phone any other way.
  const canShare = isNativePlatform();
  async function shareRecoveryCode() {
    if (!lock.recoveryCode) return;
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: 'Offlog recovery code', text: lock.recoveryCode });
    } catch { /* dismissed, or nothing to share to: the code is still on screen */ }
  }

  // Back must not take the page (and the one-time code) away: while the code
  // is up, a back press only re-arms this entry. Continue is the one way out.
  let recoveryClose: (() => void) | null = null;
  let recoveryDone = false, destroyed = false;
  // This page's own screen entry. closeAll() (a widget jump, a tab switch)
  // removes it from the stack while the page is still animating out; re-arming
  // then would leave a history layer nothing owns.
  const ownScreen = get(stack).at(-1);
  function guardRecovery() {
    recoveryDone = false;
    recoveryClose = closeOnBack(() => {
      recoveryClose = null;
      if (recoveryDone) { lock.recoveryCode = null; return; }
      // Deferred: closeAll() also lands here, and pushing before its
      // history.go() resolves would desync history.
      setTimeout(() => { if (!destroyed && lock.recoveryCode && get(stack).at(-1) === ownScreen) guardRecovery(); }, 0);
    });
  }
  let armRecovery = false;
  function onPinFormClosed() {
    if (!armRecovery) return;
    armRecovery = false;
    if (!destroyed && get(stack).at(-1) === ownScreen) guardRecovery();
  }
  function finishRecovery() {
    recoveryDone = true;
    if (recoveryClose) recoveryClose(); else lock.recoveryCode = null;
  }
  onDestroy(() => { destroyed = true; });

  // Set by the Check and repair row; the sheet clears it once its outro has
  // played.
  let showMaintenanceModal = $state(false);
  // Sheet calls closeOnBack() at setup, so each real open needs a fresh {#key}.
  let maintSession = $state(0), importSession = $state(0);
  let scopeOpen = $state(false), scopeSession = $state(0);
  function openScope() { scopeSession++; scopeOpen = true; }
  let wasMaint = $state(false), wasImport = $state(false);

  // ── Backup & storage ──
  const backup = new BackupSettings({ onRestored: (summary) => showToast(summary) });
  onMount(() => {
    if (page !== 'data' && page !== 'advanced') return;
    backup.loadBreakdown();
    backup.loadStorage();
    return subscribeDb(() => backup.loadBreakdown());
  });

  // ── Advanced ──
  let appVersion = $state('');
  if (isNativePlatform()) {
    import('@capacitor/app').then(({ App }) => App.getInfo()).then(info => { appVersion = info.version; }).catch(() => {});
  }
  // The sheet asks Repair or Skip itself, naming what was found.
  const maint = new MaintenanceRun({
    confirmRepair: () => new Promise<boolean>(res => { maintDecide = res; }),
    onfinished: backup.loadBreakdown,
  });
  // Set while the run waits on Repair / Skip in the sheet.
  let maintDecide = $state<((repair: boolean) => void) | null>(null);
  function decideRepair(repair: boolean) {
    const fn = maintDecide;
    maintDecide = null;
    fn?.(repair);
  }
  // Closing the sheet mid-question skips the repair (it cannot be undone).
  function onMaintClosed() { showMaintenanceModal = false; decideRepair(false); }
  onDestroy(() => decideRepair(false));
  // A paired computer's address is kept in the same place; only a typed-in
  // one counts as the phone's own server.
  const ownServer = !!getSyncUrl() && !getPairedHostUuid();
  const pairedName = getPairedHostName();

  const MAINT_LABEL: Record<string, string> = {
    check: 'Check data', repair: 'Repair', history: 'Clear old history',
    trash: 'Clear old Recycle bin items', compact: 'Free up space',
  };

  watch(() => showMaintenanceModal, () => { if (showMaintenanceModal && !wasMaint) maintSession++; wasMaint = showMaintenanceModal; });
  watch(() => backup.importPreview, () => { if (backup.importPreview && !wasImport) importSession++; wasImport = !!backup.importPreview; });
  let backupScopeOptions = $derived([{ value: '', label: 'Everything' }, ...$projectsStore.map(p => ({ value: p._id!, label: p.name }))]);
  // The PC's words and sum: every task, the Recycle bin's too, then files and backups when there are any.
  const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  let holds = $derived(backup.breakdown ? [
    count(backup.breakdown.activeTasks + backup.breakdown.archivedTasks + backup.breakdown.deletedTasks, 'task'),
    backup.breakdown.attachmentCount && count(backup.breakdown.attachmentCount, 'file'),
    backup.backupUsage?.count && `${count(backup.backupUsage.count, 'backup')} (${formatAttachmentSize(backup.backupUsage.bytes)})`,
  ].filter(Boolean).join(' · ') : '');
</script>

<TopBar title={TITLE[page] ?? 'Settings'} />

<div class="pset" use:rowTaps>
  {#if page === 'appearance'}
    <AppearanceSettings phone
      themeMode={prefs.themeMode} selectThemeMode={prefs.selectThemeMode} weekStartsMonday={prefs.weekStartsMonday} setWeekStart={prefs.setWeekStart}
      timeFormat24h={prefs.timeFormat24h} setTimeFormat={prefs.setTimeFormat} highContrast={prefs.highContrast} toggleHighContrast={prefs.toggleHighContrast}
      reduceMotion={prefs.reduceMotion} toggleReduceMotion={prefs.toggleReduceMotion} reduceTransparency={prefs.reduceTransparency} toggleReduceTransparency={prefs.toggleReduceTransparency}
      hapticsEnabled={prefs.hapticsEnabled} toggleHaptics={prefs.toggleHaptics}
    />
  {:else if page === 'notifications'}
    <RemindersPage
      {isAndroid} notificationsEnabled={prefs.notificationsEnabled} toggleNotificationsEnabled={prefs.toggleNotificationsEnabled}
      defaultReminderTime={prefs.defaultReminderTime} saveDefaultReminderTime={prefs.saveDefaultReminderTime} quietHours={prefs.quietHours} saveQuietHours={prefs.saveQuietHours}
    />
  {:else if page === 'data'}
    <BackupPage scopeLabel={backupScopeOptions.find(o => o.value === backup.backupScope)?.label ?? 'Everything'} pickScope={openScope}
      doBackup={backup.doBackup} autoBackupEnabled={backup.autoBackupEnabled} toggleAutoBackup={backup.toggleAutoBackup} lastAutoBackupAt={backup.lastAutoBackupAt}
      importStatus={backup.importStatus} handleImport={backup.handleImport} importBusy={backup.importBusy} autoBackups={backup.autoBackups} openAutoBackup={backup.openAutoBackup} doExportCSV={backup.doExportCSV} storageAvailable={backup.storageAvailable} storagePercent={backup.storagePercent}
    />
  {:else if page === 'security'}
    <LockPage
      appLockEnabled={lock.enabled} bind:showPinForm={lock.showPinForm} openPinForm={lock.openPinForm} {onPinFormClosed}
      bind:newPin={lock.newPin} bind:confirmPin={lock.confirmPin} bind:pinHint={lock.pinHint} pinError={lock.pinError} pinSaving={lock.pinSaving} savePin={lock.savePin}
      bind:pinGateMode={lock.pinGateMode} onPinGateVerified={lock.onPinGateVerified}
      bind:lockTimeoutStr={lock.lockTimeoutStr} onLockTimeoutChange={lock.onLockTimeoutChange}
      biometricEnabled={lock.biometricEnabled} biometricBusy={lock.biometricBusy} biometricError={lock.biometricError} biometricNoneEnrolled={lock.biometricNoneEnrolled}
      toggleBiometric={lock.toggleBiometric} openBiometricEnrollment={lock.openBiometricEnrollment}
      privacyScreenEnabled={lock.privacyScreenEnabled} togglePrivacyScreen={lock.togglePrivacyScreen}
    />
  {:else if page === 'advanced'}
    <div class="adv">
      <div class="p-sec" role="heading" aria-level="2">Your data</div>
      <div class="p-group">
        <button class="p-row" onclick={() => (showMaintenanceModal = true)}>
          <span class="ri">{@html I.wrench}</span>
          <span class="p-k"><span>Check and repair</span><span class="p-sub">Finds problems and clears old history</span></span>
          <span class="chev">{@html I.chev}</span>
        </button>
        <div class="p-row still">
          <span class="ri">{@html I.disk}</span>
          <span class="p-k"><span>Storage used</span>{#if holds}<span class="p-sub">{holds}</span>{/if}</span>
          <span class="p-v">{backup.storageAvailable ? backup.storageUsed || '…' : '—'}</span>
        </div>
      </div>
      <div class="p-sec" role="heading" aria-level="2">Sync</div>
      <div class="p-group">
        <button class="p-row" onclick={() => push({ k: 'set', page: 'server' })}>
          <span class="ri">{@html I.server}</span>
          <span class="p-k"><span>Own server</span><span class="p-sub">{ownServer ? 'In use' : pairedName ? `Not used · syncing with ${pairedName}` : 'Not used'}</span></span>
          <span class="chev">{@html I.chev}</span>
        </button>
      </div>
      <div class="p-sec" role="heading" aria-level="2">About</div>
      <div class="p-group">
        <div class="p-row still">
          <span class="ri">{@html I.info}</span>
          <span class="p-k"><span>Version</span>{#if isNativePlatform()}<span class="p-sub">Updates through Google Play: coming soon</span>{/if}</span>
          <span class="p-v">{appVersion || '—'}</span>
        </div>
        <button class="p-row" onclick={() => push({ k: 'set', page: 'privacy' })}>
          <span class="ri">{@html I.shield}</span>
          <span class="p-k"><span>Privacy</span><span class="p-sub">No accounts, no tracking, no cloud</span></span>
          <span class="chev">{@html I.chev}</span>
        </button>
        <button class="p-row" onclick={() => openLink(REPO_URL)}>
          <span class="ri">{@html I.code}</span>
          <span class="p-k"><span>Source code</span><span class="p-sub">Open source on GitHub</span></span>
          <span class="chev">{@html I.ext}</span>
        </button>
      </div>
      <div class="p-sec" role="heading" aria-level="2">Feedback</div>
      <div class="p-group">
        <button class="p-row" onclick={() => openLink(GUIDE_URL)}>
          <span class="ri">{@html I.info}</span>
          <span class="p-k"><span>How-to guide</span><span class="p-sub">Opens offlog.io</span></span>
          <span class="chev">{@html I.ext}</span>
        </button>
        <button class="p-row" onclick={() => openLink(FEEDBACK_URL)}>
          <span class="ri">{@html I.pen}</span>
          <span class="p-k"><span>Report a bug or idea</span><span class="p-sub">Opens GitHub</span></span>
          <span class="chev">{@html I.ext}</span>
        </button>
        <button class="p-row" onclick={copyFeedbackEmail}>
          <span class="ri">{@html I.copy}</span>
          <span class="p-k"><span>Email</span><span class="p-sub">{FEEDBACK_EMAIL}</span></span>
          <span class="p-v">Copy</span>
        </button>
        <button class="p-row" onclick={copyDiagnostics}>
          <span class="ri">{@html I.copy}</span>
          <span class="p-k"><span>Diagnostics</span><span class="p-sub">Versions, counts and recent errors, never your tasks</span></span>
          <span class="p-v">Copy</span>
        </button>
      </div>
    </div>
  {:else}
    <p class="p-empty">This page doesn't exist.</p>
  {/if}
</div>

  {#if scopeOpen}
    {#key scopeSession}
      <Sheet title="What to back up" onclose={() => (scopeOpen = false)}>
        {#snippet children({ close })}
            <Pick options={backupScopeOptions} current={backup.backupScope} onpick={(v) => { backup.backupScope = v; close(); }} />
                  {/snippet}
        </Sheet>
    {/key}
  {/if}

  {#if showMaintenanceModal}
    {#key maintSession}
      <Sheet title="Check and repair" onclose={onMaintClosed}>
        <div class="sh">
          <p class="p-say">Checks for problems and clears old history.</p>
          <div class="p-group">
            {#each maint.steps as step (step.key)}
              <div class="p-row step" class:running={step.status === 'running'}>
                <span class="sicon {step.status}">
                  {#if step.status === 'done'}✓{:else if step.status === 'skipped'}–{:else if step.status === 'error'}✕{:else if step.status === 'running'}•{/if}
                </span>
                <span class="p-k"><span>{MAINT_LABEL[step.key] ?? step.label}</span>{#if step.note}<span class="p-sub">{step.note}</span>{/if}</span>
              </div>
            {/each}
          </div>
          {#if maintDecide}
            <div class="decide" role="group" aria-label="Repair">
              <b>Found {maint.foundIssues.length} problem{maint.foundIssues.length === 1 ? '' : 's'}</b>
              {#each summarizeIssues(maint.foundIssues) as group}
                <span>{group.text}{group.manual ? ' · needs your review' : ''}</span>
              {/each}
              <span class="p-sub">Repair can't be undone.</span>
            </div>
            <button class="p-go" onclick={() => decideRepair(true)}>Repair</button>
            <button class="p-tbtn wide" onclick={() => decideRepair(false)}>Skip</button>
          {:else}
            {#if maint.foundIssues.length > 0}
              <p class="p-lab">Found</p>
              <div class="issues">
                {#each summarizeIssues(maint.foundIssues) as group}
                  <div>{group.text}{group.manual ? ' · needs your review' : ''}</div>
                {/each}
              </div>
            {/if}
            {#if maint.remainingIssues.length > 0}
              <p class="p-lab">Needs your review</p>
              <div class="issues">
                {#each maint.remainingIssues.slice(0, 8) as issue}<div>{issue.description}</div>{/each}
              </div>
            {/if}
            <button class="p-go" onclick={maint.run} disabled={maint.running}>
              {maint.running ? 'Running…' : maint.steps.some(s => s.status === 'done') ? 'Run again' : 'Run'}
            </button>
            {#if maint.running}
              <button class="p-tbtn wide" onclick={maint.cancel} disabled={maint.cancelled}>
                {maint.cancelled ? 'Stopping after this step…' : 'Cancel'}
              </button>
            {/if}
          {/if}
        </div>
      </Sheet>
    {/key}
  {/if}

  {#if backup.importPreview}
    {@const preview = backup.importPreview}
    {#key importSession}
      <Sheet title="Restore from backup" onclose={backup.cancelImport}>
        {#snippet children({ close })}
            <div class="sh">
            {#if backup.importFileName}
              <p class="fname"><strong>{backup.importFileName}</strong>{#if backup.importFileModified}&nbsp;— modified {backup.importFileModified}{/if}</p>
            {/if}
            <p class="p-say">
              {#if preview.toCreate}
          Will restore {importSummary(preview)}
          Anything you already have that is also in this backup goes back to the backup's version, not a copy, so changes made to it since are replaced.
              Anything created after the backup stays as it is.
          {:else}
          Nothing in this file can be restored. Please pick a backup made by Offlog.
          {/if}
            </p>
            {#if preview.toCreate}<button class="p-go" onclick={() => backup.confirmImport(close)}>Restore {preview.toCreate} item{preview.toCreate === 1 ? '' : 's'}</button>{/if}
            <button class="p-tbtn wide" onclick={close}>Cancel</button>
          </div>
                  {/snippet}
        </Sheet>
    {/key}
  {/if}

{#if lock.recoveryCode}
  <!-- Leaves only through "I've saved it": no Escape, and Back is held by
       guardRecovery(). The code is shown exactly once. -->
  <div class="rpage" use:trapFocus role="dialog" aria-modal="true" aria-labelledby="rtitle" in:fade={scrimIn} out:fade={scrimOut}>
    <span class="rkey" aria-hidden="true">{@html I.key}</span>
    <h1 id="rtitle">Save your recovery code</h1>
    <p class="p-say">If you forget your PIN, this code is the only way back in. There's no account to reset it.</p>
    <div class="rcode">{lock.recoveryCode}</div>
    <div class="racts" class:one={!canShare}>
      <button class="rbtn" onclick={copyRecoveryCode}>{@html I.copy}{recoveryCopied ? 'Copied' : 'Copy'}</button>
      {#if canShare}<button class="rbtn" onclick={shareRecoveryCode}>{@html I.share}Share</button>{/if}
    </div>
    <div class="rfill"></div>
    <p class="rfine">It won't be shown again. Copied text can show in Android's clipboard preview and be read by other apps, so paste it where it belongs straight away.</p>
    <button class="p-go" onclick={finishRecovery}>I've saved it</button>
  </div>
{/if}

<style>
  /* The settings children are styled from here (they carry no styles of
     their own). Class rules only: a bare element rule under :global() would
     also restyle CustomSelect's and TimePicker's internals. */
  .pset { display: flex; flex-direction: column; gap: 14px; padding-top: 4px; }
  .pset :global(.setting-group) {
    display: flex; flex-direction: column; gap: 10px;
    background: var(--glass-solid); border: 1px solid var(--glass-edge); border-radius: var(--r-l); padding: 14px 16px;
    box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow);
  }
  .pset :global(.reveal-wrap) { display: flex; flex-direction: column; gap: 14px; }
  .pset :global(.setting-section-title) { font-size: 13px; font-weight: 600; color: var(--faint); }
  .pset :global(.setting-row) { display: flex; align-items: center; gap: 12px; min-height: var(--p-row); flex-wrap: wrap; }
  .pset :global(.setting-row:has(> .toggle-btn)) { cursor: pointer; margin: 0 -16px; padding: 0 16px; min-height: var(--p-row); transition: background var(--dur-hover) var(--ease-hover); }
  .pset :global(.setting-row:has(> .toggle-btn):active) { background: var(--col-bg); }
  /* A switch row already has 52px of its own; at a card's edge it needs no
     extra padding, or a one-switch card reads as half empty. */
  .pset :global(.setting-group:has(> .setting-row:first-child > .toggle-btn)) { padding-top: 4px; }
  .pset :global(.setting-group:has(> .setting-row:last-child > .toggle-btn)) { padding-bottom: 4px; }
  .pset :global(.setting-group:has(> .time-row:first-child)) { padding-top: 4px; }
  .pset :global(.setting-group:has(> .setting-row:last-child > .theme-segment)) { padding-bottom: 9px; }
  .pset :global(.setting-section-title + .setting-row) { margin-top: -8px; }
  .pset :global(.setup > .setting-label) { font-weight: 600; }
  .pset :global(.setting-row.step) { flex-wrap: nowrap; padding-top: 4px; }
  .pset :global(.setting-row.step + .setting-row.step) { padding-top: 10px; }
  .pset :global(.step .tick) { width: 26px; height: 26px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 700; color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .pset :global(.step.done .tick) { color: var(--on-accent); background: var(--success-mark); }
  .pset :global(.step.done .setting-label) { color: var(--muted); }
  .pset :global(.time-row) { position: relative; cursor: pointer; }
  .pset :global(button.time-row) { width: 100%; border: 0; background: none; padding: 0; margin: 0; font: inherit; color: inherit; text-align: left; }
  .pset :global(.time-row .setting-value) { color: var(--accent); font-weight: 600; }
  .pset :global(.perm-state) { display: block; margin-top: 2px; font-size: 13.5px; color: var(--faint); }
  .pset :global(.perm-state.warn) { color: var(--due-soon-ink); font-weight: 500; }
  .pset :global(.setting-label) { flex: 1; min-width: 0; font-size: 16px; color: var(--text); }
  .pset :global(.setting-value) { font-size: 15px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .pset :global(.setting-hint) { margin: 0; font-size: 13.5px; color: var(--faint); line-height: 1.5; }
  /* The label opening a page follows the header; no section gap above it. */
  .pset :global(.p-sec:first-child) { margin-top: 0; }
  /* A switch row's own height already spaces it: the next row follows at
     once, and its explanation moves up to its label. */
  .pset :global(.setting-row:has(> .toggle-btn) + .setting-row:has(> .toggle-btn)) { margin-top: -10px; }
  .pset :global(.setting-row:has(> .toggle-btn) + .setting-hint) { margin-top: -18px; }
  /* A switch's explanation is part of its row: a tap there flips it (rowTaps.ts)
     and the press shade covers both lines. */
  .pset :global(.setting-row:has(> .toggle-btn) + .setting-hint) { margin-inline: -16px; margin-bottom: -8px; padding: 0 16px 8px; cursor: pointer; -webkit-user-select: none; user-select: none; transition: background var(--dur-hover) var(--ease-hover); }
  .pset :global(.setting-row:has(> .toggle-btn):active + .setting-hint),
  .pset :global(.setting-row:has(> .toggle-btn) + .setting-hint:active),
  .pset :global(.setting-row:has(> .toggle-btn):has(+ .setting-hint:active)) { background: var(--col-bg); }
  .pset :global(.setting-row:has(> .toggle-btn)) { -webkit-user-select: none; user-select: none; }
  .pset :global(.reveal-wrap > .time-row:first-child) { margin-top: -10px; }
  .pset :global(.reveal-wrap > .time-row + .time-row) { margin-top: -14px; }
  .pset :global(.p-group:has(+ .setting-group)) { margin-bottom: 0; }
  .pset :global(.time-row + .setting-hint.setting-hint) { margin-top: -14px; }
  .pset :global(.setting-hint.compact-hint) { margin-top: -6px; }
  .pset :global(.setting-hint-error) { color: var(--danger); }
  .pset :global(.setting-hint-warn) { color: var(--due-soon-ink); background: var(--due-soon-bg); padding: 10px 12px; border-radius: 10px; font-weight: 500; }
  .pset :global(.field-label) { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 600; color: var(--faint); }
  .pset :global(.field-label input) {
    font: inherit; font-size: 16px; text-transform: none; letter-spacing: 0; font-weight: 400;
    padding: 12px 14px; border: 0; border-radius: 12px; background: var(--bg); color: var(--text);
    box-shadow: 0 0 0 1px var(--border);
  }
  .pset :global(.field-label input:focus) { outline: none; box-shadow: 0 0 0 2px var(--accent); }
  .pset :global(.field-label input:disabled) { opacity: .5; }

  /* A slim control: each button's tap area reaches past it to 44px, the
     row's height, so rows stack with no gap between them. */
  .pset :global(.theme-segment) { display: flex; background: var(--col-bg); border-radius: 10px; padding: 2px; gap: 2px; flex-shrink: 0; }
  .pset :global(.theme-seg-btn) { position: relative; height: 30px; padding: 0 12px; border-radius: 8px; border: 0; background: none; color: var(--muted); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  .pset :global(.theme-seg-btn::before) { content: ''; position: absolute; inset: -7px -1px; }
  .pset :global(.setting-row:has(> .theme-segment) + .setting-row:has(> .theme-segment)) { margin-top: -10px; }
  /* Same selected look as the shell's .p-seg (Board | List, Organize tabs). */
  .pset :global(.theme-seg-btn.active) { background: var(--pick-fill); color: var(--pick-ink); box-shadow: none; }

  .pset :global(.toggle-btn) {
    width: 42px; height: 26px; border-radius: 13px; border: 0; padding: 0; cursor: pointer; flex-shrink: 0;
    background: var(--switch-off); position: relative; transition: background var(--dur-small) var(--ease-standard);
  }
  .pset :global(.toggle-btn.on) { background: var(--accent); }
  .pset :global(.toggle-btn:disabled) { opacity: .5; }
  .pset :global(.toggle-knob) {
    position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%;
    background: var(--toggle-knob); box-shadow: 0 1px 2px rgba(0,0,0,.25);
    transition: transform var(--dur-small) var(--ease-standard);
  }
  .pset :global(.toggle-btn.on .toggle-knob) { transform: translateX(16px); }

  /* Buttons inside a card are a tint of the card, so they sit above it in
     both themes; the page colour would sink them into a black slab in dark. */
  .pset :global(.export-btn) {
    min-height: 44px; padding: 0 16px; border-radius: 12px; border: 0; cursor: pointer;
    background: color-mix(in srgb, var(--text) 8%, var(--surface)); color: var(--text); font: inherit; font-size: 15px; font-weight: 600; white-space: nowrap;
  }
  .pset :global(.export-btn:active) { background: color-mix(in srgb, var(--text) 14%, var(--surface)); }
  .pset :global(.export-btn:disabled) { opacity: .5; cursor: default; }
  .pset :global(.export-btn-danger) { color: color-mix(in srgb, var(--danger) 82%, var(--text)); background: color-mix(in srgb, var(--danger) 10%, transparent); }

  .pset :global(.link-row) {
    display: flex; align-items: center; gap: 12px; width: 100%; min-height: 52px; padding: 0 14px;
    background: color-mix(in srgb, var(--text) 8%, var(--surface)); border: 0; border-radius: 12px; cursor: pointer; text-align: left; font: inherit; color: var(--text);
  }
  .pset :global(.link-row:active) { background: color-mix(in srgb, var(--text) 14%, var(--surface)); }
  .pset :global(.link-row-title) { flex: 1; font-size: 16px; font-weight: 600; }
  .pset :global(.link-row svg) { flex-shrink: 0; opacity: .5; }
  .save { margin-top: 4px; }

  .sh { display: flex; flex-direction: column; gap: 10px; padding-bottom: 4px; }
  .sh .p-say, .sh .p-fld, .sh .p-group { margin-bottom: 0; }
  .wide { width: 100%; min-height: 44px; }
  .decide { display: flex; flex-direction: column; gap: 4px; background: var(--surface); border-radius: 12px; padding: 12px 14px; box-shadow: var(--p-shadow); font-size: var(--p-fs-m); color: var(--muted); }
  .decide b { color: var(--text); }
  .step { cursor: default; }
  .step.running { background: color-mix(in srgb, var(--accent) 8%, transparent); }
  .sicon {
    width: 22px; height: 22px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    font-size: 12px; font-weight: 700; color: var(--faint); border: 1.5px solid var(--border-strong);
  }
  .sicon.done { color: var(--success-ink); border-color: var(--success); background: color-mix(in srgb, var(--success) 14%, transparent); }
  .sicon.error { color: color-mix(in srgb, var(--danger) 82%, var(--text)); border-color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); }
  .sicon.running { color: var(--accent); border-color: var(--accent); }
  .issues { display: flex; flex-direction: column; gap: 4px; background: var(--surface); border-radius: 12px; padding: 10px 12px; max-height: 160px; overflow-y: auto; font-size: 13px; color: var(--muted); }
  .fname { margin: 0; background: var(--col-bg); padding: 10px 12px; border-radius: 10px; font-size: 13.5px; overflow-wrap: anywhere; }

  .adv .ri { width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); background: var(--col-bg); }
  .adv .chev { display: flex; margin-left: auto; color: var(--faint); }
  .adv .p-k + .p-v { margin-left: auto; }
  .adv .still { cursor: default; }
  .adv .p-row.still:active { background: none; }
  .rpage {
    position: fixed; inset: 0; z-index: 661; overflow-y: auto; outline: none;
    display: flex; flex-direction: column; background: var(--bg); color: var(--text);
    padding: calc(56px + env(safe-area-inset-top, 0px)) 24px calc(24px + env(safe-area-inset-bottom, 0px));
  }
  .rkey { width: 56px; height: 56px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin-bottom: 22px;
    color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .rpage .rkey :global(svg.i) { width: 26px; height: 26px; }
  .rpage h1 { margin: 0 0 10px; font-size: 26px; font-weight: 700; line-height: 1.2; }
  .rpage .p-say { margin: 0; }
  .rcode { margin: 28px 0 14px; padding: 26px 10px; border: 2px solid var(--border-strong); border-radius: 16px; background: var(--surface);
    text-align: center; font-size: 30px; font-weight: 700; letter-spacing: .12em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; user-select: all; }
  .racts { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .racts.one { grid-template-columns: 1fr; }
  .rbtn { display: flex; align-items: center; justify-content: center; gap: 8px; height: 48px; border: 0; border-radius: 12px; cursor: pointer;
    font: inherit; font-size: 16px; font-weight: 600; color: var(--accent); background: var(--surface); box-shadow: var(--p-shadow); }
  .rfill { flex: 1; min-height: 24px; }
  .rfine { margin: 0 0 12px; text-align: center; font-size: 14px; color: var(--faint); }
</style>
