import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeLog } from '../src/lib/logFormat';
import db, {
  posBetween, computeDropPosition,
  getProjectNote, putProjectNote, searchProjectNotes,
  createProject, createProjectFromTemplate, getProjects, deleteProject, removeColumn, addColumn, archiveProject, unarchiveProject, getRecentLogs, getLogsForTask,
  archiveTask, unarchiveTask,
  createTask, getTasksForProject, updateTask, deleteTask, getTaskById, getAllTags,
  getAllDeletedTasks, undoDelete, deleteForever, emptyTrash, subscribeUndo,
  getAllTasksDue, getDashboardData, getStorageBreakdown,
  checkIntegrity, repairDatabase, runMaintenanceSteps,
  getConflicts, resolveConflict,
  importJSON,
  pruneOldLogs, pruneOldDeletedTasks,
  invalidateTaskCache,
  seedIfEmpty, getSpaces, initIndexes, clearLocalSeedBeforeFirstPair, scanConflicts, wipeAndReseed,
  createSpace, updateSpace, reorderSpaces, deleteSpace,
  getTagCounts, renameTag, deleteTagEverywhere, getTagColorOverrides, setTagColor,
  findSpacesByName, findProjectsByName, findTasksByTitleInProject, findSimilarNotes,
  getCustomFieldDefs, addCustomFieldDef, updateCustomFieldDef, removeCustomFieldDef,
  getRelatedTasks, searchTasksForLinking, linkRelatedTask, unlinkRelatedTask,
  getBlockingTasks, linkBlockedBy, unlinkBlockedBy, isBlockerResolved, getTaskIdsBlocked, getOpenTasksForFocusPicker,
  searchAllTasks,
  addAttachment, deleteAttachment, getAttachmentBlob, ATTACHMENT_MAX_PER_TASK,
  skipRecurrence,
  getDeviceLastSeen,
  subscribe,
  getSavedFilterRecords, putSavedFilterRecord, exportProjectDocs,
} from '../src/lib/db';
import { ATTACHMENT_MAX_BYTES } from '../src/lib/attachments';
import { COMPLETION_FIELDS, completionSnapshot } from '../src/lib/completion';
import { addTaskTag, removeTaskTag, moveTaskToProject, SEED_IDS, updateProject, mergeColumns, duplicateTask, archiveColumnTasks, clearReminderIfUnchanged, getAllActiveTasksWithReminders, getCustomFieldUsageCount, getTaskIdsWithRelatedLinks, ensureFreshTagColor } from '../src/lib/db';
import { resolveTagColor, TAG_PALETTE } from '../src/lib/tagColors';
import { findDuplicateChecklistItems, wordSet, wordSetSimilarity, localDateStr } from '../src/lib/utils';
import type { SpaceDoc } from '../src/lib/types';

// Full wipe between tests — db.ts's `db` is a module-level singleton (real
// app behavior: one database for the whole session), so test isolation has
// to come from clearing it out rather than from a fresh instance per test.
//
// Found live (2026-07-20) while adding the duplicate-name-detection tests:
// a conflict-manufacturing test (`new_edits: false`) leaves losing leaf
// revisions behind that `db.allDocs({ include_docs: true })` never sees
// (it only returns each doc's current winner) — bulkDocs-deleting just
// that winner leaves the loser alive, so the next test's plain `db.put()`
// on the same fixed id (no `_rev`, since it thinks the doc doesn't exist)
// throws "Document update conflict". Explicitly removing every
// `_conflicts` revision too, not just the winner, closes that gap for any
// future conflict test, not just the one that happened to trip it.
beforeEach(async () => {
  localStorage.clear();
  const all = await db.allDocs({ include_docs: true, conflicts: true });
  const dels = all.rows.map(r => ({ ...(r.doc as any), _deleted: true }));
  if (dels.length) await db.bulkDocs(dels);
  for (const row of all.rows as any[]) {
    for (const rev of row.doc?._conflicts ?? []) {
      try { await db.remove(row.id, rev); } catch { /* already gone */ }
    }
  }
  invalidateTaskCache();
});

async function seedSpace(): Promise<SpaceDoc> {
  const space: SpaceDoc = {
    _id: 'space:unsorted', type: 'space', name: 'Unsorted', color: '#6B7280',
    position: 0, updated_at: new Date().toISOString(), source: 'pc',
  };
  await db.put(space);
  return space;
}

describe('posBetween', () => {
  it('returns a default midpoint when both neighbors are null', () => {
    expect(posBetween(null, null)).toBe(1024);
  });
  it('halves the after value when there is no before', () => {
    expect(posBetween(null, 100)).toBe(50);
  });
  it('adds a fixed step past the before value when there is no after', () => {
    expect(posBetween(500, null)).toBe(500 + 1024);
  });
  it('splits the midpoint between two neighbors', () => {
    expect(posBetween(100, 200)).toBe(150);
  });
});

// The pure position math behind KanbanBoard.svelte's drag-and-drop
// (both the HTML5 desktop path and the touch path share this one
// function) — see computeDropPosition()'s own comment in db.ts for why
// this was extracted specifically to make it testable without a full
// jsdom drag/touch-event simulation.
describe('computeDropPosition', () => {
  const col = (positions: number[]) => positions.map(position => ({ position }));

  it('drops at the end of an empty column', () => {
    expect(computeDropPosition(col([]), null)).toBe(1024);
  });

  it('drops after the last card when dragOverIndex is null', () => {
    expect(computeDropPosition(col([1024, 2048]), null)).toBe(3072);
  });

  it('drops before the first card when dragOverIndex is 0', () => {
    expect(computeDropPosition(col([1024, 2048]), 0)).toBe(512);
  });

  it('drops between two cards when dragOverIndex points into the middle', () => {
    expect(computeDropPosition(col([1024, 2048, 3072]), 1)).toBe(1536);
  });

  it('drops at the end when dragOverIndex points past the last card', () => {
    // Same effective result as null (no "after" neighbor to insert before) --
    // covers the real onCardListDrop/onTouchEnd call sites, which can pass
    // an index equal to colTasks.length in some drop-target edge cases.
    expect(computeDropPosition(col([1024, 2048]), 2)).toBe(2048 + 1024);
  });
});

describe('project + task CRUD', () => {
  it('creates a project with the default four statuses', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    expect(project.columns.map(c => c.name)).toEqual(['Idea', 'Task', 'In Progress', 'Completed']);
    const found = await getProjects('space:unsorted');
    expect(found.map(p => p._id)).toContain(project._id);
  });

  it('creates a task and retrieves it via the indexed project query', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    await createTask(project._id, 'space:unsorted', colId, 'My task');
    const tasks = await getTasksForProject(project._id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe('My task');
  });

  it('stamps the device name current at each write, not the one at start-up', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Named');
    localStorage.setItem('offlog_device_name', 'Galaxy S24 Ultra');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Stamped');
    expect((await getTaskById(task._id!))!.source).toBe('Galaxy S24 Ultra');
    localStorage.setItem('offlog_device_name', 'Renamed');
    await updateTask(task._id!, { title: 'Stamped again' });
    expect((await getTaskById(task._id!))!.source).toBe('Renamed');
    // By action, not by "latest": two logs in the same millisecond have no order.
    const logs = await getLogsForTask(task._id!);
    expect(logs.find(l => l.action === 'create')!.source).toBe('Galaxy S24 Ultra');
    expect(logs.find(l => l.action === 'update')!.source).toBe('Renamed');
  });

  it('getTasksForProject never truncates past 25 results (the bug caught in v2.9.0)', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Big Project');
    const colId = project.columns[0].id;
    for (let i = 0; i < 40; i++) {
      await createTask(project._id, 'space:unsorted', colId, `Task ${i}`);
    }
    const tasks = await getTasksForProject(project._id);
    expect(tasks).toHaveLength(40);
  });

  it('soft-deletes a task instead of removing the document', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'To delete');
    await deleteTask(task._id!);
    expect(await getTasksForProject(project._id)).toHaveLength(0);
    const doc = await db.get(task._id!);
    expect((doc as any).deleted).toBe(true);
  });

  it('deleting a project hard-deletes all of its tasks', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Doomed Project');
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Orphan-to-be');
    await deleteProject(project._id);
    const remaining = await getProjects('space:unsorted');
    expect(remaining).toHaveLength(0);
  });

  it('saved filters are their own records: replace by name, delete as a mark, never the project doc', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Filtered');
    const rev = (await db.get(project._id))._rev;
    const base = { search: '', filterCol: '', filterPrio: 0, filterTag: '' };
    await putSavedFilterRecord(project._id, { ...base, name: 'Hot', search: 'a' });
    await putSavedFilterRecord(project._id, { ...base, name: 'Hot', search: 'b' });
    await putSavedFilterRecord(project._id, { ...base, name: 'Old' }, true);
    const recs = await getSavedFilterRecords(project._id);
    expect(recs.map(r => [r.name, r.deleted, r.filter.search])).toEqual([['Hot', false, 'b'], ['Old', true, '']]);
    expect((await db.get(project._id))._rev).toBe(rev);
    // A project export carries its live filters, not the deleted ones.
    const exported = await exportProjectDocs(project._id);
    expect(exported.filter(d => (d as { _id: string })._id.startsWith('meta:filter:')).map(d => (d as { name: string }).name)).toEqual(['Hot']);
    // Another project's filters are not mixed in.
    const other = await createProject('space:unsorted', 'Other');
    expect(await getSavedFilterRecords(other._id)).toEqual([]);
  });

  it('deleting a project removes its saved filters too', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Doomed');
    await putSavedFilterRecord(project._id, { name: 'Hot', search: '', filterCol: '', filterPrio: 0, filterTag: '' });
    await deleteProject(project._id);
    expect(await getSavedFilterRecords(project._id)).toEqual([]);
  });

  it('a project note is its own doc: logged, exported, searchable, and deleted with the project', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'House');
    const rev = (await db.get(project._id))._rev;
    expect(await getProjectNote(project._id)).toBe('');
    await putProjectNote(project._id, 'Paint: RAL 9010');
    // The same text again writes nothing.
    const noteRev = (await db.get('meta:note:' + project._id))._rev;
    await putProjectNote(project._id, 'Paint: RAL 9010');
    expect((await db.get('meta:note:' + project._id))._rev).toBe(noteRev);
    expect(await getProjectNote(project._id)).toBe('Paint: RAL 9010');
    expect((await db.get(project._id))._rev).toBe(rev);
    // Both entries can carry the same millisecond, so in either order.
    expect((await getRecentLogs(2)).map(describeLog)).toContain('Notes updated on "House"');
    expect((await exportProjectDocs(project._id)).map(d => (d as { _id: string })._id)).toContain('meta:note:' + project._id);
    expect((await searchProjectNotes('ral')).map(n => n.project._id)).toEqual([project._id]);
    expect(await searchProjectNotes('blue')).toEqual([]);
    // An archived project keeps its note but is not searched.
    await archiveProject(project._id);
    expect(await searchProjectNotes('ral')).toEqual([]);
    expect(await getProjectNote(project._id)).toBe('Paint: RAL 9010');
    await unarchiveProject(project._id);
    await deleteProject(project._id);
    await expect(db.get('meta:note:' + project._id)).rejects.toMatchObject({ status: 404 });
    // Typing still unsaved at that moment must not bring it back.
    await putProjectNote(project._id, 'late');
    await expect(db.get('meta:note:' + project._id)).rejects.toMatchObject({ status: 404 });
  });

  it('a note that cannot be read is an error, never an empty note', async () => {
    const spy = vi.spyOn(db, 'get').mockRejectedValue(Object.assign(new Error('db'), { status: 500 }));
    await expect(getProjectNote('project:x')).rejects.toThrow();
    spy.mockRestore();
  });

  it('removeColumn reassigns its tasks to the first remaining status', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const [firstCol, secondCol] = project.columns;
    const task = await createTask(project._id, 'space:unsorted', secondCol.id, 'Movable');
    await removeColumn(project._id, secondCol.id);
    const [moved] = await getTasksForProject(project._id);
    expect(moved.column_id).toBe(firstCol.id);
  });

  it('addColumn inserts before the done status, so finished tasks stay finished', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Add Status');
    const done = project.columns.at(-1)!;
    const task = await createTask(project._id, 'space:unsorted', done.id, 'Finished');
    const updated = await addColumn(project._id, 'Waiting');
    expect(updated.columns.at(-1)!.id).toBe(done.id);
    expect(updated.columns.at(-2)!.name).toBe('Waiting');
    expect((await getProjects('space:unsorted')).find(p => p._id === project._id)!.columns.at(-1)!.id).toBe((await getTaskById(task._id!))!.column_id);
  });

  it('addColumn places a status before the one named, and before done when that one is gone', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Place Status');
    const [first, second] = project.columns;
    let updated = await addColumn(project._id, 'Waiting', second.id);
    expect(updated.columns.map(c => c.name).indexOf('Waiting')).toBe(1);
    expect(updated.columns[0].id).toBe(first.id);
    expect(updated.columns[2].id).toBe(second.id);

    updated = await addColumn(project._id, 'Later', 'col:removed-elsewhere');
    expect(updated.columns.at(-2)!.name).toBe('Later');
    expect(updated.columns.at(-1)!.id).toBe(project.columns.at(-1)!.id);
  });

  it('removeColumn keeps a status another device added while its tasks were moving', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Remove Status');
    const doomed = project.columns[1];
    await createTask(project._id, 'space:unsorted', doomed.id, 'Moving');
    const realPut = db.put.bind(db);
    let synced = false;
    const spy = vi.spyOn(db, 'put').mockImplementation((async (doc: any, ...rest: any[]) => {
      if (!synced && String(doc._id).startsWith('task:')) {
        synced = true;
        const p = await db.get<any>(project._id);
        await realPut({ ...p, columns: [...p.columns, { id: 'col:remote', name: 'Blocked' }] });
      }
      return realPut(doc, ...rest);
    }) as never);
    try {
      const after = await removeColumn(project._id, doomed.id);
      expect(after.columns.map(c => c.id)).toContain('col:remote');
      expect(after.columns.map(c => c.id)).not.toContain(doomed.id);
    } finally { spy.mockRestore(); }
  });

  it('removeColumn also re-homes archived tasks, so unarchiving one shows it again', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Archive Status');
    const [firstCol, secondCol] = project.columns;
    const task = await createTask(project._id, 'space:unsorted', secondCol.id, 'Shelved');
    await archiveTask(task._id!);
    await removeColumn(project._id, secondCol.id);
    await unarchiveTask(task._id!);
    expect((await getTaskById(task._id!))!.column_id).toBe(firstCol.id);
  });

  it('deleteSpace also moves its archived projects to Unsorted', async () => {
    await seedSpace();
    const space = await createSpace('Gone', '#f97316');
    const project = await createProject(space._id, 'Shelved project');
    await archiveProject(project._id);
    await deleteSpace(space._id);
    await unarchiveProject(project._id);
    expect((await getProjects('space:unsorted')).some(p => p._id === project._id)).toBe(true);
  });

  // Another device deleted the space while a form here still offered it.
  it('a project saved into a space deleted elsewhere lands in Unsorted', async () => {
    await seedSpace();
    const space = await createSpace('Gone elsewhere', '#f97316');
    const kept = await createProject('space:unsorted', 'Renamed later');
    await db.remove(await db.get(space._id));
    const made = await createProject(space._id, 'Made after');
    expect(made.space_id).toBe('space:unsorted');
    await updateProject(kept._id, { name: 'Renamed', space_id: space._id });
    expect((await getProjects('space:unsorted')).map(p => p.name)).toEqual(expect.arrayContaining(['Made after', 'Renamed']));
    const copy = await createProjectFromTemplate(space._id, 'From template', kept._id, false);
    expect(copy.space_id).toBe('space:unsorted');
  });

  // A bulk tag wrote the whole list read before, erasing a tag that arrived
  // from another device meanwhile.
  it('adding or removing one tag keeps tags that arrived meanwhile', async () => {
    await seedSpace();
    const p = await createProject('space:unsorted', 'Tags');
    const t = await createTask(p._id, 'space:unsorted', p.columns[0].id, 'Tagged');
    await updateTask(t._id!, { tags: ['phone'] });
    await addTaskTag(t._id!, 'home');
    await addTaskTag(t._id!, 'home');
    expect((await getTaskById(t._id!))!.tags).toEqual(['phone', 'home']);
    await removeTaskTag(t._id!, 'home');
    expect((await getTaskById(t._id!))!.tags).toEqual(['phone']);
  });

  // Finished three days late at 23:00: the next turn is due yesterday, and a
  // 09:00 reminder for it would ring at once on the PC and never on the phone.
  it('a late repeat whose next reminder time is already past gets no reminder', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 10, 23, 0));
    try {
      await seedSpace();
      const p = await createProject('space:unsorted', 'Daily');
      const t = await createTask(p._id, 'space:unsorted', p.columns[0].id, 'Water plants');
      await updateTask(t._id!, { due_date: '2026-10-07', recurrence: 'daily', remindOnDue: true, reminder_at: null });
      await updateTask(t._id!, { column_id: p.columns.at(-1)!.id });
      const next = (await getTaskById(t._id!))!;
      expect(next.due_date).toBe('2026-10-08');
      expect(next.reminder_at).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('updateTask persists a checklist array', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Checklist Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'With subtasks');
    expect(task.checklist).toBeUndefined();

    await updateTask(task._id!, { checklist: [{ text: 'Step 1', done: false }, { text: 'Step 2', done: true }] });
    const [saved] = await getTasksForProject(project._id);
    expect(saved.checklist).toHaveLength(2);
    expect(saved.checklist?.filter(i => i.done)).toHaveLength(1);
  });
});

describe('createProjectFromTemplate', () => {
  it('a copied task links to nothing in the template project', async () => {
    await seedSpace();
    const template = await createProject('space:unsorted', 'Template Project');
    const a = await createTask(template._id, 'space:unsorted', template.columns[0].id, 'Blocker');
    const t = await createTask(template._id, 'space:unsorted', template.columns[0].id, 'Blocked');
    await linkBlockedBy(t._id!, a._id!);
    await linkRelatedTask(t._id!, a._id!);
    const copy = await createProjectFromTemplate('space:unsorted', 'New Project', template._id, true);
    const copied = (await getTasksForProject(copy._id)).find(x => x.title === 'Blocked')!;
    expect(copied.blocked_by ?? []).toEqual([]);
    expect(copied.related ?? []).toEqual([]);
  });

  it('copies the template\'s status structure with fresh column ids', async () => {
    await seedSpace();
    const template = await createProject('space:unsorted', 'Template Project');
    const copy = await createProjectFromTemplate('space:unsorted', 'New Project', template._id, false);
    expect(copy.columns.map(c => c.name)).toEqual(template.columns.map(c => c.name));
    expect(copy.columns.map(c => c.id)).not.toEqual(template.columns.map(c => c.id));
  });

  it('does not copy tasks when copyOpenTasks is false', async () => {
    await seedSpace();
    const template = await createProject('space:unsorted', 'Template Project');
    await createTask(template._id, 'space:unsorted', template.columns[0].id, 'Open task');
    const copy = await createProjectFromTemplate('space:unsorted', 'New Project', template._id, false);
    expect(await getTasksForProject(copy._id)).toHaveLength(0);
  });

  it('copies only open (not-in-last-column) tasks, remapped to the new columns, with deadlines/reminders reset', async () => {
    await seedSpace();
    const template = await createProject('space:unsorted', 'Template Project');
    const [firstCol, , , lastCol] = template.columns;
    await createTask(template._id, 'space:unsorted', firstCol.id, 'Open task');
    const doneTask = await createTask(template._id, 'space:unsorted', lastCol.id, 'Done task');
    await updateTask(doneTask._id!, { due_date: '2026-01-01', reminder_at: '2026-01-01T09:00' });

    const copy = await createProjectFromTemplate('space:unsorted', 'New Project', template._id, true);
    const copiedTasks = await getTasksForProject(copy._id);
    expect(copiedTasks).toHaveLength(1);
    expect(copiedTasks[0].title).toBe('Open task');
    expect(copiedTasks[0].due_date).toBeNull();
    expect(copiedTasks[0].reminder_at).toBeNull();
    expect(copy.columns.some(c => c.id === copiedTasks[0].column_id)).toBe(true);
    expect(template.columns.some(c => c.id === copiedTasks[0].column_id)).toBe(false);
  });

  it('resets checklist items to unchecked on the copy', async () => {
    await seedSpace();
    const template = await createProject('space:unsorted', 'Template Project');
    const task = await createTask(template._id, 'space:unsorted', template.columns[0].id, 'Checklist task');
    await updateTask(task._id!, { checklist: [{ text: 'Step 1', done: true }] });

    const copy = await createProjectFromTemplate('space:unsorted', 'New Project', template._id, true);
    const [copiedTask] = await getTasksForProject(copy._id);
    expect(copiedTask.checklist?.[0].done).toBe(false);
  });
});

