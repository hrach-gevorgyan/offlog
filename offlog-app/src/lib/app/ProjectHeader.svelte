<script lang="ts">
  import { ICON } from '../shared/iconPaths';
  import { soften } from '../tagColors';
  import type { CustomFieldDef, ProjectDoc, SpaceDoc, TaskDoc } from '../types';
  import type { CustomFieldFilter } from '../utils';
  import type { View } from './router.svelte';

  // The open project's header: breadcrumb, title, search, Board filters, print,
  // notes and the Board/List switch. `Desktop` is the lazily loaded desktop
  // chunk (desktopViews.ts); a static import of FilterBar would pull it into
  // the main bundle.
  let {
    Desktop, project, space, tasks, allTags, customFields, currentView, canPrint, hasNote, notesOpen,
    search = $bindable(), filterCol = $bindable(), filterPrio = $bindable(), filterTag = $bindable(), customFieldFilters = $bindable(),
    onmenu, onsearch, onprint, onnotes, onview,
  }: {
    Desktop: typeof import('../desktop/desktopViews');
    project: ProjectDoc;
    space: SpaceDoc | undefined;
    tasks: TaskDoc[];
    allTags: string[];
    customFields: CustomFieldDef[];
    currentView: View;
    canPrint: boolean;
    hasNote: boolean;
    notesOpen: boolean;
    search: string;
    filterCol: string;
    filterPrio: number;
    filterTag: string;
    customFieldFilters: CustomFieldFilter[];
    onmenu: () => void;
    onsearch: () => void;
    onprint: () => void;
    onnotes: () => void;
    onview: (v: View) => void;
  } = $props();

  const ICONS: Record<View, string> = {
    kanban: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="4" height="11" rx="1"/><rect x="6.5" y="2.5" width="4" height="7" rx="1"/><rect x="11.5" y="2.5" width="3" height="9" rx="1"/></svg>',
    list:   `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON.listView}</svg>`,
  };

  const VIEWS: { key: View; label: string }[] = [
    { key: 'kanban', label: 'Board' },
    { key: 'list',   label: 'List' },
  ];
</script>

