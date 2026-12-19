<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { syncState, getAllDeletedTasks, getArchivedProjects, subscribe } from '../../db';
  import { showError } from '../../store';
  import { getSyncUrl, isSyncEnabled, getNotificationsEnabled, isAppLockEnabled, isNativePlatform } from '../../../config';
  import { getThemeMode } from '../../theme';
  import { fmtLastSynced } from '../../utils';
  import { today } from '../../today';
  import TopBar from '../TopBar.svelte';
  import { push } from '../nav';
  import { I } from '../icons';
  import { MARK_PATHS } from '../../shared/mark';
  import { staleHostAlert } from '../../discovery';
  import { runSyncNow, syncing } from './syncNow';
  import { permissionState } from '../../notifications';

  // Read at mount: this screen remounts each time a settings page pops back to it.
  const theme = getThemeMode();
  const notifications = getNotificationsEnabled();
  const appLock = isAppLockEnabled();
  const syncOn = isSyncEnabled();
  const syncUrl = getSyncUrl();

  let status = $state.raw(syncState.status);
  let lastSynced = $state.raw(syncState.lastSynced);
  let syncError = $state.raw(syncState.error);
  let conflicts = $state.raw(syncState.conflictCount);
  function onSync() {
    status = syncState.status;
    lastSynced = syncState.lastSynced;
    syncError = syncState.error;
    conflicts = syncState.conflictCount;
  }
  syncState.listeners.add(onSync);
  onDestroy(() => syncState.listeners.delete(onSync));

  // The three things that decide whether your tasks are safe and reach you,
  // each a tile that opens its page.
  let syncTile =
    $derived(!syncOn ? { value: 'Off', tone: '' } :
    !syncUrl ? { value: 'Not set up', tone: '' } :
    status === 'error' ? { value: 'Error', tone: 'bad' } :
    status === 'syncing' ? { value: 'Syncing…', tone: 'ok' } :
    status === 'offline' ? { value: 'Offline', tone: '' } :
    { value: lastSynced ? fmtLastSynced(lastSynced, $today) : 'Waiting', tone: 'ok' });
  let remindTile = $derived(!notifications ? { value: 'Off', tone: '' } : $permissionState === 'denied' ? { value: 'Blocked', tone: 'bad' } : $permissionState === 'granted' ? { value: 'On', tone: 'ok' } : { value: 'Not yet', tone: '' });
  let lockTile = $derived(appLock ? { value: 'On', tone: 'ok' } : { value: 'Off', tone: '' });
  let conflictsText = $derived(`${conflicts} sync conflict${conflicts === 1 ? '' : 's'} to resolve`);
  let alert = $derived(!syncOn ? (conflicts > 0 ? conflictsText : '') : $staleHostAlert ? 'Your computer needs connecting again.' : status === 'error' && syncError ? syncError : conflicts > 0 ? conflictsText : '');

  let canSync = $derived(syncOn && !!syncUrl);

  let trashCount = $state<number | null>(null);
  let archivedCount = $state<number | null>(null);
  async function load() {
    try {
      const [t, a] = await Promise.all([getAllDeletedTasks(), getArchivedProjects()]);
      trashCount = t.length;
      archivedCount = a.length;
    } catch {
      showError('Could not load settings. Please try again.');
    }
  }
  onMount(() => {
    load();
    return subscribe(() => load());
  });

  // The native shell's own version, not the web bundle's.
  let version = $state('');
  if (isNativePlatform()) {
    import('@capacitor/app').then(({ App }) => App.getInfo()).then(info => { version = info.version; }).catch(() => {});
  }

  const go = (page: string) => push({ k: 'set', page });
  const THEME = { system: 'System', light: 'Light', dark: 'Dark' };

  type Row = { page: string; icon: string; label: string; value?: string };
  let groups = $derived([
    [
      { page: 'appearance', icon: I.setSun, label: 'Appearance', value: THEME[theme] },
      { page: 'notifications', icon: I.bell, label: 'Notifications', value: remindTile.value },
      { page: 'security', icon: I.setLock, label: 'App lock', value: appLock ? 'On' : 'Off' },
    ],
    [
      { page: 'organize', icon: I.setBox, label: 'Spaces, tags & fields' },
      { page: 'archived', icon: I.arch, label: 'Archived projects', value: archivedCount ? String(archivedCount) : '' },
      { page: 'data', icon: I.setDisk, label: 'Backup & restore' },
    ],
    [
      { page: 'trash', icon: I.trash, label: 'Recycle bin', value: trashCount ? String(trashCount) : '' },
      { page: 'history', icon: I.history, label: 'History' },
      { page: 'advanced', icon: I.sliders, label: 'Advanced' },
    ],
  ] as Row[][]);
</script>

<TopBar title="Settings" />

<div class="glance">
  <div class="head">
    <svg viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg>
    <span class="who"><b>Offlog{version ? ` ${version}` : ''}</b><span>On this phone · no account</span></span>
    {#if canSync}<button class="p-tbtn" onclick={runSyncNow} disabled={$syncing || status === 'syncing'}>Sync now</button>{/if}
  </div>
  <div class="tiles">
    <button class="tile" onclick={() => go('sync')}><small>Sync</small><strong class={syncTile.tone}>{syncTile.value}</strong></button>
    <button class="tile" onclick={() => go('notifications')}><small>Notifications</small><strong class={remindTile.tone}>{remindTile.value}</strong></button>
    <button class="tile" onclick={() => go('security')}><small>App lock</small><strong class={lockTile.tone}>{lockTile.value}</strong></button>
  </div>
  {#if alert}<button class="alert" onclick={() => go('sync')}>{alert}</button>{/if}
</div>

{#each groups as rows}
  <div class="p-group">
    {#each rows as r (r.page)}
      <button class="p-row" onclick={() => go(r.page)}>
        <span class="p-ico">{@html r.icon}</span>
        <span class="p-k"><span>{r.label}</span></span>
        {#if r.value}<span class="p-v">{r.value}</span>{/if}
        <span class="chev">{@html I.chev}</span>
      </button>
    {/each}
  </div>
{/each}

<style>
  .chev { display: flex; color: var(--faint); margin-left: 2px; }
  .p-v + .chev { margin-left: 0; }
  .p-row > .p-k + .chev { margin-left: auto; }
  .glance { background: var(--glass-solid); border: 1px solid var(--glass-edge); border-radius: var(--r-l); box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow); padding: var(--p-in); margin: 0 0 var(--p-gap-l); }
  .head { display: flex; align-items: center; gap: 12px; }
  .head svg { width: 36px; height: 36px; flex-shrink: 0; fill: var(--accent); }
  .who { flex: 1; min-width: 0; }
  .who b { display: block; font-size: var(--p-fs-l); }
  .who > span { font-size: var(--p-fs-s); color: var(--faint); }
  .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 14px; }
  .tile { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; padding: 10px 12px; border: 1px solid var(--glass-edge); border-radius: 12px; cursor: pointer; text-align: left; font: inherit; color: var(--text); background: none; }
  .tile:active { background: var(--hover); }
  .tile small { font-size: var(--p-fs-xs); color: var(--muted); }
  .tile strong { font-size: var(--p-fs-m); font-weight: 600; color: var(--muted); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tile strong.ok { color: var(--success-ink); }
  .tile strong.bad { color: var(--danger); }
  .alert { display: block; width: 100%; margin-top: 10px; padding: 10px 12px; border: 0; border-radius: 10px; text-align: left; font: inherit; font-size: var(--p-fs-s); font-weight: 600; cursor: pointer; color: var(--overdue-ink); background: var(--overdue-bg); }
</style>