describe('undo / Deleted (trash)', () => {
  it('getAllDeletedTasks returns every deleted task', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    for (let i = 0; i < 15; i++) {
      const t = await createTask(project._id, 'space:unsorted', colId, `Task ${i}`);
      await deleteTask(t._id!);
    }
    const all = await getAllDeletedTasks();
    expect(all).toHaveLength(15);
  });

  it('undoDelete restores a soft-deleted task', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Restore me');
    await deleteTask(task._id!);
    await undoDelete(task._id!);
    const tasks = await getTasksForProject(project._id);
    expect(tasks.map(t => t._id)).toContain(task._id);
  });

  it('undoDelete does not re-trigger the undo-toast listener (regression: chained undo toast, 2026-07-22)', async () => {
    // Real bug: undoDelete() used to call the same _undoListeners notify
    // that deleteTask() uses to pop up App.svelte's "Undo" toast.
    // showUndoToast() (the only real subscriber) pulls the single
    // most-recently-deleted task -- so restoring task A re-fired the
    // listener, which found task B (now the next most recent deleted
    // task) and popped a SECOND toast, chained off clicking the first
    // one's Undo button. subscribeUndo's callback must fire exactly once
    // per real delete, never on a restore.
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    const taskA = await createTask(project._id, 'space:unsorted', colId, 'Task A');
    const taskB = await createTask(project._id, 'space:unsorted', colId, 'Task B');

    let notifyCount = 0;
    const unsubscribe = subscribeUndo(() => { notifyCount++; });
    try {
      await deleteTask(taskA._id!);
      await deleteTask(taskB._id!);
      expect(notifyCount).toBe(2); // one per real delete
      await undoDelete(taskA._id!);
      expect(notifyCount).toBe(2); // unchanged -- a restore must not notify
    } finally {
      unsubscribe();
    }
  });

  // The Undo toast restores the id it is handed. Looking up "the most
  // recently deleted" instead could pick a different task whose
  // updated_at sorts later (a synced delete, or a skewed clock).
  it('subscribeUndo hands each listener the id that was just deleted', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    const taskA = await createTask(project._id, 'space:unsorted', colId, 'Task A');
    const taskB = await createTask(project._id, 'space:unsorted', colId, 'Task B');

    const ids: string[] = [];
    const unsubscribe = subscribeUndo((id) => { ids.push(id); });
    try {
      await deleteTask(taskB._id!);
      await deleteTask(taskA._id!);
      expect(ids).toEqual([taskB._id, taskA._id]);
    } finally {
      unsubscribe();
    }
  });

  it('deleteForever hard-removes a single trashed task', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Gone forever');
    await deleteTask(task._id!);
    await deleteForever(task._id!);
    await expect(db.get(task._id!)).rejects.toThrow();
    expect(await getAllDeletedTasks()).toHaveLength(0);
  });

  it('emptyTrash hard-removes every soft-deleted task and reports the count', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    for (let i = 0; i < 5; i++) {
      const t = await createTask(project._id, 'space:unsorted', colId, `Task ${i}`);
      await deleteTask(t._id!);
    }
    const removed = await emptyTrash();
    expect(removed).toBe(5);
    expect(await getAllDeletedTasks()).toHaveLength(0);
  });

  it('emptyTrash leaves live and archived tasks alone', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    const live = await createTask(project._id, 'space:unsorted', colId, 'Live');
    const shelved = await createTask(project._id, 'space:unsorted', colId, 'Archived');
    await archiveTask(shelved._id!);
    const binned = await createTask(project._id, 'space:unsorted', colId, 'Binned');
    await deleteTask(binned._id!);
    expect(await emptyTrash()).toBe(1);
    await expect(db.get(binned._id!)).rejects.toThrow();
    expect((await db.get(live._id!))._id).toBe(live._id);
    expect((await db.get<{ archived?: boolean }>(shelved._id!)).archived).toBe(true);
  });
});

describe('new tasks and the Board', () => {
  it('a new task goes to the end of its status', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Order');
    const colId = project.columns[0].id;
    const a = await createTask(project._id, 'space:unsorted', colId, 'A');
    const b = await createTask(project._id, 'space:unsorted', colId, 'B');
    const c = await createTask(project._id, 'space:unsorted', colId, 'C');
    expect(a.position).toBeLessThan(b.position);
    expect(b.position).toBeLessThan(c.position);
    const shown = (await getTasksForProject(project._id)).sort((x, y) => x.position - y.position);
    expect(shown.map(t => t.title)).toEqual(['A', 'B', 'C']);
  });

  it('archived tasks stay off the Board', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Shelf');
    const colId = project.columns[0].id;
    const keep = await createTask(project._id, 'space:unsorted', colId, 'Keep');
    const shelved = await createTask(project._id, 'space:unsorted', colId, 'Shelved');
    await archiveTask(shelved._id!);
    expect((await getTasksForProject(project._id)).map(t => t._id)).toEqual([keep._id]);
  });
});

// "Done" has no boolean field — a task counts as complete when its
// column_id equals the project's *last* column. Agenda, dashboard overdue
// counts, and reminders all rely on this convention independently; this
// test exercises it across the two query functions to catch drift between
// them (there is no shared helper enforcing it, only convention).
describe('"done" is positional (column_id === last column)', () => {
  // Another device moved the task while a card menu here still showed the
  // old project's statuses: the pick is mapped, never stored as a foreign id.
  it('a status from the old project of a task is mapped onto its new one', async () => {
    await seedSpace();
    const a = await createProject('space:unsorted', 'Old home');
    const b = await createProject('space:unsorted', 'New home');
    const task = await createTask(a._id, 'space:unsorted', a.columns[0].id, 'Moved away');
    await updateTask(task._id!, { project_id: b._id, column_id: b.columns[0].id });
    await updateTask(task._id!, { column_id: a.columns.at(-1)!.id });
    expect((await getTaskById(task._id!))!.column_id).toBe(b.columns.at(-1)!.id);
    await updateTask(task._id!, { column_id: 'col:from-nowhere' });
    expect((await getTaskById(task._id!))!.column_id).toBe(b.columns.at(-1)!.id);
  });

  it('getAllTasksDue excludes a task sitting in the last column, even if overdue', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const lastCol = project.columns.at(-1)!;
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Overdue task');
    await updateTask(task._id!, { due_date: '2020-01-01' });

    let due = await getAllTasksDue();
    expect(due.map(t => t._id)).toContain(task._id);

    await updateTask(task._id!, { column_id: lastCol.id });
    due = await getAllTasksDue();
    expect(due.map(t => t._id)).not.toContain(task._id);
  });

  it('getDashboardData gives each project its earliest open due date from today on', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Next Due');
    const [first] = project.columns, last = project.columns.at(-1)!;
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDateStr(d); };
    const mk = async (title: string, due: string, col = first.id) => updateTask((await createTask(project._id, 'space:unsorted', col, title))._id!, { due_date: due });
    await mk('Overdue', day(-2));
    await mk('Done sooner', day(1), last.id);
    await mk('Later', day(9));
    await mk('Next', day(3));
    expect((await getDashboardData()).byProject[project._id].nextDue).toBe(day(3));
  });

  it('getDashboardData excludes a completed task from the overdue list and count', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const lastCol = project.columns.at(-1)!;
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Overdue task');
    await updateTask(task._id!, { due_date: '2020-01-01' });

    let data = await getDashboardData();
    expect(data.overdueTasks.map(t => t._id)).toContain(task._id);
    expect(data.byProject[project._id].overdue).toBe(1);

    await updateTask(task._id!, { column_id: lastCol.id });
    data = await getDashboardData();
    expect(data.overdueTasks.map(t => t._id)).not.toContain(task._id);
    expect(data.byProject[project._id].overdue).toBe(0);
  });

  it('getDashboardData: weekly-completed count, busiest project, and today tasks', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Weekly Project');
    const lastCol = project.columns.at(-1)!;
    const otherProject = await createProject('space:unsorted', 'Quiet Project');
    const otherLastCol = otherProject.columns.at(-1)!;

    // Two tasks completed (moved to the last column) this week in `project`,
    // one in `otherProject` — project should come out as busiest.
    const t1 = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Done 1');
    await updateTask(t1._id!, { column_id: lastCol.id });
    const t2 = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Done 2');
    await updateTask(t2._id!, { column_id: lastCol.id });
    const t3 = await createTask(otherProject._id, 'space:unsorted', otherProject.columns[0].id, 'Done 3');
    await updateTask(t3._id!, { column_id: otherLastCol.id });

    // Not-done task due today should show up in todayTasks. Must be the
    // LOCAL calendar date, same as getDashboardData's own comparison —
    // toISOString() is UTC, which made this exact test fail only when run
    // between midnight and UTC-offset o'clock local time (caught live at
    // 02:42 UTC+4, 2026-07-23; the v5.7.1 pass fixed this class in app
    // code but missed this test-side copy).
    const todayStr = localDateStr(new Date());
    const todayTask = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Due today');
    await updateTask(todayTask._id!, { due_date: todayStr });

    const data = await getDashboardData();
    expect(data.completedLast7Days).toBe(3);
    expect(data.busiestProjectName).toBe('Weekly Project');
    expect(data.todayTasks.map(t => t._id)).toContain(todayTask._id);
    // Completed tasks (in the last column) must not leak into todayTasks
    // even if they happened to have today's due_date.
    expect(data.todayTasks.map(t => t._id)).not.toContain(t1._id);
  });

  it('getDashboardData: uncapped today counts (open and finished), per-project open count, uncapped pinned list', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Phone Home');
    const lastCol = project.columns.at(-1)!;
    const todayStr = localDateStr(new Date());
    // 12 open tasks due today: todayTasks caps at 10, the counts must not.
    for (let i = 0; i < 12; i++) {
      const t = await createTask(project._id, 'space:unsorted', project.columns[0].id, `Open ${i}`);
      await updateTask(t._id!, { due_date: todayStr, pinned: true });
    }
    const done = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Finished today');
    await updateTask(done._id!, { due_date: todayStr, column_id: lastCol.id });

    const data = await getDashboardData();
    expect(data.todayTasks).toHaveLength(10);
    expect(data.todayOpenCount).toBe(12);
    expect(data.todayDoneCount).toBe(1);
    expect(data.overdueCount).toBe(Object.values(data.byProject).reduce((n, p) => n + p.overdue, 0));
    expect(data.byProject[project._id].open).toBe(12);
    expect(data.byProject[project._id].total).toBe(13);
    expect(data.pinnedTasks).toHaveLength(10);
    expect(data.pinnedAll).toHaveLength(12);
  });

  it('getDashboardData excludes a completed task from the pinned list and count (owner-caught bug, 2026-07-30)', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Pinned Project');
    const lastCol = project.columns.at(-1)!;
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Pinned task');
    await updateTask(task._id!, { pinned: true });

    let data = await getDashboardData();
    expect(data.pinnedTasks.map(t => t._id)).toContain(task._id);
    expect(data.byProject[project._id].pinned).toBe(1);

    await updateTask(task._id!, { column_id: lastCol.id });
    data = await getDashboardData();
    expect(data.pinnedTasks.map(t => t._id)).not.toContain(task._id);
    expect(data.byProject[project._id].pinned).toBe(0);
  });

  it('archiveProject/unarchiveProject write a changelog entry (maintenance pass fix, v4.10.0)', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Log Test Project');

    await archiveProject(project._id);
    let logs = await getRecentLogs(20);
    expect(logs.some(l => l.ref === project._id && l.action === 'update' && l.field === 'archived' && l.to === true)).toBe(true);

    await unarchiveProject(project._id);
    logs = await getRecentLogs(20);
    expect(logs.some(l => l.ref === project._id && l.action === 'update' && l.field === 'archived' && l.to === false)).toBe(true);
  });
});

describe('recurring tasks', () => {
  // Single task object for the whole series (matches Todoist/Google
  // Tasks/Microsoft To Do/Apple Reminders) -- moving a recurring task
  // into the last column resets IT in place rather than spawning a
  // second card. A first version spawned a new task per completion;
  // changed after owner feedback (2026-07-19: "now we have two task
  // with same name").
  it('resets a daily task back into the first column with the due date advanced, in place -- no second task', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Water plants');
    await updateTask(task._id!, { due_date: '2026-07-15', recurrence: 'daily' });

    const result = await updateTask(task._id!, { column_id: lastCol });

    const tasks = await getTasksForProject(project._id);
    expect(tasks).toHaveLength(1);
    expect(result.column_id).toBe(firstCol);
    expect(result.due_date).toBe('2026-07-16');
    expect(result.recurrence).toBe('daily');
    const stored = tasks[0];
    expect(stored.column_id).toBe(firstCol);
    expect(stored.due_date).toBe('2026-07-16');
  });

  // Every Undo of a status change restores completionSnapshot(); a field the
  // recurrence reset writes but the snapshot misses would stay changed after
  // Undo in all five places that offer it.
  it('finishing a repeating task changes only COMPLETION_FIELDS, and their snapshot undoes it', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Undo Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[1].id, 'Stretch');
    await updateTask(task._id!, { due_date: '2026-07-15', recurrence: 'daily', reminder_at: '2026-07-15T09:00:00.000Z', checklist: [{ text: 'a', done: true }] });
    const before = await db.get(task._id!) as any;

    await updateTask(task._id!, { column_id: project.columns.at(-1)!.id });
    const after = await db.get(task._id!) as any;
    const meta = new Set(['_rev', 'updated_at', 'source']);
    const changed = Object.keys({ ...before, ...after }).filter(k => !meta.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    expect(changed.length).toBeGreaterThan(1);
    for (const k of changed) expect(COMPLETION_FIELDS).toContain(k);

    await updateTask(task._id!, completionSnapshot(before));
    const undone = await db.get(task._id!) as any;
    for (const k of COMPLETION_FIELDS) expect(undone[k]).toEqual(before[k]);
  });

  it('advances weekly by 7 days and monthly by 1 month', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;

    const weekly = await createTask(project._id, 'space:unsorted', firstCol, 'Weekly');
    await updateTask(weekly._id!, { due_date: '2026-07-15', recurrence: 'weekly' });
    const weeklyResult = await updateTask(weekly._id!, { column_id: lastCol });

    const monthly = await createTask(project._id, 'space:unsorted', firstCol, 'Monthly');
    await updateTask(monthly._id!, { due_date: '2026-07-15', recurrence: 'monthly' });
    const monthlyResult = await updateTask(monthly._id!, { column_id: lastCol });

    expect(weeklyResult.due_date).toBe('2026-07-22');
    expect(monthlyResult.due_date).toBe('2026-08-15');
  });

  it('advances from the original due date, not from today, so a late completion does not drift the schedule', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    // A task that was due last week (completed late) should still advance
    // relative to ITS due date, landing on next week's occurrence of the
    // same weekday -- not "today + 1 week".
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Standup');
    await updateTask(task._id!, { due_date: '2026-07-01', recurrence: 'weekly' });
    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.due_date).toBe('2026-07-08');
  });

  it('does not reset a non-recurring task when it is completed -- it stays in the last column', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'One-off');
    await updateTask(task._id!, { due_date: '2026-07-15' });

    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.column_id).toBe(lastCol);
    const tasks = await getTasksForProject(project._id);
    expect(tasks).toHaveLength(1);
  });

  it('skipRecurrence advances the due date like a completion would, but leaves the task in its current column', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Gym', { checklist: [{ text: 'Warm up', done: true }] });
    await updateTask(task._id!, { due_date: '2026-07-15', recurrence: 'weekly' });

    const result = await skipRecurrence(task._id!);

    expect(result.due_date).toBe('2026-07-22');
    expect(result.column_id).toBe(firstCol);
    expect(result.checklist).toEqual([{ text: 'Warm up', done: false }]);
  });

  it('skipRecurrence rejects a task that is not set to repeat', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'One-off');
    await updateTask(task._id!, { due_date: '2026-07-15' });

    await expect(skipRecurrence(task._id!)).rejects.toThrow();
  });

  it('advances by recurrenceInterval instead of always 1, for daily/weekly/monthly', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;

    const daily = await createTask(project._id, 'space:unsorted', firstCol, 'Every 3 days');
    await updateTask(daily._id!, { due_date: '2026-07-15', recurrence: 'daily', recurrenceInterval: 3 });
    const dailyResult = await updateTask(daily._id!, { column_id: lastCol });
    expect(dailyResult.due_date).toBe('2026-07-18');

    const weekly = await createTask(project._id, 'space:unsorted', firstCol, 'Every 2 weeks');
    await updateTask(weekly._id!, { due_date: '2026-07-15', recurrence: 'weekly', recurrenceInterval: 2 });
    const weeklyResult = await updateTask(weekly._id!, { column_id: lastCol });
    expect(weeklyResult.due_date).toBe('2026-07-29');

    const monthly = await createTask(project._id, 'space:unsorted', firstCol, 'Every 3 months');
    await updateTask(monthly._id!, { due_date: '2026-07-15', recurrence: 'monthly', recurrenceInterval: 3 });
    const monthlyResult = await updateTask(monthly._id!, { column_id: lastCol });
    expect(monthlyResult.due_date).toBe('2026-10-15');
  });

  it('treats a missing recurrenceInterval as 1, same as every doc before this shipped', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Plain weekly');
    await updateTask(task._id!, { due_date: '2026-07-15', recurrence: 'weekly' });

    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.due_date).toBe('2026-07-22');
  });

  it('recurrenceWeekdaysOnly skips a landed-on Saturday/Sunday to the following Monday', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    // 2026-07-17 is a Friday -- a plain daily advance lands on Saturday
    // the 18th; weekdaysOnly should push it to Monday the 20th instead.
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Standup');
    await updateTask(task._id!, { due_date: '2026-07-17', recurrence: 'daily', recurrenceWeekdaysOnly: true });

    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.due_date).toBe('2026-07-20');
  });

  it('does not re-trigger the reset when a recurring task is moved back out of the first column normally', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const midCol = project.columns[1].id;
    const lastCol = project.columns.at(-1)!.id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Water plants');
    await updateTask(task._id!, { due_date: '2026-07-15', recurrence: 'daily' });
    await updateTask(task._id!, { column_id: lastCol }); // completes -> resets to firstCol, due 07-16

    // Normal workflow: move the (reset) task into a middle column -- must
    // not be misread as another completion.
    const result = await updateTask(task._id!, { column_id: midCol });

    expect(result.column_id).toBe(midCol);
    expect(result.due_date).toBe('2026-07-16'); // unchanged by this move
    const tasks = await getTasksForProject(project._id);
    expect(tasks).toHaveLength(1);
  });

  it('carries over tags, priority, and custom values, and resets the checklist to unchecked', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Weekly review');
    await updateTask(task._id!, {
      due_date: '2026-07-15', recurrence: 'weekly', priority: 3, tags: ['work', 'urgent'],
      checklist: [{ text: 'Check inbox', done: true }, { text: 'Plan week', done: false }],
    });

    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.priority).toBe(3);
    expect(result.tags).toEqual(['work', 'urgent']);
    expect(result.checklist).toEqual([{ text: 'Check inbox', done: false }, { text: 'Plan week', done: false }]);
  });

  it('falls back to today as the base date when due_date is missing', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    // Directly write a recurrence rule without a due_date -- shouldn't
    // normally happen via the UI (CardDetail clears recurrence when
    // due_date is cleared), but db.ts must not crash if it does.
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'No due date');
    await updateTask(task._id!, { recurrence: 'daily' });

    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.column_id).toBe(firstCol);
    expect(result.due_date).not.toBeNull();
  });

  it('logs the completion as a move to the last column, with the due-date advance in its diffs', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    const lastColName = project.columns.at(-1)!.name;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Water plants');
    await updateTask(task._id!, { due_date: '2026-07-15', recurrence: 'daily' });

    await updateTask(task._id!, { column_id: lastCol });

    const logs = await getRecentLogs(20);
    const moveLog = logs.find(l => l.ref === task._id && l.action === 'move');
    expect(moveLog?.to).toBe(lastColName);
    expect(moveLog?.diffs?.due_date).toEqual({ from: '2026-07-15', to: '2026-07-16' });
  });

  // Recurrence edge cases beyond the daily/weekly/monthly and no-drift tests
  // above: month-end dates, DST, and a long-offline gap.
  describe('month-end clamping', () => {
    it('clamps Jan 31 monthly to Feb 28 in a non-leap year, instead of overflowing to March', async () => {
      await seedSpace();
      const project = await createProject('space:unsorted', 'Recurring Project');
      const firstCol = project.columns[0].id;
      const lastCol = project.columns.at(-1)!.id;
      const task = await createTask(project._id, 'space:unsorted', firstCol, 'Pay rent');
      await updateTask(task._id!, { due_date: '2026-01-31', recurrence: 'monthly' });

      const result = await updateTask(task._id!, { column_id: lastCol });
      expect(result.due_date).toBe('2026-02-28');
    });

    it('clamps Jan 31 monthly to Feb 29 in a leap year', async () => {
      await seedSpace();
      const project = await createProject('space:unsorted', 'Recurring Project');
      const firstCol = project.columns[0].id;
      const lastCol = project.columns.at(-1)!.id;
      const task = await createTask(project._id, 'space:unsorted', firstCol, 'Pay rent');
      await updateTask(task._id!, { due_date: '2028-01-31', recurrence: 'monthly' });

      const result = await updateTask(task._id!, { column_id: lastCol });
      expect(result.due_date).toBe('2028-02-29');
    });

    it('clamps Mar 31 monthly to Apr 30, not May 1', async () => {
      await seedSpace();
      const project = await createProject('space:unsorted', 'Recurring Project');
      const firstCol = project.columns[0].id;
      const lastCol = project.columns.at(-1)!.id;
      const task = await createTask(project._id, 'space:unsorted', firstCol, 'Month-end task');
      await updateTask(task._id!, { due_date: '2026-03-31', recurrence: 'monthly' });

      const result = await updateTask(task._id!, { column_id: lastCol });
      expect(result.due_date).toBe('2026-04-30');
    });

    it('clamps Dec 31 monthly to Jan 31 of the next year (mid-month days are unaffected by clamping)', async () => {
      await seedSpace();
      const project = await createProject('space:unsorted', 'Recurring Project');
      const firstCol = project.columns[0].id;
      const lastCol = project.columns.at(-1)!.id;
      const task = await createTask(project._id, 'space:unsorted', firstCol, 'Year-end task');
      await updateTask(task._id!, { due_date: '2026-12-31', recurrence: 'monthly' });

      const result = await updateTask(task._id!, { column_id: lastCol });
      expect(result.due_date).toBe('2027-01-31');
    });

    it('does not clamp a mid-month date that fits in every month', async () => {
      await seedSpace();
      const project = await createProject('space:unsorted', 'Recurring Project');
      const firstCol = project.columns[0].id;
      const lastCol = project.columns.at(-1)!.id;
      const task = await createTask(project._id, 'space:unsorted', firstCol, 'Mid-month task');
      await updateTask(task._id!, { due_date: '2026-01-15', recurrence: 'monthly' });

      const result = await updateTask(task._id!, { column_id: lastCol });
      expect(result.due_date).toBe('2026-02-15');
    });
  });

  it('shifts a reminder across a DST transition without changing its local wall-clock time', async () => {
    // US spring-forward, 2026-03-08. A weekly reminder set for 9:00 AM
    // local the week before must still read 9:00 AM local the week after,
    // even though the absolute UTC offset changed by an hour in between.
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Weekly standup');
    const reminderBefore = new Date('2026-03-01T09:00:00');
    await updateTask(task._id!, {
      due_date: '2026-03-01', recurrence: 'weekly', reminder_at: reminderBefore.toISOString(),
    });

    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.due_date).toBe('2026-03-08');
    const reminderAfter = new Date(result.reminder_at!);
    expect(reminderAfter.getHours()).toBe(9);
    expect(reminderAfter.getMinutes()).toBe(0);
  });

  it('advances exactly one occurrence when completed after a long offline gap, not one per skipped cycle', async () => {
    // Recurrence only ever advances in response to an explicit completion
    // (moving into the last column) -- there's no wall-clock catch-up loop,
    // so a task left uncompleted for months while the device was offline
    // simply shows as very overdue and advances once, the same as any
    // other late completion (see the "no drift" test above for the
    // single-cycle case this generalizes).
    await seedSpace();
    const project = await createProject('space:unsorted', 'Recurring Project');
    const firstCol = project.columns[0].id;
    const lastCol = project.columns.at(-1)!.id;
    const task = await createTask(project._id, 'space:unsorted', firstCol, 'Water plants');
    await updateTask(task._id!, { due_date: '2026-01-01', recurrence: 'daily' });

    const result = await updateTask(task._id!, { column_id: lastCol });

    expect(result.due_date).toBe('2026-01-02');
    const tasks = await getTasksForProject(project._id);
    expect(tasks).toHaveLength(1);
  });
});