<div class="fluid-stage">
<header class="board-header fluid fluid-panel view-head" class:beside-notes={notesOpen}>
  <button class="hamburger" onclick={onmenu} aria-label="Menu">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">{@html ICON.menu}</svg>
  </button>

  <div class="title-block">
    {#if space}
      <div class="breadcrumb">
        <span class="bc-dot" style="background:{soften(space.color)}"></span>
        {space.name}
      </div>
    {/if}
    <!-- Focusable from script only: where the keyboard lands on arriving. -->
    <h1 class="board-title" tabindex="-1">{project.name}</h1>
  </div>

  <div class="spacer"></div>

  <div class="search-filter-group">
    <!-- One button and one modal either way: GlobalSearch folds
         search and commands together. List view has its own local
         "Search tasks…" box in its toolbar, so there this button is
         labelled "Commands and search" with a distinct icon to avoid
         reading as a second search; Kanban (no local search box)
         keeps the plain search framing. -->
    <button
      class="search-btn cmd-entry"
      onclick={onsearch}
      title={currentView === 'list' ? 'Commands and search (Ctrl+K)' : 'Search (Ctrl+K)'}
      aria-label={currentView === 'list' ? 'Commands and search (Ctrl+K)' : 'Search (Ctrl+K)'}
    >
      {#if currentView === 'list'}
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">{@html ICON.palette}</svg>
      {:else}
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <circle cx="6.5" cy="6.5" r="4.5"/><line x1="10.5" y1="10.5" x2="14" y2="14"/>
        </svg>
      {/if}
    </button>
    {#if currentView === 'kanban'}
      <span class="search-filter-divider"></span>
      <Desktop.FilterBar compact {project} {allTags} {tasks} {customFields} bind:search bind:filterCol bind:filterPrio bind:filterTag bind:customFieldFilters />
    {/if}
    {#if canPrint}
      <button class="search-btn" onclick={onprint} title="Print (Ctrl+P)" aria-label="Print (Ctrl+P)">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.print}</svg>
      </button>
    {/if}
    <button class="search-btn notes-btn" class:has={hasNote} class:open={notesOpen} class:is-selected={notesOpen} aria-pressed={notesOpen} onclick={onnotes} title={hasNote ? 'Notes' : 'Notes (empty)'} aria-label={hasNote ? 'Notes' : 'Notes, empty'}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.note}</svg>
    </button>
  </div>

  <div class="view-seg">
    {#each VIEWS as v}
      <!-- aria-label, not just the visible .view-label span -- that
           span is display:none on mobile (icon-only there), which
           removes it from the accessible-name computation too, so
           without it the button has no accessible name at all
           once collapsed. -->
      <button class="view-btn" class:active={currentView === v.key} class:is-selected={currentView === v.key} aria-pressed={currentView === v.key} onclick={() => onview(v.key)} aria-label={v.label} title={v.label}>
        {@html ICONS[v.key]}
        <span class="view-label" aria-hidden="true">{v.label}</span>
      </button>
    {/each}
  </div>
</header>
</div>

<style>
  .board-header {
    display: flex; align-items: center; gap: 16px;
    padding: 16px 24px 6px;
    border-bottom: 1px solid var(--border); flex-shrink: 0;
  }
  /* Fluid: a floating glass panel over a faint light of the space color. */
  /* Stage, panel, surface and blur come from app.css (.fluid-stage, .fluid-panel, .glass). */
  .board-header.fluid { border-bottom: none; }

  /* Hamburger — hidden on desktop, shown on mobile. Also in App.svelte (the
     empty state): other views have their own .hamburger, so no :global(). */
  .hamburger {
    display: none;
    background: none; border: none; cursor: pointer;
    color: var(--text); padding: 4px; border-radius: var(--r-s);
    flex-shrink: 0; align-items: center; justify-content: center;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .hamburger:hover { background: var(--hover); }

  /* Crowded (Notes open in a small window), the name keeps a few letters. */
  .title-block { min-width: 6rem; }
  .breadcrumb {
    display: flex; align-items: center; gap: 6px;
    font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .06em;
    text-transform: uppercase; color: var(--faint); margin-bottom: 3px;
  }
  .bc-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
  .board-title {
    margin: 0; font-size: var(--fs-t); font-weight: 700; letter-spacing: -.015em;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  .spacer { flex: 1; }

  /* Board and List start close under it, with 8px of their own. */
  .fluid-stage { padding-bottom: 0; }
  /* Centred on the project's name, not on it and the space above it together. */
  .board-header > .search-filter-group, .board-header > .view-seg { align-self: flex-end; margin-bottom: -2px; }
  /* Search + Filters on one rail (app.css --rail-bg), like .view-seg. */
  .search-filter-group { display: inline-flex; align-items: center; height: 34px; box-sizing: border-box; padding: 3px; gap: 2px; border-radius: 11px; background: var(--rail-bg); flex-shrink: 0; }
  .search-filter-divider { width: 1px; height: 14px; background: var(--border-strong); flex-shrink: 0; }
  .search-btn {
    display: flex; align-items: center; justify-content: center;
    height: 26px; box-sizing: border-box;
    background: none; border: none;
    border-radius: 8px; padding: 0 8px; cursor: pointer;
    color: var(--muted);
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
    flex-shrink: 0;
  }
  .search-btn:hover { color: var(--text); background: var(--rail-hover); }
  /* Pale while empty, dark once something is written. */
  .notes-btn:not(.has, :hover) { color: var(--faint); }
  .notes-btn.has { color: var(--text); }
  .notes-btn.open { background: var(--surface); }

  .view-seg { display: inline-flex; align-items: center; height: 34px; box-sizing: border-box; padding: 3px; gap: 2px; border-radius: 11px; background: var(--rail-bg); flex-shrink: 0; }
  .view-btn {
    display: flex; align-items: center; justify-content: center; gap: 7px;
    height: 26px; box-sizing: border-box;
    border: none; cursor: pointer; font-family: inherit; font-size: var(--fs-s);
    font-weight: 600; padding: 0 10px; border-radius: 8px;
    background: transparent; color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  /* A white pill on the rail; .is-selected adds the glow. */
  .view-btn.active { background: var(--surface); color: var(--text); }
  .view-btn:not(.active):hover { color: var(--text); background: var(--rail-hover); }

  /* Open notes take the width the project's name needs: the buttons give up
     their words first (each keeps its tooltip and spoken name). */
  @media (max-width: 1200px) {
    .board-header.beside-notes { gap: 8px; padding-inline: 16px; }
    .beside-notes .view-label { display: none; }
  }

  /* Second condition mirrors Sidebar.svelte's own: a phone in landscape needs
     the same off-canvas hamburger even though its width often exceeds 768px. */
  @media (max-width: 768px), (max-height: 500px) and (orientation: landscape) {
    .hamburger { display: flex; }
    .board-header { padding: 12px 16px 10px; gap: 10px; }
    .board-title { font-size: var(--fs-xl); }
    .breadcrumb { display: none; }
    .view-label { display: none; }
    .view-btn { padding: 0 9px; }
  }
</style>
