<script lang="ts">
  import { nonpassive } from '../../touch';
  import { ICON } from '../../shared/iconPaths';
  import type { TaskDoc } from '../../types';
  import PinStar from '../PinStar.svelte';
  import { dueLabel, daysDiff } from '../../utils';
  import { today } from '../../today';
  import { PRIORITY_COLOR, PRIORITY_LABEL } from '../../constants';
  import type { BoardDrag } from './boardDrag.svelte';
  import { formatExtrasSummary } from '../../shared/taskHelpers';

  interface Props {
    task: TaskDoc;
    colId: string;
    /** Position among the cards its status shows. */
    idx: number;
    /** The last status: done is positional. */
    doneId: string | undefined;
    drag: BoardDrag;
    relatedIds: Set<string>;
    blockedIds: Set<string>;
    tagColor: (tag: string) => string;
    onopen: (task: TaskDoc) => void;
  }
  let { task, colId, idx, doneId, drag, relatedIds, blockedIds, tagColor, onopen }: Props = $props();

  // Color-graded due date: red/urgent -> amber/soon -> neutral, not a
  // binary overdue/not. The "soon" threshold (<=3 days) must stay in
  // step with shared/focusRank.ts's due_soon bucket so the two views agree
  // on what counts as soon.
  // A finished task (last status -- done is positional) has no deadline
  // left, so it gets no urgency colour however long ago its date was.
  // The task window's own words: "Repeats weekdays", "Repeats every 2 weeks".
  const repeatTitle = (t: TaskDoc) =>
    formatExtrasSummary('', t.recurrence ?? null, t.recurrenceInterval ?? 1, !!t.recurrenceWeekdaysOnly, [], [], [], 0, [], '')[0];

  function dueDateClass(task: TaskDoc, today: string): 'overdue' | 'soon' | '' {
    if (!task.due_date || task.column_id === doneId) return '';
    const days = daysDiff(task.due_date, today);
    if (days < 0) return 'overdue';
    if (days <= 3) return 'soon';
    return '';
  }
</script>

<div
  class="card glass glass-inner"
  data-task-idx={idx}
  class:dragging={drag.isDragging(task)}
  class:insert-before={drag.overColId === colId && drag.overIndex === idx}
  draggable="true"
  role="button"
  tabindex="0"
  ondragstart={(e) => drag.onCardDragStart(e, task)}
  ondragover={(e) => drag.onCardDragOver(e, colId, idx)}
  ondrop={(e) => drag.onCardListDrop(e, colId)}
  ondragend={drag.onCardDragEnd}
  {@attach nonpassive('touchstart', (e) => drag.onTouchStart(e, task, e.currentTarget))}
  onclick={() => { if (!drag.touchGhost) onopen(task); }}
  onkeydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onopen(task); } }}
>
  <div class="card-top">
    <span class="card-title">{task.title}</span>
  </div>
  {#if task.tags.length}
    <div class="card-tags">
      {#each task.tags as tag}<span class="card-tag" title={tag}><span class="card-tag-dot" style="background:{tagColor(tag)}"></span><span class="card-tag-name">{tag}</span></span>{/each}
    </div>
  {/if}
  <!-- Fixed order, every card: pin · date · priority on the left,
       steps · links · repeat · blocked on the right. -->
  {#if task.pinned || task.due_date || (task.priority >= 2 && PRIORITY_LABEL[task.priority]) || task.checklist?.length || relatedIds.has(task._id!) || task.recurrence || blockedIds.has(task._id!)}
    <div class="card-foot">
      {#if task.pinned}<span class="foot-pin" title="Pinned" role="img" aria-label="Pinned"><PinStar size={12} filled={false} stroked /></span>{/if}
      {#if task.due_date}
        {@const due = dueLabel(task.due_date, '', task.column_id === doneId, $today)}
        <span class="foot-due {dueDateClass(task, $today)}">
          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.date}</svg>
          {#if due.startsWith('Overdue · ')}Overdue<span class="due-date">{' · ' + due.slice('Overdue · '.length)}</span>{:else}{due}{/if}
        </span>
      {/if}
      {#if task.priority >= 2 && PRIORITY_LABEL[task.priority]}<span class="foot-prio" style:color={PRIORITY_COLOR[task.priority]}>{PRIORITY_LABEL[task.priority]}</span>{/if}
      <span class="foot-marks">
        {#if task.checklist?.length}
          <span class="meta-badge checklist-badge" class:complete={task.checklist.every(i => i.done)} title="Steps">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.steps}</svg>
            {task.checklist.filter(i => i.done).length}/{task.checklist.length}
          </span>
        {/if}
        {#if relatedIds.has(task._id!)}
          <span class="meta-badge related-badge" title="Has related tasks">
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.related}</svg>
          </span>
        {/if}
        {#if task.recurrence}
          <span class="meta-badge recur-badge" title={repeatTitle(task)}>
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.repeat}</svg>
          </span>
        {/if}
        {#if blockedIds.has(task._id!)}
          <span class="meta-badge blocked-badge" title="Blocked by another task">
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.blocked}</svg>
          </span>
        {/if}
      </span>
    </div>
  {/if}
</div>

<style>
  /* Priority reads as a plain thin color on the card's left edge — no
     glow, no pill, no dot. */
  /* .glass (app.css) gives the fill, edge, highlight and hint of shadow.
     Hover brightens the edge and lifts; the shadow never grows. */
  .card {
    border-radius: var(--radius);
    padding: 14px 14px 13px;
    cursor: pointer;
    transition: border-color var(--dur) var(--ease),
                transform var(--dur) var(--ease),
                opacity var(--dur) var(--ease);
  }
  .card.insert-before { box-shadow: inset 0 2px 0 var(--accent), inset 0 1px 0 var(--glass-hi), var(--glass-shadow); }

  .card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 4px; }
  /* Room for the menu button laid over the card's top-right corner. */
  .card-title { font-size: var(--fs-l); font-weight: 600; line-height: 1.4; color: var(--text); flex: 1; min-width: 0; overflow-wrap: anywhere; padding-right: 22px; }
  /* The footer: a hairline across the card, then the facts in fixed places. */
  .card-foot {
    display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
    margin: 12px -14px -13px; padding: 8px 14px 9px;
    border-top: 1px solid color-mix(in srgb, var(--text) 7%, transparent);
    font-size: var(--fs-xs); color: var(--faint);
  }
  .foot-pin { display: inline-flex; color: var(--accent); }
  .foot-due { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; color: var(--muted); }
  .foot-due.overdue { color: var(--overdue-ink); }
  .foot-due.overdue .due-date { color: var(--muted); }
  .foot-prio { font-weight: 700; }
  .foot-marks { margin-left: auto; display: inline-flex; align-items: center; gap: 10px; }
  .meta-badge {
    display: inline-flex; align-items: center; gap: 4px;
    font-size: var(--fs-xs); font-weight: 500; color: var(--faint);
  }
  .checklist-badge.complete { color: var(--success-ink); }
  .blocked-badge { color: var(--danger); }

  /* A tag is its colour dot and its name, no fill: the dot carries the
     colour, so the text stays legible on any card. */
  .card-tags { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: .4rem; }
  .card-tag {
    display: inline-flex; align-items: center; gap: 5px;
    font-size: var(--fs-xs); font-weight: 500; color: var(--muted); white-space: nowrap;
    max-width: 100%; min-width: 0;
  }
  /* A tag longer than the card ends in "…" instead of running out of it. */
  .card-tag-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .card-tag-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
</style>