describe('task cache sequence bookkeeping', () => {
  beforeEach(seedSpace);

  it('does not skip a write that lands during a full reload', async () => {
    // The cache resumes from a stored sequence, so that number has to be a
    // lower bound on what the cache actually holds. Taken alongside the rows
    // rather than before them, a write arriving in between is counted by the
    // sequence but missing from the rows, and the next catch-up resumes past
    // it -- the cache then serves a stale copy until something forces another
    // full reload, which normally never happens. Sync delivers writes at
    // arbitrary moments, so this goes wrong over weeks, not on day one.
    const project = await createProject('space:unsorted', 'Cache');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Tagged', {
      tags: ['before'],
    });

    // Two spies, because the bug needs a FULL reload and a write inside it.
    // First: make the incremental catch-up decline, which is what sends the
    // cache down the full-reload path (its real trigger is >500 changes).
    const realChanges = db.changes.bind(db);
    let declined = false;
    const changesSpy = vi.spyOn(db, 'changes').mockImplementation(((opts?: any) => {
      if (!declined) {
        declined = true;
        return Promise.resolve({ results: new Array(600).fill({ id: 'x', changes: [] }), last_seq: 0 }) as any;
      }
      return realChanges(opts);
    }) as any);

    // Second: land a competing write while that reload is in flight. info()
    // resolves only once the write is committed, which is exactly the moment
    // the sequence must not be captured from.
    const realInfo = db.info.bind(db);
    let injected = false;
    const infoSpy = vi.spyOn(db, 'info').mockImplementation((async () => {
      if (!injected) {
        injected = true;
        const doc = await db.get<any>(task._id!);
        await db.put({ ...doc, tags: ['after'] });
      }
      return realInfo();
    }) as any);

    try {
      invalidateTaskCache();
      await getAllTags(); // declines catch-up, full-reloads, write interleaved
      expect(declined && injected).toBe(true); // the setup actually happened
    } finally {
      changesSpy.mockRestore();
      infoSpy.mockRestore();
    }

    // Either the rows already carried the write, or the recorded sequence
    // still lets the next catch-up replay it. Both are fine; losing it is not.
    invalidateTaskCache();
    expect(await getAllTags()).toContain('after');
  });

  it('a write invalidated while a catch-up is reading keeps the cache stale', async () => {
    const project = await createProject('space:unsorted', 'Cache gen');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Tagged', { tags: ['before'] });
    await getAllTags(); // warm

    // The catch-up's read resolves first; the write and its invalidation land
    // before the catch-up records itself as current.
    const realChanges = db.changes.bind(db);
    let injected = false;
    const spy = vi.spyOn(db, 'changes').mockImplementation((async (opts?: any) => {
      const res = await realChanges(opts);
      if (!injected) {
        injected = true;
        const doc = await db.get<any>(task._id!);
        await db.put({ ...doc, tags: ['after'] });
        invalidateTaskCache();
      }
      return res;
    }) as any);

    try {
      invalidateTaskCache();
      expect(await getAllTags()).toContain('before');
      expect(injected).toBe(true);
    } finally {
      spy.mockRestore();
    }
    // No further invalidation: the one made during the read must still count.
    expect(await getAllTags()).toContain('after');
  });

  it('reads arriving during a refresh share it, until a write lands', async () => {
    const project = await createProject('space:unsorted', 'Cache share');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Shared', { tags: ['one'] });
    await getAllTags(); // warm

    // The first refresh is held open until the write below has landed.
    const realChanges = db.changes.bind(db);
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    let calls = 0;
    const spy = vi.spyOn(db, 'changes').mockImplementation((async (opts?: any) => {
      if (calls++ === 0) await gate;
      return realChanges(opts);
    }) as any);
    try {
      invalidateTaskCache();
      const burst = Array.from({ length: 12 }, () => getAllTags());
      // A write after the refresh began must not be answered by that refresh.
      const doc = await db.get<any>(task._id!);
      await db.put({ ...doc, tags: ['two'] });
      invalidateTaskCache();
      const late = getAllTags();
      release();
      await Promise.all(burst);
      expect(await late).toContain('two');
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('checkIntegrity / repairDatabase', () => {
  it('detects an orphaned task pointing at a missing project', async () => {
    await seedSpace();
    await db.put({
      _id: 'task:orphan', type: 'task', project_id: 'project:does-not-exist', space_id: 'space:unsorted',
      column_id: 'col:x', title: 'Orphan', body: '', priority: 1, due_date: null, reminder_at: null,
      tags: [], position: 0, deleted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), source: 'pc',
    });
    const { issues } = await checkIntegrity();
    expect(issues.some(i => i.type === 'orphaned_task')).toBe(true);
  });

  it('repairDatabase reassigns an orphaned task to the Unsorted space instead of leaving it broken', async () => {
    await seedSpace();
    const fallback = await createProject('space:unsorted', 'Fallback');
    await db.put({
      _id: 'task:orphan', type: 'task', project_id: 'project:does-not-exist', space_id: 'space:unsorted',
      column_id: 'col:x', title: 'Orphan', body: '', priority: 1, due_date: null, reminder_at: null,
      tags: [], position: 0, deleted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), source: 'pc',
    });
    const { fixed } = await repairDatabase();
    expect(fixed).toBeGreaterThan(0);
    const fixedDoc = await db.get<any>('task:orphan');
    expect(fixedDoc.project_id).toBe(fallback._id);
  });

  // A last status of "offline" stuck after sync was turned off, and repair
  // then skipped every fix that waits for a sync.
  it('with sync off, repair fixes what would wait for a sync', async () => {
    const { setSyncEnabled } = await import('../src/config');
    const { syncState } = await import('../src/lib/db');
    await seedSpace();
    await createProject('space:unsorted', 'Fallback');
    await db.put({
      _id: 'task:orphan-off', type: 'task', project_id: 'project:gone', space_id: 'space:unsorted',
      column_id: 'col:x', title: 'Orphan', body: '', priority: 1, due_date: null, reminder_at: null,
      tags: [], position: 0, deleted: false, created_at: '', updated_at: '', source: 'pc',
    });
    setSyncEnabled(false);
    const was = syncState.status;
    syncState.status = 'offline';
    try {
      const { fixed, skipped } = await repairDatabase();
      expect(skipped).toBe(0);
      expect(fixed).toBeGreaterThan(0);
    } finally { syncState.status = was; }
  });

  it('Select options are stored once each, on add and on edit', async () => {
    await seedSpace();
    const [f] = await addCustomFieldDef('Stage', 'select', ['Alpha', 'Beta', 'alpha', 'Gamma']);
    expect(f.options).toEqual(['Alpha', 'Beta', 'Gamma']);
    const [g] = await updateCustomFieldDef(f.id, { options: ['One', 'One', 'Two'] });
    expect(g.options).toEqual(['One', 'Two']);
  });

  // The editor opened with Alpha, Beta; another device added Gamma meanwhile.
  it('a field saved from an editor keeps a choice added elsewhere since it opened', async () => {
    await seedSpace();
    const [f] = await addCustomFieldDef('Phase', 'select', ['Alpha', 'Beta']);
    await updateCustomFieldDef(f.id, { options: ['Alpha', 'Beta', 'Gamma'] });
    const [g] = await updateCustomFieldDef(f.id, { name: 'Stage', options: ['Alpha', 'Beta2'] }, ['Alpha', 'Beta']);
    expect(g.name).toBe('Stage');
    expect(g.options).toEqual(['Alpha', 'Beta2', 'Gamma']);
  });

  it('reports conflicts on non-task docs too, matching what the sync badge counts', async () => {
    // The conflict pass used to list entity prefixes only, so a conflict on
    // the custom-fields doc showed in the sync badge and the Resolve screen
    // but never in maintenance.
    await seedSpace();
    await addCustomFieldDef('Owner', 'text');

    const base = await db.get<any>('meta:custom_fields');
    await db.bulkDocs(
      [{ ...base, _rev: '9-conflictingrevisionhashforthecustomfieldsdoc', fields: [{ id: 'field:other', name: 'Rival', type: 'text' }] }],
      { new_edits: false },
    );

    const conflicts = (await checkIntegrity()).issues.filter(i => i.type === 'conflict');
    expect(conflicts.map(c => c.docId)).toContain('meta:custom_fields');
  });

  it('never auto-resolves a genuine conflict, and points at the screen that can', async () => {
    // Keeping whichever revision PouchDB calls the winner is arbitrary, not
    // "most recent" -- auto-repairing this threw away one device's edit.
    await seedSpace();
    const project = await createProject('space:unsorted', 'Conflicted');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Two edits');

    // Two competing leaves for the same doc, the shape replication produces.
    const base = await db.get<any>(task._id!);
    await db.put({ ...base, title: 'Edited on the laptop' });
    await db.bulkDocs(
      [{ ...base, _rev: base._rev.replace(/^\d+/, (n: string) => String(Number(n) + 1)).replace(/-.*/, '-conflictingrevisionhash'), title: 'Edited on the phone' }],
      { new_edits: false },
    );

    const before = (await checkIntegrity()).issues.filter(i => i.type === 'conflict');
    expect(before.length).toBe(1);
    expect(before[0].description).toMatch(/^Task ".+" was edited on two devices\. Choose which of the 2 versions to keep in Settings → Sync\.$/);

    const { fixed, skipped } = await repairDatabase();
    expect(fixed).toBe(0);
    expect(skipped).toBe(1);

    // Both versions survive for the user to choose between.
    const after = await db.get<any>(task._id!, { conflicts: true });
    expect(after._conflicts?.length).toBe(1);
  });

  it('repairs an orphaned task for good, even with no project in Unsorted', async () => {
    // Archiving it and leaving project_id dangling looked like a fix but
    // was not: checkIntegrity does not skip archived tasks, so it came back
    // as an orphan on every later run while repair kept claiming success.
    await seedSpace();
    for (const p of await getProjects('space:unsorted')) await deleteProject(p._id!);
    expect(await getProjects('space:unsorted')).toHaveLength(0);

    await db.put({
      _id: 'task:perma-orphan', type: 'task', project_id: 'project:gone', space_id: 'space:unsorted',
      column_id: 'col:x', title: 'Orphan', body: '', priority: 1, due_date: null, reminder_at: null,
      tags: [], position: 0, deleted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), source: 'pc',
    });

    await repairDatabase();
    expect((await checkIntegrity()).issues.filter(i => i.type === 'orphaned_task')).toHaveLength(0);

    const fixed = await db.get<any>('task:perma-orphan');
    expect(fixed.project_id).not.toBe('project:gone');
    await db.get(fixed.project_id); // resolves, so the task is reachable again
  });

  it('flags a project with zero statuses for manual review, and does not auto-repair it', async () => {
    await seedSpace();
    await db.put({
      _id: 'project:empty', type: 'project', space_id: 'space:unsorted', name: 'No Statuses',
      position: 0, columns: [], default_view: 'kanban', updated_at: new Date().toISOString(), source: 'pc',
    });
    const before = await checkIntegrity();
    expect(before.issues.some(i => i.type === 'no_columns')).toBe(true);
    await repairDatabase();
    const after = await checkIntegrity();
    expect(after.issues.some(i => i.type === 'no_columns')).toBe(true);
  });
});

