<script lang="ts">
  import RowCheck from './RowCheck.svelte';
  import { moveColumn, sortKeyFor, type ColKey } from './listColumns';

  interface Props {
    gridTemplate: string;
    selectionMode: boolean;
    allSelected: boolean;
    sortIcons: Record<string, string>;
    colOrder: ColKey[];
    visibleOrder: ColKey[];
    colLabel: (key: ColKey) => string;
    headEl?: HTMLElement;
    onselectall: () => void;
    onsort: (col: string, additive: boolean) => void;
    onreorder: (order: ColKey[]) => void;
  }
  let { gridTemplate, selectionMode, allSelected, sortIcons, colOrder, visibleOrder, colLabel, headEl = $bindable(), onselectall, onsort, onreorder }: Props = $props();

  // `dragOverCol`/`dragOverSide` draw the insertion edge on the header
  // under the cursor: which side of it the dragged column would land on.
  let dragCol = $state.raw<ColKey | null>(null);
  let dragOverCol = $state.raw<ColKey | null>(null);
  let dragOverSide = $state.raw<'left' | 'right' | null>(null);

  function onColDragOver(e: DragEvent, targetKey: ColKey) {
    if (!dragCol || dragCol === targetKey) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dragOverCol = targetKey;
    dragOverSide = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right';
  }

  function onColDragLeave(targetKey: ColKey) {
    if (dragOverCol === targetKey) { dragOverCol = null; dragOverSide = null; }
  }

  function onColDrop(targetKey: ColKey) {
    const side = dragOverSide;
    dragOverCol = null; dragOverSide = null;
    if (!dragCol || dragCol === targetKey) { dragCol = null; return; }
    onreorder(moveColumn(colOrder, dragCol, targetKey, side));
    dragCol = null;
  }

  const sorted = (col: string) => { const i = sortIcons[col] ?? ''; return i.startsWith('↑') ? ', sorted ascending' : i.startsWith('↓') ? ', sorted descending' : ''; };
  function onColDragEnd() { dragCol = null; dragOverCol = null; dragOverSide = null; }
</script>

<!-- A grid of buttons, not a table, so the order is part of each name. -->
<div class="grid-head" bind:this={headEl} style="grid-template-columns:{gridTemplate}">
  {#if selectionMode}
    <RowCheck head checked={allSelected} label="Select all visible tasks" onclick={onselectall} />
  {/if}
  <span class="head-spacer"></span>
  <button class="th-btn" aria-label="Title{sorted('title')}" title="Click to sort. Shift+click to add as a secondary sort." onclick={(e) => onsort('title', e.shiftKey)}>Title <span class="sort-icon" class:idle={sortIcons.title === '↕'}>{sortIcons.title}</span></button>
  {#each visibleOrder as key (key)}
    {@const sortKey = sortKeyFor(key)}
    <button
      class="th-btn"
      class:drag-over-left={dragOverCol === key && dragOverSide === 'left'}
      class:drag-over-right={dragOverCol === key && dragOverSide === 'right'}
      class:dragging={dragCol === key}
      aria-label="{colLabel(key)}{sortKey ? sorted(sortKey) : ''}"
      draggable="true"
      ondragstart={() => { dragCol = key; }}
      ondragover={(e) => { e.preventDefault(); onColDragOver(e, key); }}
      ondragleave={() => onColDragLeave(key)}
      ondrop={() => onColDrop(key)}
      ondragend={onColDragEnd}
      onclick={(e) => sortKey && onsort(sortKey, e.shiftKey)}
      title={sortKey ? 'Drag to reorder. Click to sort. Shift+click to add as a secondary sort.' : 'Drag to reorder. Not sortable.'}
    >
      {colLabel(key)}
      {#if sortKey}<span class="sort-icon" class:idle={sortIcons[sortKey] === '↕'}>{sortIcons[sortKey]}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .grid-head {
    display: grid;
    gap: 14px; align-items: center;
    position: sticky; top: 0; z-index: 2;
    padding: 0 16px;
    background: var(--glass-solid); border-bottom: 1px solid var(--line);
  }
  .head-spacer { width: 24px; }
  .th-btn {
    font-family: inherit; font-size: var(--fs-s); font-weight: 500;
    color: var(--faint); text-align: left;
    background: none; border: none; cursor: grab; padding: 11px 0;
    display: flex; align-items: center; gap: 5px; transition: color var(--dur-hover) var(--ease-hover);
  }
  .th-btn:hover { color: var(--text); }
  .th-btn:active { cursor: grabbing; }
  .th-btn.dragging { opacity: .4; }
  .th-btn.drag-over-left { box-shadow: inset 3px 0 0 var(--accent); }
  .th-btn.drag-over-right { box-shadow: inset -3px 0 0 var(--accent); }
  .sort-icon { font-size: var(--fs-2xs); color: var(--text); }
  /* An unsorted column's ↕ shows only on hover or keyboard focus. */
  .sort-icon.idle { visibility: hidden; }
  .th-btn:hover .sort-icon.idle, .th-btn:focus-visible .sort-icon.idle { visibility: visible; }
</style>
