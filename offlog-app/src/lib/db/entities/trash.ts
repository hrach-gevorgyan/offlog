// Undo of a delete and the Recycle bin (TrashView.svelte). Tasks are
// soft-deleted (deleted: true), so "recently deleted" needs no storage of its
// own — it's just a query, and undo survives a page refresh.
import type { ProjectDoc, TaskDoc } from '../../types';
import { db, currentSource, getAllTasksRaw, invalidateTaskCache, now, logChange, bulkWrite } from '../core';
import { tombstone } from './tombstone';
import { getProjects } from './projects';
import { updateTask } from './tasks';

const _undoListeners = new Set<(id: string) => void>();
export function subscribeUndo(fn: (id: string) => void) { _undoListeners.add(fn); return () => _undoListeners.delete(fn); }

export async function getRecentlyDeleted(limit = 10): Promise<TaskDoc[]> {
  const all = await getAllTasksRaw();
  return all
    .filter(d => d.deleted)
    .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
    .slice(0, limit);
}

export async function deleteTask(id: string): Promise<void> {
  await updateTask(id, { deleted: true });
  _undoListeners.forEach(fn => fn(id));
}

export async function undoDelete(id: string): Promise<void> {
  const current = await db.get<TaskDoc>(id);
  if (!current.deleted) return;

  // A task sitting in the Recycle bin is skipped by removeColumn()'s move, so
  // its status can be deleted out from under it. Restoring it unchanged would
  // put it back onto a status that no longer exists, where no view renders it.
  let column_id = current.column_id;
  // Restoring into an archived project cannot make the task visible -- the
  // project itself is hidden. Coming back archived alongside it is the
  // coherent outcome: it reappears when the project does, instead of sitting
  // as an inconsistency until someone runs maintenance.
  let archived = current.archived ?? false;
  let archivedWithProject = current.archivedWithProject ?? false;
  let projName: string | undefined;
  try {
    const proj = await db.get<ProjectDoc>(current.project_id);
    projName = proj.name;
    if (proj.columns.length && !proj.columns.some(c => c.id === column_id)) {
      column_id = proj.columns[0].id;
    }
    if (proj.archived && !archived) { archived = true; archivedWithProject = true; }
    // Deleted while archived with its project, which has been unarchived since
    // (unarchiveProject skips the Recycle bin): it comes back active with it.
    else if (!proj.archived && archivedWithProject) { archived = false; archivedWithProject = false; }
  } catch { /* no project to check against; leave it for checkIntegrity */ }

  await db.put({ ...current, deleted: false, column_id, archived, archivedWithProject, updated_at: now(), source: currentSource() });
  invalidateTaskCache();
  await logChange(id, 'update', 'deleted', true, false, { task_title: current.title, project_name: projName });
  // Deliberately no _undoListeners notify here (unlike deleteTask above) --
  // that listener is showUndoToast(), which pulls the single most-recently-
  // deleted task. Firing it after an undo pops a fresh "Undo" toast for the
  // *next* most-recent deleted task, chaining toasts endlessly.
}

// ── Recycle bin ──────────────────────────────────────────────────────────────
// The full deleted-items list, unlike the last-10 getRecentlyDeleted()
// returns for the undo toast, plus permanent deletion and bulk "Empty Recycle bin".

export async function getAllDeletedTasks(): Promise<(TaskDoc & { project_name?: string })[]> {
  const all = await getAllTasksRaw();
  const deleted = all
    .filter(d => d.deleted)
    .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
  const allProjects = await getProjects();
  const projCache: Record<string, string> = Object.fromEntries(allProjects.map(p => [p._id, p.name]));
  return deleted.map(t => ({ ...t, project_name: projCache[t.project_id] }));
}

// Re-checked at write time: another device may have restored the task while
// the confirm was open, and a hard delete of a live task replicates everywhere.
export async function deleteForever(id: string): Promise<void> {
  const doc = await db.get<TaskDoc>(id);
  if (!doc.deleted) throw new Error('Task is no longer in the Recycle bin');
  await db.remove(doc);
  invalidateTaskCache();
  await logPurge([doc]);
}

export async function emptyTrash(): Promise<number> {
  const all = await getAllTasksRaw();
  const trashed = all.filter(d => d.deleted);
  if (trashed.length) await bulkWrite(trashed.map(tombstone));
  invalidateTaskCache();
  await logPurge(trashed);
  return trashed.length;
}

// One 'delete' entry per purged task, the same shape the soft delete writes,
// so history shows when a task left the Recycle bin for good.
async function logPurge(tasks: TaskDoc[]): Promise<void> {
  if (!tasks.length) return;
  const names: Record<string, string> = Object.fromEntries((await getProjects()).map(p => [p._id!, p.name]));
  for (const t of tasks) {
    await logChange(t._id!, 'delete', 'purged', undefined, undefined, { task_title: t.title, project_name: names[t.project_id] });
  }
}
