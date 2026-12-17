<script lang="ts">
  import { tick } from 'svelte';
  import { ICON } from '../../shared/iconPaths';
  import type { ProjectDoc, TaskDoc, CustomFieldDef } from '../../types';
  import type { CustomFieldFilter } from '../../utils';
  import FilterBar from '../FilterBar.svelte';
  import type { ColKey } from './listColumns';
  import { holdMenu } from '../openPanels';

  interface Props {
    project: ProjectDoc;
    tasks: TaskDoc[];
    allTags: string[];
    customFields: CustomFieldDef[];
    search: string;
    filterCol: string;
    filterPrio: number;
    filterTag: string;
    customFieldFilters: CustomFieldFilter[];
    showArchived: boolean;
    archivedCount: number;
    selectionMode: boolean;
    pinnedFirst: boolean;
    cols: Record<ColKey, boolean>;
    colOrder: ColKey[];
    colLabel: (key: ColKey) => string;
    searchWidth: number | null;
    /** The list is narrower than the window says (Notes open beside it). */
    narrow?: boolean;
    searchEl?: HTMLElement;
    ontoggleselection: () => void;
    ontogglepinned: () => void;
    ontogglecol: (key: ColKey) => void;
    onreorder: (order: ColKey[]) => void;
  }
  let {
    project, tasks, allTags, customFields,
    search = $bindable(), filterCol = $bindable(), filterPrio = $bindable(), filterTag = $bindable(), customFieldFilters = $bindable(),
    showArchived = $bindable(), archivedCount, selectionMode, pinnedFirst, cols, colOrder, colLabel, searchWidth, narrow = false, searchEl = $bindable(),
    ontoggleselection, ontogglepinned, ontogglecol, onreorder
  }: Props = $props();

  let showColMenu = $state(false);
  let colMenuPos = $state.raw({ top: 0, left: 0, maxHeight: 520 });
  // Clear of the window's bottom and the floating + button there: a longer
  // list scrolls inside the menu.
  const FAB_ROOM = 84;
  function openColMenu(e: MouseEvent) {
    if (!showColMenu) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const menuWidth = 190;
      const top = r.bottom + 6;
      colMenuPos = { top, left: Math.max(8, Math.min(r.right - menuWidth, window.innerWidth - menuWidth - 8)), maxHeight: Math.max(120, window.innerHeight - top - FAB_ROOM) };
    }
    showColMenu = !showColMenu;
  }

  // The same order as dragging a column's header, without the drag.
  async function moveCol(e: MouseEvent, i: number, dir: -1 | 1) {
    const btn = e.currentTarget as HTMLButtonElement, next = [...colOrder];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    onreorder(next);
    await tick();
    (btn.disabled ? btn.parentElement?.querySelector<HTMLElement>('button:not(:disabled)') : btn)?.focus();
  }

  function onWindowClick(e: MouseEvent) {
    const t = e.target as HTMLElement;
    if (showColMenu && !t.closest('.col-menu-wrap')) showColMenu = false;
  }
  function onMenuKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !showColMenu || e.defaultPrevented) return;
    e.preventDefault();
    showColMenu = false;
    document.querySelector<HTMLElement>('.col-menu-wrap > button')?.focus();
  }
</script>

<svelte:window onclick={onWindowClick} onkeydown={onMenuKey} />

<!-- One guaranteed-single-row strip at every viewport width: a flexible
     search box plus three fixed-size buttons (Filters / Archived / View).
     Every filter control lives inside the Filters popover, whose button
     carries a count badge so active filters stay visible. -->
