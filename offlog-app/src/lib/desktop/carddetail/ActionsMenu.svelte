<script lang="ts">
  import { watch } from '../../watch.svelte';
  import { tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import { popIn, popOut } from '../../motion';
  import { ICON } from '../../shared/iconPaths';
  import { projects, spaces } from '../../store';
  import { groupProjects } from '../../shared/projectGroups';
  import type { ProjectDoc } from '../../types';
  import PinStar from '../PinStar.svelte';

  // Delete/Archive/Duplicate/history all live in one "⋯" menu — same
  // click-outside-closes pattern CustomSelect.svelte uses, not a new
  // mechanism. Created/Updated timestamps deliberately aren't repeated
  // here: the History panel already shows them once opened.
  interface Props {
    project: ProjectDoc;
    pinned: boolean;
    showHistory: boolean;
    archived: boolean;
    ontogglepin: () => void;
    onhistory: () => void;
    onarchive: () => void;
    onrestore: () => void;
    onduplicate: () => void;
    ondelete: () => void;
    onmove: (target: ProjectDoc) => void;
  }

  let { project, pinned, showHistory, archived, ontogglepin, onhistory, onarchive, onrestore, onduplicate, ondelete, onmove }: Props = $props();

  let showActionsMenu = $state(false);
  let menuTriggerEl = $state<HTMLButtonElement>()!;
  let menuPanelEl = $state<HTMLDivElement>()!;
  function onWindowClick(e: MouseEvent) {
    if (!showActionsMenu) return;
    const t = e.target as Node;
    if (menuTriggerEl?.contains(t) || menuPanelEl?.contains(t) || moveListEl?.contains(t)) return;
    showActionsMenu = false;
  }

  // "Move to project" opens its list beside the menu. The panel scrolls and
  // would clip it, so it is fixed to the window, kept inside it, and closes
  // when the panel scrolls or the window resizes.
  let moveItemEl = $state<HTMLButtonElement>()!;
  let moveListEl = $state<HTMLDivElement>()!;
  let movePlace = $state.raw<{ left: number; top: number } | null>(null);
  const MOVE_GAP = 6, MOVE_EDGE = 12;
  async function toggleMoveList() {
    if (movePlace) { movePlace = null; return; }
    const row = moveItemEl.getBoundingClientRect(), menu = menuPanelEl.getBoundingClientRect();
    movePlace = { left: menu.left, top: row.top - MOVE_GAP };
    await tick();
    if (!moveListEl || !movePlace) return;
    const titleBar = parseFloat(getComputedStyle(document.body).getPropertyValue('--chrome-top')) || 0;
    const top = Math.min(movePlace.top, window.innerHeight - moveListEl.offsetHeight - MOVE_EDGE);
    movePlace = {
      left: Math.max(MOVE_EDGE, menu.left - moveListEl.offsetWidth - MOVE_GAP),
      top: Math.max(titleBar + MOVE_EDGE, top),
    };
    (moveListEl.querySelector<HTMLElement>('[aria-pressed="true"]') ?? moveListEl.querySelector('button'))?.focus();
  }
  export function closeMoveList() { movePlace = null; }

  /** Takes an Escape if the menu or its project list is open; true when it did. */
  export function escape(): boolean {
    // The project list closes first, back to its menu row.
    if (movePlace) { movePlace = null; moveItemEl?.focus(); return true; }
    if (showActionsMenu) { showActionsMenu = false; menuTriggerEl?.focus(); return true; }
    return false;
  }

  function pick(action: () => void) { showActionsMenu = false; action(); }

  watch(() => showActionsMenu, () => { if (!showActionsMenu) movePlace = null; });
  let projectGroups = $derived(groupProjects($spaces, $projects));
</script>

<svelte:window onclick={onWindowClick} onresize={closeMoveList} />

<div class="menu-wrap">
  <button type="button" class="menu-trigger" bind:this={menuTriggerEl} onclick={() => showActionsMenu = !showActionsMenu} aria-label="More actions" aria-expanded={showActionsMenu}>
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="3" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="13" cy="8" r=".9"/></svg>
  </button>
  {#if showActionsMenu}
    <div class="actions-menu glass pop" bind:this={menuPanelEl} in:fly={popIn} out:fly={popOut}>
      <button type="button" class="menu-item" onclick={() => pick(ontogglepin)}>
        <PinStar size={14} filled={pinned} stroked />
        {pinned ? 'Unpin' : 'Pin to top'}
      </button>
      <button type="button" class="menu-item" onclick={() => pick(onhistory)}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.history}</svg>
        {showHistory ? 'Hide history' : 'Show history'}
      </button>
      <button type="button" class="menu-item" onclick={() => pick(archived ? onrestore : onarchive)}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.archive}</svg>
        {archived ? 'Restore from archive' : 'Archive'}
      </button>
      {#if $projects.length > 1}
        <button type="button" class="menu-item" class:open={movePlace} bind:this={moveItemEl} aria-expanded={!!movePlace} onclick={toggleMoveList}>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.moveTo}</svg>
          Move to project
          <svg class="menu-more" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
        </button>
      {/if}
      <button type="button" class="menu-item" onclick={() => pick(onduplicate)}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.copy}</svg>
        Duplicate
      </button>
      <div class="menu-divider"></div>
      <button type="button" class="menu-item menu-item-danger" onclick={() => pick(ondelete)}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.trash}</svg>
        Delete
      </button>
    </div>
  {/if}
  {#if movePlace}
    <div class="move-list glass pop" bind:this={moveListEl} role="group" aria-label="Move to project" style:left="{movePlace.left}px" style:top="{movePlace.top}px">
      {#each projectGroups as g (g.id)}
        {#if g.name}<div class="move-space"><i style:background={g.dot}></i><span>{g.name}</span></div>{/if}
        {#each g.items as p (p._id)}
          <button type="button" class="menu-item" aria-pressed={p._id === project._id} onclick={() => pick(() => onmove(p))}>
            <span class="move-name">{p.name}</span>
            {#if p._id === project._id}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>{/if}
          </button>
        {/each}
      {/each}
    </div>
  {/if}
</div>

<style>
  /* Copied from CardDetail, not shared through :global: a :global() element
     selector would also reach nested components' buttons. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong); cursor: pointer;
    background: var(--surface); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }

  .menu-wrap { position: relative; }
  .menu-trigger {
    display: flex; align-items: center; justify-content: center;
    width: 30px; height: 30px; padding: 0; flex-shrink: 0; border-radius: var(--radius-sm);
    background: none; border: none; color: var(--faint);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .menu-trigger:hover { background: var(--hover); color: var(--text); }
  .actions-menu {
    position: absolute; top: calc(100% + 6px); right: 0;
    width: 200px; border-radius: var(--r-l);
    padding: .35rem; display: flex; flex-direction: column; z-index: 10;
  }
  .menu-item {
    display: flex; align-items: center; gap: 9px;
    background: none; border: none; border-radius: var(--r-m);
    padding: .42rem .6rem; font-size: var(--fs-m); font-weight: 500;
    color: var(--text); cursor: pointer; text-align: left;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .menu-item:hover, .menu-item.open { background: var(--hover); }
  .menu-more { margin-left: auto; }
  .move-list {
    position: fixed; z-index: 11; width: 220px; max-height: min(420px, calc(100vh - 72px)); overflow-y: auto;
    border-radius: var(--r-l); padding: .35rem; display: flex; flex-direction: column;
  }
  .move-list .menu-item { flex-shrink: 0; }
  .move-space { display: flex; align-items: center; gap: 7px; flex-shrink: 0; padding: .35rem .6rem .1rem; font-size: var(--fs-s); font-weight: 600; color: var(--faint); }
  .move-space i { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .move-space span, .move-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .move-name { flex: 1; }
  .menu-item svg { flex-shrink: 0; color: var(--muted); }
  .menu-divider { height: 1px; background: var(--line); margin: .3rem .35rem; }
  .menu-item-danger { color: var(--danger); }
  .menu-item-danger svg { color: var(--danger); }
  .menu-item-danger:hover { background: var(--overdue-bg); }
</style>
