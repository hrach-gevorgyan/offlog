<script lang="ts">
  import { watch } from '../watch.svelte';
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import AppearanceSettings from '../shared/AppearanceSettings.svelte';
  import NotificationSettings from './settings/NotificationSettings.svelte';
  import SyncSettings from './settings/SyncSettings.svelte';
  import OrganizeSettings from './settings/OrganizeSettings.svelte';
  import DataSettings from './settings/DataSettings.svelte';
  import SecuritySettings from './settings/SecuritySettings.svelte';
  import AdvancedSettings from './settings/AdvancedSettings.svelte';
  import PrivacySettings from './settings/PrivacySettings.svelte';
  import SettingsHome from './settings/SettingsHome.svelte';
  import ConnectDeviceModal from './settings/ConnectDeviceModal.svelte';
  import ConflictsModal from './settings/ConflictsModal.svelte';
  import MaintenanceModal from './settings/MaintenanceModal.svelte';
  import ImportPreviewModal from './settings/ImportPreviewModal.svelte';
  import RecoveryCodeModal from './settings/RecoveryCodeModal.svelte';
  import { CATEGORIES, CATEGORY_SUB, type Category } from './settings/categories';
  import { DisplayPrefs } from './settings/displayPrefs.svelte';
  import { AppLockSettings } from './settings/appLockSettings.svelte';
  import { SyncStatus } from './settings/syncStatus.svelte';
  import { BackupSettings } from './settings/backupSettings.svelte';
  import { AdvancedTools } from './settings/advancedTools.svelte';
  import { LazyModal } from './settings/lazyModal.svelte';
  import { subscribe as subscribeDb, startSync, cancelSync } from '../db';
  import { projects as projectsStore, spaces as spacesStore } from '../store';
  import { getSyncUrl, setSyncUrl, clearPairedHost, getSyncCredentials, setSyncCredentials, getDeviceName, setDeviceName, isSyncEnabled, setSyncEnabled, getPairedHostUuid, syncsWithOwnSidecar, isTauri as isTauriCheck, APP_LOCK_CHANGED } from '../../config';
  import { fmtLastSynced, fmtTime } from '../utils';
  import { today } from '../today';
  import { confirmAction } from '../confirm';
  import { plainOverInternet, PLAIN_INTERNET_WARNING } from '../pairingQr';
  import { prefersReducedMotion } from '../theme';
  import { checkExactAlarmPermission, requestPermission, permissionState } from '../notifications';
  import { showError, modalOpen, announceSyncHost } from '../store';
  import { closeOnBack, isTopLayer } from '../modalStack';
  import { trapFocus } from '../focusTrap';
  import { fade, scale } from 'svelte/transition';
  import { scrimIn, scrimOut, centredIn, centredOut, viewIn, exitMs } from '../motion';
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = $state(false);
  onMount(() => { __introReady = true; });

    // Closing hides the markup first and only tells the parent once the outro
  // has played -- the parent's {#if} destroys this component the instant it
  // hears, which would cut the exit off before its first frame.
  //
  // modalStack is deliberately untouched: closeOnBack() still runs
  // history.back() immediately and unwinds its own entry, so back-button
  // behaviour is identical. Only the parent notification waits.
  //
  // The duration is read HERE, at close time, so Reduce Motion is honoured
  // even if it was switched on after this modal opened.
  const requestClose = closeOnBack(() => {
    __introReady = false;
    setTimeout(() => onclose?.(), exitMs.medium);
  });

  // Every tab follows one visual language: a plain-language intro line
  // (optional), rows of .setting-row (a label + a toggle/value/button),
  // and .link-row for anything that opens a modal. Anything genuinely
  // multi-step (device pairing, conflict resolution, the maintenance
  // run, import preview) opens as a small modal instead of living
  // permanently in the tab — keeps every tab's default view the same
  // shape regardless of how much a feature actually needs underneath.
  // Exactly one tab (Advanced) is allowed to be technical.

  // Multi-step flows open as a modal instead of living inline in a tab.
  let showConnectModal = $state(false);
  let showConflictsModal = $state(false);
  let showMaintenanceModal = $state(false);

  // Mobile (narrow viewport): show the category list first, then a
  // full-width detail view on selection, with an on-screen Back button —
  // there's no room for a real two-column layout on a ~360-400px phone
  // screen. Desktop: both panes visible at once, category just changes
  // which content shows.
  //
  // Entering a topic from the tiles pushes a *second* history layer via
  // closeOnBack (on top of the one this component's own requestClose
  // already pushed for the whole panel) — so hardware/gesture back and
  // Escape both step from the topic back to the tiles first, and
  // only close Settings entirely on a second press. See modalStack.ts.

  interface Props {
    // Lets a caller (e.g. the post-first-run sync invite) open Settings
    // straight into a specific tab instead of on the tiles.
    initialCategory?: Category | null;
    onclose?: () => void;
  }

  let { initialCategory = null, onclose }: Props = $props();

  let activeCategory = $state.raw<Category | null>(null);
  let popDetailLayer: (() => void) | null = null;
  let panelEl = $state<HTMLDivElement>()!;

  onMount(() => { activeCategory = initialCategory; });

  function selectCategory(key: Category) {
    if (key === activeCategory) return;
    resize(() => {
      activeCategory = key;
      if (!popDetailLayer) {
        popDetailLayer = closeOnBack(() => { popDetailLayer = null; resize(() => { activeCategory = null; }); });
      }
    });
  }
  // Into a topic and back out alike, the panel's height glides to the new
  // content. Measured FLIP, not a CSS `transition: height` — the panel's
  // height is otherwise auto (content-fit, capped by max-height), and auto
  // can't be transitioned directly. See the .settings-panel CSS comment.
  async function resize(change: () => void) {
    const fromHeight = panelEl?.getBoundingClientRect().height;
    change();
    if (!panelEl || !fromHeight || prefersReducedMotion()) return;
    await tick();
    const toHeight = panelEl.getBoundingClientRect().height;
    if (Math.abs(toHeight - fromHeight) < 1) return;
    panelEl.style.transition = 'none';
    panelEl.style.height = fromHeight + 'px';
    panelEl.getBoundingClientRect(); // force reflow before re-enabling the transition
    panelEl.style.transition = 'height .28s var(--ease)';
    requestAnimationFrame(() => { panelEl.style.height = toHeight + 'px'; });
    const onEnd = (e: TransitionEvent) => {
      if (e.propertyName !== 'height') return;
      panelEl.style.height = '';
      panelEl.style.transition = '';
      panelEl.removeEventListener('transitionend', onEnd);
    };
    panelEl.addEventListener('transitionend', onEnd);
  }
  // A tile glows only when that topic needs the user; everything else stays plain.
  const BACKUP_STALE_MS = 7 * 24 * 60 * 60 * 1000;

  function backToList() {
    if (popDetailLayer) popDetailLayer();
    else activeCategory = null;
  }

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // A manager opened from here is a layer of its own and takes this Escape.
    if (spaceManager.active || tagManager.active || customFieldManager.active || archivedProjectsManager.active) return;
    if (!isTopLayer(requestClose) && !isTopLayer(popDetailLayer) && !miniOnTop.some(onTop => onTop())) return;
    // No Escape-to-dismiss while the one-time recovery code is showing —
    // it must be acknowledged via the explicit button below, or someone
    // reflexively hitting Escape loses their only chance to see it.
    if (lock.recoveryCode) return;
    if (showConnectModal) { showConnectModal = false; return; }
    if (showConflictsModal) { showConflictsModal = false; return; }
    if (showMaintenanceModal) { showMaintenanceModal = false; return; }
    if (backup.pendingImportDocs) { backup.cancelImport(); return; }
    // PIN sub-flows: back out of just this step, the same as every other
    // modal-within-Settings above. Without these, Escape falls through to
    // the final else and closes the whole panel mid-PIN-entry, or while
    // ConfirmPinGate is asking for the current PIN to change/remove it.
    if (lock.pinGateMode) { lock.pinGateMode = null; return; }
    if (lock.showPinForm) { lock.showPinForm = false; return; }
    if (activeCategory) backToList();
    else requestClose();
  }

  // Each tab's own settings, in plain modules beside this file.
  const prefs = new DisplayPrefs();
  const isAndroid = window.Capacitor?.getPlatform?.() === 'android';
  const lock = new AppLockSettings();
  onMount(() => {
    window.addEventListener(APP_LOCK_CHANGED, lock.refresh);
    return () => window.removeEventListener(APP_LOCK_CHANGED, lock.refresh);
  });

  // ── Sync ────────────────────────────────────────────────────────────────
  let syncUrl = $state.raw(getSyncUrl());
  // "Your own server" shows only a server set by hand: never this PC's built-in
  // one or a paired computer, whose details nobody here typed.
  const ownServer = () => !!getSyncUrl() && !syncsWithOwnSidecar() && !getPairedHostUuid();
  let serverUrl = $state(ownServer() ? getSyncUrl() : '');
  // getSyncCredentials() is async (platform-appropriate secure storage,
  // not a synchronous localStorage read) -- seeded empty here, populated
  // in the onMount below rather than blocking component init.
  let credentialUser = $state('');
  let credentialPass = $state('');
  // As stored, so Save & restart sync shows only once something differs.
  let savedUrl = $state(untrack(() => serverUrl)), savedUser = $state(''), savedPass = $state('');
  let serverEdited = $derived(serverUrl !== savedUrl || credentialUser !== savedUser || credentialPass !== savedPass);
  async function loadServer() {
    savedUrl = serverUrl = ownServer() ? getSyncUrl() : '';
    ({ user: credentialUser, pass: credentialPass } = ownServer() ? await getSyncCredentials() : { user: '', pass: '' });
    [savedUser, savedPass] = [credentialUser, credentialPass];
  }
  // Only Advanced's own button saves these: leaving the page drops them.
  function dropServerEdits() { [serverUrl, credentialUser, credentialPass] = [savedUrl, savedUser, savedPass]; }
  watch(() => activeCategory, () => { if (activeCategory !== 'advanced') dropServerEdits(); });
  onMount(async () => {
    // A secure-storage read can fail on a platform quirk; leave the fields
    // empty rather than letting the rejection escape unhandled.
    try { await loadServer(); } catch { /* seeded empty above */ }
  });
  let deviceName = $state.raw(getDeviceName());
  let syncEnabled = $state.raw(isSyncEnabled());

  function toggleSyncEnabled() {
    syncEnabled = !syncEnabled;
    setSyncEnabled(syncEnabled);
    if (syncEnabled) startSync().catch(() => {}); else cancelSync();
  }

  const isTauri = isTauriCheck();
  const advanced = new AdvancedTools(isTauri);
  // Windows' own switch for Offlog may have changed since the last reminder;
  // on Windows this only reads it, it never asks.
  onMount(() => { if (isTauri) requestPermission().catch(() => {}); });

  // Pairing wrote a new sync URL and credentials. Required: without it the
  // Advanced tab's form keeps whatever username/password it was mounted
  // with — invisible in the masked password field — so a later "Save &
  // restart sync" overwrites the just-paired credentials with the old ones.
  async function onPaired() {
    syncUrl = getSyncUrl();
    await loadServer();
  }

  // Renaming this device only affects new writes' `source` field, from the
  // next write on — no reload needed the way changing the sync URL needs one.
  function saveDeviceName() { setDeviceName(deviceName); deviceName = getDeviceName(); announceSyncHost(); }

  const sync = new SyncStatus();
  onDestroy(sync.stop);

  // ── Organize ────────────────────────────────────────────────────────────
  const spaceManager = new LazyModal(async () => (await import('./SpaceManager.svelte')).default, 'Could not open Spaces. Please try again.');
  const tagManager = new LazyModal(async () => (await import('./TagManager.svelte')).default, 'Could not open Tags. Please try again.');
  const customFieldManager = new LazyModal(async () => (await import('./CustomFieldManager.svelte')).default, 'Could not open Fields. Please try again.');
  const archivedProjectsManager = new LazyModal(async () => (await import('./ArchivedProjectsManager.svelte')).default, 'Could not open Archived projects. Please try again.');

  // ── Data ────────────────────────────────────────────────────────────────
  const backup = new BackupSettings();
  onMount(() => {
    backup.loadBreakdown();
    return subscribeDb(() => backup.loadBreakdown());
  });
  onMount(backup.loadStorage);

  // Each small window over Settings is a Back layer of its own, so Back
  // closes it rather than the page behind it. The recovery code is never
  // closed by Back: it is shown once and goes only when confirmed.
  function backLayer(isOpen: () => boolean, close: () => void, holdOnBack = false) {
    let layer: { request: () => void; ending: boolean } | null = null;
    const push = () => {
      const l = { request: () => {}, ending: false };
      l.request = closeOnBack(() => {
        if (layer === l) layer = null;
        if (l.ending) return;
        if (holdOnBack) push(); else close();
      });
      layer = l;
    };
    watch(() => isOpen(), () => {
      if (isOpen() && !layer) push();
      else if (!isOpen() && layer) { const l = layer; layer = null; l.ending = true; l.request(); }
    });
    return () => !!layer && isTopLayer(layer.request);
  }
  const miniOnTop = [
    backLayer(() => showConnectModal, () => { showConnectModal = false; }),
    backLayer(() => showConflictsModal, () => { showConflictsModal = false; }),
    backLayer(() => showMaintenanceModal, () => { showMaintenanceModal = false; }),
    backLayer(() => !!backup.importPreview, () => backup.cancelImport()),
    backLayer(() => !!lock.recoveryCode, () => {}, true),
  ];
  // Re-check on every open, not just at app-start init — the user may have
  // just come back from the OS "Alarms & reminders" settings screen.
  onMount(() => { if (isAndroid) checkExactAlarmPermission(); });

  // The floating Quick Add button hides on the modalOpen store, so every
  // full-screen overlay must set it or the FAB stays visible and
  // clickable on top. Same on/off pattern as CardDetail.
  onMount(() => modalOpen.set(true));
  onDestroy(() => modalOpen.set(false));

  // Reload only when the sync URL/credentials actually changed. Every
  // tab's settings apply live on interaction (theme, reminders, App Lock
  // all call their setters directly); only syncUrl/credentialUser/
  // credentialPass are buffered, behind Advanced's "Save & restart sync". Reloading unconditionally forces a full
  // page reload for nothing — and with App Lock on it re-triggers the
  // cold-start lock check, which reads as "Save opens the PIN screen".
  async function saveSettings() {
    // A PIN typed on this page but not saved is saved by Done, or its problem
    // shown; a new recovery code must be seen before Settings closes.
    if (activeCategory === 'security' && lock.showPinForm && (lock.newPin || lock.confirmPin)) {
      await lock.savePin();
      if (lock.showPinForm || lock.recoveryCode) return;
    }
    if (serverEdited) {
      const next = serverUrl.trim();
      // Emptied: back to this PC's built-in server, which the reload sets up.
      if (next && !/^https?:\/\/\S+$/i.test(next)) { showError('Enter the full server address, starting with http:// or https://'); return; }
      if (next && plainOverInternet(next) && !(await confirmAction(PLAIN_INTERNET_WARNING, { confirmLabel: 'Use it anyway', danger: true }))) return;
      if (next && !ownServer() && (syncsWithOwnSidecar() || getPairedHostUuid()) && !(await confirmAction(
        'Use this server instead? Your other devices stop syncing with this one until they use it too, and your tasks reach it readable, without end-to-end encryption.',
        { confirmLabel: 'Use this server', danger: true },
      ))) return;
      try {
        await setSyncCredentials(credentialUser, credentialPass);
      } catch {
        showError('Could not save sync credentials securely. Please try again.');
        return;
      }
      // A server typed in by hand syncs readable; initTauriSyncDefaults gives
      // the key back on reload if this is still the built-in one.
      if (next !== getSyncUrl()) clearPairedHost();
      setSyncUrl(next);
      requestClose();
      location.reload();
      return;
    }
    requestClose();
  }
  // The visible way back from a server typed in by hand: the reload sets up
  // this PC's built-in one again, as emptying the address does.
  async function stopOwnServer() {
    if (!(await confirmAction('Stop using this server? This PC goes back to its own built-in sync.', { confirmLabel: 'Stop using it', danger: true }))) return;
    try {
      await setSyncCredentials('', '');
    } catch {
      showError('Could not remove the server. Please try again.');
      return;
    }
    clearPairedHost();
    setSyncUrl('');
    requestClose();
    location.reload();
  }
  const clock = (hm: string) => fmtTime(new Date(`1970-01-01T${hm}`));
  // One line per tile on the Settings home: how that topic stands right now.
  let tileStatus = $derived({
    appearance: `${prefs.themeMode === 'system' ? 'System' : prefs.themeMode === 'dark' ? 'Dark' : 'Light'} · ${prefs.weekStartsMonday ? 'Monday' : 'Sunday'} · ${prefs.timeFormat24h ? '24h' : '12h'}`,
    notifications: !prefs.notificationsEnabled ? 'Off' : $permissionState === 'denied' ? (isTauri ? 'Blocked by Windows' : 'Blocked') : prefs.quietHours.enabled ? `On · quiet ${clock(prefs.quietHours.start)}–${clock(prefs.quietHours.end)}` : 'On',
    sync: !syncUrl ? 'Not set up' : !syncEnabled ? 'Off' : sync.status === 'syncing' ? 'Syncing…' : sync.status === 'offline' ? 'Offline' : sync.status === 'error' ? 'Needs attention' : sync.conflictCount > 0 ? `${sync.conflictCount} conflict${sync.conflictCount === 1 ? '' : 's'} to resolve` : !sync.lastSynced ? 'Not synced yet' : 'Up to date',
    organize: `${$spacesStore.length} space${$spacesStore.length === 1 ? '' : 's'} · ${$projectsStore.length} project${$projectsStore.length === 1 ? '' : 's'}`,
    data: !backup.autoBackupEnabled ? 'Automatic backup off' : backup.lastAutoBackupAt ? `Last backup ${fmtLastSynced(backup.lastAutoBackupAt, $today)}` : 'Automatic backup on',
    security: lock.enabled ? 'On' : 'Off',
    privacy: 'What stays on this device',
    advanced: advanced.appVersion ? `Version ${advanced.appVersion}` : 'Updates and maintenance',
  } as Record<Category, string>);
  let needsAttention = $derived({
    sync: !!syncUrl && ((syncEnabled && sync.status === 'error') || sync.conflictCount > 0),
    notifications: prefs.notificationsEnabled && $permissionState === 'denied',
    data: backup.autoBackupEnabled && !!backup.lastAutoBackupAt && Date.now() - Date.parse(backup.lastAutoBackupAt) > BACKUP_STALE_MS,
  } as Partial<Record<Category, boolean>>);
  // Plain-language connection status for the main pane — everything below
  // already exists as syncState.status/lastSynced/error, just not
  // surfaced as one human sentence before this.
  //
  // Android is pointed at the "Find my computer" pairing section above,
  // not at "Developer options" — a scary label for a first-time
  // non-technical user. Plain desktop web has no pairing flow, so there
  // the Advanced tab genuinely is the only path and is named as such.
  let connectionStatus =
    $derived(!syncEnabled ? { text: 'Sync is off.', tone: 'muted' } :
    !syncUrl ? (isAndroid
      ? { text: 'Not connected to another device yet — tap “Connect to my computer” below.', tone: 'muted' }
      : { text: 'Not connected to another device yet — open the Advanced tab to connect one.', tone: 'muted' }) :
    sync.status === 'syncing' ? { text: 'Syncing…', tone: 'muted' } :
    sync.status === 'offline' ? { text: 'Offline. Your changes are kept here and sync by themselves when your computer is in reach.', tone: 'muted' } :
    sync.status === 'error' ? { text: sync.error || 'Sync error.', tone: 'warn' } :
    sync.lastSynced ? { text: `Connected — last synced ${fmtLastSynced(sync.lastSynced, $today)}`, tone: 'ok' } :
    { text: 'Connected — waiting for first sync…', tone: 'muted' });
  // A device paired while the dialog was open shows up in the Sync tab's list.
  watch(() => showConnectModal, () => { if (!showConnectModal) sync.deviceLastSeenLoaded = false; });
  watch(() => [activeCategory, sync.conflictCount, sync.conflictsAttemptedFor, sync.loadingConflicts], () => {
    if (activeCategory === 'sync' && sync.conflictCount > 0 && sync.conflictCount !== sync.conflictsAttemptedFor && !sync.loadingConflicts) {
      sync.conflictsAttemptedFor = sync.conflictCount;
      sync.loadConflicts();
    }
  });
  watch(() => [activeCategory, sync.deviceLastSeenLoaded], () => { if (activeCategory === 'sync' && !sync.deviceLastSeenLoaded) sync.loadDeviceLastSeen(); });
  let backupScopeOptions = $derived([{ value: '', label: 'Everything' }, ...$projectsStore.map(p => ({ value: p._id!, label: p.name }))]);
