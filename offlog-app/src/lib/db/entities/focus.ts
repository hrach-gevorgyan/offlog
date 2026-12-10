import type { ProjectDoc, TaskDoc } from '../../types';
import { db, currentSource, getAllTasksRaw, now, queueTaskWrite } from '../core';
import { getProjects } from './projects';
import { computeBlockedTaskIds } from './taskLinks';

// Today's Focus picks, shared by every device. One doc: yesterday's is simply
// replaced. Bookkeeping like the sync-host record, so no History entry.
export const FOCUS_DOC_ID = 'meta:focus';
export interface FocusRecord { date: string; taskIds: string[] }
type FocusDoc = FocusRecord & { _id: string; _rev: string; _conflicts?: string[]; updated_at?: string };

// Two devices picking while apart is not worth asking about: the later pick
// wins, by the same rule on every device, and the others are removed.
async function settledFocusDoc(): Promise<FocusDoc | null> {
  let doc: FocusDoc;
  try { doc = await db.get<FocusDoc>(FOCUS_DOC_ID, { conflicts: true }); }
  catch (e) { if ((e as { status?: number }).status === 404) return null; throw e; }
  if (!doc._conflicts?.length) return doc;
  const versions = [doc];
  for (const rev of doc._conflicts) try { versions.push(await db.get<FocusDoc>(FOCUS_DOC_ID, { rev })); } catch { /* already gone */ }
  const key = (d: FocusDoc) => `${d.updated_at ?? ''} ${d._rev}`;
  const newest = versions.reduce((a, b) => (key(b) > key(a) ? b : a));
  for (const v of versions) if (v._rev !== newest._rev) await db.remove(FOCUS_DOC_ID, v._rev).catch(() => {});
  return newest;
}

export async function getFocusRecord(): Promise<FocusRecord | null> {
  const d = await settledFocusDoc();
  if (!d || typeof d.date !== 'string' || !Array.isArray(d.taskIds)) return null;
  return { date: d.date, taskIds: d.taskIds.filter(id => typeof id === 'string' && id.startsWith('task:')).slice(0, 3) };
}

export function putFocusRecord(rec: FocusRecord): Promise<void> {
  return queueTaskWrite(FOCUS_DOC_ID, async () => {
    const old = await settledFocusDoc();
    await db.put({ _id: FOCUS_DOC_ID, _rev: old?._rev, type: 'meta', date: rec.date, taskIds: rec.taskIds, updated_at: now(), source: currentSource() });
  });
}

// Focus view is a daily commitment lock, not an auto-computed priority list:
// the user picks up to 3 tasks a day. The lock itself (which 3, which day)
// lives in localStorage (FocusView.svelte), not a PouchDB doc — ephemeral
// per-day UI state, not data worth syncing. This function supports only the
// picker: a flat list of open tasks, using the same "done = last column"
// exclusion as getAllTasksDue()/searchAllTasks().
export async function getOpenTasksForFocusPicker(): Promise<(TaskDoc & { project_name?: string })[]> {
  const [all, allProjects] = await Promise.all([getAllTasksRaw(), getProjects()]);
  const projCache: Record<string, ProjectDoc> = Object.fromEntries(allProjects.map(p => [p._id, p]));
  const lastColOf = (pid: string) => projCache[pid]?.columns.at(-1)?.id;
  // Requires the project to still be active (in projCache) -- otherwise an
  // archived project's leftover done tasks would resolve lastColOf() to
  // undefined and read as "not done" here, making them pickable in Focus.
  const notDone = (t: TaskDoc) => !t.deleted && !t.archived && !!projCache[t.project_id] && t.column_id !== lastColOf(t.project_id);
  // A task still waiting on an unresolved dependency can't be picked up today,
  // so it never reaches the picker list rather than being flagged once chosen.
  const lastColByProject = Object.fromEntries(allProjects.map(p => [p._id, p.columns.at(-1)?.id]));
  const blockedIds = computeBlockedTaskIds(all, lastColByProject);
  return all
    .filter(t => notDone(t) && !blockedIds.has(t._id!))
    .map(t => ({ ...t, project_name: projCache[t.project_id]?.name }))
    .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
}
