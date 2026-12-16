<script lang="ts">
  import { ICON } from '../../shared/iconPaths';
  import type { TaskDoc } from '../../types';
  import { PRIORITY_LABEL as PRIO_LABEL, PRIORITY_COLOR } from '../../constants';
  import { dueLabel, dueInk, fmtDay, dayOf } from '../../utils';
  import { today } from '../../today';
  import PinStar from '../PinStar.svelte';
  import RowCheck from './RowCheck.svelte';
  import { isCustomCol, type ColKey } from './listColumns';

  // The cells of one .grid-row, rendered without a wrapper: each is a grid
  // item of the parent's row.
  interface Props {
    task: TaskDoc;
    selectionMode: boolean;
    selected: boolean;
    done: boolean;
    visibleOrder: ColKey[];
    colName: (id: string) => string;
    tagColor: (tag: string) => string;
    onopen: () => void;
    ontoggle: () => void;
    onmarkdone: () => void;
  }
  let { task, selectionMode, selected, done, visibleOrder, colName, tagColor, onopen, ontoggle, onmarkdone }: Props = $props();

  // Only Overdue keeps its colour here; Today/Tomorrow read as plain dates.
  const listDueInk = (ink: string) => ink === 'var(--due-soon-ink)' ? 'var(--muted)' : ink;

  // Full date (month/day/year): nothing truncates and the grid scrolls
  // horizontally, so there's no reason to drop the year.
  function fmtDate(iso: string): string {
    return fmtDay(iso.length === 10 ? dayOf(iso) : new Date(iso), { year: true });
  }
</script>

{#if selectionMode}
  <RowCheck checked={selected} label="Select {task.title}" onclick={ontoggle} />
{/if}
<button
  class="circle"
  class:done
  title="Mark done"
  aria-label="Mark done: {task.title}"
  onclick={onmarkdone}
>
  {#if done}
    <svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6.5 5,9.5 10,3"/></svg>
  {/if}
</button>
<!-- The row's one way in: ::after stretches it over the whole row, so the
     circle beside it is not a button inside a button. -->
<button class="cell-title" title={task.title} onclick={onopen}>
  {task.title}
  {#if task.pinned}<span class="pin-mark" title="Pinned" role="img" aria-label="Pinned"><PinStar size={11} filled={false} stroked /></span>{/if}
  {#if task.recurrence}
    <span class="recur-mark" title="Repeats {task.recurrence}">
      <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.repeat}</svg>
    </span>
  {/if}
</button>
{#each visibleOrder as key (key)}
  {#if key === 'status'}
    <span class="cell-status">{colName(task.column_id)}</span>
  {:else if key === 'priority'}
    <span class="cell-prio" class:quiet={task.priority < 2} style:color={task.priority >= 2 ? PRIORITY_COLOR[task.priority] : null}>{PRIO_LABEL[task.priority]}</span>
  {:else if key === 'due'}
    {@const due = dueLabel(task.due_date, '—', done, $today)}
    <span class="cell-due" style="color:{listDueInk(dueInk(task.due_date, done, $today))}">{#if due.startsWith('Overdue · ')}Overdue<span class="due-date">{' · ' + due.slice('Overdue · '.length)}</span>{:else}{due}{/if}</span>
  {:else if key === 'tags'}
    <span class="cell-tags">
      {#each task.tags as tag}<span class="tag"><i style:background={tagColor(tag)}></i>{tag}</span>{/each}
    </span>
  {:else if key === 'created'}
    <span class="cell-date">{fmtDate(task.created_at)}</span>
  {:else if key === 'updated'}
    <span class="cell-date">{fmtDate(task.updated_at)}</span>
  {:else if key === 'source'}
    <span class="cell-date">{task.source}</span>
  {:else if isCustomCol(key)}
    <span class="cell-date">{task.custom_values?.[key] ?? '—'}</span>
  {/if}
{/each}

<style>
  /* Pinned: the same pushpin as a Board card and the phone, after the title. */
  .pin-mark { display: inline-flex; color: var(--faint); vertical-align: -1px; margin-left: 5px; }

  /* Fully transparent at every state: only the border and checkmark pick
     up accent color when done, never a fill. */
  .circle {
    position: relative; z-index: 1;
    width: 18px; height: 18px; border-radius: 50%;
    background: none; padding: 0;
    border: 1.5px solid var(--border-strong); flex-shrink: 0; cursor: pointer;
    transition: border-color var(--dur-hover) var(--ease-hover);
    display: flex; align-items: center; justify-content: center;
  }
  .circle:hover { border-color: var(--accent); }
  .circle.done { border-color: var(--accent); }
  /* An invisible 24px+ hit area around the circle (inset from the padding
     box, inside the border); the grid's 14px gap keeps it off the
     neighbouring cell. */
  .circle::before { content: ''; position: absolute; inset: -5px; }

  /* Nothing in the grid truncates except a title longer than its capped
     track, which ellipsizes with the full title on hover. Long content
     makes the row (and the whole grid, which scrolls) wider instead. */
  .cell-title { width: 100%; padding: 0; border: 0; background: none; font-family: inherit; text-align: left; cursor: pointer; }
  .cell-title::after { content: ''; position: absolute; inset: 0; }
  .cell-title { font-size: var(--fs-m); font-weight: 500; color: var(--text); white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .recur-mark { display: inline-flex; align-items: center; color: var(--muted); opacity: .75; vertical-align: middle; margin-left: 4px; }

  .cell-status { color: var(--muted); font-size: var(--fs-s); white-space: nowrap; }
  /* Same words and colours as the Board's cards; Low stays faint. */
  .cell-prio { font-size: var(--fs-s); font-weight: 600; color: var(--muted); white-space: nowrap; }
  .cell-prio.quiet { color: var(--faint); font-weight: 500; }
  .cell-due .due-date { color: var(--muted); }
  .cell-due { font-size: var(--fs-s); white-space: nowrap; }
  .cell-date { font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint); white-space: nowrap; text-transform: capitalize; }

  .cell-tags { display: flex; flex-wrap: wrap; gap: 5px; column-gap: 12px; }
  .tag { display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-xs); color: var(--muted); white-space: nowrap; }
  .tag i { width: 6px; height: 6px; border-radius: 50%; display: block; }
</style>
