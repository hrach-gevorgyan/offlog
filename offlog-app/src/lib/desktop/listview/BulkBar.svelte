<script lang="ts">
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { updateTask, archiveTask, unarchiveTask, undoDelete, addTaskTag, removeTaskTag } from '../../db';
  import { reloadTasks, showError } from '../../store';
  import { confirmAction } from '../../confirm';
  import { offerUndo } from '../../undoToast';
  import { completionSnapshot } from '../../completion';
  import { offerRestore } from '../taskUndo';
  import CustomSelect from '../CustomSelect.svelte';

  interface Props {
    project: ProjectDoc;
    // The visible rows, for the tags a selected task already has.
    tasks: TaskDoc[];
    selected: Set<string>;
    // Held by the parent so a typed tag survives turning selection off and on.
    bulkTagAdd: string;
    onarchivedchange: () => Promise<void>;
    ondone: () => void;
  }
  let { project, tasks, selected = $bindable(), bulkTagAdd = $bindable(), onarchivedchange, ondone }: Props = $props();

  let bulkStatus = $state('');
  let bulkPriorityStr = $state('');
  let bulkBusy = $state(false);
  const bulkPriorityOptions = [
    { value: '', label: 'Priority…' },
    { value: '1', label: 'Low' },
    { value: '2', label: 'Medium' },
    { value: '3', label: 'High' },
  ];
  let bulkStatusOptions = $derived([{ value: '', label: 'Status…' }, ...project.columns.map(col => ({ value: col.id, label: col.name }))]);

  // Per task, not one try around the loop: one failure must not abort the
  // rest. Returns the ids whose write failed.
  async function eachSelected(write: (id: string) => Promise<unknown>): Promise<Set<string>> {
    const failed = new Set<string>();
    for (const id of selected) {
      try { await write(id); } catch { failed.add(id); }
    }
    return failed;
  }
  function reportFailed(failed: Set<string>, total: number) {
    if (failed.size) showError(`Could not update ${failed.size} of ${total} tasks. Please try again.`);
  }

  const many = (n: number) => `${n} task${n === 1 ? '' : 's'}`;
  // Taken before the writes, for the ones that went through.
  function keepBefore(pick: (t: TaskDoc) => Partial<TaskDoc>) {
    const before = tasks.filter(t => selected.has(t._id!)).map((t): [string, Partial<TaskDoc>] => [t._id!, pick(t)]);
    return (failed: Set<string>) => {
      const done = before.filter(([id]) => !failed.has(id));
      if (done.length) offerRestore('bulk-edit', `Updated ${many(done.length)}`, done);
    };
  }

  async function bulkMoveStatus() {
    if (!bulkStatus || !selected.size) return;
    bulkBusy = true;
    const total = selected.size;
    const undo = keepBefore(completionSnapshot);
    try {
      const failed = await eachSelected(id => updateTask(id, { column_id: bulkStatus }));
      undo(failed);
      await reloadTasks();
      selected = failed; // the ones that didn't move stay selected for a retry
      reportFailed(failed, total);
    } catch {
      showError('Could not update some tasks. Please try again.');
    } finally {
      bulkBusy = false;
      bulkStatus = '';
    }
  }

  async function bulkChangePriority() {
    if (!bulkPriorityStr || !selected.size) return;
    bulkBusy = true;
    const total = selected.size;
    const undo = keepBefore(t => ({ priority: t.priority }));
    try {
      const priority = Number(bulkPriorityStr) as 1 | 2 | 3;
      const failed = await eachSelected(id => updateTask(id, { priority }));
      undo(failed);
      await reloadTasks();
      selected = failed;
      reportFailed(failed, total);
    } catch {
      showError('Could not update some tasks. Please try again.');
    } finally {
      bulkBusy = false;
      bulkPriorityStr = '';
    }
  }

  async function bulkAddTag() {
    const tag = bulkTagAdd.trim().toLowerCase().replace(/\s+/g, '-');
    if (!tag || !selected.size) return;
    bulkBusy = true;
    const total = selected.size;
    // The one tag is added to each task as stored, and Undo takes away just
    // that tag: a tag another device added meanwhile stays.
    const added: string[] = [];
    try {
      const failed = await eachSelected(async id => {
        const t = tasks.find(x => x._id === id);
        if (t && !t.tags.includes(tag)) { await addTaskTag(id, tag); added.push(id); }
      });
      if (added.length) offerUndo('bulk-edit', `Updated ${many(added.length)}`, async () => {
        for (const id of added) await removeTaskTag(id, tag);
        await reloadTasks();
      }, true);
      await reloadTasks();
      if (failed.size) reportFailed(failed, total);
      else bulkTagAdd = '';
    } catch {
      showError('Could not tag some tasks. Please try again.');
    } finally {
      bulkBusy = false;
    }
  }

  // One Undo for the whole batch. A delete goes through updateTask, not
  // deleteTask: that one offers its own Undo per task.
  async function bulkRemove(kind: 'archive' | 'delete') {
    if (!selected.size || bulkBusy) return;
    const ids = [...selected];
    if (kind === 'delete' && !(await confirmAction(`Move ${many(ids.length)} to the Recycle bin?`, { danger: true, confirmLabel: 'Delete' }))) return;
    const after = async () => { await reloadTasks(); await onarchivedchange(); };
    bulkBusy = true;
    const done: string[] = [];
    try {
      for (const id of ids) {
        try { await (kind === 'archive' ? archiveTask(id) : updateTask(id, { deleted: true })); done.push(id); } catch { /* reported below */ }
      }
      selected = new Set(ids.filter(id => !done.includes(id)));
      if (done.length < ids.length) showError(`Could not ${kind} ${ids.length - done.length} of ${many(ids.length)}. Please try again.`);
      if (done.length) offerUndo(`bulk-${kind}:${done.join(',')}`, `${kind === 'archive' ? 'Archived' : 'Deleted'} ${many(done.length)}`,
        async () => { for (const id of done) await (kind === 'archive' ? unarchiveTask(id) : undoDelete(id)); await after(); });
      await after();
    } catch {
      showError('Could not refresh the list. Please try again.');
    } finally {
      bulkBusy = false;
    }
  }
