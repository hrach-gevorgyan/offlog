<script lang="ts">
  import { needsInput } from '../shared/needsInput';
  let filterNameEl = $state<HTMLInputElement>();
  import { watch } from '../watch.svelte';
  // Shared by List and Board. Saved filters belong to the project, not the
  // view, so a filter saved from List also appears in the Board's popover.
  import type { ProjectDoc, TaskDoc, CustomFieldDef, SavedFilterDoc } from '../types';
  import { getSavedFilters, moveLocalSavedFilters, putSavedFilter, removeSavedFilter } from '../shared/savedFilters';
  import { subscribe } from '../db';
  import { showError } from '../store';
  import type { CustomFieldFilter } from '../utils';
  import { PRIORITY_COLOR as PRIO_COLOR } from '../constants';
  import { offerUndo } from '../undoToast';
  import { fmtDay, dayOf } from '../utils';

  // Explicit tuple type, declared outside the {#each}: inline, TS widens it
  // to (string | number)[][], which silently degrades the filterPrio
  // assignment and the PRIO_COLOR index below to `any`.
  const PRIO_CHIPS: [number, string][] = [[0, 'All'], [1, 'Low'], [2, 'Medium'], [3, 'High']];
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { popIn, popOut } from '../motion';
  import CustomSelect from './CustomSelect.svelte';

  // Each row's field dropdown excludes fields already chosen in another
  // row (plus itself, so its own current value stays selectable) --
  // filtering the same field twice at once is never meaningful.
  function fieldOptionsFor(rowIdx: number) {
    const usedElsewhere = new Set(customFieldFilters.filter((_, i) => i !== rowIdx).map(f => f.fieldId).filter(Boolean));
    return [{ value: '', label: 'Choose a field…' }, ...customFields.filter(f => !usedElsewhere.has(f.id)).map(f => ({ value: f.id, label: f.name }))];
  }
  function fieldValueOptionsFor(fieldId: string) {
    if (!fieldId) return [];
    // A date reads as every other date does, never as 2026-12-23.
    const dateField = customFields.find(f => f.id === fieldId)?.type === 'date';
    return [{ value: '', label: 'Any value' }, ...[...new Set(
      tasks.map(t => t.custom_values?.[fieldId]).filter((v): v is string | number => v !== undefined && v !== null && v !== '')
    )].map(v => ({ value: String(v), label: dateField && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fmtDay(dayOf(String(v)), { year: true }) : String(v) }))];
  }
  function addFieldFilter() { customFieldFilters = [...customFieldFilters, { fieldId: '', value: '' }]; }
  function removeFieldFilter(i: number) { customFieldFilters = customFieldFilters.filter((_, idx) => idx !== i); }
  // A value chosen under a previously-selected field wouldn't mean
  // anything once the field itself changes.
  function onFieldFilterFieldChange(i: number, fieldId: string) {
    customFieldFilters = customFieldFilters.map((f, idx) => idx === i ? { fieldId, value: '' } : f);
  }
  interface Props {
    project: ProjectDoc;
    allTags?: string[];
    search?: string;
    filterCol?: string;
    filterPrio?: number;
    filterTag?: string;
    customFields?: CustomFieldDef[];
    // Only for the values a chosen field really has, as allTags is for tags.
    tasks?: TaskDoc[];
    // Every row must match, on top of Status, Tag and Priority.
    customFieldFilters?: CustomFieldFilter[];
    // Icon-only, no "Filters" text label — for tight icon-button pills
    // (App.svelte's board header) rather than List's roomier toolbar row.
    compact?: boolean;
  }

  let {
    project,
    allTags = [],
    search = $bindable(''),
    filterCol = $bindable(''),
    filterPrio = $bindable(0),
    filterTag = $bindable(''),
    customFields = [],
    tasks = [],
    customFieldFilters = $bindable([]),
    compact = false
  }: Props = $props();

  let showFilterMenu = $state(false);
  let newFilterName = $state('');
  // Fixed-position, computed from the button's rect on open — not
  // absolute-anchored to an ancestor. ListView's .list-panel and a short
  // Board can both be shorter than the popover, and their
  // `overflow: hidden`/auto would clip its bottom half.
  let menuPos = $state.raw({ top: 0, left: 0 });
  const MENU_WIDTH = 280;
  function toggleFilterMenu(e: MouseEvent) {
    if (!showFilterMenu) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      menuPos = { top: r.bottom + 6, left: Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)) };
    }
    showFilterMenu = !showFilterMenu;
  }

  // customFieldFilters is optional: older saved filters may not have it.
  // Absent means "no custom-field filters".
  // Loaded per project, and again whenever a change arrives (another
  // device's filter, a restore). A slow load for a project already left is dropped.
  let savedFilters = $state.raw<SavedFilterDoc[]>([]);
  async function loadSaved(id: string) {
    try { const list = await getSavedFilters(id); if (id === project._id) savedFilters = list; }
    catch { /* the list stays as it was; the next change reloads it */ }
  }
  onMount(() => subscribe(() => loadSaved(project._id)));

  async function saveCurrentFilter() {
    const name = newFilterName.trim();
    if (!name) return;
    try {
      savedFilters = await putSavedFilter(project._id, { name, search, filterCol, filterPrio, filterTag, customFieldFilters });
      newFilterName = '';
    } catch {
      showError('Could not save the filter. Please try again.');
    }
  }

  function applySavedFilter(f: SavedFilterDoc) {
    search = f.search; filterCol = f.filterCol; filterPrio = f.filterPrio; filterTag = f.filterTag;
    customFieldFilters = f.customFieldFilters ?? [];
    showFilterMenu = false;
    document.querySelector<HTMLElement>('.filter-menu-wrap > button')?.focus();
  }

  // At once, with Undo: one click on the × is easy to make by mistake.
  async function deleteSavedFilter(f: SavedFilterDoc) {
    const projectId = project._id;
    try { savedFilters = await removeSavedFilter(projectId, f.name); }
    catch { showError('Could not delete the filter. Please try again.'); return; }
    offerUndo(`filter-delete:${projectId}:${f.name}`, `Deleted filter "${f.name}"`, async () => {
      const list = await putSavedFilter(projectId, f);
      if (projectId === project._id) savedFilters = list;
    }, true);
  }

  function clearFilters() { search = ''; filterCol = ''; filterPrio = 0; filterTag = ''; customFieldFilters = []; }

  function onWindowClick(e: MouseEvent) {
    if (!showFilterMenu) return;
    // e.target isn't guaranteed to be an Element (e.g. a synthetically
    // dispatched click can target `document` itself), and .closest() only
    // exists on Element — guard instead of assuming, since this fires on
    // every window click.
    // Clear filters removes its own button before the click gets here.
    if (e.target instanceof Node && !e.target.isConnected) return;
    if (!(e.target instanceof Element) || !e.target.closest('.filter-menu-wrap')) showFilterMenu = false;
  }
  function onMenuKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !showFilterMenu || e.defaultPrevented) return;
    e.preventDefault();
    showFilterMenu = false;
    document.querySelector<HTMLElement>('.filter-menu-wrap > button')?.focus();
  }
  let statusOptions = $derived([{ value: '', label: 'All statuses' }, ...project.columns.map(col => ({ value: col.id, label: col.name }))]);
  let tagOptions = $derived([{ value: '', label: 'All tags' }, ...allTags.map(t => ({ value: t, label: t }))]);
  let canAddFieldFilter = $derived(customFieldFilters.length < customFields.length);
  let projectId = $derived(project._id);
  watch(() => projectId, () => void moveLocalSavedFilters(projectId).then(() => loadSaved(projectId)));
  let activeFilters = $derived((search ? 1 : 0) + (filterCol ? 1 : 0) + (filterPrio ? 1 : 0) + (filterTag ? 1 : 0)
    + customFieldFilters.filter(f => f.fieldId && f.value).length);
