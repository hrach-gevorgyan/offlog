<script lang="ts">
  import { fly } from 'svelte/transition';
  import { popIn, popOut } from '../../motion';
  import { ICON } from '../../shared/iconPaths';
  import type { Column, TaskDoc } from '../../types';
  import type { Slot } from '../../db';
  import PinStar from '../PinStar.svelte';
  import { holdMenu } from '../openPanels';
  import { togglePin, archiveCard, duplicateCard, moveCard, stepCard, deleteCard } from './cardActions';

  // A card's "⋯" quick-actions menu. Sits beside the card, not inside it
  // (see CardList). Open state and click-outside live on the Board, which
  // has one menu open at most.
  interface Props {
    task: TaskDoc;
    columns: Column[];
    open: boolean;
    /** The cards a status shows, so "Move to" appends after them. */
    tasksIn: (colId: string) => TaskDoc[];
    /** The place one up or down, or null at that end. */
    stepPos: (task: TaskDoc, dir: -1 | 1) => Slot<TaskDoc> | null;
    triggerEl?: HTMLButtonElement | null;
    panelEl?: HTMLDivElement | null;
    ontoggle: () => void;
    onclose: () => void;
    onkey: (e: KeyboardEvent) => void;
  }
  let { task, columns, open, tasksIn, stepPos, triggerEl = $bindable(), panelEl = $bindable(), ontoggle, onclose, onkey }: Props = $props();

  let wrap = $state<HTMLElement>();
  // Opens upward when it would run off the bottom or under the floating +
  // button there, and there is room above.
  const FAB_ROOM = 84;
  let upward = $state(false);
  function place(menu: HTMLElement) {
    const h = menu.getBoundingClientRect().height, t = wrap?.getBoundingClientRect();
    const chromeTop = parseFloat(getComputedStyle(document.body).getPropertyValue('--chrome-top')) || 0;
    upward = !!t && t.bottom + 2 + h > window.innerHeight - FAB_ROOM && t.top - h - 2 >= chromeTop + 8;
  }
  let up = $derived(open ? stepPos(task, -1) : null), down = $derived(open ? stepPos(task, 1) : null);
  // Choosing removes the menu that had the focus; it goes back to the ⋯, and
  // again after a move, which takes the card out of the page and back.
  const refocus = () => wrap?.querySelector<HTMLElement>('.card-menu-trigger')?.focus();
  function choose(act: () => unknown) { refocus(); onclose(); return act(); }
  async function step(slot: Slot<TaskDoc>) {
    if (await choose(() => stepCard(task, slot))) refocus();
  }
</script>

<div class="card-menu-wrap" bind:this={wrap}>
  <button
    type="button"
    class="card-menu-trigger"
    bind:this={triggerEl}
    onclick={(e) => { e.stopPropagation(); ontoggle(); }}
    aria-label="Task actions"
    aria-expanded={open}
  >
    <svg viewBox="0 0 14 14" width="13" height="13" fill="currentColor"><circle cx="3" cy="7" r="1.2"/><circle cx="7" cy="7" r="1.2"/><circle cx="11" cy="7" r="1.2"/></svg>
  </button>
  {#if open}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="card-menu glass pop" class:upward bind:this={panelEl} {@attach place} {@attach holdMenu} onclick={(e) => e.stopPropagation()} onkeydown={(e) => { onkey(e); e.stopPropagation(); }} in:fly={popIn} out:fly={popOut}>
      <button type="button" class="card-menu-item" onclick={() => choose(() => togglePin(task))}>
        <PinStar size={12} filled={task.pinned} stroked />
        {task.pinned ? 'Unpin' : 'Pin to top'}
      </button>
      <button type="button" class="card-menu-item" onclick={() => choose(() => archiveCard(task))}>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.archive}</svg>
        Archive
      </button>
      <button type="button" class="card-menu-item" onclick={() => choose(() => duplicateCard(task))}>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.copy}</svg>
        Duplicate
      </button>
      {#if up !== null}
        <button type="button" class="card-menu-item" onclick={() => up && step(up)}>
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
          Move up
        </button>
      {/if}
      {#if down !== null}
        <button type="button" class="card-menu-item" onclick={() => down && step(down)}>
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>
          Move down
        </button>
      {/if}
      {#if columns.length > 1}
        <div class="card-menu-divider"></div>
        <div class="card-menu-label">Move to</div>
        {#each columns.filter(c => c.id !== task.column_id) as col (col.id)}
          <button type="button" class="card-menu-item card-menu-move" onclick={() => choose(() => moveCard(task, col.id, tasksIn(col.id), columns))}>
            {col.name}
          </button>
        {/each}
      {/if}
      <div class="card-menu-divider"></div>
      <button type="button" class="card-menu-item card-menu-item-danger" onclick={() => choose(() => deleteCard(task))}>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.trash}</svg>
        Delete
      </button>
    </div>
  {/if}
</div>

<style>
  .card-menu-wrap { position: absolute; top: 9px; right: 9px; transition: transform var(--dur) var(--ease); }
  .card-menu-trigger {
    display: flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; padding: 0;
    background: none; border: none; border-radius: 5px; color: var(--faint);
    opacity: 0; transition: opacity var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
    cursor: pointer;
  }
  .card-menu-trigger:focus-visible { opacity: 1; }
  .card-menu-trigger:hover { background: var(--hover); color: var(--text); }
  .card-menu {
    position: absolute; top: calc(100% + 2px); right: 0;
    width: 190px; border-radius: var(--r-l);
    padding: .35rem; display: flex; flex-direction: column; z-index: 10;
  }
  .card-menu.upward { top: auto; bottom: calc(100% + 2px); }
  .card-menu-item {
    display: flex; align-items: center; gap: 9px;
    background: none; border: none; border-radius: var(--r-m);
    padding: .42rem .6rem; font-size: var(--fs-m); font-weight: 500;
    color: var(--text); cursor: pointer; text-align: left;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .card-menu-item:hover { background: var(--hover); }
  .card-menu-item svg { flex-shrink: 0; color: var(--muted); }
  .card-menu-divider { height: 1px; background: var(--line); margin: .3rem .35rem; }
  /* Text lines up with the icon rows' text: 13px icon + 9px gap. */
  .card-menu-move { padding-left: calc(.6rem + 22px); }
  .card-menu-label {
    font-size: var(--fs-s); font-weight: 600;
    color: var(--faint); padding: .35rem .6rem .15rem;
  }
  .card-menu-item-danger { color: var(--danger); }
  .card-menu-item-danger svg { color: var(--danger); }
  .card-menu-item-danger:hover { background: var(--overdue-bg); }
  /* Hover-revealed controls need another way in. By input, not width: a
     tablet gets these desktop views at full width and has no hover. Last on
     purpose: at equal specificity this must follow the opacity: 0 rule. */
  @media (hover: none) {
    .card-menu-trigger { opacity: .55; }
  }
</style>
