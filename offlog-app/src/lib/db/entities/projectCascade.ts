// Project operations that reach into the project's tasks: copy from a
// template, delete, archive/unarchive, remove a status. Tasks and projects are
// coupled by the positional "done" rule; keeping these here lets projects.ts
// and tasks.ts stay independent of each other.
import type { ProjectDoc, TaskDoc, Column } from '../../types';
import { db, currentSource, getAllTasksRaw, invalidateTaskCache, now, nanoid, logChange, queueTaskWrite, bulkWrite, everyVersion } from '../core';
import { getProjects, getArchivedProjects, createProject, updateProject, liveSpaceId } from './projects';
import { filterPrefix, noteDoc } from './projectMeta';
import { getTasksForProject, getArchivedTasksForProject, updateTask } from './tasks';

// "New from template". Always copies the template's status structure (column
// names, fresh ids); copies open tasks (non-deleted, non-archived, not in the
// last column — the positional "done" check) only if copyOpenTasks is set.
// Copied tasks get fresh ids/timestamps, cleared due_date/reminder_at (a
// template's deadlines don't apply to a new instance) and unchecked checklist
// items; title, body, priority and tags carry over as-is.
export async function createProjectFromTemplate(
  spaceId: string,
  name: string,
  templateProjectId: string,
  copyOpenTasks: boolean,
): Promise<ProjectDoc> {
  const template = await db.get<ProjectDoc>(templateProjectId);
  spaceId = await liveSpaceId(spaceId);
  const existing = await getProjects(spaceId);
  const position = existing.length ? Math.max(...existing.map(p => p.position)) + 1 : 0;

  const columnIdMap = new Map<string, string>();
  const columns = template.columns.map(c => {
    const newId = `col:${nanoid()}`;
    columnIdMap.set(c.id, newId);
    return { id: newId, name: c.name };
  });

  const doc: ProjectDoc = {
    _id: `project:${nanoid()}`, type: 'project', space_id: spaceId, name, position,
    columns, default_view: template.default_view, updated_at: now(), source: currentSource(),
  };
  await db.put(doc);
  await logChange(doc._id!, 'create', undefined, undefined, undefined, { project_name: name });

  if (copyOpenTasks) {
    const lastColId = template.columns[template.columns.length - 1]?.id;
    const templateTasks = (await getTasksForProject(templateProjectId)).filter(t => t.column_id !== lastColId);
    const ts = now();
    for (const t of templateTasks) {
      const newColId = columnIdMap.get(t.column_id);
      if (!newColId) continue; // robustness: skip a task whose column somehow isn't in the map
      const copy: TaskDoc = {
        ...t,
        _id: `task:${nanoid()}`,
        _rev: undefined,
        project_id: doc._id!,
        space_id: spaceId,
        column_id: newColId,
        due_date: null,
        reminder_at: null,
        recurrence: null, // needs a due_date to advance from -- cleared same as due_date above
        deleted: false,
        archived: false,
        pinned: false,
        // Links point at the template project's own tasks, not the copies.
        related: undefined,
        blocked_by: undefined,
        checklist: t.checklist?.map(item => ({ ...item, done: false })),
        created_at: ts,
        updated_at: ts,
        source: currentSource(),
      };
      await db.put(copy);
      await logChange(copy._id!, 'create', undefined, undefined, undefined, { task_title: copy.title, project_name: name });
    }
    invalidateTaskCache();
  }

  return doc;
}

export async function deleteProject(id: string): Promise<void> {
  const doc = await db.get<ProjectDoc>(id);
  // Tasks first: if this fails partway the project still exists, instead of
  // leaving orphans that repairDatabase() would move to Unsorted, reviving
  // tasks the user deleted.
  const all = await getAllTasksRaw();
  const projectTasks = all.filter(d => d.project_id === id);
  if (projectTasks.length) await bulkWrite(await everyVersion(projectTasks));
  invalidateTaskCache();
  // Its saved filters and note go with it: nothing else can show them.
  const prefix = filterPrefix(id);
  const filters = await db.allDocs({ startkey: prefix, endkey: prefix + '￰' });
  if (filters.rows.length) await bulkWrite(await everyVersion(filters.rows.map(r => ({ _id: r.id, _rev: r.value.rev }))));
  const note = await noteDoc(id);
  if (note) await bulkWrite(await everyVersion([note]));
  await bulkWrite(await everyVersion([doc]));
  // Logged after the doc is already gone, so this ref won't resolve to a live
  // project if clicked through -- same as any other deleted-item log row.
  await logChange(id, 'delete', undefined, undefined, undefined, { project_name: doc.name });
}