<div class="toolbar" class:narrow>
    <div class="search-box" bind:this={searchEl} style:width={searchWidth ? `${searchWidth}px` : null}>
      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <circle cx="6.5" cy="6.5" r="4.5"/><line x1="10" y1="10" x2="14" y2="14"/>
      </svg>
      <input class="search-input" bind:value={search} placeholder="Search tasks…" />
      {#if search}<button class="clear-x" onclick={() => search = ''} aria-label="Clear search">×</button>{/if}
    </div>

  <div class="toolbar-actions">
    <FilterBar {project} {allTags} {tasks} {customFields} bind:search bind:filterCol bind:filterPrio bind:filterTag bind:customFieldFilters />

    <button class="action-btn" class:active={showArchived} aria-pressed={showArchived} onclick={() => showArchived = !showArchived} aria-label="Show archived tasks ({archivedCount})" title="Show archived tasks">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.archive}</svg>
      <span class="action-label">Archived{#if archivedCount > 0}{' · '}{archivedCount}{/if}</span>
    </button>

    <div class="col-menu-wrap">
      <button class="action-btn" class:active={showColMenu || selectionMode} onclick={openColMenu} aria-expanded={showColMenu} aria-label="View: select rows, order, columns" title="Select rows, pinned first, show or hide columns">
        <svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <line x1="3" y1="3" x2="3" y2="11"/><line x1="7" y1="3" x2="7" y2="11"/><line x1="11" y1="3" x2="11" y2="11"/>
        </svg>
        <span class="action-label">View</span>
      </button>
      {#if showColMenu}
        <!-- Fixed with computed coordinates, not absolute: .list-panel's
             overflow:hidden (for its rounded corners) would clip a tall menu. -->
        <div class="col-menu col-menu--fixed glass pop" {@attach holdMenu} style="top:{colMenuPos.top}px; left:{colMenuPos.left}px; max-height:min(78vh, 520px, {colMenuPos.maxHeight}px);">
          <label class="col-menu-item select-rows-item">
            Select rows
            <button class="toggle-mini" class:on={selectionMode} onclick={ontoggleselection} role="switch" aria-checked={selectionMode} aria-label="Toggle row selection">
              <span class="toggle-mini-knob"></span>
            </button>
          </label>
          <label class="col-menu-item select-rows-item">
            Pinned first
            <button class="toggle-mini" class:on={pinnedFirst} onclick={ontogglepinned} role="switch" aria-checked={pinnedFirst} aria-label="Toggle pinned-first sorting">
              <span class="toggle-mini-knob"></span>
            </button>
          </label>
          <div class="menu-divider"></div>
          {#each colOrder as key, i (key)}
            <div class="col-menu-row">
              <label class="col-menu-item">
                <input type="checkbox" class="col-check" checked={cols[key]} onchange={() => ontogglecol(key)} />
                {colLabel(key)}
              </label>
              <span class="col-order">
                <button disabled={i === 0} onclick={(e) => moveCol(e, i, -1)} title="Earlier" aria-label="Move {colLabel(key)} column earlier">↑</button>
                <button disabled={i === colOrder.length - 1} onclick={(e) => moveCol(e, i, 1)} title="Later" aria-label="Move {colLabel(key)} column later">↓</button>
              </span>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  /* One row at every width, no wrapping or breakpoints: a shrinkable search
     box + three fixed-size buttons ≈ 220px minimum fits a 320px phone.
     Don't add inline controls back into this row without re-checking that. */
  .toolbar {
    position: relative;
    display: flex; flex-wrap: nowrap; align-items: center; gap: 8px;
    border-bottom: 1px solid var(--line); padding: 10px 14px;
  }
  /* Fixed-size at every resolution; tooltips and aria-labels carry the names. */
  .toolbar-actions { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; flex-shrink: 0; }

  .search-box {
    display: flex; align-items: center; gap: 7px;
    background: none; border: 1px solid var(--glass-edge);
    border-radius: 999px; height: 32px; box-sizing: border-box; padding: 0 12px;
    flex: 0 1 auto; width: 280px; min-width: 110px; max-width: 360px;
  }
  /* The input drops its own outline, so the box carries the focus ring. */
  .search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .search-box svg { color: var(--faint); flex-shrink: 0; }
  .search-input {
    border: none; background: none; font-size: var(--fs-m); color: var(--text);
    width: 100%; outline: none; min-width: 0;
  }
  .search-input::placeholder { color: var(--faint); }
  .clear-x {
    background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-m); padding: 0; line-height: 1;
    flex-shrink: 0; transition: color var(--dur-hover) var(--ease-hover);
  }
  .clear-x:hover { color: var(--text); }

  .col-menu-wrap { position: relative; }
  .action-btn {
    position: relative;
    display: flex; align-items: center; justify-content: center; gap: 5px;
    height: 28px; box-sizing: border-box;
    background: none; border: none; border-radius: 999px;
    color: var(--muted); font-size: var(--fs-s); font-weight: 600;
    padding: 0 10px; cursor: pointer; white-space: nowrap;
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .action-btn:hover { color: var(--text); background: var(--rail-hover); }
  .action-btn.active { color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 10%, transparent); }

  .menu-divider { height: 1px; background: var(--line); margin: .3rem .35rem; }
  .col-menu {
    position: absolute; top: calc(100% + 6px); right: 0; z-index: 20;
    border-radius: var(--r-l); padding: .35rem; min-width: 150px;
    display: flex; flex-direction: column; gap: 2px;
    max-height: min(78vh, 520px); overflow-y: auto;
  }
  .col-menu--fixed { position: fixed; right: auto; z-index: 210; width: 190px; }
  .col-menu-item {
    display: flex; align-items: center; gap: 9px;
    padding: .42rem .6rem; border-radius: var(--r-m); font-size: var(--fs-m); font-weight: 500; color: var(--text); cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .col-menu-item:hover { background: var(--hover); }
  .col-menu-row { position: relative; display: flex; }
  .col-menu-row .col-menu-item { flex: 1; min-width: 0; padding-right: 58px; }
  .col-order { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); display: flex; opacity: 0; transition: opacity var(--dur-hover) var(--ease-hover); }
  .col-menu-row:hover .col-order, .col-order:focus-within { opacity: 1; }
  .col-order button { width: 24px; height: 24px; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--muted); font: inherit; font-size: var(--fs-m); line-height: 1; cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover); }
  .col-order button:hover { background: var(--hover); color: var(--text); }
  .col-order button:disabled { opacity: .35; cursor: default; background: none; }
  @media (hover: none) { .col-order { opacity: 1; } }
  /* Drawn, not the browser's box: on is the switches' own fill (--accent)
     with a soft glow; off is a faint ring (3:1, --check-ring). */
  .col-check {
    appearance: none; -webkit-appearance: none; margin: 0; flex-shrink: 0;
    width: 17px; height: 17px; border-radius: 5px; position: relative; cursor: pointer;
    border: 1.5px solid var(--check-ring); background: color-mix(in srgb, var(--text) 3%, transparent);
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .col-menu-item:hover .col-check:not(:checked) { border-color: var(--glass-edge-hover); }
  .col-check:checked {
    background: var(--accent); border-color: var(--accent);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .col-check::after {
    content: ''; position: absolute; left: 4.5px; top: 1px; width: 4px; height: 8.5px;
    border: solid var(--on-accent); border-width: 0 2px 2px 0;
    transform: rotate(45deg) scale(0); transition: transform var(--dur-small) var(--ease-standard);
  }
  .col-check:checked::after { transform: rotate(45deg) scale(1); }
  :global(body.high-contrast) .col-check { border-color: var(--text); }
  .select-rows-item { justify-content: space-between; cursor: default; }
  .select-rows-item:hover { background: none; }

  .toggle-mini {
    width: 30px; height: 17px; border-radius: var(--r-m); border: none; cursor: pointer;
    background: var(--switch-off); position: relative; transition: background var(--dur-hover) var(--ease-hover);
    flex-shrink: 0; padding: 0;
  }
  .toggle-mini.on { background: var(--accent); }
  .toggle-mini-knob {
    position: absolute; top: 2px; left: 2px;
    width: 13px; height: 13px; border-radius: 50%;
    background: var(--toggle-knob); transition: left var(--dur-small) var(--ease-standard); box-shadow: 0 1px 2px rgba(0,0,0,.2);
  }
  .toggle-mini.on .toggle-mini-knob { left: 15px; }

  /* Icon-only too when the list itself is narrow, whatever the window, and
     the search box gives up room before any button is pushed out. */
  .toolbar.narrow :global(.action-label) { display: none; }
  .toolbar.narrow .search-box { min-width: 64px; }

  @media (max-width: 768px) {
    .search-box { max-width: 100%; }
    /* Icon-only on phones: with labels the row's minimum width wouldn't be
       guaranteed to fit a 320px screen. Still the same single row. */
    .action-label { display: none; }
  }
</style>