// The step sequencing/message-formatting behind
// SettingsPanel.svelte's "Run Maintenance" flow, extracted to
// runMaintenanceSteps() specifically so it's reachable without mounting
// that whole component — see its own comment in db.ts.
describe('runMaintenanceSteps', () => {
  it('runs all 5 steps in order, each reported running-then-done, and skips repair when nothing is broken', async () => {
    localStorage.removeItem('offlog_compacted');
    await seedSpace();
    const project = await createProject('space:unsorted', 'Clean Project');
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A task');

    const seen: { key: string; status: string }[] = [];
    const { remainingIssues } = await runMaintenanceSteps((s) => seen.push({ key: s.key, status: s.status }));

    expect(remainingIssues).toEqual([]);
    // Every step reports 'running' immediately before its own settled
    // status, in fixed key order -- exactly what the Settings step list
    // renders a spinner-then-checkmark from.
    expect(seen).toEqual([
      { key: 'check', status: 'running' }, { key: 'check', status: 'done' },
      { key: 'repair', status: 'skipped' },
      { key: 'history', status: 'running' }, { key: 'history', status: 'done' },
      { key: 'trash', status: 'running' }, { key: 'trash', status: 'done' },
      { key: 'compact', status: 'running' }, { key: 'compact', status: 'done' },
    ]);
  });

  it('asks before repairing, and leaves the data alone when declined', async () => {
    // Repair rewrites docs and drops conflicting revisions with no undo.
    await seedSpace();
    await createProject('space:unsorted', 'Fallback');
    await db.put({
      _id: 'task:unconfirmed', type: 'task', project_id: 'project:gone', space_id: 'space:unsorted',
      column_id: 'col:x', title: 'Orphan', body: '', priority: 1, due_date: null, reminder_at: null,
      tags: [], position: 0, deleted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), source: 'pc',
    });

    const steps: Record<string, { status: string; note: string }> = {};
    const { remainingIssues } = await runMaintenanceSteps(
      (st) => { if (st.status !== 'running') steps[st.key] = { status: st.status, note: st.note }; },
      { confirmRepair: async () => false },
    );

    expect(steps.repair.status).toBe('skipped');
    expect(steps.repair.note).toMatch(/not confirmed/i);
    expect(remainingIssues.length).toBeGreaterThan(0);
    // Untouched: still pointing at the missing project.
    expect((await db.get<any>('task:unconfirmed')).project_id).toBe('project:gone');
  });

  it('stops between steps when cancelled, marking the rest cancelled', async () => {
    await seedSpace();
    await createProject('space:unsorted', 'Clean');

    const steps: Record<string, { status: string; note: string }> = {};
    const res = await runMaintenanceSteps(
      (st) => { if (st.status !== 'running') steps[st.key] = { status: st.status, note: st.note }; },
      { isCancelled: () => true },
    );

    expect(res.cancelled).toBe(true);
    // The check step already ran before the first cancel poll; everything
    // after it is reported cancelled rather than silently missing.
    expect(steps.check.status).toBe('done');
    for (const k of ['repair', 'history', 'trash', 'compact']) {
      expect(steps[k].note).toBe('Canceled');
    }
  });

  it('counts only real records as checked, not log entries', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Counted');
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'One task');

    // Each write above also emits a log: doc. Those must not inflate the
    // number the maintenance modal shows.
    const logs = await db.allDocs({ startkey: 'log:', endkey: 'log:\uFFF0' });
    expect(logs.rows.length).toBeGreaterThan(0);

    const { checked } = await checkIntegrity();
    const spaces = await db.allDocs({ startkey: 'space:', endkey: 'space:\uFFF0' });
    const projects = await db.allDocs({ startkey: 'project:', endkey: 'project:\uFFF0' });
    const tasks = await db.allDocs({ startkey: 'task:', endkey: 'task:\uFFF0' });
    expect(checked).toBe(spaces.rows.length + projects.rows.length + tasks.rows.length);
  });

  it('finds and clears values left behind by a deleted custom field', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Fields');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Has values', {
      custom_values: { 'field:gone': 'stranded', 'field:also-gone': 7 },
    });

    const { issues } = await checkIntegrity();
    expect(issues.filter(i => i.type === 'orphaned_custom_value')).toHaveLength(1);

    await repairDatabase();
    expect((await db.get<any>(task._id)).custom_values).toEqual({});
  });

  it('finds and clears links to tasks that no longer exist', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Links');
    const keeper = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Keeper');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Linker');
    await db.put({ ...(await db.get<any>(task._id)), related: [keeper._id, 'task:vanished'], blocked_by: ['task:also-vanished'] });

    const { issues } = await checkIntegrity();
    expect(issues.filter(i => i.type === 'dangling_link')).toHaveLength(1);

    await repairDatabase();
    const fixed = await db.get<any>(task._id);
    expect(fixed.related).toEqual([keeper._id]);
    expect(fixed.blocked_by).toEqual([]);
  });

  it('finds and archives an active task inside an archived project', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Archived');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Still active');
    // Archive the project directly so the cascade does not run -- the same
    // shape an import or a sync merge can produce.
    await db.put({ ...(await db.get<any>(project._id)), archived: true });

    const { issues } = await checkIntegrity();
    expect(issues.filter(i => i.type === 'unarchived_in_archived')).toHaveLength(1);

    await repairDatabase();
    expect((await db.get<any>(task._id)).archived).toBe(true);
  });

  // A project move whose task rewrite collided: the project is in the new
  // space, the task still in the old one.
  it('finds and refiles a task left in its project\'s old space', async () => {
    await seedSpace();
    const work = await createSpace('Work', '#3B82F6');
    const project = await createProject('space:unsorted', 'Moved');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Left behind');
    await db.put({ ...(await db.get<any>(project._id)), space_id: work._id });

    const { issues } = await checkIntegrity();
    expect(issues.filter(i => i.type === 'wrong_space').map(i => i.docId)).toEqual([task._id]);

    await repairDatabase();
    expect((await db.get<any>(task._id)).space_id).toBe(work._id);
    expect((await checkIntegrity()).issues.filter(i => i.type === 'wrong_space')).toEqual([]);
  });

  it('finds and drops an attachment row whose file is gone', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Files');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Has a phantom');
    await db.put({
      ...(await db.get<any>(task._id)),
      attachments: [{ key: 'att:missing', filename: 'gone.png', size: 10, content_type: 'image/png', added_at: new Date().toISOString() }],
    });

    const { issues } = await checkIntegrity();
    expect(issues.filter(i => i.type === 'attachment_mismatch')).toHaveLength(1);

    await repairDatabase();
    expect((await db.get<any>(task._id)).attachments).toEqual([]);
  });

  it('compacts once, then never again', async () => {
    // Compaction walks the entire changes feed and blocks the UI for minutes.
    // auto_compaction discards superseded revisions as writes land, so there
    // is never anything for a second pass to collect -- it is a one-time
    // migration for databases that predate the flag.
    localStorage.removeItem('offlog_compacted');
    await seedSpace();
    await createProject('space:unsorted', 'Clean Project');

    const first: Record<string, string> = {};
    await runMaintenanceSteps((s) => { if (s.status !== 'running') first[s.key] = s.status; });
    expect(first.compact).toBe('done');
    expect(localStorage.getItem('offlog_compacted')).toBe('1');

    const second: Record<string, { status: string; note: string }> = {};
    await runMaintenanceSteps((s) => { if (s.status !== 'running') second[s.key] = { status: s.status, note: s.note }; });
    expect(second.compact.status).toBe('skipped');
    expect(second.compact.note).toMatch(/Nothing to reclaim/);
  });

  it('still skips compaction on a run that repaired something', async () => {
    // The tempting rule is "compact when this run deleted something", but a
    // repair only rewrites docs and auto_compaction already dropped the old
    // bodies -- so that rule pays the full walk for zero bytes.
    localStorage.setItem('offlog_compacted', '1');
    await seedSpace();
    const fallback = await createProject('space:unsorted', 'Fallback');
    await db.put({
      _id: 'task:orphan-compact', type: 'task', project_id: 'project:gone', space_id: 'space:unsorted',
      column_id: 'col:x', title: 'Orphan', body: '', priority: 1, due_date: null, reminder_at: null,
      tags: [], position: 0, deleted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), source: 'pc',
    });

    const steps: Record<string, string> = {};
    await runMaintenanceSteps((s) => { if (s.status !== 'running') steps[s.key] = s.status; });
    expect(steps.repair).toBe('done');
    expect(steps.compact).toBe('skipped');
    expect((await db.get<any>('task:orphan-compact')).project_id).toBe(fallback._id);
  });

  it('repairs a fixable issue and reports it in the repair step note', async () => {
    await seedSpace();
    const fallback = await createProject('space:unsorted', 'Fallback');
    await db.put({
      _id: 'task:orphan', type: 'task', project_id: 'project:does-not-exist', space_id: 'space:unsorted',
      column_id: 'col:x', title: 'Orphan', body: '', priority: 1, due_date: null, reminder_at: null,
      tags: [], position: 0, deleted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), source: 'pc',
    });

    const steps: Record<string, { status: string; note: string }> = {};
    await runMaintenanceSteps((s) => { if (s.status !== 'running') steps[s.key] = { status: s.status, note: s.note }; });

    expect(steps.check.note).toMatch(/1 problem/);
    expect(steps.repair.status).toBe('done');
    expect(steps.repair.note).toMatch(/Fixed 1/);
    const fixedDoc = await db.get<any>('task:orphan');
    expect(fixedDoc.project_id).toBe(fallback._id);
  });

  it('reports unfixable issues as remainingIssues without failing the run', async () => {
    await seedSpace();
    await db.put({
      _id: 'project:empty', type: 'project', space_id: 'space:unsorted', name: 'No Statuses',
      position: 0, columns: [], default_view: 'kanban', updated_at: new Date().toISOString(), source: 'pc',
    });

    const { remainingIssues } = await runMaintenanceSteps(() => {});
    expect(remainingIssues.some(i => i.type === 'no_columns')).toBe(true);
  });
});