</script>

<svelte:window onkeydown={onWindowKeydown}/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if __introReady}
<div class="settings-overlay" onclick={(e) => { if (e.target === e.currentTarget) requestClose(); }} in:fade={scrimIn} out:fade={scrimOut}>
  <div class="settings-panel" class:home={activeCategory === null} role="dialog" aria-modal="true" aria-label="Settings" bind:this={panelEl} use:trapFocus in:scale={centredIn} out:scale={centredOut}>
    <div class="settings-body" class:detail-open={activeCategory !== null}>
      <SettingsHome {activeCategory} {tileStatus} {needsAttention} conflictCount={sync.conflictCount} onselect={selectCategory} />

      <div class="settings-detail">
        {#if activeCategory}
          <div class="detail-head">
            <button class="back-btn" onclick={backToList} aria-label="Back to categories">
              <svg viewBox="0 0 8 14" width="9" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="7,1 1,7 7,13"/></svg>
              <span class="back-word">Back</span>
            </button>
            <div class="detail-titles">
              <span class="detail-title">{CATEGORIES.find(c => c.key === activeCategory)?.label}</span>
              <span class="detail-sub">{CATEGORY_SUB[activeCategory]}</span>
            </div>
          </div>

          <div class="detail-content">
            {#key activeCategory}
            <div class="detail-fade" in:fade={viewIn}>
            {#if activeCategory === 'appearance'}
              <AppearanceSettings
                themeMode={prefs.themeMode} selectThemeMode={prefs.selectThemeMode} weekStartsMonday={prefs.weekStartsMonday} setWeekStart={prefs.setWeekStart}
                timeFormat24h={prefs.timeFormat24h} setTimeFormat={prefs.setTimeFormat} highContrast={prefs.highContrast} toggleHighContrast={prefs.toggleHighContrast}
                reduceMotion={prefs.reduceMotion} toggleReduceMotion={prefs.toggleReduceMotion} reduceTransparency={prefs.reduceTransparency} toggleReduceTransparency={prefs.toggleReduceTransparency}
                hapticsEnabled={prefs.hapticsEnabled} toggleHaptics={prefs.toggleHaptics}
              />

            {:else if activeCategory === 'notifications'}
              <NotificationSettings
                {isAndroid} {isTauri} notificationsEnabled={prefs.notificationsEnabled} toggleNotificationsEnabled={prefs.toggleNotificationsEnabled}
                defaultReminderTime={prefs.defaultReminderTime} saveDefaultReminderTime={prefs.saveDefaultReminderTime} quietHours={prefs.quietHours} saveQuietHours={prefs.saveQuietHours}
              />

            {:else if activeCategory === 'sync'}
              <SyncSettings
                {isAndroid} {isTauri} {syncEnabled} {toggleSyncEnabled} {connectionStatus}
                bind:showConnectModal bind:showConflictsModal
                bind:deviceName {saveDeviceName} deviceLastSeen={sync.deviceLastSeen} conflictCount={sync.conflictCount} conflictList={sync.conflictList} rejected={sync.rejected}
              />

            {:else if activeCategory === 'organize'}
              <OrganizeSettings
                openSpaceManager={spaceManager.open} openTagManager={tagManager.open}
                openCustomFieldManager={customFieldManager.open} openArchivedProjectsManager={archivedProjectsManager.open}
              />

            {:else if activeCategory === 'data'}
              <DataSettings backupUsage={backup.backupUsage}
                storageAvailable={backup.storageAvailable} storagePercent={backup.storagePercent} storageInfo={backup.storageInfo} breakdown={backup.breakdown}
                autoBackupEnabled={backup.autoBackupEnabled} toggleAutoBackup={backup.toggleAutoBackup} lastAutoBackupAt={backup.lastAutoBackupAt}
                bind:backupScope={backup.backupScope} {backupScopeOptions} doBackup={backup.doBackup} doExportCSV={backup.doExportCSV}
                importStatus={backup.importStatus} backupStatus={backup.backupStatus} csvStatus={backup.csvStatus} handleImport={backup.handleImport} importBusy={backup.importBusy} autoBackups={backup.autoBackups} openAutoBackup={backup.openAutoBackup}
              />

            {:else if activeCategory === 'security'}
              <SecuritySettings
                appLockEnabled={lock.enabled} bind:showPinForm={lock.showPinForm} openPinForm={lock.openPinForm}
                bind:newPin={lock.newPin} bind:confirmPin={lock.confirmPin} bind:pinHint={lock.pinHint} pinError={lock.pinError} pinSaving={lock.pinSaving} savePin={lock.savePin}
                bind:pinGateMode={lock.pinGateMode} onPinGateVerified={lock.onPinGateVerified}
                bind:lockTimeoutStr={lock.lockTimeoutStr} onLockTimeoutChange={lock.onLockTimeoutChange}
                biometricEnabled={lock.biometricEnabled} biometricBusy={lock.biometricBusy} biometricError={lock.biometricError} biometricNoneEnrolled={lock.biometricNoneEnrolled}
                toggleBiometric={lock.toggleBiometric} openBiometricEnrollment={lock.openBiometricEnrollment}
                privacyScreenEnabled={lock.privacyScreenEnabled} togglePrivacyScreen={lock.togglePrivacyScreen}
              />

            {:else if activeCategory === 'privacy'}
              <PrivacySettings />
            {:else if activeCategory === 'advanced'}
              <AdvancedSettings
                {isTauri} isTauriDebug={advanced.isTauriDebug} bind:showMaintenanceModal
                autoUpdateCheckEnabled={advanced.autoUpdateCheckEnabled} toggleAutoUpdateCheck={advanced.toggleAutoUpdateCheck} appVersion={advanced.appVersion}
                globalShortcutEnabled={advanced.globalShortcutEnabled} toggleGlobalShortcut={advanced.toggleGlobalShortcut} quickShortcutEnabled={advanced.quickShortcutEnabled} toggleQuickShortcut={advanced.toggleQuickShortcut} startWithWindows={advanced.startWithWindows} toggleStartWithWindows={advanced.toggleStartWithWindows}
                updateChecking={advanced.updateChecking} updateStatus={advanced.updateStatus} onCheckForUpdate={advanced.onCheckForUpdate}
                {syncEnabled} bind:syncUrl={serverUrl} bind:credentialUser bind:credentialPass
                ownServerInUse={!!savedUrl} onstopServer={stopOwnServer}
                syncError={sync.error} lastErrorAt={sync.lastErrorAt} resetBusy={advanced.resetBusy} resetPcTestData={advanced.resetPcTestData}
              />
            {/if}
            </div>
            {/key}
          </div>
        {/if}
      </div>
    </div>

    <div class="settings-actions">
      {#if activeCategory === 'advanced' && syncEnabled && serverEdited}
        <!-- The only tab with anything actually buffered -- see
             saveSettings()'s comment below. -->
        <button onclick={() => requestClose()}>Cancel</button>
        <button class="save-btn" onclick={saveSettings}>Save &amp; restart sync</button>
      {:else}
        <!-- Every other tab applies and persists on click, so this says
             "Done", not "Save": a Save here reads as "changes don't count
             until pressed". saveSettings() stays the handler (not a bare
             requestClose()): it's a no-op when nothing's buffered, so this
             stays correct if that ever changes. -->
        <button class="save-btn" onclick={saveSettings}>Done</button>
      {/if}
    </div>
  </div>
</div>

<!-- Multi-step flows open as small modals. They stay mounted while Settings is
     open (each shows itself), inside a box-less wrapper that carries their
     shared look. -->
<div class="settings-modals">
  <ConnectDeviceModal bind:open={showConnectModal} {isAndroid} {isTauri} onpaired={onPaired} />
  <ConflictsModal bind:open={showConflictsModal} conflictList={sync.conflictList} loadingConflicts={sync.loadingConflicts} conflictCount={sync.conflictCount} conflictFieldNames={sync.conflictFieldNames} {deviceName} onrefresh={sync.loadConflicts} />
  <MaintenanceModal bind:open={showMaintenanceModal} onfinished={backup.loadBreakdown} />
  <ImportPreviewModal preview={backup.importPreview} fileName={backup.importFileName} fileModified={backup.importFileModified} oncancel={backup.cancelImport} onconfirm={backup.confirmImport} />
  <RecoveryCodeModal bind:code={lock.recoveryCode} />
</div>

{#if spaceManager.show && spaceManager.comp}
  {#key spaceManager.session}
    <spaceManager.comp onclose={spaceManager.closed} />
  {/key}
{/if}
{#if tagManager.show && tagManager.comp}
  {#key tagManager.session}
    <tagManager.comp onclose={tagManager.closed} />
  {/key}
{/if}
{#if customFieldManager.show && customFieldManager.comp}
  {#key customFieldManager.session}
    <customFieldManager.comp onclose={customFieldManager.closed} />
  {/key}
{/if}
{#if archivedProjectsManager.show && archivedProjectsManager.comp}
  {#key archivedProjectsManager.session}
    <archivedProjectsManager.comp onclose={archivedProjectsManager.closed} />
  {/key}
{/if}
{/if}

<style>
  .settings-overlay {
    position: fixed; inset: 0; background: rgba(0,0,0,.45);
    display: flex; align-items: center; justify-content: center; z-index: 200;
    padding: env(safe-area-inset-top, 0px) 1rem env(safe-area-inset-bottom, 0px);
  }
  .settings-panel {
    /* This panel is a sibling of <aside class="sidebar">, not a descendant —
       it already inherits the real global :root/body.dark variables
       directly. No local overrides needed. */
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--radius);
    width: min(640px, 92vw);
    display: flex; flex-direction: column;
    box-shadow: var(--elev-3);
    /* Height fits content (not fixed) — a short tab like Organize or the
       mobile category list shouldn't leave a wall of empty space just to
       match a longer tab's height. Capped so a tab that outgrows this
       (future settings) scrolls inside .detail-content instead of the
       whole modal growing past a sane size. The actual tab-to-tab resize
       is animated from selectCategory() in the script above — a plain
       CSS `transition: height` can't animate an
       otherwise-auto-sized element, so it's done as a measured FLIP
       (capture old height, let Svelte re-render, measure new height,
       animate between the two pixel values, then release back to auto).
       This keeps the "fits content" behavior; it just makes the jump
       smooth instead of instant. */
    max-height: min(85vh, 640px);
    overflow: hidden;
  }
  /* One steady size for every topic; the home of tiles fits its own height
     instead, and selectCategory()'s measured transition grows it on open. */
  @media (min-width: 641px) {
    .settings-panel { height: min(90vh, 760px); max-height: none; width: min(760px, 92vw); }
    .settings-panel.home { height: auto; }
  }

  .settings-body { display: flex; flex: 1; min-height: 0; }
  /* The phone's grouped look: a tinted page under the tab, white cards on it. */
  .settings-detail { background: var(--bg); }

  .detail-sub { margin: 3px 0 0; font-size: var(--fs-s); color: var(--faint); font-weight: 400; }
  .settings-body :global(.nav-badge) {
    font-family: var(--mono); font-size: var(--fs-2xs); font-weight: 700;
    background: var(--due-soon-bg); color: var(--due-soon-ink);
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
    line-height: 1;
  }

  .settings-detail { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
  .detail-head { display: none; align-items: center; gap: .5rem; padding: 1rem 1.25rem .5rem; flex-shrink: 0; }
  .detail-titles { display: flex; flex-direction: column; min-width: 0; }
  .detail-title { font-weight: 700; font-size: var(--fs-l); }
  .back-btn {
    display: none; align-items: center; gap: .2rem;
    background: none; border: none; cursor: pointer; color: var(--accent);
    font-size: var(--fs-m); font-weight: 600; padding: .2rem;
  }
  .detail-content {
    flex: 1; overflow-y: auto; padding: 1.25rem 1.4rem;
    display: flex; flex-direction: column;
  }
  /* Wraps each tab's content so switching tabs fades it in — without it
     the outer panel resize animates while the content pops instantly.
     Carries the flex/gap, since this wrapper holds the content. */
  .detail-fade {
    display: flex; flex-direction: column; gap: 1rem;
  }

  /* Desktop: a home of topic tiles, each with its current state; choosing
     one swaps the whole panel to that topic, with Back to return. */
  @media (min-width: 641px) {
    .settings-detail { display: none; }
    .settings-body.detail-open :global(.settings-nav) { display: none; }
    .settings-body.detail-open .settings-detail { display: flex; width: 100%; }
    .detail-head { display: flex; gap: .85rem; padding: 1.3rem 1.6rem .5rem; }
    .detail-title { font-size: var(--fs-xl); line-height: 1.2; }
    .back-btn {
      display: inline-flex; justify-content: center; flex-shrink: 0; color: var(--muted);
      width: 34px; height: 34px; padding: 0; border-radius: 50%;
      background: color-mix(in srgb, var(--text) 4%, transparent); border: 1px solid var(--glass-edge);
      transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
    }
    .back-btn:hover { background: color-mix(in srgb, var(--text) 8%, transparent); border-color: var(--glass-edge-hover); color: var(--text); }
    .back-word { display: none; }
    /* Content fades out under the footer instead of being cut by a line. */
    .detail-content {
      padding: 1rem 1.6rem 1.75rem;
      mask-image: linear-gradient(to bottom, black calc(100% - 28px), transparent);
      -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 28px), transparent);
    }
    .settings-panel .settings-actions { border-top: none; padding-top: .6rem; }
    /* Open topic: the strip takes the page's own shade, so no edge shows. */
    .settings-panel:not(.home) .settings-actions { background: var(--bg); }
    /* Status lines read as quiet text with a dot, not as colored boxes. */
    .settings-detail .detail-content :global(.success-hint), .settings-detail .detail-content :global(.setting-hint-warn) {
      position: relative; background: none; padding: 0 0 0 15px; border-radius: 0; font-weight: 500;
    }
    .settings-detail .detail-content :global(.success-hint) { color: var(--muted); }
    .detail-content :global(.success-hint)::before, .detail-content :global(.setting-hint-warn)::before {
      content: ''; position: absolute; left: 0; top: .5em; width: 7px; height: 7px; border-radius: 50%;
    }
    .detail-content :global(.success-hint)::before { background: var(--success); box-shadow: 0 0 7px color-mix(in srgb, var(--success) 55%, transparent); }
    .detail-content :global(.setting-hint-warn)::before { background: var(--due-soon-ink); box-shadow: 0 0 7px color-mix(in srgb, var(--due-soon-ink) 55%, transparent); }
  }

  /* Narrow: category list OR full-width detail, never both — see the
     script comment for why a two-column squeeze fails on phones. */
  @media (max-width: 640px) {
    .settings-panel { width: 94vw; max-height: min(88vh, 640px); }
    .settings-detail { display: none; }
    .settings-body.detail-open :global(.settings-nav) { display: none; }
    .settings-body.detail-open .settings-detail { display: flex; width: 100%; }
    .detail-head { display: flex; }
    .back-btn { display: inline-flex; }
  }

  /* Every group of related rows is a card, giving each tab visual
     structure instead of loose rows on the panel background. The fill is
     a subtle tint off --text, not a flat var(--bg): --bg is *darker* than
     the panel's own --surface in dark mode, so a flat fill reads as a
     hole there even though it looks right in light mode. */
  .detail-content :global(.setting-group) {
    display: flex; flex-direction: column; gap: .6rem;
    background: var(--glass-solid); border: 1px solid var(--glass-edge); border-radius: var(--r-l);
    box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow);
    padding: .95rem 1.05rem;
  }
  /* A setting reads as one unit: its description sits tight under the label,
     kept clear of the control on the right; an inset line starts the next. */
  .detail-content :global(.setting-row + .setting-hint:not(.setting-hint-warn):not(.success-hint):not(.setting-hint-error)) {
    margin-top: -.45rem; padding-right: 5.5rem;
  }
  .detail-content :global(.setting-hint + .setting-row),
  .detail-content :global(.setting-row + .setting-row) {
    border-top: 1px solid var(--line); padding-top: .6rem;
  }
  /* A slide/fade reveal wrapper (NotificationSettings' Permission/Reminder
     timing/Quiet hours groups, mounted only once notificationsEnabled) has
     to carry .detail-fade's own gap itself -- nesting the groups one level
     deeper removes them from .detail-fade's direct flex children, which is
     where that gap normally comes from. */
  .detail-content :global(.reveal-wrap) {
    display: flex; flex-direction: column; gap: 1rem;
  }
  /* Quieter than the settings under it, like the Dashboard's section headings. */
  .detail-content :global(.setting-section-title) {
    font-size: var(--fs-s); font-weight: 600; color: var(--faint); margin-bottom: .05rem;
  }
  .settings-modals :global(.setting-row), .detail-content :global(.setting-row) { display: flex; align-items: center; gap: .75rem; }
  /* The one shape of a setting: its name and a line on the left, its control on the right. */
  .detail-content :global(.set-text) { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .detail-content :global(.set-select) { flex: 0 0 190px; min-width: 0; }
  .detail-content :global(.set-end) { justify-content: flex-end; }
  .settings-modals :global(.setting-hint), .detail-content :global(.setting-hint) { margin: 0; font-size: var(--fs-xs); color: var(--faint); line-height: 1.5; }
  /* Pulls a status line up against the row it reports on, instead of
     sitting a full group-gap away as if it were a separate setting. */
  .detail-content :global(.setting-hint.compact-hint) { margin-top: -.3rem; }
  .detail-content :global(.setting-hint-error) { color: var(--danger); }
  .settings-modals :global(.setting-hint-warn), .detail-content :global(.setting-hint-warn) {
    color: var(--due-soon-ink); background: var(--due-soon-bg);
    padding: .5rem .65rem; border-radius: var(--radius-sm); font-weight: 500;
  }
  .settings-modals :global(.success-hint), .detail-content :global(.success-hint) {
    color: var(--success-ink); background: color-mix(in srgb, var(--success) 14%, transparent);
    padding: .5rem .65rem; border-radius: var(--radius-sm); font-weight: 600;
  }
  .detail-content :global(.setting-label) { font-size: var(--fs-m); color: var(--text); flex: 1; }
  .detail-content :global(.setting-value) { font-size: var(--fs-m); color: var(--muted); font-variant-numeric: tabular-nums; }
  .settings-modals :global(.storage-info), .detail-content :global(.storage-info) { font-family: var(--mono); font-size: var(--fs-xs); color: var(--muted); flex: 1; }
  /* "Devices seen recently" always includes this device's own writes
     (they're logged like any other edit) mixed in with remote ones --
     nothing else says which entry that is, so matching it against
     this device's own name (already known, right above in the same tab)
     is the only way to tell without remembering what you typed there. */


  /* Headline reads as a plain sentence; the raw MB/quota numbers are
     demoted to a small mono detail line underneath, not the first thing
     a non-technical person sees. */
  .detail-content :global(.storage-summary) { display: flex; flex-direction: column; gap: 2px; }
  .detail-content :global(.storage-headline) { font-size: var(--fs-m); color: var(--text); font-weight: 500; }
  .detail-content :global(.storage-headline-warn) { color: var(--danger); }
  .detail-content :global(.storage-detail) { font-family: var(--mono); font-size: var(--fs-xs); color: var(--muted); }


  /* Shared primary-action style for the main CTA inside a modal (Connect,
     Import, Run Maintenance) — consistent accent treatment instead of
     each modal inventing its own "important button" look. */
  .settings-modals :global(.btn-primary) {
    height: 32px; padding: 0 14px; border-radius: 999px;
    border: 1px solid var(--text); cursor: pointer;
    background: var(--text); color: var(--bg); font-size: var(--fs-s); font-weight: 600;
    white-space: nowrap;
  }
  .settings-modals :global(.btn-primary:hover) { opacity: .9; }
  .settings-modals :global(.btn-primary:disabled) { opacity: .5; cursor: default; }

  .settings-modals :global(.field-label), .detail-content :global(.field-label) {
    display: flex; flex-direction: column; gap: .35rem;
    font-size: var(--fs-s); font-weight: 600; color: var(--muted);
  }
  .settings-modals :global(.field-label input), .detail-content :global(.field-label input) {
    height: 36px; padding: 0 14px; border: 1px solid var(--glass-edge); border-radius: 999px;
    background: none; color: var(--text); font-size: var(--fs-m);
  }
  .settings-modals :global(.field-label input:focus), .detail-content :global(.field-label input:focus) { outline: none; border-color: var(--accent); }
  .settings-modals :global(.field-label input:disabled), .detail-content :global(.field-label input:disabled) { opacity: .5; cursor: default; }

  /* The task window's pills: no track, the chosen one lifted with the ring. */
  .detail-content :global(.theme-segment) { display: flex; gap: 4px; flex-shrink: 0; }
  .detail-content :global(.theme-seg-btn) {
    height: 28px; padding: 0 10px; border: none; border-radius: 999px; background: transparent; color: var(--muted);
    font-size: var(--fs-s); font-weight: 600; cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .detail-content :global(.theme-seg-btn:hover) { background: var(--rail-hover); color: var(--text); }
  .detail-content :global(.theme-seg-btn.active) { background: var(--surface); color: var(--text); box-shadow: var(--sel-ring); }

  .detail-content :global(.toggle-btn) {
    width: 42px; height: 24px; border-radius: var(--r-l); border: none; cursor: pointer;
    background: var(--switch-off); position: relative; transition: background var(--dur-hover) var(--ease-hover);
    flex-shrink: 0; padding: 0;
  }
  .detail-content :global(.toggle-btn.on) { background: var(--accent); }
  .detail-content :global(.toggle-knob) {
    position: absolute; top: 3px; left: 3px;
    width: 18px; height: 18px; border-radius: 50%;
    background: var(--toggle-knob); transition: left var(--dur-small) var(--ease-standard); box-shadow: 0 1px 3px rgba(0,0,0,.2);
  }
  .detail-content :global(.toggle-btn.on .toggle-knob) { left: 21px; }

  .settings-modals :global(.export-btn), .detail-content :global(.export-btn) {
    height: 32px; padding: 0 14px; border-radius: 999px;
    border: 1px solid var(--glass-edge); cursor: pointer;
    background: none; color: var(--text); font-size: var(--fs-s); font-weight: 600;
    white-space: nowrap; transition: border-color var(--dur-hover) var(--ease-hover);
  }
  .settings-modals :global(.export-btn:hover), .detail-content :global(.export-btn:hover) { border-color: var(--glass-edge-hover); }
  .settings-modals :global(.export-btn:disabled), .detail-content :global(.export-btn:disabled) { opacity: .5; cursor: default; }
  /* Matches TrashView's forever-delete button -- an irreversible action
     needs the same visual weight wherever it appears, not just where it
     happened to be built first. */
  .detail-content :global(.export-btn-danger) {
    border-color: color-mix(in srgb, var(--danger) 35%, transparent); color: color-mix(in srgb, var(--danger) 82%, var(--text));
  }
  .detail-content :global(.export-btn-danger:hover) {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
  }

  /* A row that opens a page: plain, like the group's other rows; the hover
     fill reaches a little past the text on both sides. */
  .detail-content :global(.link-row) {
    display: flex; align-items: center; gap: .75rem;
    background: none; border: none; border-radius: var(--r-m);
    min-height: 40px; padding: 0 .5rem; margin: 0 -.5rem; width: calc(100% + 1rem);
    cursor: pointer; text-align: left; color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .detail-content :global(.link-row:hover) { background: var(--hover); }
  /* Its description sits tight under it; a line starts the next one. */
  .detail-content :global(.link-row + .setting-hint) { margin-top: -.55rem; }
  .detail-content :global(.setting-hint:has(+ .link-row)) { border-bottom: 1px solid var(--line); padding-bottom: .6rem; }
  /* Drop-downs: the same round outline as the fields. */
  .detail-content :global(.custom-select .cs-trigger) { background: none; border-color: var(--glass-edge); border-radius: 999px; min-height: 36px; padding: 0 14px; }
  .detail-content :global(.custom-select .cs-trigger:hover) { border-color: var(--glass-edge-hover); }
  .detail-content :global(.link-row-title) { flex: 1; font-size: var(--fs-m); font-weight: 500; color: var(--text); }
  .detail-content :global(.link-row-compact .link-row-title) { font-weight: 500; }
  .detail-content :global(.link-row svg) { flex-shrink: 0; }
  /* A row with a description: both lines are the button, so the arrow
     centres on the pair and a line starts the next row. */
  .detail-content :global(.link-row-text) { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; padding: .45rem 0; }
  .detail-content :global(.link-row-hint) { font-size: var(--fs-xs); color: var(--faint); line-height: 1.5; }
  .detail-content :global(.link-row:has(.link-row-text) + .link-row:has(.link-row-text)) { position: relative; }
  .detail-content :global(.link-row:has(.link-row-text) + .link-row:has(.link-row-text)::before) { content: ''; position: absolute; top: 0; left: .5rem; right: .5rem; height: 1px; background: var(--line); }
  .detail-content :global(.link-row .nav-badge) { flex-shrink: 0; }

  /* The hairline is the seam: the tinted detail page stops here, so the
     footer reads as its own strip rather than a patch. */
  .settings-actions {
    display: flex; justify-content: flex-end; gap: .5rem;
    padding: .9rem 1.25rem; flex-shrink: 0;
    border-top: 1px solid var(--border);
  }
  .settings-actions button {
    height: 34px; padding: 0 16px; border-radius: 999px;
    border: 1px solid var(--glass-edge); cursor: pointer;
    background: none; color: var(--text); font-size: var(--fs-m); font-weight: 600;
  }
  /* The main action: the same outlined pill, a shade stronger, not a solid block. */
  .settings-actions .save-btn {
    background: color-mix(in srgb, var(--text) 7%, transparent);
    border-color: color-mix(in srgb, var(--text) 24%, transparent);
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .settings-actions .save-btn:hover { background: color-mix(in srgb, var(--text) 11%, transparent); border-color: color-mix(in srgb, var(--text) 34%, transparent); }

  /* Multi-step flows (device pairing, conflicts, maintenance run, import
     preview) open here instead of living permanently in a tab — .mini-modal
     is `position: fixed` itself (not flex-centered by its scrim parent) so
     dialogIn/dialogOut's baked-in `translate(-50%,-50%)` positions it
     correctly, same
     convention as ConfirmDialog/NamePrompt's sibling scrim+panel pattern.
     Their wrapper draws no box of its own. */
  .settings-modals { display: contents; }
  .settings-modals :global(.mini-modal-scrim) { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 300; }
  .settings-modals :global(.mini-modal) {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%,-50%);
    z-index: 301; width: min(420px, 90vw); max-height: min(80vh, 560px);
    display: flex; flex-direction: column;
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--radius);
    box-shadow: var(--elev-3);
  }
  .settings-modals :global(.mini-modal-head) {
    display: flex; align-items: center; justify-content: space-between;
    padding: 1rem 1.1rem; flex-shrink: 0;
  }
  .settings-modals :global(.mini-modal-title) { font-weight: 700; font-size: var(--fs-l); }
  .settings-modals :global(.mini-modal-close) {
    background: none; border: none; cursor: pointer; color: var(--faint);
    font-size: var(--fs-m); padding: .2rem .4rem; border-radius: var(--radius-sm);
  }
  .settings-modals :global(.mini-modal-close:hover) { background: var(--hover); color: var(--text); }
  .settings-modals :global(.mini-modal-body) {
    flex: 1; overflow-y: auto; padding: .1rem 1.1rem 1.1rem;
    display: flex; flex-direction: column; gap: .75rem;
  }
  .settings-modals :global(.mini-modal-actions) {
    display: flex; justify-content: flex-end; gap: .5rem;
    padding: .85rem 1.1rem; flex-shrink: 0;
  }
</style>