// A project deleted on one device while the other changed or added tasks in
// it: once they meet, those tasks are alive in no project, so no screen,
// search or reminder finds them. They move to Unsorted, as repair would.
// Returns how many moved.
export async function rehomeLostTasks(): Promise<number> {
  const [all, active, archived] = await Promise.all([getAllTasksRaw(), getProjects(), getArchivedProjects()]);
  const known = new Set([...active, ...archived].map(p => p._id));
  const lost = all.filter(t => !t.deleted && !known.has(t.project_id));
  if (!lost.length) return 0;
  const home = (await getProjects('space:unsorted'))[0] ?? await createProject('space:unsorted', 'Recovered');
  const ts = now();
  await bulkWrite(lost.map(t => ({ ...t, project_id: home._id!, space_id: home.space_id, column_id: home.columns[0]?.id ?? t.column_id, updated_at: ts, source: currentSource() })));
  invalidateTaskCache();
  for (const t of lost) await logChange(t._id!, 'move', 'project_id', 'a deleted project', home.name, { task_title: t.title, project_name: home.name });
  return lost.length;
}

// Soft archive for a whole project: the project doc stays (never
// db.remove()'d) and only its non-done tasks get archived: true — tasks
// already in the last column (positionally "done") are left alone.
// unarchiveProject() only un-hides the project itself; the tasks it swept up
// restore individually via the per-task archived toggle.
export async function archiveProject(id: string): Promise<void> {
  const doc = await db.get<ProjectDoc>(id);
  const lastColId = doc.columns.at(-1)?.id;
  await db.put({ ...doc, archived: true, updated_at: now(), source: currentSource() });
  await logChange(id, 'update', 'archived', false, true, { project_name: doc.name });
  const all = await getAllTasksRaw();
  const toArchive = all.filter(t => t.project_id === id && !t.deleted && !t.archived && t.column_id !== lastColId);
  if (toArchive.length) await Promise.all(toArchive.map(t => updateTask(t._id!, { archived: true, archivedWithProject: true })));
  invalidateTaskCache();
}

export async function unarchiveProject(id: string): Promise<void> {
  const doc = await db.get<ProjectDoc>(id);
  await db.put({ ...doc, archived: false, updated_at: now(), source: currentSource() });
  await logChange(id, 'update', 'archived', true, false, { project_name: doc.name });

  // Restore exactly what archiving hid. Filtering on archivedWithProject is
  // the point: a task the user archived on its own must stay archived, and
  // without the flag there is no way to tell the two apart.
  const all = await getAllTasksRaw();
  const toRestore = all.filter(t => t.project_id === id && !t.deleted && t.archived && t.archivedWithProject);
  if (toRestore.length) {
    await Promise.all(toRestore.map(t => updateTask(t._id!, { archived: false, archivedWithProject: false })));
  }
  invalidateTaskCache();
}

export async function removeColumn(projectId: string, colId: string): Promise<ProjectDoc> {
  const doc = await db.get<ProjectDoc>(projectId);
  if (doc.columns.length <= 1) throw new Error('Cannot remove the last status');
  const remaining = doc.columns.filter(c => c.id !== colId);
  // Archived tasks too: unarchiving one later must not bring it back into a
  // status that no longer exists.
  const tasks = [...await getTasksForProject(projectId), ...await getArchivedTasksForProject(projectId)];
  const fromName = doc.columns.find(c => c.id === colId)?.name ?? colId;
  for (const t of tasks.filter(t => t.column_id === colId)) {
    await moveForColumnRemoval(t._id!, colId, remaining[0], fromName, doc.name);
  }
  return updateProject(projectId, fresh => ({ columns: fresh.columns.filter(c => c.id !== colId) }));
}

// A structural move, never routed through updateTask(): its "moved into the
// last status" check would complete the task and, for a repeating one, reset
// it into the first status -- which can be the very status being removed,
// leaving the task on an id no view renders.
function moveForColumnRemoval(id: string, fromId: string, to: Column, fromName: string, projName: string): Promise<void> {
  return queueTaskWrite(id, async () => {
    const doc = await db.get<TaskDoc>(id);
    if (doc.column_id !== fromId) return;
    await db.put({ ...doc, column_id: to.id, updated_at: now(), source: currentSource() });
    invalidateTaskCache();
    await logChange(id, 'move', 'column_id', fromName, to.name, { task_title: doc.title, project_name: projName });
  });
}