describe('sync conflict resolution', () => {
  it('detects and resolves a genuine conflicting revision, keeping the chosen version', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Original');
    const doc = await db.get<any>(task._id!);

    // Manufacture a real PouchDB conflict: two branches off the same parent
    // revision, written with new_edits:false so PouchDB doesn't auto-merge them.
    const parentRevNum = parseInt(doc._rev.split('-')[0], 10);
    const nextGen = parentRevNum + 1;
    await db.bulkDocs(
      [
        { ...doc, _rev: `${nextGen}-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, title: 'Branch A' },
        { ...doc, _rev: `${nextGen}-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`, title: 'Branch B' },
      ],
      { new_edits: false } as any,
    );

    const conflicts = await getConflicts();
    const conflict = conflicts.find(c => c.docId === task._id);
    expect(conflict).toBeDefined();

    // Every competing version is offered, not just the first losing one --
    // resolving discards them all, so a hidden version would be destroyed
    // by a click that never showed it.
    expect(conflict!.versions).toHaveLength(3);
    expect(conflict!.versions.filter(v => v.isCurrent)).toHaveLength(1);
    // And the screen can say what choosing costs.
    expect(conflict!.differing).toContain('title');

    const pick = conflict!.versions.find(v => !v.isCurrent)!;
    const wanted = pick.doc.title;
    await resolveConflict(conflict!.docId, 'other', pick.rev);

    const resolved = await db.get<any>(task._id!, { conflicts: true } as any);
    expect(resolved._conflicts ?? []).toHaveLength(0);
    expect(resolved.title).toBe(wanted);
  });
});

// Picking one side of a conflict on a project or the Fields list keeps the
// other side's extra statuses or fields: tasks already use them, and Repair
// would otherwise strip their values or move them to the first status.
describe('resolving a conflict combines statuses and fields', () => {
  beforeEach(seedSpace);
  const branch = (doc: any, tag: string, extra: object) => ({ ...doc, ...extra, _rev: `${parseInt(doc._rev, 10) + 1}-${tag.repeat(32)}` });

  it('keeps the losing side\'s extra status before the last one, either way round', async () => {
    for (const keep of ['current', 'other'] as const) {
      const project = await createProject('space:unsorted', `Merge ${keep}`);
      const doc = await db.get<any>(project._id);
      const [a, b, done] = doc.columns;
      await db.bulkDocs([
        branch(doc, 'a', { columns: [a, b, { id: 'col:x', name: 'Review' }, done] }),
        branch(doc, 'b', { columns: [a, { id: 'col:y', name: 'Blocked' }, b, done] }),
      ], { new_edits: false } as any);
      const conflict = (await getConflicts()).find(c => c.docId === project._id)!;
      const pick = conflict.versions.find(v => !v.isCurrent)!;
      await resolveConflict(project._id, keep, keep === 'other' ? pick.rev : undefined);
      const resolved = await db.get<any>(project._id, { conflicts: true } as any);
      expect(resolved._conflicts ?? []).toHaveLength(0);
      const ids = resolved.columns.map((c: any) => c.id);
      expect(ids).toEqual(expect.arrayContaining(['col:x', 'col:y']));
      expect(ids.at(-1)).toBe(done.id);
    }
  });

  it('keeps a field only the losing side defined', async () => {
    await addCustomFieldDef('Base', 'text');
    const doc = await db.get<any>('meta:custom_fields');
    await db.bulkDocs([
      branch(doc, 'a', { fields: [...doc.fields, { id: 'f:a', name: 'Cost', type: 'text' }] }),
      branch(doc, 'b', { fields: [...doc.fields, { id: 'f:b', name: 'Owner', type: 'text' }] }),
    ], { new_edits: false } as any);
    await resolveConflict('meta:custom_fields', 'current');
    const resolved = await db.get<any>('meta:custom_fields', { conflicts: true } as any);
    expect(resolved._conflicts ?? []).toHaveLength(0);
    expect(resolved.fields.map((f: any) => f.id)).toEqual(expect.arrayContaining(['f:a', 'f:b']));
  });
});

describe('mergeColumns', () => {
  const c = (id: string) => ({ id, name: id });
  it('keeps the chosen order and last status, adding the other side\'s extras before it', () => {
    expect(mergeColumns([c('a'), c('b'), c('done')], [c('a'), c('x'), c('done')]).map(x => x.id)).toEqual(['a', 'b', 'x', 'done']);
    expect(mergeColumns([c('a'), c('done')], [c('a'), c('done')]).map(x => x.id)).toEqual(['a', 'done']);
    expect(mergeColumns([], [c('a')]).map(x => x.id)).toEqual(['a']);
  });
});

describe('restoring a backup over a project keeps statuses added since', () => {
  beforeEach(seedSpace);
  it('merges the local extra status in before the last one', async () => {
    const project = await createProject('space:unsorted', 'Restored');
    const backup = await db.get<any>(project._id);
    const done = backup.columns.at(-1);
    await updateProject(project._id, { columns: [...backup.columns.slice(0, -1), { id: 'col:new', name: 'Waiting' }, done] });
    await importJSON([{ ...backup, _rev: undefined }]);
    const after = await db.get<any>(project._id);
    expect(after.columns.map((c: any) => c.id)).toContain('col:new');
    expect(after.columns.at(-1).id).toBe(done.id);
  });
});

describe('restoring from Recycle', () => {
  beforeEach(seedSpace);

  it('lands a task on a real status when its own was deleted meanwhile', async () => {
    // removeColumn() moves the tasks it can see, and a trashed task is not
    // one of them -- so restoring used to put the task back onto a status
    // that no longer existed, where no view renders it.
    let project = await createProject('space:unsorted', 'Restore target');
    const doomed = project.columns[1];
    const task = await createTask(project._id, 'space:unsorted', doomed.id, 'Was in a removed status');

    await deleteTask(task._id!);
    project = await removeColumn(project._id, doomed.id);
    await undoDelete(task._id!);

    const back = await db.get<any>(task._id!);
    expect(back.deleted).toBe(false);
    expect(project.columns.some(c => c.id === back.column_id)).toBe(true);
    // And it shows up where a person would look for it.
    const onBoard = (await getTasksForProject(project._id)).filter(t => !t.deleted);
    expect(onBoard.map(t => t.title)).toContain('Was in a removed status');
  });

  it('leaves the status alone when it still exists', async () => {
    const project = await createProject('space:unsorted', 'Untouched');
    const second = project.columns[1];
    const task = await createTask(project._id, 'space:unsorted', second.id, 'Still fine');
    await deleteTask(task._id!);
    await undoDelete(task._id!);
    expect((await db.get<any>(task._id!)).column_id).toBe(second.id);
  });

  it('restores into an archived project as archived, so it returns with it', async () => {
    // Restoring cannot make it visible either way -- the project is hidden.
    // Coming back archived alongside it means it reappears when the project
    // does, instead of being an inconsistency until someone runs maintenance.
    const project = await createProject('space:unsorted', 'Hidden home');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Restored quietly');
    await deleteTask(task._id!);
    await archiveProject(project._id);

    await undoDelete(task._id!);
    const back = await db.get<any>(task._id!);
    expect(back.deleted).toBe(false);
    expect(back.archived).toBe(true);
    // No integrity issue is created at all.
    expect((await checkIntegrity()).issues.filter(i => i.docId === task._id)).toHaveLength(0);

    // And it comes back with the project.
    await unarchiveProject(project._id);
    expect((await db.get<any>(task._id!)).archived).toBe(false);
  });

  it('archiving a stray task to match its project keeps it restorable', async () => {
    // The repair mirrors archiveProject()'s cascade, so it has to mark the
    // task the same way -- otherwise un-archiving the project never brings
    // it back and the repair makes the hiding permanent.
    const project = await createProject('space:unsorted', 'Catch up');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Stray');
    await archiveProject(project._id);
    // An active task inside an archived project, written directly -- the shape
    // an import or a sync merge delivers, since every in-app path now keeps
    // the two in step.
    await db.put({ ...(await db.get<any>(task._id!)), archived: false, archivedWithProject: false });

    const issues = (await checkIntegrity()).issues.filter(i => i.type === 'unarchived_in_archived');
    expect(issues.length).toBeGreaterThan(0);
    await repairDatabase(issues);
    expect((await db.get<any>(task._id!)).archived).toBe(true);

    await unarchiveProject(project._id);
    expect((await db.get<any>(task._id!)).archived).toBe(false);
  });
});

describe('archive round-trip', () => {
  beforeEach(seedSpace);

  it('a finished task left in an archived project is not reported as a problem', async () => {
    // archiveProject() deliberately leaves last-status tasks alone; the
    // integrity check must agree, or every archived project with finished
    // work shows up as "active tasks inside an archived project".
    const project = await createProject('space:unsorted', 'Wrapped up');
    const done = await createTask(project._id, 'space:unsorted', project.columns.at(-1)!.id, 'Finished');
    const open = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Open');
    await archiveProject(project._id);
    expect((await db.get<any>(done._id!)).archived).toBeFalsy();
    const flagged = (await checkIntegrity()).issues.filter(i => i.type === 'unarchived_in_archived').map(i => i.docId);
    expect(flagged).not.toContain(done._id);
    expect(flagged).not.toContain(open._id); // archived by the cascade
  });

  it('restores exactly the tasks archiving hid, and leaves deliberate ones alone', async () => {
    // Archiving cascaded onto open tasks; un-archiving flipped only the
    // project's own flag, so the project came back EMPTY -- while the UI
    // promised "hides a project and its open tasks... hidden until restored".
    const project = await createProject('space:unsorted', 'Roundtrip');
    const ordinary = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Ordinary');
    const deliberate = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Archived on purpose');
    await archiveTask(deliberate._id!);

    await archiveProject(project._id);
    expect((await db.get<any>(ordinary._id!)).archived).toBe(true);

    await unarchiveProject(project._id);

    // The cascade is reversed...
    expect((await db.get<any>(ordinary._id!)).archived).toBe(false);
    // ...and the user's own archive survives it.
    expect((await db.get<any>(deliberate._id!)).archived).toBe(true);

    const visible = (await getTasksForProject(project._id)).filter(t => !t.deleted && !t.archived);
    expect(visible.map(t => t.title)).toEqual(['Ordinary']);
  });

  it('leaves a task archived by hand while the project was archived', async () => {
    const project = await createProject('space:unsorted', 'Roundtrip 2');
    const t = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Restored by hand');
    await archiveProject(project._id);
    // The user digs it out individually, then restores the whole project.
    await unarchiveTask(t._id!);
    await unarchiveProject(project._id);
    expect((await db.get<any>(t._id!)).archived).toBe(false);
  });

  it('does not touch a completed task, which archiving never hid', async () => {
    // archiveProject skips tasks already in the last column -- so restoring
    // must not resurrect them into the active list either.
    const project = await createProject('space:unsorted', 'Roundtrip 3');
    const done = await createTask(project._id, 'space:unsorted', project.columns.at(-1)!.id, 'Already done');
    await archiveProject(project._id);
    expect((await db.get<any>(done._id!)).archived).toBeFalsy();
    await unarchiveProject(project._id);
    expect((await db.get<any>(done._id!)).archived).toBeFalsy();
  });
});

describe('conflict screen data (what a person needs to choose)', () => {
  beforeEach(seedSpace);

  it('names every field that differs, and marks the newest version', async () => {
    // The screen used to show a device name and a timestamp only, so keeping
    // one version silently discarded notes, dates and priorities the reader
    // never saw. PouchDB's served version is picked by revision hash, not
    // time, so it is regularly the OLDER edit -- hence isNewest.
    const project = await createProject('space:unsorted', 'Conflicts');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Call the plumber');

    const doc = await db.get<any>(task._id!);
    const gen = Number(doc._rev.split('-')[0]) + 1;
    await db.bulkDocs(
      [{
        ...doc, _rev: `${gen}-dddddddddddddddddddddddddddddddd`,
        title: 'Book plumber for Thursday', body: 'Ask about the boiler',
        priority: 2, source: 'phone',
        updated_at: new Date(Date.now() + 60_000).toISOString(),
      }],
      { new_edits: false } as any,
    );

    const c = (await getConflicts()).find(x => x.docId === task._id)!;
    expect(c.differing).toEqual(expect.arrayContaining(['title', 'body', 'priority']));
    // Bookkeeping must never be offered as a difference.
    expect(c.differing).not.toContain('_rev');
    expect(c.differing).not.toContain('updated_at');
    // Exactly one version is flagged newest, and it is the later edit.
    const newest = c.versions.filter(v => v.isNewest);
    expect(newest).toHaveLength(1);
    expect(newest[0].doc.title).toBe('Book plumber for Thursday');
  });

  it('orders newest by UTC instant, not by each device local wall time', async () => {
    // now() writes toISOString(), so updated_at is always UTC and string
    // order is chronological wherever the devices are. Two edits written at
    // the same local hour in different zones are an hour apart in truth, and
    // the marker has to follow the instant.
    const project = await createProject('space:unsorted', 'Zones');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Anchor');

    const doc = await db.get<any>(task._id!);
    const gen = Number(doc._rev.split('-')[0]) + 1;
    // Tokyo 09:00+09:00 = 00:00Z. London 02:00+01:00 = 01:00Z, an hour LATER
    // despite the smaller-looking local clock reading.
    await db.put({ ...doc, updated_at: new Date('2026-08-26T09:00:00+09:00').toISOString(), source: 'tokyo' });
    await db.bulkDocs(
      [{ ...doc, _rev: `${gen}-11111111111111111111111111111111`, title: 'From London',
         updated_at: new Date('2026-08-26T02:00:00+01:00').toISOString(), source: 'london' }],
      { new_edits: false } as any,
    );

    const c = (await getConflicts()).find(x => x.docId === task._id)!;
    const newest = c.versions.filter(v => v.isNewest);
    expect(newest).toHaveLength(1);
    expect(newest[0].doc.source).toBe('london');

    // The comparison is a plain string compare, which is only chronological
    // because every timestamp the app writes is UTC. That is the actual
    // invariant -- a local-offset timestamp would sort by wall-clock digits
    // and mark the wrong device newest for half the world.
    const fresh = await db.get<any>((await createTask(
      project._id, 'space:unsorted', project.columns[0].id, 'Timestamp shape',
    ))._id!);
    expect(fresh.updated_at).toMatch(/Z$/);
    expect(fresh.created_at).toMatch(/Z$/);
  });

  it('does not report a difference between absent and empty', async () => {
    const project = await createProject('space:unsorted', 'Empties');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Same really');

    const doc = await db.get<any>(task._id!);
    const gen = Number(doc._rev.split('-')[0]) + 1;
    // body '' vs undefined, tags [] vs undefined -- identical to a reader.
    const { body: _b, ...noBody } = doc;
    await db.bulkDocs(
      [{ ...noBody, _rev: `${gen}-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee`, tags: [], source: 'phone' }],
      { new_edits: false } as any,
    );

    const c = (await getConflicts()).find(x => x.docId === task._id)!;
    expect(c.differing).not.toContain('body');
    expect(c.differing).not.toContain('tags');
  });
});

describe('importJSON', () => {
  it('imports valid space/project/task docs and skips invalid ones', async () => {
    const now = new Date().toISOString();
    const docs = [
      { _id: 'space:imported', type: 'space', name: 'Imported', color: '#000', position: 0, updated_at: now, source: 'pc' },
      { _id: 'not-a-real-type', type: 'nonsense', foo: 'bar' },
      { type: 'task', title: 'no id at all' }, // missing _id — must be skipped, not throw
    ];
    const { ok, skipped } = await importJSON(docs);
    expect(ok).toBe(1);
    expect(skipped).toBe(0); // invalid docs are filtered out before bulkDocs, not counted as "skipped" errors
    const imported = await db.get('space:imported');
    expect(imported).toBeTruthy();
  });

  // 2026-07-18 audit finding: a doc whose id already exists locally used
  // to be silently rejected by PouchDB (no _rev attached, so it read as
  // "create over an existing doc" -> 409) and counted as "ok" anyway --
  // the existing local doc was never actually touched, despite the
  // Restore tab's own UI copy promising it "merges instead of
  // duplicating." Regression coverage for actually overwriting it.
  it('overwrites an existing doc with the imported content when ids collide', async () => {
    const now = new Date().toISOString();
    await db.put({ _id: 'space:existing', type: 'space', name: 'Old Name', color: '#111', position: 0, updated_at: now, source: 'pc' });

    const { ok, skipped } = await importJSON([
      { _id: 'space:existing', type: 'space', name: 'New Name From Backup', color: '#222', position: 0, updated_at: now, source: 'pc' },
    ]);

    expect(ok).toBe(1);
    expect(skipped).toBe(0);
    const after = await db.get('space:existing') as any;
    expect(after.name).toBe('New Name From Backup');
    expect(after.color).toBe('#222');
  });
});

describe('importJSON from an edited backup file', () => {
  it('never hard-deletes: a _deleted doc in the file is imported as a live doc', async () => {
    const now = new Date().toISOString();
    await db.put({ _id: 'space:keep', type: 'space', name: 'Keep', color: '#111', position: 0, updated_at: now, source: 'pc' });
    await importJSON([{ _id: 'space:keep', type: 'space', name: 'Keep', color: '#111', position: 0, updated_at: now, source: 'pc', _deleted: true }]);
    const after = await db.get('space:keep') as any;
    expect(after.name).toBe('Keep');
    expect(after._deleted).toBeUndefined();
  });

  it('drops attachments over the size cap and beyond the per-task count', async () => {
    const now = new Date().toISOString();
    const small = btoa('hello');
    const huge = 'A'.repeat(Math.ceil((ATTACHMENT_MAX_BYTES + 1) * 4 / 3));
    const atts: Record<string, unknown> = { 'att:huge': { content_type: 'text/plain', data: huge } };
    for (let i = 0; i < ATTACHMENT_MAX_PER_TASK + 2; i++) atts['att:s' + i] = { content_type: 'text/plain', data: small };
    await importJSON([
      { _id: 'project:imp', type: 'project', name: 'P', space_id: 'space:x', columns: [{ id: 'c1', name: 'To do' }, { id: 'c2', name: 'Done' }], updated_at: now, source: 'pc' },
      { _id: 'task:imp-att', type: 'task', title: 'T', project_id: 'project:imp', column_id: 'c1', position: 1, priority: 0, tags: [], updated_at: now, source: 'pc', _attachments: atts },
    ]);
    const t = await db.get('task:imp-att') as any;
    const keys = Object.keys(t._attachments ?? {});
    expect(keys).not.toContain('att:huge');
    expect(keys.length).toBe(ATTACHMENT_MAX_PER_TASK);
  });
});

// Functions the components only ever exercise against a mocked db.
describe('real-database coverage for mocked-only functions', () => {
  async function setup() {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Coverage');
    const first = project.columns[0].id, last = project.columns.at(-1)!.id;
    return { project, first, last };
  }

  it('duplicateTask: a copy at the bottom of the same status, without reminder or pin', async () => {
    const { project, first } = await setup();
    const a = await createTask(project._id, 'space:unsorted', first, 'Plan trip');
    await createTask(project._id, 'space:unsorted', first, 'Other');
    await updateTask(a._id!, { pinned: true, reminder_at: '2026-12-01T09:00:00.000Z', tags: ['travel'] });
    const copy = await duplicateTask(a._id!);
    expect(copy._id).not.toBe(a._id);
    expect(copy.title).toBe('Plan trip (copy)');
    expect(copy.column_id).toBe(first);
    expect(copy.tags).toEqual(['travel']);
    expect(copy.pinned).toBe(false);
    expect(copy.reminder_at).toBeNull();
    const inCol = (await getTasksForProject(project._id)).filter(t => t.column_id === first);
    expect(Math.max(...inCol.map(t => t.position))).toBe(copy.position);
  });

  it('duplicateTask copies a task that has an attachment', async () => {
    const { project, first } = await setup();
    const a = await createTask(project._id, 'space:unsorted', first, 'With file');
    await addAttachment(a._id!, { filename: 'note.txt', base64Data: btoa('hello'), size: 5 });
    const copy = await duplicateTask(a._id!);
    const stored = await db.get(copy._id!) as any;
    expect(stored.title).toBe('With file (copy)');
    const key = stored.attachments[0].key;
    expect(await attachmentText(await getAttachmentBlob(copy._id!, key) as any)).toBe('hello');
  });

  it('archiveColumnTasks archives only that status, skips the already archived, and returns what it archived', async () => {
    const { project, first, last } = await setup();
    const a = await createTask(project._id, 'space:unsorted', last, 'Done A');
    const b = await createTask(project._id, 'space:unsorted', last, 'Done B');
    const c = await createTask(project._id, 'space:unsorted', first, 'Open');
    await archiveTask(b._id!);
    const ids = await archiveColumnTasks(project._id, last);
    expect(ids).toEqual([a._id]);
    expect((await db.get(a._id!) as any).archived).toBe(true);
    expect((await db.get(c._id!) as any).archived).toBeFalsy();
    expect(await archiveColumnTasks(project._id, last)).toEqual([]);
  });

  it('clearReminderIfUnchanged clears the reminder it was given, never a newer one', async () => {
    const { project, first } = await setup();
    const t = await createTask(project._id, 'space:unsorted', first, 'Call');
    await updateTask(t._id!, { reminder_at: '2026-12-01T09:00:00.000Z' });
    await clearReminderIfUnchanged(t._id!, '2026-12-01T09:00:00.000Z');
    expect((await db.get(t._id!) as any).reminder_at).toBeNull();

    await updateTask(t._id!, { reminder_at: '2026-12-02T09:00:00.000Z' });
    await clearReminderIfUnchanged(t._id!, '2026-12-01T09:00:00.000Z');
    expect((await db.get(t._id!) as any).reminder_at).toBe('2026-12-02T09:00:00.000Z');
  });

  it('getAllActiveTasksWithReminders skips deleted, archived, done and archived-project tasks', async () => {
    const { project, first, last } = await setup();
    const at = '2026-12-01T09:00:00.000Z';
    const mk = async (title: string, col: string) => { const t = await createTask(project._id, 'space:unsorted', col, title); await updateTask(t._id!, { reminder_at: at }); return t; };
    const live = await mk('Live', first);
    await mk('Done', last);
    const del = await mk('Deleted', first); await deleteTask(del._id!);
    const arch = await mk('Archived', first); await archiveTask(arch._id!);
    await createTask(project._id, 'space:unsorted', first, 'No reminder');
    const other = await createProject('space:unsorted', 'Shelved');
    const shelved = await createTask(other._id, 'space:unsorted', other.columns[0].id, 'Shelved');
    await updateTask(shelved._id!, { reminder_at: at });
    await archiveProject(other._id);
    const ids = (await getAllActiveTasksWithReminders()).map(t => t._id);
    expect(ids).toEqual([live._id]);
  });

  it('getCustomFieldUsageCount counts tasks holding the field, the Recycle bin included', async () => {
    const { project, first } = await setup();
    const a = await createTask(project._id, 'space:unsorted', first, 'A');
    const b = await createTask(project._id, 'space:unsorted', first, 'B');
    await createTask(project._id, 'space:unsorted', first, 'C');
    await updateTask(a._id!, { custom_values: { f1: 'x' } });
    await updateTask(b._id!, { custom_values: { f1: 'y', f2: 'z' } });
    await deleteTask(b._id!);
    expect(await getCustomFieldUsageCount('f1')).toBe(2);
    expect(await getCustomFieldUsageCount('f2')).toBe(1);
    expect(await getCustomFieldUsageCount('f3')).toBe(0);
  });

  it('getTaskIdsWithRelatedLinks marks both ends of a link and nothing else', async () => {
    const { project, first } = await setup();
    const a = await createTask(project._id, 'space:unsorted', first, 'A');
    const b = await createTask(project._id, 'space:unsorted', first, 'B');
    const c = await createTask(project._id, 'space:unsorted', first, 'C');
    await linkRelatedTask(a._id!, b._id!);
    const ids = await getTaskIdsWithRelatedLinks();
    expect(ids.has(a._id!)).toBe(true);
    expect(ids.has(b._id!)).toBe(true);
    expect(ids.has(c._id!)).toBe(false);
  });

  it('ensureFreshTagColor moves a new tag off a colour already in use, and leaves known tags alone', async () => {
    const { project, first } = await setup();
    const fresh = 'brand-new-tag';
    const hashed = resolveTagColor(fresh, {});
    const t = await createTask(project._id, 'space:unsorted', first, 'Tagged');
    await updateTask(t._id!, { tags: ['existing'] });
    await setTagColor('existing', hashed);
    await ensureFreshTagColor(fresh);
    const overrides = await getTagColorOverrides();
    expect(overrides[fresh]).toBeDefined();
    expect(overrides[fresh]).not.toBe(hashed);
    expect(TAG_PALETTE).toContain(overrides[fresh]);

    await ensureFreshTagColor('existing');
    expect((await getTagColorOverrides()).existing).toBe(hashed);
  });

  it('undoDelete brings back a task archived with its project as active once the project is unarchived', async () => {
    const { project, first } = await setup();
    const t = await createTask(project._id, 'space:unsorted', first, 'Archived along');
    await archiveProject(project._id);
    await deleteTask(t._id!);
    await unarchiveProject(project._id);
    await undoDelete(t._id!);
    const back = await db.get(t._id!) as any;
    expect(back.deleted).toBe(false);
    expect(back.archived).toBe(false);
    expect(back.archivedWithProject).toBe(false);
  });

  it('ensureFreshTagColor counts the unsaved tags on the same card', async () => {
    await seedSpace();
    const fresh = 'second-tag';
    const hashed = resolveTagColor(fresh, {});
    await setTagColor('first-tag', hashed);
    await ensureFreshTagColor(fresh, ['first-tag']);
    const chosen = (await getTagColorOverrides())[fresh];
    expect(chosen).toBeDefined();
    expect(chosen).not.toBe(hashed);
  });
});

describe('retention pruning', () => {
  it('pruneOldLogs removes only log entries older than the retention window', async () => {
    const oldTs = new Date();
    oldTs.setMonth(oldTs.getMonth() - 7);
    const recentTs = new Date();

    await db.put({ _id: `log:${oldTs.toISOString()}-old`, type: 'log', ts: oldTs.toISOString(), source: 'pc', ref: 'task:x', action: 'create' });
    await db.put({ _id: `log:${recentTs.toISOString()}-new`, type: 'log', ts: recentTs.toISOString(), source: 'pc', ref: 'task:x', action: 'create' });

    const removed = await pruneOldLogs();
    expect(removed).toBe(1);

    const remaining = await db.allDocs({ startkey: 'log:', endkey: 'log:￰' });
    expect(remaining.rows).toHaveLength(1);
  });

  it('pruneOldDeletedTasks removes only trashed tasks older than the retention window', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const oldTask = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Old trash');
    const recentTask = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Recent trash');
    await deleteTask(oldTask._id!);
    await deleteTask(recentTask._id!);

    // Either side of the three months the Recycle bin promises.
    const daysAgo = async (id: string, days: number) => db.put({ ...await db.get<any>(id), updated_at: new Date(Date.now() - days * 864e5).toISOString() });
    await daysAgo(oldTask._id!, 95);
    await daysAgo(recentTask._id!, 85);
    invalidateTaskCache();

    const removed = await pruneOldDeletedTasks();
    expect(removed).toBe(1);
    const remainingTrash = await getAllDeletedTasks();
    expect(remainingTrash.map(t => t._id)).toEqual([recentTask._id]);
  });
});

// Smoke test: the app's real bootstrap path runs seedIfEmpty() (store.ts's
// init()) and initIndexes() (once the first screen is up) on a database
// that's usually empty on first launch. Exercising the same sequence headless catches anything that would
// otherwise only surface as a blank/broken screen on a brand-new install.
describe('bootstrap (seedIfEmpty smoke test)', () => {
  it('seeds three default spaces and an Inbox project into an empty database', async () => {
    await initIndexes();
    await seedIfEmpty();

    const spaces = await getSpaces();
    expect(spaces.map(s => s.name).sort()).toEqual(['Personal', 'Unsorted', 'Work'].sort());

    const projects = await getProjects('space:unsorted');
    expect(projects.map(p => p.name)).toContain('Inbox');
  });

  // A first sync cut short left the server's Draft here but no spaces: the
  // next start failed with "Document update conflict".
  it('a start after a cut-short first sync keeps what arrived and makes the rest', async () => {
    await db.put({ _id: 'project:draft', type: 'project', space_id: 'space:unsorted', name: 'From the PC', position: 0, columns: [{ id: 'col:a', name: 'A' }], default_view: 'kanban', updated_at: '', source: 'pc' });
    await seedIfEmpty();
    expect((await getSpaces()).map(s => s.name).sort()).toEqual(['Personal', 'Unsorted', 'Work']);
    expect((await getProjects('space:unsorted')).find(p => p._id === 'project:draft')?.name).toBe('From the PC');
  });

  it('does nothing to an already-seeded database', async () => {
    await seedIfEmpty();
    const before = await getSpaces();
    await seedIfEmpty();
    const after = await getSpaces();
    expect(after).toHaveLength(before.length);
  });
});

describe('space management', () => {
  it('creates a space positioned after the existing ones', async () => {
    await seedSpace();
    const space = await createSpace('Hobbies', '#f97316');
    expect(space.position).toBe(1);
    const all = await getSpaces();
    expect(all.map(s => s.name)).toContain('Hobbies');
  });

  it('updates a space\'s name and color', async () => {
    const space = await createSpace('Hobbies', '#f97316');
    const updated = await updateSpace(space._id, { name: 'Crafts', color: '#22c55e' });
    expect(updated.name).toBe('Crafts');
    expect(updated.color).toBe('#22c55e');
  });

  it('reorders spaces to match the given id order', async () => {
    const a = await createSpace('A', '#000');
    const b = await createSpace('B', '#000');
    const c = await createSpace('C', '#000');
    await reorderSpaces([c._id, a._id, b._id]);
    const ordered = await getSpaces();
    expect(ordered.map(s => s._id)).toEqual([c._id, a._id, b._id]);
  });

  it('refuses to delete the Unsorted space', async () => {
    await seedSpace();
    await expect(deleteSpace('space:unsorted')).rejects.toThrow();
  });

  it('deleting a space reassigns its projects to Unsorted instead of destroying them', async () => {
    await seedSpace();
    const hobbies = await createSpace('Hobbies', '#f97316');
    const project = await createProject(hobbies._id, 'Woodworking');
    await deleteSpace(hobbies._id);
    const reassigned = await db.get<any>(project._id);
    expect(reassigned.space_id).toBe('space:unsorted');
    const remainingSpaces = await getSpaces();
    expect(remainingSpaces.map(s => s._id)).not.toContain(hobbies._id);
  });
});

describe('tag management', () => {
  it('counts tag usage across active tasks only', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    const t1 = await createTask(project._id, 'space:unsorted', colId, 'A');
    const t2 = await createTask(project._id, 'space:unsorted', colId, 'B');
    const t3 = await createTask(project._id, 'space:unsorted', colId, 'C (deleted)');
    await updateTask(t1._id!, { tags: ['urgent', 'home'] });
    await updateTask(t2._id!, { tags: ['urgent'] });
    await updateTask(t3._id!, { tags: ['urgent'] });
    await deleteTask(t3._id!);

    const counts = await getTagCounts();
    expect(counts).toEqual([
      { tag: 'urgent', count: 2 },
      { tag: 'home', count: 1 },
    ]);
  });

  it('renames a tag across every task that has it', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    const t1 = await createTask(project._id, 'space:unsorted', colId, 'A');
    const t2 = await createTask(project._id, 'space:unsorted', colId, 'B');
    await updateTask(t1._id!, { tags: ['wrk'] });
    await updateTask(t2._id!, { tags: ['wrk', 'urgent'] });

    const changed = await renameTag('wrk', 'work');
    expect(changed).toBe(2);

    const tasks = await getTasksForProject(project._id);
    expect(tasks.find(t => t._id === t1._id)!.tags).toEqual(['work']);
    expect(tasks.find(t => t._id === t2._id)!.tags.sort()).toEqual(['urgent', 'work']);
  });

  it('renaming a tag to an existing tag merges instead of duplicating', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');
    await updateTask(task._id!, { tags: ['wrk', 'work'] });

    await renameTag('wrk', 'work');

    const [updated] = await getTasksForProject(project._id);
    expect(updated.tags).toEqual(['work']);
  });

  it('deletes a tag from every task that has it', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const colId = project.columns[0].id;
    const t1 = await createTask(project._id, 'space:unsorted', colId, 'A');
    const t2 = await createTask(project._id, 'space:unsorted', colId, 'B');
    await updateTask(t1._id!, { tags: ['temp'] });
    await updateTask(t2._id!, { tags: ['temp', 'keep'] });

    const removed = await deleteTagEverywhere('temp');
    expect(removed).toBe(2);

    const tasks = await getTasksForProject(project._id);
    expect(tasks.find(t => t._id === t1._id)!.tags).toEqual([]);
    expect(tasks.find(t => t._id === t2._id)!.tags).toEqual(['keep']);
  });

  it('sets, overwrites, and clears a tag color override', async () => {
    await setTagColor('urgent', '#EF4444');
    expect(await getTagColorOverrides()).toEqual({ urgent: '#EF4444' });

    await setTagColor('urgent', '#3B82F6');
    expect(await getTagColorOverrides()).toEqual({ urgent: '#3B82F6' });

    await setTagColor('urgent', null);
    expect(await getTagColorOverrides()).toEqual({});
  });

  it('carries a color override to the new name on rename, unless the new name already has one', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');
    await updateTask(task._id!, { tags: ['wrk'] });
    await setTagColor('wrk', '#EF4444');

    await renameTag('wrk', 'work');
    expect(await getTagColorOverrides()).toEqual({ work: '#EF4444' });

    // Merging into a tag that already has its own override keeps that
    // override rather than the one being merged away.
    await updateTask(task._id!, { tags: ['work', 'other'] });
    await setTagColor('other', '#10B981');
    await renameTag('other', 'work');
    expect(await getTagColorOverrides()).toEqual({ work: '#EF4444' });
  });

  it('removes a tag color override when the tag is deleted everywhere', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');
    await updateTask(task._id!, { tags: ['temp'] });
    await setTagColor('temp', '#F59E0B');

    await deleteTagEverywhere('temp');
    expect(await getTagColorOverrides()).toEqual({});
  });
});

// v6.10.0 — unified search: title/tags/body already matched here; this
// covers the checklist-text addition and the matchedIn field the search
// UI uses to explain a non-title match.
describe('searchAllTasks', () => {
  it('matches by title and reports matchedIn: title', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Renew passports');

    const [result] = await searchAllTasks('passports');
    expect(result.title).toBe('Renew passports');
    expect(result.matchedIn).toBe('title');
  });

  it('matches by tag and reports matchedIn: tags', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');
    await updateTask(task._id!, { tags: ['contractor'] });

    const [result] = await searchAllTasks('contractor');
    expect(result._id).toBe(task._id);
    expect(result.matchedIn).toBe('tags');
  });

  it('a #-prefixed query searches tags the way they are shown', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Contractor call');
    await updateTask(task._id!, { tags: ['health'] });
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'health check');

    const results = await searchAllTasks('#health');
    expect(results.map(r => r._id)).toEqual([task._id]);
    expect(results[0].matchedIn).toBe('tags');
  });

  it('matches by body (Notes) and reports matchedIn: body', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A', {
      body: 'Contractor said tile delivery pushed back.',
    });

    const [result] = await searchAllTasks('tile delivery');
    expect(result._id).toBe(task._id);
    expect(result.matchedIn).toBe('body');
  });

  it('matches by checklist item text and reports matchedIn: checklist', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A', {
      checklist: [{ text: 'Call 3 contractors', done: false }, { text: 'Compare bids', done: false }],
    });

    const [result] = await searchAllTasks('compare bids');
    expect(result._id).toBe(task._id);
    expect(result.matchedIn).toBe('checklist');
  });

  it('prefers the title match over a checklist match when both are present', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Compare bids', {
      checklist: [{ text: 'Compare bids from contractors', done: false }],
    });

    const [result] = await searchAllTasks('compare bids');
    expect(result.matchedIn).toBe('title');
  });

  it('matches by attachment filename and reports matchedIn: attachments', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');
    await addAttachment(task._id!, { filename: 'invoice_march.pdf', base64Data: btoa('x'), size: 1 });

    const [result] = await searchAllTasks('invoice');
    expect(result._id).toBe(task._id);
    expect(result.matchedIn).toBe('attachments');
  });

  it('orders open before done, title matches first, then by due date (undated last), then title', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const [first, last] = [project.columns[0].id, project.columns.at(-1)!.id];
    const mk = (title: string, over: { due_date?: string; body?: string } = {}, col = first) =>
      createTask(project._id, 'space:unsorted', col, title, over);
    await mk('Done tile job', { due_date: '2026-01-01' }, last);
    await mk('Note only', { body: 'about the tile order' });
    await mk('Tile undated');
    await mk('B tile later', { due_date: '2026-03-01' });
    await mk('A tile later', { due_date: '2026-03-01' });
    await mk('Tile soon', { due_date: '2026-02-01' });

    const r = await searchAllTasks('tile');
    expect(r.map(t => t.title)).toEqual(['Tile soon', 'A tile later', 'B tile later', 'Tile undated', 'Note only', 'Done tile job']);
  });

  it('excludes deleted and archived tasks the same as a title-only search would', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const deleted = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A', {
      checklist: [{ text: 'findable checklist item', done: false }],
    });
    await deleteTask(deleted._id!);

    expect(await searchAllTasks('findable checklist item')).toEqual([]);
  });

  it('finds an archived task in an active project, last; not one in an archived project', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Live');
    const shelved = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'invoice old');
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'invoice new');
    await archiveTask(shelved._id!);
    const gone = await createProject('space:unsorted', 'Gone');
    await createTask(gone._id, 'space:unsorted', gone.columns[0].id, 'invoice gone');
    await archiveProject(gone._id);

    const r = await searchAllTasks('invoice');
    expect(r.map(t => [t.title, !!t.archived])).toEqual([['invoice new', false], ['invoice old', true]]);
  });
});

// pouchdb-adapter-memory (this test suite's adapter) returns a Node Buffer
// from getAttachment() in this environment, unlike a real browser's Blob --
// db.ts's return type is still Blob for the real app (every platform this
// app actually runs on returns one), this just normalizes for the test.
async function attachmentText(content: Blob | Buffer): Promise<string> {
  if (typeof (content as any).text === 'function') return (content as Blob).text();
  return Buffer.from(content as Buffer).toString('utf-8');
}

describe('attachments (v6.8.0)', () => {
  it('adds an attachment, storing metadata and retrievable blob content', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');

    const result = await addAttachment(task._id!, {
      filename: 'receipt.txt', base64Data: btoa('hello world'), size: 11,
    });

    expect(result.attachments).toHaveLength(1);
    expect(result.attachments![0]).toMatchObject({ filename: 'receipt.txt', content_type: 'text/plain', size: 11 });
    const key = result.attachments![0].key;
    const blob = await getAttachmentBlob(task._id!, key);
    expect(await attachmentText(blob as any)).toBe('hello world');
  });

  it('rejects HEIC/HEIF specifically', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');

    await expect(addAttachment(task._id!, { filename: 'photo.heic', base64Data: '', size: 100 }))
      .rejects.toThrow(/Unsupported file type/);
    await expect(addAttachment(task._id!, { filename: 'photo.HEIF', base64Data: '', size: 100 }))
      .rejects.toThrow(/Unsupported file type/);
    const stored = await getTasksForProject(project._id);
    expect(stored[0].attachments ?? []).toHaveLength(0);
  });

  // Owner decision, 2026-07-30: no format allowlist beyond rejecting HEIC/
  // HEIF -- an extension check on top of that would mostly be curation,
  // not real protection, since Offlog never executes an attachment either
  // way. A handful of extensions with no special treatment in this app
  // (no icon, no preview, generic mime fallback) should still attach fine.
  it('accepts any other file extension, with a generic mime fallback for unrecognized ones', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');

    const result = await addAttachment(task._id!, { filename: 'archive.zip', base64Data: btoa('x'), size: 1 });

    expect(result.attachments![0]).toMatchObject({ filename: 'archive.zip', content_type: 'application/octet-stream' });
  });

  it('rejects a file over the 10MB cap', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');

    await expect(addAttachment(task._id!, { filename: 'huge.pdf', base64Data: '', size: 10 * 1024 * 1024 + 1 }))
      .rejects.toThrow(/too large/);
  });

  it('keeps earlier attachments intact when a second one is added', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');

    await addAttachment(task._id!, { filename: 'one.txt', base64Data: btoa('one'), size: 3 });
    const result = await addAttachment(task._id!, { filename: 'two.txt', base64Data: btoa('two'), size: 3 });

    expect(result.attachments!.map(a => a.filename).sort()).toEqual(['one.txt', 'two.txt']);
    const firstKey = result.attachments!.find(a => a.filename === 'one.txt')!.key;
    const blob = await getAttachmentBlob(task._id!, firstKey);
    expect(await attachmentText(blob as any)).toBe('one');
  });

  it('deletes an attachment, removing it from metadata and from storage', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');
    const added = await addAttachment(task._id!, { filename: 'one.txt', base64Data: btoa('one'), size: 3 });
    const key = added.attachments![0].key;

    const result = await deleteAttachment(task._id!, key);

    expect(result.attachments ?? []).toHaveLength(0);
    await expect(getAttachmentBlob(task._id!, key)).rejects.toThrow();
  });

  it('logs an attachment add/delete as an update with a task_title, not a raw blob dump', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Receipts task');

    await addAttachment(task._id!, { filename: 'one.txt', base64Data: btoa('one'), size: 3 });

    const logs = await getRecentLogs(20);
    const log = logs.find(l => l.ref === task._id && l.field === 'attachments');
    expect(log?.task_title).toBe('Receipts task');
    expect(log?.to).toHaveLength(1);
  });

  it('serializes concurrent attachment adds on the same task without a write conflict', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');

    const [r1, r2] = await Promise.all([
      addAttachment(task._id!, { filename: 'one.txt', base64Data: btoa('one'), size: 3 }),
      addAttachment(task._id!, { filename: 'two.txt', base64Data: btoa('two'), size: 3 }),
    ]);

    expect(r2.attachments).toHaveLength(2);
    expect(r1).toBeTruthy();
  });

  it(`rejects an ${ATTACHMENT_MAX_PER_TASK + 1}th attachment on the same task`, async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'A');

    for (let i = 0; i < ATTACHMENT_MAX_PER_TASK; i++) {
      await addAttachment(task._id!, { filename: `f${i}.txt`, base64Data: btoa('x'), size: 1 });
    }
    await expect(addAttachment(task._id!, { filename: 'one-too-many.txt', base64Data: btoa('x'), size: 1 }))
      .rejects.toThrow(/max per task/);

    const stored = await getTasksForProject(project._id);
    expect(stored[0].attachments).toHaveLength(ATTACHMENT_MAX_PER_TASK);
  });

  it('counts attachments and their total bytes in getStorageBreakdown, across active/archived/deleted tasks', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Test Project');
    const active = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Active');
    await addAttachment(active._id!, { filename: 'one.txt', base64Data: btoa('one'), size: 3 });

    const deleted = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Deleted');
    await addAttachment(deleted._id!, { filename: 'two.txt', base64Data: btoa('two'), size: 7 });
    await deleteTask(deleted._id!);

    const breakdown = await getStorageBreakdown();
    expect(breakdown.attachmentCount).toBe(2);
    expect(breakdown.attachmentBytes).toBe(10);
  });
});

// Track E pairing bug (owner-reported, 2026-07-14): seedIfEmpty()'s fixed,
// not per-install-random, ids (space:unsorted/personal/work, project:draft)
// collide the instant two independently-seeded devices sync together —
// reproduced live pairing a fresh phone to a fresh PC (4 real conflicts,
// one per fixed id). clearLocalSeedBeforeFirstPair() is the fix, called
// from discovery.ts's pairWithHost() right before sync starts.
// markSynced() calls scanConflicts() on every sync settle, so anything it
// loads is paid for on every sync. log: docs are `log:${ts}-${nanoid(8)}`,
// written once and never updated, so they cannot conflict -- but six months
// of them (LOG_RETENTION_MONTHS) would be fetched with include_docs on each
// pass. Assert on the ranges requested, not the count returned: a correct
// count is achievable while still walking the whole table.
describe('scanConflicts() scope', () => {
  it('never asks for the log range, and still finds a real conflict', async () => {
    await seedIfEmpty();
    const project = await createProject('space:unsorted', 'P');
    const task = await createTask(project._id!, 'space:unsorted', project.columns[0].id, 'T');

    // A real conflict on a task, made the way replication makes one.
    const current = await db.get<{ title: string }>(task._id!);
    await db.put({ ...current, title: 'branch', _rev: current._rev }, { force: true } as never);

    for (let i = 0; i < 20; i++) {
      await db.put({ _id: `log:2026-01-01T00:00:0${i}.000Z-aaaaaaa${i}`, type: 'log', ts: '2026-01-01T00:00:00.000Z', ref: task._id!, action: 'update' });
    }

    const spy = vi.spyOn(db, 'allDocs');
    await scanConflicts();
    const ranges = spy.mock.calls.map(c => (c[0] ?? {}) as { startkey?: string; endkey?: string });
    spy.mockRestore();

    // An unbounded allDocs (no startkey/endkey) walks everything, logs
    // included -- that is the regression this guards, so it must count.
    const touchesLogs = ranges.some(r =>
      (r.startkey ?? '') <= 'log:2026' && (r.endkey ?? '￿') >= 'log:2026');
    expect(touchesLogs).toBe(false);
    expect(ranges.length).toBeGreaterThan(0);
  });
});

describe('clearLocalSeedBeforeFirstPair()', () => {
  it('removes the pristine seed when the device has zero tasks', async () => {
    await seedIfEmpty();
    expect((await getSpaces()).length).toBeGreaterThan(0);
    await clearLocalSeedBeforeFirstPair();
    expect(await getSpaces()).toEqual([]);
    await expect(db.get('project:draft')).rejects.toThrow();
  });

  it('an untouched starter from before 7.5, still named Draft, counts as the seed too', async () => {
    await seedIfEmpty();
    // As an older seedIfEmpty() left it: named Draft, its revision in the marker.
    const p = await db.get<Record<string, unknown>>('project:draft');
    const r = await db.put({ ...p, name: 'Draft' });
    const marker = await db.get<{ revs: Record<string, string> }>('_local/offlog_seed');
    await db.put({ ...marker, revs: { ...marker.revs, 'project:draft': r.rev } });
    await clearLocalSeedBeforeFirstPair();
    await expect(db.get('project:draft')).rejects.toThrow();
  });

  it('a starter renamed to anything else is kept', async () => {
    await seedIfEmpty();
    const p = await db.get<Record<string, unknown>>('project:draft');
    await db.put({ ...p, name: 'Groceries' });
    await clearLocalSeedBeforeFirstPair();
    await expect(db.get('project:draft')).resolves.toBeTruthy();
  });

  it('leaves everything alone once the device has real content', async () => {
    await seedIfEmpty();
    const [space] = await getSpaces();
    const project = await createProject(space._id!, 'Real project');
    await createTask(project._id!, space._id!, 'col:idea', 'A real task');

    await clearLocalSeedBeforeFirstPair();

    expect((await getSpaces()).length).toBeGreaterThan(0);
    await expect(db.get('project:draft')).resolves.toBeTruthy();
  });

  // Zero tasks is not the same as untouched. Setting up spaces and projects
  // before adding any task is a normal way to start, and these four ids ARE
  // the spaces a new user renames first -- so a tasks-only guard deletes real
  // work.
  it('leaves the seed alone when a seeded space was renamed and there are no tasks', async () => {
    await seedIfEmpty();
    const unsorted = await db.get<{ name: string }>('space:unsorted');
    await db.put({ ...unsorted, name: 'Home' });

    await clearLocalSeedBeforeFirstPair();

    await expect(db.get('space:unsorted')).resolves.toBeTruthy();
    await expect(db.get('project:draft')).resolves.toBeTruthy();
  });

  it.each([
    ['an icon on a seeded space', 'space:work', { icon: 'briefcase' }],
    ['Draft pinned', 'project:draft', { pinned: true }],
    ['Draft archived', 'project:draft', { archived: true }],
  ])('leaves the seed alone after %s', async (_label, id, change) => {
    await seedIfEmpty();
    const doc = await db.get<Record<string, unknown>>(id);
    await db.put({ ...doc, ...change });

    await clearLocalSeedBeforeFirstPair();

    expect(await db.get<Record<string, unknown>>(id)).toMatchObject(change);
  });

  it('leaves the seed alone when the user made their own project and there are no tasks', async () => {
    await seedIfEmpty();
    const [space] = await getSpaces();
    await createProject(space._id!, 'My own project');

    await clearLocalSeedBeforeFirstPair();

    await expect(db.get('project:draft')).resolves.toBeTruthy();
  });

  // Pristine is decided by CONTENT, never revision number: wipeAndReseed()
  // soft-deletes and re-puts these same ids, so a genuinely untouched seed
  // sits at generation 3+ afterwards. Guarding on the revision would refuse
  // to clear it and reintroduce the 4-way conflict this function prevents.
  it('still clears a pristine seed whose revisions are past generation 1', async () => {
    await seedIfEmpty();
    await wipeAndReseed();
    const gen = Number((await db.get('space:unsorted'))._rev.split('-')[0]);
    expect(gen).toBeGreaterThan(1);

    await clearLocalSeedBeforeFirstPair();

    await expect(db.get('space:unsorted')).rejects.toThrow();
  });

  it('is a no-op when nothing has ever been seeded', async () => {
    await expect(clearLocalSeedBeforeFirstPair()).resolves.toBeUndefined();
  });

  // Pairing again before any task exists: the defaults here are the host's,
  // pulled at the first pairing and just as pristine. Removing them would
  // tombstone the host's own revisions and delete its spaces on the next sync.
  it('never removes pristine defaults pulled from the host', async () => {
    await seedIfEmpty();
    const hostCopies = (await db.allDocs({ keys: SEED_IDS, include_docs: true })).rows.map((r: any) => r.doc);
    await clearLocalSeedBeforeFirstPair();
    await db.bulkDocs(hostCopies.map((d: any, i: number) => ({ ...d, _rev: `1-host${i}${'0'.repeat(20)}` })), { new_edits: false });
    await expect(db.get('space:unsorted')).resolves.toBeTruthy();

    await clearLocalSeedBeforeFirstPair();

    await expect(db.get('space:unsorted')).resolves.toBeTruthy();
    await expect(db.get('project:draft')).resolves.toBeTruthy();
  });

  it('a seed from before the marker existed is cleared only on a device that has never synced', async () => {
    await seedIfEmpty();
    await db.remove(await db.get('_local/offlog_seed'));
    localStorage.setItem('offlog_last_synced', new Date().toISOString());
    await clearLocalSeedBeforeFirstPair();
    await expect(db.get('space:unsorted')).resolves.toBeTruthy();

    localStorage.removeItem('offlog_last_synced');
    await clearLocalSeedBeforeFirstPair();
    await expect(db.get('space:unsorted')).rejects.toThrow();
  });
});

// S2 (docs/decisions.md's sync-topology questions, 2026-07-20): confirmed live
// against a real 180-doc dataset — clearLocalSeedBeforeFirstPair() only
// protects the side that's still pristine; a phone with real accumulated
// history (which skips that guard) pairing against a PC whose own
// defaults were never touched still forks real conflicts on the fixed
// seed ids. scanConflicts() now auto-resolves those specific conflicts
// when one side is provably still the untouched default.
describe('scanConflicts() auto-resolving pristine default conflicts', () => {
  it('normalizes a pristine-vs-real-edit conflict on a fixed default id to the real edit, regardless of which revision PouchDB initially favored', async () => {
    await seedIfEmpty();
    const pristine = await db.get<any>('space:unsorted');
    const parentGen = parseInt(pristine._rev.split('-')[0], 10);
    const nextGen = parentGen + 1;
    await db.bulkDocs(
      [
        { ...pristine, _rev: `${nextGen}-11111111111111111111111111111111` }, // still pristine
        { ...pristine, name: 'Errands', color: '#000000', _rev: `${nextGen}-22222222222222222222222222222222` }, // real edit
      ],
      { new_edits: false } as any,
    );

    await scanConflicts();

    const doc = await db.get<any>('space:unsorted', { conflicts: true } as any);
    expect(doc._conflicts ?? []).toHaveLength(0);
    expect(doc.name).toBe('Errands');
  });

  it('an untouched Inbox meeting an untouched Draft from an older install settles quietly, never as a conflict to ask about', async () => {
    await seedIfEmpty();
    const inbox = await db.get<any>('project:draft');
    const nextGen = parseInt(inbox._rev.split('-')[0], 10) + 1;
    await db.bulkDocs(
      [
        { ...inbox, _rev: `${nextGen}-11111111111111111111111111111111` },
        { ...inbox, name: 'Draft', _rev: `${nextGen}-22222222222222222222222222222222` },
      ],
      { new_edits: false } as any,
    );

    await scanConflicts();

    const doc = await db.get<any>('project:draft', { conflicts: true } as any);
    expect(doc._conflicts ?? []).toHaveLength(0);
  });

  it('leaves two genuinely different real edits as a real, unresolved conflict', async () => {
    await seedIfEmpty();
    const pristine = await db.get<any>('space:unsorted');
    const parentGen = parseInt(pristine._rev.split('-')[0], 10);
    const nextGen = parentGen + 1;
    await db.bulkDocs(
      [
        { ...pristine, name: 'Errands', _rev: `${nextGen}-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` },
        { ...pristine, name: 'Chores', _rev: `${nextGen}-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb` },
      ],
      { new_edits: false } as any,
    );

    await scanConflicts();

    const doc = await db.get<any>('space:unsorted', { conflicts: true } as any);
    expect(doc._conflicts ?? []).toHaveLength(1);
  });
});

// Owner-requested (2026-07-20, after spotting a real duplicate "Draft"
// project from two independently-seeded devices merging): a non-blocking
// "did you mean to do this" nudge for accidental duplicates across
// spaces/projects/tasks/checklist items/notes — never a hard rule, see
// utils.ts's own header comment.
describe('duplicate-name detection helpers', () => {
  it('findSpacesByName matches case-insensitively and trims, excluding a given id', async () => {
    const space = await seedSpace();
    await createSpace('Work', '#000');
    expect(await findSpacesByName('  work ')).toHaveLength(1);
    expect(await findSpacesByName('Work', (await findSpacesByName('Work'))[0]._id)).toHaveLength(0);
    expect(await findSpacesByName('Nonexistent')).toHaveLength(0);
    expect(await findSpacesByName(space.name)).toHaveLength(1);
  });

  it('findProjectsByName matches across different spaces (the real "Draft" scenario)', async () => {
    await seedSpace();
    const work = await createSpace('Work', '#000');
    const p1 = await createProject('space:unsorted', 'Draft');
    await createProject(work._id!, 'Draft');
    const matches = await findProjectsByName('draft');
    expect(matches).toHaveLength(2);
    expect(await findProjectsByName('draft', p1._id)).toHaveLength(1);
  });

  it('findTasksByTitleInProject is scoped to one project, not global', async () => {
    await seedSpace();
    const p1 = await createProject('space:unsorted', 'A');
    const p2 = await createProject('space:unsorted', 'B');
    await createTask(p1._id!, 'space:unsorted', p1.columns[0].id, 'Follow up');
    await createTask(p2._id!, 'space:unsorted', p2.columns[0].id, 'Follow up');
    expect(await findTasksByTitleInProject(p1._id!, 'follow up')).toHaveLength(1);
    expect(await findTasksByTitleInProject(p1._id!, 'something else')).toHaveLength(0);
  });

  it('findSimilarNotes skips short bodies and flags similar-but-not-identical text', async () => {
    await seedSpace();
    const proj = await createProject('space:unsorted', 'A');
    const t1 = await createTask(proj._id!, 'space:unsorted', proj.columns[0].id, 'Task one');
    await updateTask(t1._id!, { body: 'Call the plumber about the leaking kitchen sink before Friday' });
    const t2 = await createTask(proj._id!, 'space:unsorted', proj.columns[0].id, 'Task two');

    // Too short to be meaningful — must not flag.
    expect(await findSimilarNotes(t2._id!, 'short note')).toHaveLength(0);

    // Similar (shares most words) but not identical — should flag t1.
    const similar = await findSimilarNotes(t2._id!, 'Call the plumber about the leaking kitchen sink before Monday');
    expect(similar.some(m => m.taskId === t1._id)).toBe(true);

    // Excluding the task's own id must never flag itself.
    const self = await findSimilarNotes(t1._id!, 'Call the plumber about the leaking kitchen sink before Friday');
    expect(self.some(m => m.taskId === t1._id)).toBe(false);
  });

  it('word-set similarity is 0 for disjoint text and 1 for identical text', () => {
    expect(wordSetSimilarity(wordSet('hello world'), wordSet('goodbye moon'))).toBe(0);
    expect(wordSetSimilarity(wordSet('hello world'), wordSet('hello world'))).toBe(1);
  });

  it('findDuplicateChecklistItems finds case-insensitive/trimmed repeats only', () => {
    const items = [{ text: 'Buy milk' }, { text: '  buy milk  ' }, { text: 'Buy eggs' }];
    expect(findDuplicateChecklistItems(items)).toEqual(['buy milk']);
    expect(findDuplicateChecklistItems([{ text: 'A' }, { text: 'B' }])).toEqual([]);
  });
});

// Owner-reported, 2026-07-24: no way to rename a custom field or change
// its type/options after creation, only add/remove — updateCustomFieldDef()
// closes that gap.
describe('updateCustomFieldDef()', () => {
  it('renames a field, and identifies it by id so a task\'s stored value stays linked', async () => {
    const fields = await addCustomFieldDef('Rerun', 'text');
    const id = fields[0].id;
    const updated = await updateCustomFieldDef(id, { name: 'Re-run count' });
    expect(updated).toHaveLength(1);
    expect(updated[0].id).toBe(id);
    expect(updated[0].name).toBe('Re-run count');
  });

  it('changes type and options together', async () => {
    const fields = await addCustomFieldDef('Priority tier', 'text');
    const id = fields[0].id;
    const updated = await updateCustomFieldDef(id, { type: 'select', options: ['Low', 'High'] });
    expect(updated[0].type).toBe('select');
    expect(updated[0].options).toEqual(['Low', 'High']);
  });

  it('leaves other fields untouched', async () => {
    await addCustomFieldDef('A', 'text');
    const fields = await addCustomFieldDef('B', 'number');
    const idB = fields[1].id;
    const updated = await updateCustomFieldDef(idB, { name: 'B renamed' });
    expect(updated.find(f => f.name === 'A')).toBeTruthy();
    expect(updated.find(f => f.id === idB)?.name).toBe('B renamed');
  });

  it('is a no-op returning [] when the custom fields doc does not exist yet', async () => {
    expect(await getCustomFieldDefs()).toEqual([]);
    expect(await updateCustomFieldDef('field:nonexistent', { name: 'X' })).toEqual([]);
  });

  it('removeCustomFieldDef clears the values it would otherwise strand', async () => {
    // custom_values is keyed by field id, so deleting the definition used to
    // leave every value behind: invisible, uncleaned, and synced forever.
    await seedSpace();
    const project = await createProject('space:unsorted', 'Fields');
    const keep = (await addCustomFieldDef('Keep', 'text')).find(f => f.name === 'Keep')!;
    const doomed = (await addCustomFieldDef('Doomed', 'text')).find(f => f.name === 'Doomed')!;

    const live = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Live', {
      custom_values: { [keep.id]: 'stays', [doomed.id]: 'goes' },
    });
    const trashed = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Trashed', {
      custom_values: { [doomed.id]: 'goes too' },
    });
    await deleteTask(trashed._id!);

    await removeCustomFieldDef(doomed.id);

    // The surviving field's value is untouched; the deleted one is gone.
    expect((await db.get<any>(live._id)).custom_values).toEqual({ [keep.id]: 'stays' });
    // Trashed tasks too -- restoring one must not resurrect a dead field.
    expect((await db.get<any>(trashed._id)).custom_values).toEqual({});
    // And nothing is left for the integrity check to find.
    expect((await checkIntegrity()).issues.filter(i => i.type === 'orphaned_custom_value')).toHaveLength(0);
  });

  it('removeCustomFieldDef still removes by id after a rename', async () => {
    const fields = await addCustomFieldDef('Temp', 'text');
    const id = fields[0].id;
    await updateCustomFieldDef(id, { name: 'Renamed' });
    const remaining = await removeCustomFieldDef(id);
    expect(remaining).toEqual([]);
  });
});

describe('task linking (v6.3.0, related-only, non-directional)', () => {
  beforeEach(seedSpace);

  it('linkRelatedTask stores the link forward-only, but getRelatedTasks resolves it from either side', async () => {
    const project = await createProject('space:unsorted', 'Linking Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');

    await linkRelatedTask(a._id!, b._id!);

    const aDoc = await db.get<any>(a._id!);
    const bDoc = await db.get<any>(b._id!);
    expect(aDoc.related).toEqual([b._id]);
    expect(bDoc.related ?? []).toEqual([]); // never mirrored onto b

    // Both directions resolve the same relationship despite one-sided storage.
    expect((await getRelatedTasks(a._id!)).map(t => t._id)).toEqual([b._id]);
    expect((await getRelatedTasks(b._id!)).map(t => t._id)).toEqual([a._id]);
  });

  it('linkRelatedTask is idempotent regardless of which side already holds it', async () => {
    const project = await createProject('space:unsorted', 'Linking Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');

    await linkRelatedTask(a._id!, b._id!);
    await linkRelatedTask(b._id!, a._id!); // linking from the other side too

    const aDoc = await db.get<any>(a._id!);
    const bDoc = await db.get<any>(b._id!);
    // Only the first link should have actually been written -- the second
    // call recognizes the relationship already exists (from either side)
    // and no-ops rather than storing it twice.
    expect(aDoc.related).toEqual([b._id]);
    expect(bDoc.related ?? []).toEqual([]);
  });

  it('unlinkRelatedTask removes the link regardless of which doc actually stores it', async () => {
    const project = await createProject('space:unsorted', 'Linking Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');

    await linkRelatedTask(a._id!, b._id!);
    // Unlinking from b's side (the reverse-only view) must still remove
    // the link actually stored on a.
    await unlinkRelatedTask(b._id!, a._id!);

    expect(await getRelatedTasks(a._id!)).toEqual([]);
    expect(await getRelatedTasks(b._id!)).toEqual([]);
  });

  it('getRelatedTasks includes a soft-deleted linked task (shown as deleted, not dropped)', async () => {
    const project = await createProject('space:unsorted', 'Linking Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    await linkRelatedTask(a._id!, b._id!);

    await deleteTask(b._id!); // soft delete only

    const related = await getRelatedTasks(a._id!);
    expect(related).toHaveLength(1);
    expect(related[0].deleted).toBe(true);
  });

  it('getRelatedTasks silently drops a link to a hard-deleted (purged) task', async () => {
    const project = await createProject('space:unsorted', 'Linking Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    await linkRelatedTask(a._id!, b._id!);

    const bDoc = await db.get(b._id!);
    await db.remove(bDoc); // hard delete, unlike deleteTask() above

    expect(await getRelatedTasks(a._id!)).toEqual([]);
  });

  it('searchTasksForLinking excludes the task itself, already-linked tasks, and deleted tasks', async () => {
    const project = await createProject('space:unsorted', 'Linking Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Fix login bug');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Fix login redirect');
    const c = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Fix login timeout');
    await deleteTask(c._id!);

    const results = await searchTasksForLinking('fix login', a._id!, [b._id!]);
    expect(results.map(t => t._id)).toEqual([]); // b excluded (already linked), a excluded (self), c excluded (deleted)
  });

  it('searchTasksForLinking matches a non-excluded task by title substring', async () => {
    const project = await createProject('space:unsorted', 'Linking Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Fix login bug');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Fix login redirect');

    const results = await searchTasksForLinking('login', a._id!, []);
    expect(results.map(t => t._id)).toEqual([b._id]);
  });
});

describe('backup/restore round-trip (the emergency exit)', () => {
  beforeEach(seedSpace);

  // The bug this covers: exports used to write attachment *stubs* with no
  // bytes, and PouchDB rejects an entire bulkDocs batch with `missing_stub`
  // when it meets one -- so a single attached photo made the whole backup
  // file unrestorable, taking every space/project/task down with it and
  // reporting only "Import failed. Please try again."
  it('a backup containing an attachment restores its tasks (was: whole batch rejected)', async () => {
    const project = await createProject('space:unsorted', 'Backup Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Has an attachment');
    await addAttachment(task._id!, { filename: 'receipt.txt', base64Data: btoa('hello world'), size: 11 });

    // Exactly what the backup path now collects.
    const exported = (await db.allDocs({ include_docs: true, attachments: true, binary: false }))
      .rows.map((r: any) => r.doc).filter((d: any) => !d._id.startsWith('_'));

    // Simulate restoring into a database that lost the task.
    // Binned first: Delete forever only acts on a task in the Recycle bin.
    await deleteTask(task._id!);
    await deleteForever(task._id!);
    expect(await getTaskById(task._id!)).toBeNull();

    const { ok } = await importJSON(exported);
    expect(ok).toBeGreaterThan(0);
    const restored = await getTaskById(task._id!);
    expect(restored).not.toBeNull();
    expect(restored!.title).toBe('Has an attachment');
  });

  // Old backup files (written before attachments were inlined) still exist
  // on disk. They must degrade to "task restored, file missing" rather than
  // failing the entire import.
  it('an older backup whose attachments are bare stubs still restores the task', async () => {
    const project = await createProject('space:unsorted', 'Backup Project');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Legacy backup task');

    const legacyDoc = {
      ...(await db.get<any>(task._id!)),
      _attachments: { 'att:old': { content_type: 'text/plain', digest: 'md5-bogus', length: 5, stub: true } },
      attachments: [{ key: 'att:old', filename: 'old.txt', content_type: 'text/plain', size: 5, added_at: new Date().toISOString() }],
    };
    // Binned first: Delete forever only acts on a task in the Recycle bin.
    await deleteTask(task._id!);
    await deleteForever(task._id!);

    const { ok } = await importJSON([legacyDoc]);
    expect(ok).toBe(1);
    const restored = await getTaskById(task._id!);
    expect(restored!.title).toBe('Legacy backup task');
    expect(restored!.attachments ?? []).toEqual([]); // file genuinely gone, task saved
  });

  it('restores custom-field definitions and tag colours, not just tasks', async () => {
    await addCustomFieldDef('Budget', 'number');
    await setTagColor('urgent', '#FF0000');
    const exported = (await db.allDocs({ include_docs: true })).rows
      .map((r: any) => r.doc).filter((d: any) => !d._id.startsWith('_'));
    // These two doc types used to be filtered out of every restore, which
    // left restored tasks holding custom_values keyed to field ids that no
    // longer had definitions — present on disk, invisible in the UI.
    expect(exported.some((d: any) => d.type === 'meta')).toBe(true);
    expect(exported.some((d: any) => d.type === 'tag_color')).toBe(true);

    // Wipe both out, then restore from the backup file.
    for (const d of exported.filter((x: any) => x.type === 'meta' || x.type === 'tag_color')) {
      await db.remove(await db.get(d._id));
    }
    expect((await getCustomFieldDefs()).some(f => f.name === 'Budget')).toBe(false);

    const { ok } = await importJSON(exported);
    expect(ok).toBeGreaterThan(0);
    expect((await getCustomFieldDefs()).some(f => f.name === 'Budget')).toBe(true);
    expect((await getTagColorOverrides())['urgent']).toBe('#FF0000');
  });

  it('normalizes a malformed project rather than importing a view-crashing doc', async () => {
    // A project with no `columns` used to import fine, then crash the
    // Dashboard/Kanban/List/CardDetail on columns.at(-1).
    const { ok } = await importJSON([
      { _id: 'project:broken', type: 'project', space_id: 'space:unsorted', name: 'Broken', position: 0 },
    ]);
    expect(ok).toBe(1);
    const proj = (await getProjects()).find(p => p._id === 'project:broken');
    expect(Array.isArray(proj!.columns)).toBe(true);
    expect(proj!.columns.length).toBeGreaterThan(0);
    expect(proj!.columns.at(-1)!.id).toBeTruthy();
  });

  it('skips a task with no project_id instead of importing an unreachable orphan', async () => {
    const { ok, skipped } = await importJSON([
      { _id: 'task:orphan', type: 'task', title: 'Nowhere', column_id: 'col:x' },
    ]);
    expect(ok).toBe(0);
    expect(skipped).toBe(0); // filtered before the write, not attempted and failed
  });
});

describe('"Blocked by" task dependencies', () => {
  beforeEach(seedSpace);

  it('linkBlockedBy stores the dependency directionally, never mirrored onto the blocker', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');

    await linkBlockedBy(a._id!, b._id!); // a can't start until b is done

    const aDoc = await db.get<any>(a._id!);
    const bDoc = await db.get<any>(b._id!);
    expect(aDoc.blocked_by).toEqual([b._id]);
    expect(bDoc.blocked_by ?? []).toEqual([]);

    expect((await getBlockingTasks(a._id!)).map(t => t._id)).toEqual([b._id]);
    expect(await getBlockingTasks(b._id!)).toEqual([]); // not bidirectional, unlike related
  });

  it('linkBlockedBy is idempotent and refuses self-blocking', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');

    await linkBlockedBy(a._id!, b._id!);
    await linkBlockedBy(a._id!, b._id!); // repeat -- must not duplicate
    await linkBlockedBy(a._id!, a._id!); // self -- must no-op

    const aDoc = await db.get<any>(a._id!);
    expect(aDoc.blocked_by).toEqual([b._id]);
  });

  it('linkBlockedBy throws on a direct cycle (A blocks B, B tries to block A)', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');

    await linkBlockedBy(a._id!, b._id!); // a blocked by b
    await expect(linkBlockedBy(b._id!, a._id!)).rejects.toThrow(); // b blocked by a would cycle

    const bDoc = await db.get<any>(b._id!);
    expect(bDoc.blocked_by ?? []).toEqual([]); // rejected write never landed
  });

  it('linkBlockedBy throws on a transitive cycle (A blocked by B blocked by C, C tries to block A)', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    const c = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task C');

    await linkBlockedBy(a._id!, b._id!); // a blocked by b
    await linkBlockedBy(b._id!, c._id!); // b blocked by c
    await expect(linkBlockedBy(c._id!, a._id!)).rejects.toThrow(); // c blocked by a would close the loop
  });

  it('unlinkBlockedBy removes the dependency', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    await linkBlockedBy(a._id!, b._id!);

    await unlinkBlockedBy(a._id!, b._id!);

    expect(await getBlockingTasks(a._id!)).toEqual([]);
  });

  it('getBlockingTasks includes a soft-deleted blocker (shown as deleted, not dropped)', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    await linkBlockedBy(a._id!, b._id!);

    await deleteTask(b._id!); // soft delete only

    const blocking = await getBlockingTasks(a._id!);
    expect(blocking).toHaveLength(1);
    expect(blocking[0].deleted).toBe(true);
  });

  it('isBlockerResolved: false while the blocker sits outside the last column, true once moved there, true if soft-deleted', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    const lastColByProject = { [project._id]: project.columns.at(-1)!.id };

    expect(isBlockerResolved(b, lastColByProject)).toBe(false);

    const doneB = { ...b, column_id: project.columns.at(-1)!.id };
    expect(isBlockerResolved(doneB, lastColByProject)).toBe(true);

    const deletedB = { ...b, deleted: true };
    expect(isBlockerResolved(deletedB, lastColByProject)).toBe(true);
  });

  it('getTaskIdsBlocked flags only tasks with an unresolved blocker, and clears once the blocker is done', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    await linkBlockedBy(a._id!, b._id!);

    expect((await getTaskIdsBlocked()).has(a._id!)).toBe(true);

    await updateTask(b._id!, { column_id: project.columns.at(-1)!.id }); // mark b done

    expect((await getTaskIdsBlocked()).has(a._id!)).toBe(false);
  });

  it('getOpenTasksForFocusPicker excludes a task with an unresolved blocker, includes it once unblocked', async () => {
    const project = await createProject('space:unsorted', 'Deps Project');
    const a = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task A');
    const b = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Task B');
    await linkBlockedBy(a._id!, b._id!);

    expect((await getOpenTasksForFocusPicker()).map(t => t._id)).not.toContain(a._id);

    await updateTask(b._id!, { column_id: project.columns.at(-1)!.id }); // mark b done

    expect((await getOpenTasksForFocusPicker()).map(t => t._id)).toContain(a._id);
  });
});

// A device that logged before source_id existed and again after it does
// owns two identity keys (the literal name string, then a real source_id)
// with the same display name -- reproduced live: SyncSettings.svelte keys
// its device list by `d.device`, and two rows both named "PC" crashed
// Svelte with each_key_duplicate the instant the Sync tab rendered.
describe('getDeviceLastSeen() merges a device that upgraded from legacy source-string grouping', () => {
  async function putLog(id: string, ts: string, source: string, source_id?: string) {
    await db.put({ _id: id, type: 'log', ts, source, source_id, ref: 'task:x', action: 'update' });
  }

  it('collapses a legacy (no source_id) entry and a new (source_id) entry with the same name into one row', async () => {
    // Older entry: pre-source_id, grouped by the literal "PC" string.
    await putLog('log:1', '2026-01-01T00:00:00.000Z', 'PC');
    // Newer entry: same physical device, now writing a real source_id --
    // a different map key, same display name.
    await putLog('log:2', '2026-08-28T00:00:00.000Z', 'PC', 'device-uuid-abc');

    const result = await getDeviceLastSeen();

    expect(result.filter(d => d.device === 'PC')).toHaveLength(1);
    // Newest write wins.
    expect(result.find(d => d.device === 'PC')?.lastSeen).toBe('2026-08-28T00:00:00.000Z');
  });

  // Two phones of one model merged into one row.
  it('keeps two devices with the same name but their own ids as two rows', async () => {
    await putLog('log:1', '2026-08-28T00:00:00.000Z', 'Pixel 8', 'device-uuid-1');
    await putLog('log:2', '2026-08-28T01:00:00.000Z', 'Pixel 8', 'device-uuid-2');
    const result = await getDeviceLastSeen();
    expect(result.filter(d => d.device === 'Pixel 8').map(d => d.id).sort()).toEqual(['device-uuid-1', 'device-uuid-2']);
  });

  it('keeps two genuinely different devices as two rows', async () => {
    await putLog('log:1', '2026-08-28T00:00:00.000Z', 'PC', 'device-uuid-abc');
    await putLog('log:2', '2026-08-28T01:00:00.000Z', 'Phone', 'device-uuid-def');

    const result = await getDeviceLastSeen();

    expect(result.map(d => d.device).sort()).toEqual(['PC', 'Phone']);
    expect(result.find(d => d.device === 'Phone')?.id).toBe('device-uuid-def');
  });
});

describe('groupDropSlot (pinned cards sort first)', () => {
  const computeGroupDropPosition = async (...a: Parameters<typeof import('../src/lib/db').groupDropSlot>) => {
    const { groupDropSlot, computeDropPosition } = await import('../src/lib/db');
    const s = groupDropSlot(...a);
    return computeDropPosition(s.group, s.index);
  };
  it('places a dropped unpinned card among unpinned neighbours only', async () => {
    const P = { _id: 'p', position: 5000, pinned: true };
    const U1 = { _id: 'u1', position: 1024 };
    const U2 = { _id: 'u2', position: 2048 };
    // Shown as P, U1, U2; dropping U2 just before U1 (index 1).
    const pos = await computeGroupDropPosition([P, U1, U2], 1, U2);
    expect(pos).toBeLessThan(1024);
  });
  it('appends after the group when dropped past its last card', async () => {
    const P = { _id: 'p', position: 5000, pinned: true };
    const U1 = { _id: 'u1', position: 1024 };
    expect(await computeGroupDropPosition([P, U1], 2, { _id: 'x', position: 10 })).toBeGreaterThan(1024);
  });
});

describe('cards sharing a position', () => {
  beforeEach(seedSpace);
  const place = async (positions: number[]) => {
    const { positionFor, getTaskById } = await import('../src/lib/db');
    const project = await createProject('space:unsorted', 'Ties');
    const col = project.columns[0].id;
    const cards = [];
    for (const [i, position] of positions.entries()) {
      const t = await createTask(project._id, 'space:unsorted', col, 'C' + i);
      await updateTask(t._id!, { position });
      cards.push((await getTaskById(t._id!))!);
    }
    return { positionFor, getTaskById, cards };
  };

  it('a drop between two tied cards renumbers them and lands between', async () => {
    const { positionFor, getTaskById, cards } = await place([1024, 2048, 2048, 3072]);
    const p = await positionFor({ group: cards, index: 2 });
    const after = await Promise.all(cards.map(c => getTaskById(c._id!)));
    expect(after.map(c => c!.position)).toEqual([1024, 2048, 3072, 4096]);
    // Cards already in their even place are not written again.
    expect(after.slice(0, 2).map(c => c!._rev)).toEqual(cards.slice(0, 2).map(c => c._rev));
    expect(p).toBeGreaterThan(2048);
    expect(p).toBeLessThan(3072);
  });

  it('without a tie nothing else is written', async () => {
    const { positionFor, getTaskById, cards } = await place([1024, 2048]);
    const revs = cards.map(c => c._rev);
    expect(await positionFor({ group: cards, index: 1 })).toBe(1536);
    expect((await Promise.all(cards.map(c => getTaskById(c._id!)))).map(c => c!._rev)).toEqual(revs);
  });

  it('a gap halved until it holds nothing counts as a tie', async () => {
    const { slotIsTied } = await import('../src/lib/db');
    const a = 1024, b = 1024 + 1024 * Number.EPSILON;
    expect(slotIsTied([{ position: a }, { position: b }], 1)).toBe(true);
    expect(slotIsTied([{ position: 1024 }, { position: 2048 }], 1)).toBe(false);
    expect(slotIsTied([{ position: 0 }], 0)).toBe(true);
  });

  it('a drop while filtered lands just before the shown card, past hidden ones', async () => {
    const { groupDropSlot, computeDropPosition } = await import('../src/lib/db');
    const A = { _id: 'a', position: 1024 }, H = { _id: 'h', position: 2048 }, B = { _id: 'b', position: 3072 }, D = { _id: 'd', position: 4096 };
    const s = groupDropSlot([A, B, D], 1, D, [A, H, B, D]);
    const p = computeDropPosition(s.group, s.index);
    expect(p).toBeGreaterThan(2048);
    expect(p).toBeLessThan(3072);
  });
});

describe('bulk writes report partial failure', () => {
  it('emptyTrash throws when a document could not be removed, instead of reporting success', async () => {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Bin');
    const t = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Trashed');
    await deleteTask(t._id!);
    const spy = vi.spyOn(db, 'bulkDocs').mockResolvedValueOnce([{ id: t._id!, error: true, status: 409, name: 'conflict', message: 'x' }] as never);
    await expect(emptyTrash()).rejects.toThrow('1 of 1 changes could not be saved');
    spy.mockRestore();
  });
});

describe('subscribe() shares one change feed', () => {
  beforeEach(seedSpace);

  it('opens one live feed for many subscribers and reports a burst once each', async () => {
    const project = await createProject('space:unsorted', 'Feed');
    const live = vi.spyOn(db, 'changes');
    const a = vi.fn(), b = vi.fn();
    const offA = subscribe(a), offB = subscribe(b);
    try {
      expect(live.mock.calls.filter(c => (c[0] as any)?.live).length).toBe(1);
      for (let i = 0; i < 5; i++) await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Burst ' + i);
      await vi.waitFor(() => expect(a).toHaveBeenCalled());
      await new Promise(r => setTimeout(r, 120));
      expect(a.mock.calls.length).toBeLessThan(5);
      expect(b.mock.calls.length).toBe(a.mock.calls.length);
    } finally {
      offA(); offB();
      live.mockRestore();
    }
  });

  it('waits longer after each feed failure in a row, up to a minute, and starts over after a change', async () => {
    const handlers: Record<string, (x?: unknown) => void>[] = [];
    const live = vi.spyOn(db, 'changes').mockImplementation(((opts?: any) => {
      if (!opts?.live) return Promise.resolve({ results: [], last_seq: 0 }) as any;
      const h: Record<string, (x?: unknown) => void> = {};
      handlers.push(h);
      const feed = { on: (e: string, cb: (x?: unknown) => void) => { h[e] = cb; return feed; }, cancel: () => {} };
      return feed as any;
    }) as any);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    const off = subscribe(() => {});
    try {
      const waits: number[] = [];
      for (let i = 0; i < 7; i++) {
        handlers.at(-1)!.error(new Error('closed'));
        const before = handlers.length;
        let waited = 0;
        while (handlers.length === before) { await vi.advanceTimersByTimeAsync(1000); waited += 1000; }
        waits.push(waited);
      }
      expect(waits).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000]);
      handlers.at(-1)!.change();
      handlers.at(-1)!.error(new Error('closed'));
      const before = handlers.length;
      await vi.advanceTimersByTimeAsync(2000);
      expect(handlers.length).toBe(before + 1);
    } finally {
      off();
      vi.useRealTimers();
      live.mockRestore();
      warn.mockRestore();
    }
  });

  it('stops notifying after the last unsubscribe', async () => {
    const project = await createProject('space:unsorted', 'Feed off');
    const a = vi.fn();
    subscribe(a)();
    await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Quiet');
    await new Promise(r => setTimeout(r, 120));
    expect(a).not.toHaveBeenCalled();
  });
});

describe('history (log:) entries', () => {
  beforeEach(seedSpace);

  function failLogPuts() {
    const realPut = db.put.bind(db) as (...a: unknown[]) => Promise<unknown>;
    return vi.spyOn(db, 'put').mockImplementation(((doc: { _id?: string }, ...rest: unknown[]) =>
      typeof doc?._id === 'string' && doc._id.startsWith('log:')
        ? Promise.reject(Object.assign(new Error('disk full'), { name: 'QuotaExceededError' }))
        : realPut(doc, ...rest)) as never);
  }

  it('a failed log write leaves createTask resolved and the task saved', async () => {
    const project = await createProject('space:unsorted', 'Logs');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const spy = failLogPuts();
    const t = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Saved anyway');
    const loggedAttempt = spy.mock.calls.some(([d]) => String((d as { _id?: string })._id).startsWith('log:'));
    spy.mockRestore();
    expect(loggedAttempt).toBe(true);
    invalidateTaskCache();
    expect((await getTaskById(t._id!))?.title).toBe('Saved anyway');
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Saved anyway');
    warn.mockRestore();
  });

  it('a failed log write leaves updateTask resolved and the change saved', async () => {
    const project = await createProject('space:unsorted', 'Logs');
    const t = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Toggle me');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const spy = failLogPuts();
    await expect(updateTask(t._id!, { pinned: true })).resolves.toBeTruthy();
    spy.mockRestore();
    warn.mockRestore();
    invalidateTaskCache();
    expect((await getTaskById(t._id!))?.pinned).toBe(true);
  });

  it('a note edit logs an excerpt and a changed flag, never the full body', async () => {
    const project = await createProject('space:unsorted', 'Logs');
    const before = 'A'.repeat(500) + ' old ending';
    const after = 'A'.repeat(500) + ' new ending';
    const t = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Notes', { body: before });
    await updateTask(t._id!, { body: after });
    const log = (await getRecentLogs(5)).find(l => l.action === 'update' && l.ref === t._id)!;
    const raw = JSON.stringify(log);
    expect(raw).not.toContain('old ending');
    expect(raw).not.toContain('new ending');
    expect(raw.length).toBeLessThan(1000);
    expect(log.diffs.body.changed).toBe(true);
    expect((log.diffs.body.to as string).length).toBeLessThanOrEqual(121);
  });

  it('a short field edit is still logged in full, with no changed flag', async () => {
    const project = await createProject('space:unsorted', 'Logs');
    const t = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Short');
    await updateTask(t._id!, { body: 'tiny note' });
    const log = (await getRecentLogs(5)).find(l => l.action === 'update' && l.ref === t._id)!;
    expect(log.diffs.body).toEqual({ from: '', to: 'tiny note' });
  });
});

// A task keeps its project's space_id (the phone shows the task's own space),
// so moving a project, or deleting the space it was in, moves its tasks too.
describe('space of a project and its tasks', () => {
  it('moving a project moves its tasks, open, done and deleted', async () => {
    const { updateProject } = await import('../src/lib/db');
    const work = await createSpace('Work zone', '#888888');
    const home = await createSpace('Home zone', '#888888');
    const p = await createProject(work._id!, 'Moving');
    const a = await createTask(p._id!, work._id!, p.columns[0].id, 'open one');
    const b = await createTask(p._id!, work._id!, p.columns[0].id, 'deleted one');
    await deleteTask(b._id!);
    await updateProject(p._id!, { space_id: home._id! });
    expect((await db.get<{ space_id: string }>(a._id!)).space_id).toBe(home._id);
    expect((await db.get<{ space_id: string }>(b._id!)).space_id).toBe(home._id);
    expect((await getTaskById(a._id!))?.space_id).toBe(home._id);
  });

  it('deleting a space moves its projects\' tasks to Unsorted with them', async () => {
    const gone = await createSpace('Going away', '#888888');
    const p = await createProject(gone._id!, 'Orphan');
    const t = await createTask(p._id!, gone._id!, p.columns[0].id, 'child');
    await deleteSpace(gone._id!);
    expect((await db.get<{ space_id: string }>(t._id!)).space_id).toBe('space:unsorted');
  });
});

describe('sync host record', () => {
  it('is written once and rewritten only when the name or device changes', async () => {
    const { getSyncHostRecord, putSyncHostRecord } = await import('../src/lib/db');
    expect(await getSyncHostRecord()).toBeNull();
    await putSyncHostRecord('dev:pc', 'Test PC');
    const first = (await db.get('meta:sync-host'))._rev;
    await putSyncHostRecord('dev:pc', 'Test PC');
    expect((await db.get('meta:sync-host'))._rev).toBe(first);
    await putSyncHostRecord('dev:pc', 'Studio PC');
    expect(await getSyncHostRecord()).toEqual({ device_id: 'dev:pc', name: 'Studio PC' });
  });

  // A phone that moved from PC A to PC B carries A's record; B's write
  // must leave one version, B's, not a conflict for Settings to show.
  it('the host writing it clears a competing version from another PC', async () => {
    const { getSyncHostRecord, putSyncHostRecord } = await import('../src/lib/db');
    const base = { _id: 'meta:sync-host', type: 'meta' };
    await db.bulkDocs([
      { ...base, _rev: '1-aaaa', device_id: 'dev:a', name: 'PC A' },
      { ...base, _rev: '1-bbbb', device_id: 'dev:b', name: 'PC B' },
    ] as never[], { new_edits: false });
    await putSyncHostRecord('dev:b', 'PC B');
    const doc = await db.get('meta:sync-host', { conflicts: true });
    expect(doc._conflicts ?? []).toEqual([]);
    expect(await getSyncHostRecord()).toEqual({ device_id: 'dev:b', name: 'PC B' });
  });
});

describe('moveTaskToProject', () => {
  async function setup(fromCols: string[], toCols: string[]) {
    const cols = (p: string, names: string[]) => names.map((name, i) => ({ id: `col:${p}${i}`, name }));
    const home = await createSpace('Home', '#f59e0b');
    const a = await createProject('space:unsorted', 'Ideas');
    const b = await createProject(home._id!, 'Errands');
    await updateProject(a._id, { columns: cols('a', fromCols) });
    await updateProject(b._id, { columns: cols('b', toCols) });
    return { a: (await db.get<any>(a._id)), b: (await db.get<any>(b._id)) };
  }
  const moved = async (column: string, over: Parameters<typeof createTask>[4] = {}, fromCols = ['To Do', 'Doing', 'Done'], toCols = ['Plan', ' doing ', 'Finished']) => {
    const { a, b } = await setup(fromCols, toCols);
    const t = await createTask(a._id, a.space_id, column, 'Trip', over);
    const was = await moveTaskToProject(t._id!, b._id);
    return { a, b, t, was, now: (await getTaskById(t._id!))! };
  };

  it('keeps the status by name, takes the new space, and keeps everything else', async () => {
    const { b, t, now } = await moved('col:a1', { body: 'note', tags: ['x'], due_date: '2030-01-01', custom_values: { 'field:z': 'kept' }, checklist: [{ text: 's', done: true }] });
    expect(now).toMatchObject({ project_id: b._id, space_id: b.space_id, column_id: 'col:b1' });
    const strip = ({ _rev, project_id, space_id, column_id, position, updated_at, source, ...rest }: any) => rest;
    expect(JSON.parse(JSON.stringify(strip(now)))).toEqual(JSON.parse(JSON.stringify(strip(t))));
  });

  it('done stays done, anything else starts at the first status', async () => {
    expect((await moved('col:a2')).now.column_id).toBe('col:b2');
    expect((await moved('col:a0')).now.column_id).toBe('col:b0');
  });

  it('a repeating task is not left done, and its dates do not advance', async () => {
    const { now } = await moved('col:a1', { recurrence: 'daily', due_date: '2030-01-01' }, ['To Do', 'Doing', 'Done'], ['Plan', 'Doing']);
    expect(now).toMatchObject({ column_id: 'col:b0', due_date: '2030-01-01' });
  });

  it('lands after the tasks already in that status', async () => {
    const { a, b } = await setup(['To Do', 'Done'], ['To Do', 'Done']);
    const there = await createTask(b._id, b.space_id, 'col:b0', 'There');
    const t = await createTask(a._id, a.space_id, 'col:a0', 'Trip');
    await moveTaskToProject(t._id!, b._id);
    expect((await getTaskById(t._id!))!.position).toBeGreaterThan(there.position);
    expect((await getTasksForProject(a._id))).toEqual([]);
    expect((await getTasksForProject(b._id)).map(x => x.title).sort()).toEqual(['There', 'Trip']);
  });

  it('logs one move, named by project', async () => {
    const { t } = await moved('col:a0');
    const moves = (await getLogsForTask(t._id!)).filter(l => l.action === 'move');
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ field: 'project_id', from: 'Ideas', to: 'Errands', task_title: 'Trip' });
  });

  it('Undo restores the exact project, space, status and position', async () => {
    const { a, t, was } = await moved('col:a0');
    await moveTaskToProject(t._id!, was.project_id, was);
    expect(await getTaskById(t._id!)).toMatchObject({ project_id: a._id, space_id: a.space_id, column_id: 'col:a0', position: t.position });
  });

  it('Undo into a status removed meanwhile lands on one that exists', async () => {
    const { a, t, was } = await moved('col:a1');
    await updateProject(a._id, { columns: [{ id: 'col:a0', name: 'To Do' }, { id: 'col:a2', name: 'Done' }] });
    await moveTaskToProject(t._id!, was.project_id, was);
    expect((await getTaskById(t._id!))!.column_id).toBe('col:a0');
  });

  it('rejects a project that is gone and leaves the task alone', async () => {
    const { a } = await setup(['To Do', 'Done'], ['To Do', 'Done']);
    const t = await createTask(a._id, a.space_id, 'col:a0', 'Trip');
    await expect(moveTaskToProject(t._id!, 'project:gone')).rejects.toBeTruthy();
    expect((await getTaskById(t._id!))!.project_id).toBe(a._id);
  });
});

describe('finishing a repeating task together with other edits', () => {
  async function repeating(over: Record<string, unknown> = {}) {
    await seedSpace();
    const project = await createProject('space:unsorted', 'Repeats');
    const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, 'Water');
    await updateTask(task._id!, { due_date: '2026-07-15', recurrence: 'weekly', ...over });
    return { id: task._id!, first: project.columns[0].id, last: project.columns.at(-1)!.id };
  }
  const doc = async (id: string) => await db.get(id) as any;

  it('keeps a step added and a date moved in the same save', async () => {
    const { id, last, first } = await repeating();
    await updateTask(id, { column_id: last, due_date: '2026-07-20', checklist: [{ text: 'New', done: true }] });
    expect(await doc(id)).toMatchObject({ column_id: first, due_date: '2026-07-27', checklist: [{ text: 'New', done: false }] });
  });

  it('with Repeat turned off it is simply finished', async () => {
    const { id, last } = await repeating();
    await updateTask(id, { column_id: last, recurrence: null });
    expect(await doc(id)).toMatchObject({ column_id: last, due_date: '2026-07-15' });
  });

  it('a monthly task on the 31st comes back to the 31st after a short month, until its date is changed', async () => {
    const { id, last } = await repeating({ due_date: '2026-01-31', recurrence: 'monthly' });
    await updateTask(id, { column_id: last });
    expect((await doc(id)).due_date).toBe('2026-02-28');
    await updateTask(id, { column_id: last });
    expect((await doc(id)).due_date).toBe('2026-03-31');
    await updateTask(id, { column_id: last });
    await updateTask(id, { due_date: '2026-04-28' });
    await updateTask(id, { column_id: last });
    expect((await doc(id)).due_date).toBe('2026-05-28');
  });

  it('a snoozed reminder does not move the next one; one set by hand does', async () => {
    const { id, last } = await repeating({ reminder_at: '2026-07-15T09:00:00.000Z' });
    await updateTask(id, { reminder_at: '2026-07-15T10:04:30.000Z', snoozed_from: '2026-07-15T09:00:00.000Z' });
    await updateTask(id, { column_id: last });
    expect((await doc(id)).reminder_at).toBe('2026-07-22T09:00:00.000Z');
    await updateTask(id, { reminder_at: '2026-07-22T10:00:00.000Z', snoozed_from: '2026-07-22T09:00:00.000Z' });
    await updateTask(id, { reminder_at: '2026-07-22T12:00:00.000Z' });
    await updateTask(id, { column_id: last });
    expect((await doc(id)).reminder_at).toBe('2026-07-29T12:00:00.000Z');
  });
});

it('a finished task in an archived project no longer blocks', async () => {
  await seedSpace();
  const p1 = await createProject('space:unsorted', 'A');
  const p2 = await createProject('space:unsorted', 'B');
  const x = await createTask(p1._id, 'space:unsorted', p1.columns.at(-1)!.id, 'X');
  const t = await createTask(p2._id, 'space:unsorted', p2.columns[0].id, 'T');
  await linkBlockedBy(t._id!, x._id!);
  await archiveProject(p1._id);
  expect((await getTaskIdsBlocked()).has(t._id!)).toBe(false);
});

it('archiveColumnTasks given a list archives only those', async () => {
  await seedSpace();
  const p = await createProject('space:unsorted', 'A');
  const a = await createTask(p._id, 'space:unsorted', p.columns[0].id, 'a');
  await createTask(p._id, 'space:unsorted', p.columns[0].id, 'b');
  expect(await archiveColumnTasks(p._id, p.columns[0].id, [a._id!])).toEqual([a._id]);
});
