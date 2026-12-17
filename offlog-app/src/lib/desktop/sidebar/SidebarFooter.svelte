<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { ICON } from '../../shared/iconPaths';
  import { syncState, getDeletedTaskCount, subscribe as subscribeDb } from '../../db';
  import { staleHostAlert } from '../../discovery';
  import { fmtLastSynced } from '../../utils';
  import { today } from '../../today';
  import { isNativePlatform, getSyncUrl, isSyncEnabled } from '../../../config';
  import { portal } from '../portal';

  interface Props {
    inBar: boolean;
    collapsed: boolean;
    // The title bar slot this row moves into in the Windows app.
    target: HTMLElement | null;
    onhistory: () => void;
    ontrash: () => void;
    onsettings: (category: 'sync' | null) => void;
  }

  let { inBar, collapsed, target, onhistory, ontrash, onsettings }: Props = $props();

  let syncOn = $state.raw(isSyncEnabled());
  let syncStatus = $state.raw(syncState.status);
  let lastSynced = $state.raw(syncState.lastSynced);
  let syncError = $state.raw(syncState.error);
  let retryCount = $state.raw(syncState.retryCount);
  let conflictCount = $state.raw(syncState.conflictCount);

  // For the Recycle bin's tooltip, kept live as tasks are deleted and restored.
  let inBin = $state(0);
  async function countBin() { try { inBin = await getDeletedTaskCount(); } catch { /* the last count stays */ } }
  onMount(() => { countBin(); return subscribeDb(countBin); });

  // A mobile-only user who has never paired a PC host structurally can't
  // sync yet -- there's no URL to retry against, so the sync button would
  // be a silent no-op. Scoped to native/Android only: desktop web's
  // DEFAULT_SYNC_URL always resolves to a real, potentially-working
  // loopback address even before any explicit setup (see config.ts), so
  // "no URL configured yet" isn't a meaningful signal there the way it
  // is on native. Re-checked on every sync-state change (not just once)
  // so the button switches back the moment pairing succeeds and
  // startSync() fires its first status update.
  let syncNotConfigured = $state.raw(isNativePlatform() && !getSyncUrl());

  function onSyncChange() {
    syncOn = isSyncEnabled();
    syncStatus = syncState.status;
    lastSynced = syncState.lastSynced;
    syncError = syncState.error;
    retryCount = syncState.retryCount;
    conflictCount = syncState.conflictCount;
    syncNotConfigured = isNativePlatform() && !getSyncUrl();
  }
  syncState.listeners.add(onSyncChange);
  onDestroy(() => syncState.listeners.delete(onSyncChange));

  // Sync status is icon-only in the footer -- the full message lives in
  // this tooltip; only the icon's own glow (see .icon-btn-sync.* below)
  // is visible without hovering.
  let syncTooltip = $derived(!syncOn ? 'Sync is off'
    : $staleHostAlert ? 'Your computer needs connecting again. Open Sync'
    : syncStatus === 'offline' ? 'Offline. Syncs by itself when your computer is in reach'
    : syncStatus === 'syncing' ? 'Syncing…'
    : syncStatus === 'error' ? (syncError ?? 'Sync error') + (retryCount > 1 ? ` (retry ${retryCount})` : '')
    : lastSynced ? `Synced ${fmtLastSynced(lastSynced, $today)}` : 'Not synced yet');

  // Status color for the sync icon: green synced, red error, accent
  // syncing, amber conflicts. Mutually exclusive by construction (a
  // single derived value, not several independently-toggled classes) so
  // there's never ambiguity about which color wins when more than one
  // condition is true at once -- most urgent first: an
  // actual error beats "in progress", which beats a conflict needing
  // attention, which beats plain offline, which beats the default
  // all-clear green.
  let syncGlowState = $derived(!syncOn ? (conflictCount > 0 ? 'conflict' : 'offline')
    : syncStatus === 'error' ? 'error'
    : syncStatus === 'syncing' ? 'syncing'
    : conflictCount > 0 || $staleHostAlert ? 'conflict'
    : syncStatus === 'offline' ? 'offline'
    : 'synced');
</script>

