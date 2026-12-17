<script lang="ts">
  // Change status, priority or a tag on every selected task, or archive or
  // delete them all. Mount behind a {#key} bumped per open (Sheet rule).
  import { onMount, untrack } from 'svelte';
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { updateTask, getAllTags, archiveTask, unarchiveTask, undoDelete, addTaskTag, removeTaskTag } from '../../db';
  import { reloadTasks, showError } from '../../store';
  import { PRIORITY_LABEL } from '../../constants';
  import { showToast } from '../nav';
  import { restore } from './actions';
  import { moveSnapshot } from '../../completion';
  import Sheet from '../Sheet.svelte';

  interface Props {
    kind: 'status' | 'prio' | 'tag' | 'more';
    project: ProjectDoc;
    tasks: TaskDoc[];
    onclose?: () => void;
    ondone?: (detail: { clear: boolean }) => void;
  }

  let { kind, project, tasks, onclose, ondone }: Props = $props();

  // `done.clear`: status and priority end the selection, as on the desktop;
  // adding a tag keeps it for another change.
  let sheet = $state<Sheet>()!;
  let tags = $state.raw<string[]>([]);
  let newTag = $state('');
  let busy = false;
  onMount(async () => {
    if (kind !== 'tag') return;
    try { tags = await getAllTags(); } catch { showError('Could not load tags. Please try again.'); }
  });

  const PRIOS: (1 | 2 | 3)[] = [3, 2, 1];
  const n = untrack(() => tasks.length);
  const noun = `${n} ${n === 1 ? 'task' : 'tasks'}`;
  const title = untrack(() => kind === 'status' ? `Move ${n} to` : kind === 'prio' ? `Priority for ${n}` : kind === 'tag' ? `Add a tag to ${n}` : noun);

  // Every selected task gone meanwhile (another device): "Updated 0 tasks"
  // with an Undo would be false.
  function allGone(): boolean {
    if (tasks.length) return false;
    sheet?.close();
    showError('Could not update these tasks: they were removed on another device.');
    return true;
  }
  async function apply(changes: (t: TaskDoc) => Partial<TaskDoc> | null, undo: (t: TaskDoc) => Partial<TaskDoc>, clear: boolean) {
    if (busy || allGone()) return;
    busy = true;
    const done: [string, Partial<TaskDoc>][] = [];
    try {
      for (const t of tasks) {
        const c = changes(t);
        if (!c) continue;
        await updateTask(t._id, c);
        done.push([t._id, undo(t)]);
      }
      await reloadTasks();
    } catch {
      showError('Could not update some tasks. Please try again.');
      await reloadTasks().catch(() => {});
      sheet?.close();
      // The ones already changed can still be put back.
      if (done.length) showToast(`Updated ${done.length} ${done.length === 1 ? 'task' : 'tasks'}`, () => restore(done));
      return;
    }
    ondone?.({ clear });
    sheet?.close();
    showToast(`Updated ${done.length} ${done.length === 1 ? 'task' : 'tasks'}`, () => restore(done));
  }
  // One Undo for the whole batch. Deletes go through updateTask, not
  // deleteTask: that one offers its own Undo per task.
  async function whole(each: (id: string) => Promise<unknown>, back: (id: string) => Promise<unknown>, verb: string, fail: string) {
    if (busy || allGone()) return;
    busy = true;
    const done: string[] = [];
    try {
      for (const t of tasks) { await each(t._id); done.push(t._id); }
      await reloadTasks();
    } catch {
      showError(fail);
      await reloadTasks().catch(() => {});
      sheet?.close();
      // The ones already archived or deleted can still be put back.
      if (done.length) offer();
      return;
    }
    ondone?.({ clear: true });
    sheet?.close();
    offer();
    function offer() {
      showToast(`${verb} ${done.length} ${done.length === 1 ? 'task' : 'tasks'}`, async () => {
        try { for (const id of done) await back(id); await reloadTasks(); }
        catch { showError('Could not undo. Please try again.'); }
      });
    }
  }
  const archiveAll = () => whole(archiveTask, unarchiveTask, 'Archived', 'Could not archive some tasks. Please try again.');
  const deleteAll = () => whole(id => updateTask(id, { deleted: true }), undoDelete, 'Deleted', 'Could not delete some tasks. Please try again.');
  const toStatus = (id: string) => apply(() => ({ column_id: id }), moveSnapshot, true);
  const toPrio = (p: 1 | 2 | 3) => apply(() => ({ priority: p }), t => ({ priority: t.priority }), true);
  // Free text, normalised the way the desktop's bulk tag field does.
  // The one tag is added to each task as stored, and Undo takes away just that
  // tag: a tag another device added meanwhile stays.
  async function addTag(raw: string) {
    const tag = raw.trim().toLowerCase().replace(/\s+/g, '-');
    if (!tag || busy || allGone()) return;
    busy = true;
    const done: string[] = [];
    const undo = async () => {
      try { for (const id of done) await removeTaskTag(id, tag); await reloadTasks(); }
      catch { showError('Could not undo. Please try again.'); }
    };
    const said = () => `Updated ${done.length} ${done.length === 1 ? 'task' : 'tasks'}`;
    try {
      for (const t of tasks) {
        if (t.tags.includes(tag)) continue;
        await addTaskTag(t._id, tag);
        done.push(t._id);
      }
      await reloadTasks();
    } catch {
      showError('Could not update some tasks. Please try again.');
      await reloadTasks().catch(() => {});
      sheet?.close();
      if (done.length) showToast(said(), undo);
      return;
    }
    ondone?.({ clear: false });
    sheet?.close();
    showToast(said(), undo);
  }
</script>

<Sheet bind:this={sheet} {title} onclose={() => onclose?.()}>
  {#if kind === 'status'}
    <div class="p-group">{#each project.columns as c (c.id)}<button class="p-row" onclick={() => toStatus(c.id)}>{c.name}</button>{/each}</div>
  {:else if kind === 'prio'}
    <div class="p-group">{#each PRIOS as p}<button class="p-row" onclick={() => toPrio(p)}>{PRIORITY_LABEL[p]}</button>{/each}</div>
  {:else if kind === 'more'}
    <div class="p-group">
      <button class="p-row" onclick={archiveAll}>Archive</button>
      <button class="p-row danger" onclick={deleteAll}>Delete</button>
    </div>
  {:else}
    <input class="p-fld" bind:value={newTag} placeholder="New tag, then Enter" aria-label="New tag" enterkeyhint="done" onkeydown={e => e.key === 'Enter' && addTag(newTag)} />
    {#if tags.length}
      <div class="p-group">{#each tags as g}<button class="p-row" onclick={() => addTag(g)}>#{g}</button>{/each}</div>
    {/if}
  {/if}
</Sheet>
