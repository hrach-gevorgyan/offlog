// Project reads, creation, edits and status-list changes. Anything that also
// rewrites the project's tasks through the task layer is in projectCascade.ts,
// so this module never imports tasks.ts (which reads projects from here).
import type { ProjectDoc, SpaceDoc, Column } from '../../types';
import { db, currentSource, getAllTasksRaw, invalidateTaskCache, now, nanoid, logChange, bulkWrite, queueTaskWrite } from '../core';

export async function getProjects(spaceId?: string): Promise<ProjectDoc[]> {
  const r = await db.allDocs<ProjectDoc>({ startkey: 'project:', endkey: 'project:￰', include_docs: true });
  let docs = r.rows.map(r => r.doc!).filter(d => d && !(d as ProjectDoc & PouchDB.Core.ChangesMeta)._deleted && !d.archived);
  if (spaceId) docs = docs.filter(d => d.space_id === spaceId);
  return docs.sort((a, b) => a.position - b.position);
}

// Archived projects are hidden from getProjects() the same way archived tasks
// are hidden from getTasksForProject(); this is the restore-list counterpart.
export async function getArchivedProjects(): Promise<ProjectDoc[]> {
  const r = await db.allDocs<ProjectDoc>({ startkey: 'project:', endkey: 'project:￰', include_docs: true });
  return r.rows.map(r => r.doc!).filter(d => d && !(d as ProjectDoc & PouchDB.Core.ChangesMeta)._deleted && !!d.archived)
    .sort((a, b) => a.position - b.position);
}

// Duplicate-name nudge — cross-space on purpose, so the caller can show which
// space(s) already have this name.
export async function findProjectsByName(name: string, excludeId?: string): Promise<ProjectDoc[]> {
  const key = name.trim().toLowerCase();
  if (!key) return [];
  const all = await getProjects();
  return all.filter(p => p._id !== excludeId && p.name.trim().toLowerCase() === key);
}

// A space deleted on another device while a form here still offered it: the
// project goes to Unsorted rather than under nothing, where no list shows it.
export async function liveSpaceId(spaceId: string): Promise<string> {
  try { await db.get<SpaceDoc>(spaceId); return spaceId; } catch { return 'space:unsorted'; }
}

export async function createProject(spaceId: string, name: string): Promise<ProjectDoc> {
  spaceId = await liveSpaceId(spaceId);
  const existing = await getProjects(spaceId);
  const position = existing.length ? Math.max(...existing.map(p => p.position)) + 1 : 0;
  const doc: ProjectDoc = {
    _id: `project:${nanoid()}`, type: 'project', space_id: spaceId, name, position,
    columns: [
      { id: `col:${nanoid()}`, name: 'Idea' },
      { id: `col:${nanoid()}`, name: 'Task' },
      { id: `col:${nanoid()}`, name: 'In Progress' },
      { id: `col:${nanoid()}`, name: 'Completed' },
    ],
    default_view: 'kanban', updated_at: now(), source: currentSource(),
  };
  await db.put(doc);
  await logChange(doc._id!, 'create', undefined, undefined, undefined, { project_name: name });
  return doc;
}