<div class="bottom" class:in-bar={inBar} use:portal={target}>
  <!-- Icon-only, one row, no text labels -- title attrs carry the
       label via tooltip, same pattern as the collapsed rail. The
       tooltip is the only place syncTooltip and the deleted count
       show, so they must stay folded into the title text below. -->
  <div class="bottom-row" class:bottom-row-collapsed={collapsed && !inBar}>
    <button class="icon-btn" class:glass-chip={!inBar} onclick={onhistory} title="History" aria-label="History">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.history}</svg>
    </button>
    <button class="icon-btn" class:glass-chip={!inBar} onclick={ontrash} title="Recycle bin{inBin ? ` (${inBin})` : ''}" aria-label="Recycle bin{inBin ? `, ${inBin} item${inBin === 1 ? '' : 's'}` : ''}">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.trash}</svg>
    </button>
    <button class="icon-btn" class:glass-chip={!inBar} onclick={() => onsettings(null)} title="Settings" aria-label="Settings">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.gear}</svg>
    </button>
    {#if !syncNotConfigured}
      <!-- A device that's never been paired has no status and no
           action worth a standing button, so the row stays a compact 3
           buttons rather than a 4th saying "not set up yet". Sync setup
           happens via the post-first-run invite (NamePrompt.svelte) or
           Settings → Sync, never a permanent footer slot.
           Clicking opens Settings' Sync category rather than syncing
           directly; "Sync now" lives inside that panel. -->
      <button
        class="icon-btn icon-btn-sync"
        class:glass-chip={!inBar}
        class:sync-synced={syncGlowState === 'synced'}
        class:sync-syncing={syncGlowState === 'syncing'}
        class:sync-error={syncGlowState === 'error'}
        class:sync-conflict={syncGlowState === 'conflict'}
        class:sync-offline={syncGlowState === 'offline'}
        onclick={() => onsettings('sync')}
        title={syncTooltip}
        aria-label="Sync. {syncTooltip}"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.sync}</svg>
        {#if conflictCount > 0}<span class="conflict-badge">{conflictCount}</span>
        {:else if syncGlowState === 'error'}<span class="conflict-badge error-badge">!</span>
        {:else if syncGlowState === 'syncing'}<span class="sync-dot"></span>{/if}
        {#if $staleHostAlert}<span class="conflict-badge stale-host-badge">!</span>{/if}
      </button>
    {/if}
  </div>
</div>

<style>
  /* Bottom */
  .bottom {
    margin-top: auto; display: flex; flex-direction: column; gap: .3rem;
    padding-top: .6rem; border-top: 1px solid var(--border);
  }

  /* One flex row, icon-only -- text labels wrap/truncate unreadably in a
     ~200px row, so tooltips (title attr) carry them.
     justify-content:center, not flex:1-per-button: the sync button is
     conditional, and a centered fixed-size group handles 3 or 4 buttons
     identically, where flex:1 would size buttons by how many there
     are. */
  /* In the title bar: bare icons, no divider or chip boxes. */
  .bottom.in-bar { margin-top: 0; padding-top: 0; border-top: none; height: 100%; justify-content: center; }
  .bottom.in-bar .bottom-row { gap: .35rem; }
  .bottom.in-bar .icon-btn {
    width: 30px; height: 30px; background: none; border: 1px solid transparent;
    border-radius: 999px; color: var(--faint);
  }
  .bottom.in-bar .icon-btn svg { width: 15px; height: 15px; opacity: 1; }
  .bottom.in-bar .icon-btn:hover { color: var(--text); background: color-mix(in srgb, var(--text) 6%, transparent); }

  .bottom-row { display: flex; justify-content: center; gap: .4rem; }
  /* Wider gap for the horizontal (expanded) row only. Scoped with :not()
     rather than bumping the shared .bottom-row gap, so the collapsed
     rail's vertical stack keeps the same .4rem gap as the other collapsed
     icon groups (nav/spaces) above it. */
  .bottom-row:not(.bottom-row-collapsed) { gap: .85rem; }
  .bottom-row.bottom-row-collapsed { flex-direction: column; align-items: center; }
  /* Same box as the collapsed rail's icons: the footer is icon-only in
     both modes, so it must not change appearance with collapse state. */
  .icon-btn {
    width: 33px; height: 33px; padding: 0; flex-shrink: 0;
    min-width: 0; position: relative;
    display: flex; align-items: center; justify-content: center;
    /* Fill, edge and highlight from .glass-chip (app.css). */
    border-radius: var(--r-m); cursor: pointer;
    color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .icon-btn svg { flex-shrink: 0; opacity: .85; }
  .icon-btn:hover { color: var(--text); border-color: var(--glass-edge-hover); }

  /* No glow or border tint, and the icon color itself is blended toward
     var(--muted) (the button's default): full-strength semantic colors
     read as too loud for a status that's visible at rest all the time,
     not just on a rare error. Same semantic tokens as everywhere else in
     this app (green
     success / red danger / amber due-soon for conflicts / the app's own
     indigo accent standing in for "syncing now" blue). syncGlowState
     (script) is a single mutually-exclusive value, so exactly one of
     these ever applies -- no cascade ambiguity about which status should
     win when several are true at once (e.g. syncing while a conflict
     also exists). Prefixed with .bottom to outrank the title bar's plain
     icon color above. */
  .bottom .icon-btn-sync.sync-synced { color: color-mix(in srgb, var(--success) 55%, var(--muted)); }
  .bottom .icon-btn-sync.sync-syncing { color: color-mix(in srgb, var(--accent) 55%, var(--muted)); }
  .bottom .icon-btn-sync.sync-error { color: color-mix(in srgb, var(--danger) 55%, var(--muted)); }
  .bottom .icon-btn-sync.sync-conflict { color: color-mix(in srgb, var(--due-soon-ink) 55%, var(--muted)); }
  .bottom .icon-btn-sync.sync-offline { color: var(--faint); }
  .conflict-badge {
    /* Absolutely positioned as a corner overlay on the icon: the footer
       is icon-only, so there's no inline label row for this to sit next
       to. The sidebar-bg border punches a "cutout" ring so the badge
       doesn't blend into the button underneath. */
    position: absolute; top: -3px; right: -3px;
    /* --on-accent, not hardcoded #fff — the background is
       --due-soon-ink, a light amber in dark mode where #fff drops to
       1.67:1. --on-accent's white/dark-text split fits this token's
       per-theme lightness. */
    color: var(--on-accent); font-family: var(--mono); font-size: var(--fs-2xs); font-weight: 700;
    min-width: 13px; height: 13px; border-radius: 999px; padding: 0 3px;
    display: inline-flex; align-items: center; justify-content: center;
    border: 1.5px solid var(--sidebar-bg);
    background: var(--due-soon-ink);
  }
  .error-badge { background: var(--danger); }
  /* Syncing, without relying on the icon's color. */
  .sync-dot { position: absolute; top: 3px; right: 3px; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }

  @media (max-height: 480px) {
    .bottom { padding-top: .5rem; gap: .3rem; }
  }
</style>
