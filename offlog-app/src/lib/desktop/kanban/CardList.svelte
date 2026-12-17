<script lang="ts">
  import { fade, scale } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { itemIn, itemOut, reflow, formIn, formOut } from '../../motion';
  import type { Column, TaskDoc } from '../../types';
  import type { Slot } from '../../db';
  import type { BoardDrag } from './boardDrag.svelte';
  import { Grows } from '../../shared/grows.svelte';
  import BoardCard from './BoardCard.svelte';
  import CardMenu from './CardMenu.svelte';
  import { parseQuickAdd } from '../../nlpParse';

  // A status's cards: the drop zone for dragged cards, the cards themselves,
  // and its "+ Add task" form.
  interface Props {
    col: Column;
    /** The cards this status shows, filters applied, in order. */
    cards: TaskDoc[];
    columns: Column[];
    drag: BoardDrag;
    relatedIds: Set<string>;
    blockedIds: Set<string>;
    tagColor: (tag: string) => string;
    tasksIn: (colId: string) => TaskDoc[];
    stepPos: (task: TaskDoc, dir: -1 | 1) => Slot<TaskDoc> | null;
    /** The task whose "⋯" menu is open, if any. */
    openMenu: string | null;
    menuTriggerEl?: HTMLButtonElement | null;
    menuPanelEl?: HTMLDivElement | null;
    quickOpen: boolean;
    quickTitle: string;
    onmenu: (id: string | null) => void;
    onmenukey: (e: KeyboardEvent) => void;
    onopen: (task: TaskDoc) => void;
    onquickopen: () => void;
    onquickadd: () => void;
    onquickclose: () => void;
  }
  let {
    col, cards, columns, drag, relatedIds, blockedIds, tagColor, tasksIn, stepPos, openMenu,
    menuTriggerEl = $bindable(), menuPanelEl = $bindable(), quickOpen, quickTitle = $bindable(),
    onmenu, onmenukey, onopen, onquickopen, onquickadd, onquickclose,
  }: Props = $props();

  const long = new Grows();
  const cardIn = { ...itemIn, get duration() { return long.revealing ? 0 : itemIn.duration; } };
</script>

<!-- Card list — drop zone for cards -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="card-list"
  data-col-id={col.id}
  class:cards-drag-over={drag.overColId === col.id && drag.overIndex === null}
  ondragover={(e) => drag.onCardListDragOver(e, col.id)}
  ondrop={(e) => drag.onCardListDrop(e, col.id)}
>
  {#each long.of(cards) as task, idx (task._id)}
    <!-- The menu sits beside the card, not inside it: a button inside
         the card's own role="button" is a control nested in a control,
         which screen readers can't reach reliably. -->
    <div class="card-slot" in:scale={cardIn} out:fade={itemOut} animate:flip={reflow}>
      <BoardCard {task} colId={col.id} {idx} doneId={columns.at(-1)?.id} {drag} {relatedIds} {blockedIds} {tagColor} {onopen} />
      <CardMenu
        {task}
        {columns}
        {tasksIn}
        {stepPos}
        open={openMenu === task._id}
        bind:triggerEl={menuTriggerEl}
        bind:panelEl={menuPanelEl}
        ontoggle={() => onmenu(openMenu === task._id ? null : task._id!)}
        onclose={() => onmenu(null)}
        onkey={onmenukey}
      />
    </div>
  {/each}

  {#if long.more(cards)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}

  {#if quickOpen}
    <!-- svelte-ignore a11y_autofocus -->
    <div class="quick-add-form" in:scale={formIn} out:scale={formOut}>
      <input
        autofocus
        class="quick-input"
        bind:value={quickTitle}
        placeholder="Task title…"
        enterkeyhint="done"
        onkeydown={(e) => { if (e.key === 'Enter') onquickadd(); if (e.key === 'Escape') onquickclose(); }}
      />
      <!-- Add does nothing then, so it says why, as the phone does. -->
      {#if quickTitle.trim() && !parseQuickAdd(quickTitle.trim(), []).title}
        <p class="quick-note">Add a title: everything typed so far was read as details</p>
      {/if}
      <div class="quick-add-actions">
        <button class="add-btn" onclick={() => onquickadd()}>Add</button>
        <button onclick={() => onquickclose()}>Cancel</button>
      </div>
    </div>
  {:else if col.id !== columns.at(-1)?.id || columns.length === 1}
    <!-- Not on the done status: a task added there would be born finished. -->
    <button class="add-card-btn" onclick={() => onquickopen()}>+ Add task</button>
  {:else if cards.length === 0}
    <p class="col-empty-hint">Finished tasks land here.</p>
  {/if}
</div>

<style>
  .card-list {
    padding: .25rem .6rem .65rem;
    display: flex;
    flex-direction: column;
    gap: .55rem;
    min-height: 60px;
    border-radius: 0 0 var(--radius) var(--radius);
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .card-list.cards-drag-over { background: color-mix(in srgb, var(--accent) 9%, var(--col-bg)); }

  /* The slot owns the hover: the card lifts with its menu button. */
  .card-slot { position: relative; }
  .card-slot:hover :global(.card) {
    border-color: var(--glass-edge-hover);
    transform: translateY(-2px);
  }
  .card-slot :global(.card.dragging) { opacity: .35; transition: none; transform: none; }
  .card-slot:hover :global(.card-menu-wrap) { transform: translateY(-2px); }
  /* An open menu covers the cards after it: the hover lift above makes the
     wrap its own layer, under them without this. */
  .card-slot:has(:global(.card-menu)) { z-index: 10; }
  .card-slot:has(:global(.card.dragging)) :global(.card-menu-wrap) { transform: none; }
  .card-slot:hover :global(.card-menu-trigger) { opacity: 1; }

  .col-empty-hint { margin: 0; padding: .5rem 0 .2rem; text-align: center; font-size: var(--fs-s); color: var(--faint); }

  .add-card-btn {
    border: 1px solid color-mix(in srgb, var(--border-strong) 65%, transparent); background: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-m); font-weight: 500;
    text-align: center; padding: .36rem;
    border-radius: var(--radius-sm); width: 100%;
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .add-card-btn:hover { color: var(--text); background: var(--hover); border-color: var(--accent); }

  .quick-add-form { display: flex; flex-direction: column; gap: .45rem; }
  .quick-input {
    padding: .5rem .6rem; border: 1.5px solid var(--accent);
    border-radius: var(--radius-sm); background: var(--surface); color: var(--text); font-size: var(--fs-m);
  }
  .quick-input:focus { outline: none; }
  .quick-note { margin: 0; font-size: var(--fs-xs); color: var(--muted); }
  /* Copied from KanbanBoard, not shared through :global: a :global() element
     selector would also reach nested components' buttons. */
  .quick-add-actions button {
    padding: .35rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid transparent; cursor: pointer;
    background: var(--field-bg); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }
</style>