</script>

<div class="bulk-bar">
  <span class="bulk-count">{selected.size} selected</span>
  <div class="bulk-sel-wrap">
    <CustomSelect options={bulkStatusOptions} bind:value={bulkStatus} onchange={bulkMoveStatus} disabled={bulkBusy || !selected.size} />
  </div>
  <div class="bulk-sel-wrap">
    <CustomSelect options={bulkPriorityOptions} bind:value={bulkPriorityStr} onchange={bulkChangePriority} disabled={bulkBusy || !selected.size} />
  </div>
  <input class="bulk-input" bind:value={bulkTagAdd} placeholder="Add tag…" onkeydown={(e) => e.key === 'Enter' && bulkAddTag()} disabled={bulkBusy || !selected.size} />
  {#if bulkTagAdd.trim()}<button class="bulk-btn" onclick={bulkAddTag} disabled={bulkBusy || !selected.size}>Add tag</button>{/if}
  <button class="bulk-btn" onclick={() => bulkRemove('archive')} disabled={bulkBusy || !selected.size}>Archive</button>
  <button class="bulk-btn bulk-danger" onclick={() => bulkRemove('delete')} disabled={bulkBusy || !selected.size}>Delete</button>
  <button class="bulk-btn bulk-clear" onclick={ondone} disabled={bulkBusy}>Done</button>
</div>

<style>
  .bulk-bar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    /* The header controls' rail (app.css --rail-bg), white controls on it. */
    padding: 5px 6px 5px 12px; margin-bottom: 8px;
    background: var(--rail-bg); border-radius: 11px;
  }
  .bulk-count { font-size: var(--fs-s); font-weight: 600; color: var(--text); margin-right: 4px; }
  .bulk-sel-wrap { width: 116px; }
  .bulk-input {
    border: 1px solid transparent; border-radius: 8px;
    background: var(--surface); color: var(--text);
    font-size: var(--fs-s); padding: 5px 8px;
    width: 110px;
  }
  .bulk-btn {
    border: 1px solid transparent; border-radius: 8px;
    background: var(--surface); color: var(--text);
    font-size: var(--fs-s); font-weight: 500; padding: 5px 10px; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .bulk-btn:hover { background: color-mix(in srgb, var(--text) 6%, var(--surface)); }
  .bulk-btn:disabled { opacity: .5; cursor: not-allowed; }
  .bulk-danger { color: var(--danger); }
  .bulk-clear { margin-left: auto; }
</style>