// `changes` may be a function of the doc as just read, so a change derived
// from the current value (a status list) is computed from the revision it
// writes over, never from a copy read earlier that a sync may have replaced.
type ProjectChanges = Partial<ProjectDoc> | ((doc: ProjectDoc) => Partial<ProjectDoc>);
// One write at a time, as for a task: a status renamed right before the view
// is switched would otherwise conflict with the view being remembered.
export function updateProject(id: string, changesOrFn: ProjectChanges): Promise<ProjectDoc> {
  return queueTaskWrite(id, () => updateProjectImpl(id, changesOrFn));
}
async function updateProjectImpl(id: string, changesOrFn: ProjectChanges): Promise<ProjectDoc> {
  const doc = await db.get<ProjectDoc>(id);
  const changes = { ...(typeof changesOrFn === 'function' ? changesOrFn(doc) : changesOrFn) };
  if (changes.space_id) changes.space_id = await liveSpaceId(changes.space_id);
  const updated = { ...doc, ...changes, updated_at: now(), source: currentSource() };
  await db.put(updated);
  if (changes.space_id && changes.space_id !== doc.space_id) await moveProjectTasksToSpace(new Set([id]), changes.space_id);
  const skip = new Set(['updated_at', 'source', 'default_view', 'position']);
  const spaceName = async (id: string) => { try { return (await db.get<SpaceDoc>(id)).name; } catch { return id; } };
  for (const key of Object.keys(changes) as (keyof ProjectDoc)[]) {
    if (skip.has(key)) continue;
    if (JSON.stringify(doc[key]) === JSON.stringify(changes[key])) continue;
    const named = key === 'space_id';
    await logChange(id, 'update', key, named ? await spaceName(doc.space_id) : doc[key], named ? await spaceName(updated.space_id) : changes[key], { project_name: doc.name });
  }
  return updated;
}

// A task carries its project's space_id (the phone shows a task's own space),
// so a project changing space takes every task with it: open, done, archived
// and in the Recycle bin, or restoring one would put it back in the old space.
// Internal to entities/: not re-exported from the db barrel.
export async function moveProjectTasksToSpace(projectIds: Set<string>, spaceId: string): Promise<void> {
  const moved = (await getAllTasksRaw()).filter(t => projectIds.has(t.project_id) && t.space_id !== spaceId);
  if (!moved.length) return;
  await bulkWrite(moved.map(t => ({ ...t, space_id: spaceId, updated_at: now(), source: currentSource() })));
  invalidateTaskCache();
}

// Statuses from two versions of one project: `chosen`'s order, with any status
// only `other` has slotted in before chosen's last, so "done" stays the same
// status. Dropping them instead leaves the tasks on them with no status: hidden
// on the Board until Repair moves them to the first, unfinishing done ones.
export function mergeColumns(chosen: Column[], other: Column[]): Column[] {
  if (!chosen.length) return other;
  const ids = new Set(chosen.map(c => c.id));
  const extra = other.filter(c => c && typeof c.id === 'string' && !ids.has(c.id));
  if (!extra.length) return chosen;
  return [...chosen.slice(0, -1), ...extra, chosen[chosen.length - 1]];
}

// Inserted before `beforeId` when given, else before the last status — never
// after the last: it is "done", so appending would make every finished task
// unfinished. Placed by id against the project as written, so a status
// added or moved on another device meanwhile can't shift the slot.
export async function addColumn(projectId: string, name: string, beforeId?: string): Promise<ProjectDoc> {
  const col = { id: `col:${nanoid()}`, name };
  return updateProject(projectId, doc => {
    const found = beforeId ? doc.columns.findIndex(c => c.id === beforeId) : -1;
    const at = found >= 0 ? found : doc.columns.length - 1;
    return { columns: [...doc.columns.slice(0, at), col, ...doc.columns.slice(at)] };
  });
}

export async function renameColumn(projectId: string, colId: string, name: string): Promise<ProjectDoc> {
  return updateProject(projectId, doc => ({ columns: doc.columns.map(c => c.id === colId ? { ...c, name } : c) }));
}

// Applied to the project as it is when written, not the list the caller
// read: the desktop asks for confirmation first, and a status added or
// renamed on another device meanwhile must survive, or its tasks lose their
// status and vanish from the Board. Statuses in `columns` take the slots they
// hold in that order; any other status keeps its place.
export async function reorderColumns(projectId: string, columns: Column[]): Promise<ProjectDoc> {
  const order = columns.map(c => c.id);
  return updateProject(projectId, doc => {
    const known = order.map(id => doc.columns.find(c => c.id === id)).filter((c): c is Column => !!c);
    let k = 0;
    return { columns: doc.columns.map(c => (order.includes(c.id) ? known[k++] : c)) };
  });
}