</script>

<svelte:window onclick={onWindowClick} onkeydown={onMenuKey} />

<div class="filter-menu-wrap">
  <button class="action-btn" class:compact class:active={activeFilters > 0 || showFilterMenu} onclick={(e) => { e.stopPropagation(); toggleFilterMenu(e); }} aria-expanded={showFilterMenu} aria-label="Filters" title="Filters">
    <svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M1 2h12L8.5 7.5v4L5.5 13v-5.5z"/>
    </svg>
    {#if !compact}<span class="action-label">Filters</span>{/if}
    {#if activeFilters > 0}<span class="filter-count">{activeFilters}</span>{/if}
  </button>
  {#if showFilterMenu}
    <div class="col-menu filter-menu glass pop" style="top:{menuPos.top}px; left:{menuPos.left}px;" in:fly={popIn} out:fly={popOut}>
      <!-- List has its own search box; the Board shows what it left on. -->
      {#if compact && search}
        <div class="menu-label">Search</div>
        <div class="filter-row">
          <span class="searching">“{search}”</span>
          <button class="filter-del-btn" onclick={() => search = ''} aria-label="Clear search">×</button>
        </div>
      {/if}
      <div class="menu-label">Status</div>
      <CustomSelect options={statusOptions} bind:value={filterCol} />

      {#if allTags.length}
        <div class="menu-label">Tag</div>
        <CustomSelect options={tagOptions} bind:value={filterTag} />
      {/if}

      {#if customFields.length}
        <div class="menu-label">Fields</div>
        {#each customFieldFilters as f, i}
          <div class="field-filter-row">
            <div class="field-filter-selects">
              <CustomSelect options={fieldOptionsFor(i)} value={f.fieldId} onchange={(v) => onFieldFilterFieldChange(i, v)} />
              {#if f.fieldId}
                <CustomSelect options={fieldValueOptionsFor(f.fieldId)} value={f.value} onchange={(v) => customFieldFilters = customFieldFilters.map((x, j) => j === i ? { ...x, value: v } : x)} />
              {/if}
            </div>
            <button class="field-filter-remove" onclick={() => removeFieldFilter(i)} aria-label="Remove this field filter">×</button>
          </div>
        {/each}
        {#if canAddFieldFilter}
          <button class="add-field-filter-btn" onclick={addFieldFilter}>+ Add field filter</button>
        {/if}
      {/if}

      <div class="menu-label">Priority</div>
      <div class="prio-chips" role="group" aria-label="Priority">
        {#each PRIO_CHIPS as [v, label]}
          <button class="prio-chip" class:active={filterPrio === v} aria-pressed={filterPrio === v} onclick={() => filterPrio = filterPrio === v ? 0 : v}>
            {#if v !== 0}<span class="chip-dot" style="background:{PRIO_COLOR[v]}"></span>{/if}
            {label}
          </button>
        {/each}
      </div>

      {#if activeFilters > 0}
        <button class="clear-all" onclick={clearFilters}>Clear filters ({activeFilters})</button>
      {/if}

      {#if activeFilters > 0 || savedFilters.length}<div class="menu-divider"></div>{/if}
      {#if savedFilters.length}
        <div class="menu-label">Saved filters</div>
        <div class="filter-list">
          {#each savedFilters as f (f.name)}
            <div class="filter-row">
              <button class="filter-apply-btn" onclick={() => applySavedFilter(f)}>{f.name}</button>
              <button class="filter-del-btn" onclick={() => deleteSavedFilter(f)} aria-label="Delete filter {f.name}">×</button>
            </div>
          {/each}
        </div>
      {/if}
      {#if activeFilters > 0}
        <div class="menu-label">Save this filter</div>
        <div class="filter-save-row">
          <input class="filter-name-input" bind:this={filterNameEl} bind:value={newFilterName} placeholder="Name this filter…" onkeydown={(e) => { if (e.key === 'Enter') saveCurrentFilter(); }} />
          <button class="filter-save-btn" use:needsInput={{ why: !newFilterName.trim() && 'Name the filter first', field: () => filterNameEl }} onclick={saveCurrentFilter}>Save</button>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .filter-menu-wrap { position: relative; }
  .action-btn {
    position: relative;
    display: flex; align-items: center; justify-content: center; gap: 5px;
    height: 26px; box-sizing: border-box;
    background: none; border: none; border-radius: 8px;
    color: var(--muted); font-size: var(--fs-s); font-weight: 500;
    padding: 0 10px; cursor: pointer; white-space: nowrap;
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .action-btn.compact { padding: 0 8px; }
  .action-btn:hover { color: var(--text); background: var(--rail-hover); }
  .action-btn.active { color: var(--text); background: var(--sel-fill); box-shadow: var(--sel-ring); }
  .filter-count {
    position: absolute; top: -3px; right: -3px;
    min-width: 14px; height: 14px; padding: 0 3px;
    display: flex; align-items: center; justify-content: center;
    background: var(--accent); color: var(--on-accent);
    border-radius: var(--r-s); font-size: var(--fs-2xs); font-weight: 700; line-height: 1;
  }

  /* The same quiet headings as Settings' sections. */
  .menu-label { font-size: var(--fs-s); font-weight: 600; color: var(--faint); padding: 8px 4px 3px; }
  .menu-divider { height: 1px; background: var(--line); margin: .4rem .35rem 0; }
  .col-menu {
    position: fixed; z-index: 210;
    border-radius: var(--r-l); padding: .35rem .5rem .5rem; min-width: 150px;
    display: flex; flex-direction: column; gap: 2px;
    max-height: min(70vh, 420px); overflow-y: auto;
  }

  /* Soft pills on one track, the picked one lifted with the glow: the same
     priority switch as the task editor's. */
  /* The task window's pills: no track, round outlined fields. */
  .filter-menu :global(.custom-select .cs-trigger) { background: none; border-color: var(--glass-edge); border-radius: 999px; height: 32px; padding: 0 12px; font-size: var(--fs-s); }
  .filter-menu :global(.custom-select .cs-trigger:hover) { border-color: var(--glass-edge-hover); }
  .prio-chips { display: inline-flex; gap: 4px; }
  .prio-chip {
    display: flex; align-items: center; gap: 5px;
    border: 0; border-radius: 999px; background: none; color: var(--muted);
    font-size: var(--fs-s); font-weight: 600; height: 28px; padding: 0 10px;
    cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .prio-chip:hover { background: var(--rail-hover); color: var(--text); }
  .prio-chip.active, .prio-chip.active:hover { background: var(--pick-fill); color: var(--pick-ink); box-shadow: none; }
  /* The fill and glow barely show under High contrast and vanish under
     Windows contrast themes, so the picked pill also gets an outline. */
  :global(body.high-contrast) .prio-chip.active { outline: 2px solid var(--text); outline-offset: -2px; }
  @media (forced-colors: active) { .prio-chip.active { outline: 2px solid Highlight; outline-offset: -2px; } }
  .chip-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }

  /* One row per active custom-field filter: field select on top, its value
     select below once a field is chosen, remove button on the right edge. */
  .field-filter-row { display: flex; align-items: flex-start; gap: 4px; margin-bottom: 2px; }
  .field-filter-selects { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .field-filter-remove {
    flex-shrink: 0; background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-l); line-height: 1;
    padding: .3rem .3rem; border-radius: var(--r-s); margin-top: 2px;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .field-filter-remove:hover { color: color-mix(in srgb, var(--danger) 82%, var(--text)); background: color-mix(in srgb, var(--danger) 10%, transparent); }
  .add-field-filter-btn {
    width: 100%; text-align: left; background: none; border: none; cursor: pointer;
    color: var(--muted); font-size: var(--fs-s); font-weight: 600;
    padding: .3rem .25rem; margin-top: 2px;
    transition: color var(--dur-hover) var(--ease-hover);
  }
  .add-field-filter-btn:hover { color: var(--text); }

  .clear-all {
    width: 100%;
    background: var(--field-bg); border: 1px solid transparent; border-radius: var(--r-s);
    color: var(--muted); font-size: var(--fs-xs); padding: 5px 10px; cursor: pointer;
    transition: color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .clear-all:hover { color: var(--danger); border-color: var(--danger); }

  .filter-menu { width: 280px; min-width: 0; }
  .filter-save-row { display: flex; gap: 6px; padding: 2px; }
  .filter-name-input {
    flex: 1; min-width: 0; font-size: var(--fs-s); height: 32px; padding: 0 12px;
    border: 1px solid var(--glass-edge); border-radius: 999px; background: none; color: var(--text);
  }
  /* Settings' Done pill: outlined, a shade stronger, never a solid block. */
  .filter-save-btn {
    background: color-mix(in srgb, var(--text) 7%, transparent); color: var(--text);
    border: 1px solid color-mix(in srgb, var(--text) 24%, transparent); border-radius: 999px;
    height: 32px; padding: 0 14px; font-size: var(--fs-s); font-weight: 600; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .filter-save-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--text) 11%, transparent); border-color: color-mix(in srgb, var(--text) 34%, transparent); }
  .filter-save-btn:disabled { opacity: .45; cursor: default; }
  .filter-list { display: flex; flex-direction: column; gap: 1px; margin-top: 6px; }
  .filter-row { display: flex; align-items: center; gap: 4px; }
  .filter-apply-btn {
    flex: 1; text-align: left; background: none; border: none; cursor: pointer;
    padding: .42rem .6rem; border-radius: var(--r-m); font-size: var(--fs-s); font-weight: 500; color: var(--text);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .filter-apply-btn:hover { background: var(--hover); }
  .filter-del-btn {
    background: none; border: none; cursor: pointer; color: var(--faint);
    font-size: var(--fs-m); padding: .2rem .4rem; border-radius: var(--r-s); flex-shrink: 0;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .filter-del-btn:hover { color: color-mix(in srgb, var(--danger) 82%, var(--text)); background: color-mix(in srgb, var(--danger) 10%, transparent); }
  .searching { flex: 1; min-width: 0; padding: 0 .5rem; font-size: var(--fs-s); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  @media (max-width: 600px) {
    .action-label { display: none; }
  }
</style>
