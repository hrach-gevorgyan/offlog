<script lang="ts">
  // The card menu (hold a card). Mount behind a {#key} bumped per open (Sheet rule).
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { watch } from '../../watch.svelte';
  import { updateTask, duplicateTask, archiveTask, unarchiveTask, deleteTask, computeDropPosition, positionFor } from '../../db';
  import type { Slot } from '../../db';
  import { reloadTasks, showError } from '../../store';
  import { haptic } from '../../haptics';
  import { showToast } from '../nav';
  import { shortTitle } from '../../undoToast';
  import { moveSnapshot } from '../../completion';
  import { restore, toggleDone } from './actions';
  import { columnTasks, stepSlot } from '../../shared/cardOrder';
  import { shownColumnId } from '../../utils';
  import { I } from '../icons';
  import Sheet from '../Sheet.svelte';

  interface Props {
    task: TaskDoc;
    project: ProjectDoc;
    // Every task in the project, filtered-out ones included: positions are
    // computed against these, so a move never lands before a hidden card.
    tasks: TaskDoc[];
    // The tasks on show; Move up/down step past the visible neighbour.
    shown?: TaskDoc[];
    onclose?: () => void;
  }

  let {
    task,
    project,
    tasks,
    shown = tasks,
    onclose
  }: Props = $props();

  let sheet = $state<Sheet>()!;
  // Its task deleted or moved away on another device: nothing here applies.
  watch(() => tasks.some(t => t._id === task._id), () => { if (!tasks.some(t => t._id === task._id)) sheet?.close(); });

  let lastId = $derived(project.columns.at(-1)?.id);

  // A status removed elsewhere shows as the first one, as on the Board.
  let here = $derived(shownColumnId(task, project.columns) ?? task.column_id);
  let col = $derived(columnTasks(tasks, here, project.columns));
  let seen = $derived(columnTasks(shown, here, project.columns));
  let upPos = $derived(stepSlot(col, task, -1, seen));
  let downPos = $derived(stepSlot(col, task, 1, seen));

  // Reversible changes go through at once and offer Undo.
  async function run(fn: () => Promise<unknown>, fail: string, done?: string, undo?: () => Promise<void>) {
    sheet?.close();
    try {
      await fn();
    } catch {
      showError(fail);
      return;
    }
    try { await reloadTasks(); } catch { /* the write landed; lists catch up on the next change */ }
    if (done) showToast(done, undo);
  }
  // Undo values are captured before the write; the props update after it.
  function pin() {
    const { _id, pinned } = task;
    run(async () => { await updateTask(_id, { pinned: !pinned }); haptic(pinned ? 'off' : 'on'); },
      'Could not update this task. Please try again.', pinned ? 'Unpinned' : 'Pinned', () => restore([[_id, { pinned: !!pinned }]]));
  }
  const step = (slot: Slot<TaskDoc>) => run(async () => updateTask(task._id, { position: await positionFor(slot) }), 'Could not move this task. Please try again.');
  // Reaching the last status is finishing, with the checkbox's write and
  // feedback. Anything else is appended to the end of the target status, as a
  // drop onto a desktop column does.
  function toStatus(colId: string) {
    if (colId === task.column_id) { sheet?.close(); return; }
    if (colId === lastId) { sheet?.close(); toggleDone(task, project); return; }
    const position = computeDropPosition(columnTasks(tasks, colId), null);
    const id = task._id, before = moveSnapshot(task);
    run(() => updateTask(id, { column_id: colId, position }), 'Could not move this task. Please try again.',
      `Moved to ${project.columns.find(c => c.id === colId)?.name ?? ''}`, () => restore([[id, before]]));
  }
  // The copy can land outside the list on screen, so the toast confirms it.
  function duplicate() {
    let copyId = '';
    run(async () => { copyId = (await duplicateTask(task._id))._id!; }, 'Could not duplicate this task. Please try again.',
      'Duplicated', async () => {
        // updateTask, not deleteTask: that one offers its own Undo, a second toast.
        try { await updateTask(copyId, { deleted: true }); await reloadTasks(); }
        catch { showError('Could not undo. Please try again.'); }
      });
  }
  function archive() {
    const id = task._id;
    run(() => archiveTask(id), 'Could not archive this task. Please try again.', `Archived "${shortTitle(task.title)}"`, () => unarchive(id));
  }
  async function unarchive(id: string) {
    try { await unarchiveTask(id); }
    catch { showError('Could not undo. Please try again.'); return; }
    try { await reloadTasks(); } catch { /* the write landed; lists catch up on the next change */ }
  }
  // Soft delete; App's undo toast offers the way back.
  const remove = () => run(() => deleteTask(task._id), 'Could not delete this task. Please try again.');
</script>

<Sheet bind:this={sheet} title={task.title} onclose={() => onclose?.()}>
  {#if project.columns.length > 1}
    <div class="sts" role="group" aria-label="Status">
      {#each project.columns as c (c.id)}
        {@const on = c.id === here}
        <button class:on class:last={c.id === lastId} aria-pressed={on} onclick={() => toStatus(c.id)}>
          {#if on}<span class="tk">{@html I.check}</span>{/if}{c.name}
        </button>
      {/each}
    </div>
  {/if}
  <div class="p-group">
    <button class="p-row" onclick={pin}>{task.pinned ? 'Unpin' : 'Pin'}</button>
    {#if upPos !== null}<button class="p-row" onclick={() => upPos && step(upPos)}>Move up</button>{/if}
    {#if downPos !== null}<button class="p-row" onclick={() => downPos && step(downPos)}>Move down</button>{/if}
    <button class="p-row" onclick={duplicate}>Duplicate</button>
    <button class="p-row" onclick={archive}>Archive</button>
  </div>
  <div class="p-group"><button class="p-row danger" onclick={remove}>Delete</button></div>
</Sheet>

<style>
  /* A horizontal scroller clips vertically too, so it pads by the pills'
     tap extension and gives the space back with negative margins. */
  .sts { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: -8px -16px 6px; padding: 8px 16px; }
  .sts::-webkit-scrollbar { display: none; }
  .sts button {
    position: relative; flex-shrink: 0; display: flex; align-items: center; gap: 5px; padding: 8px 13px; min-height: 36px; border-radius: 999px; border: 0; cursor: pointer;
    font: inherit; font-size: var(--p-fs-s); font-weight: 600; background: var(--surface); color: var(--muted); box-shadow: var(--p-shadow);
    transition: background var(--dur-small) var(--ease-standard), color var(--dur-small) var(--ease-standard);
  }
  .sts button::before { content: ''; position: absolute; left: 0; right: 0; top: -4px; bottom: -4px; }
  .sts button.on { background: var(--sel-fill); color: var(--text); box-shadow: var(--sel-ring); }
  .sts button:not(.on):active { background: var(--col-bg); }
  .sts button.last { background: color-mix(in srgb, var(--success) 14%, var(--surface)); }
  .sts button.last.on { background: color-mix(in srgb, var(--success) 30%, var(--surface)); color: var(--text); }
  .tk { display: inline-flex; }
  .tk :global(svg.i) { width: 14px; height: 14px; }
</style>
