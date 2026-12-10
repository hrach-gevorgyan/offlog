import type { TaskDoc } from '../../types';
import { getAllTasksRaw } from '../core';
import { getProjects } from './projects';
import { getTaskById, updateTaskFrom } from './tasks';

// Task linking: non-directional "related to", with no dependency semantics.
// Stored forward-only on whichever task the link was added from
// (TaskDoc.related); the reverse direction is computed here by scanning for
// tasks whose own `related` names this one. Do not mirror-write both docs —
// PouchDB can't write two docs atomically, so one side could land and the
// other not. A soft-deleted linked task still resolves and is included so the
// UI can show it as "(deleted)"; only a purged task (404) is filtered out.
export async function getRelatedTasks(taskId: string): Promise<TaskDoc[]> {
  const task = await getTaskById(taskId);
  const forwardIds = task?.related ?? [];
  const all = await getAllTasksRaw();
  const reverseIds = all.filter(t => t._id !== taskId && (t.related ?? []).includes(taskId)).map(t => t._id!);
  const ids = [...new Set([...forwardIds, ...reverseIds])];
  const resolved = await Promise.all(ids.map(id => getTaskById(id)));
  return resolved.filter((t): t is TaskDoc => t !== null);
}

// Board/list-card indicator ("this task has related links") without a per-card
// query: one scan of the cached task list yields every id participating in a
// link from either direction, so rendering is an O(1) Set lookup per card
// instead of re-deriving getRelatedTasks() for each one.
export async function getTaskIdsWithRelatedLinks(): Promise<Set<string>> {
  const all = await getAllTasksRaw();
  const ids = new Set<string>();
  for (const t of all) {
    if (t.related?.length) {
      ids.add(t._id!);
      for (const r of t.related) ids.add(r);
    }
  }
  return ids;
}

export async function searchTasksForLinking(query: string, excludeId: string, alreadyLinkedIds: string[]): Promise<TaskDoc[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const all = await getAllTasksRaw();
  const exclude = new Set([excludeId, ...alreadyLinkedIds]);
  return all
    .filter(t => !t.deleted && !exclude.has(t._id!) && t.title.toLowerCase().includes(q))
    .slice(0, 8);
}

// Immediate-write (unlike Tags/Checklist, which batch into CardDetail's
// Save button) — idempotent, checking both docs' existing arrays first
// so linking from either task's card never stores the same relationship
// twice.
export async function linkRelatedTask(taskId: string, otherId: string): Promise<void> {
  if (taskId === otherId) return;
  const [a, b] = await Promise.all([getTaskById(taskId), getTaskById(otherId)]);
  if (!a || !b) return;
  const alreadyLinked = (a.related ?? []).includes(otherId) || (b.related ?? []).includes(taskId);
  if (alreadyLinked) return;
  await updateTaskFrom(taskId, doc => (doc.related ?? []).includes(otherId) ? null : { related: [...(doc.related ?? []), otherId] });
}

// Removes a related-task link regardless of which of the two docs
// actually stores it (the link is non-directional in meaning even
// though only ever written to one side) — so "unlink" always works from
// either task's card, including the one that only ever saw it as a
// reverse (read-time-computed) link.
export async function unlinkRelatedTask(taskId: string, otherId: string): Promise<void> {
  const [a, b] = await Promise.all([getTaskById(taskId), getTaskById(otherId)]);
  const without = (drop: string) => (doc: TaskDoc) => doc.related?.includes(drop) ? { related: doc.related.filter(id => id !== drop) } : null;
  if (a?.related?.includes(otherId)) await updateTaskFrom(taskId, without(otherId));
  if (b?.related?.includes(taskId)) await updateTaskFrom(otherId, without(taskId));
}

// ── Blocked by ───────────────────────────────────────────────────────────────
// A real, directional dependency (unlike `related` above, which is
// deliberately non-directional). Stored only on the blocked task's own
// `blocked_by` array, never mirrored onto the blocker doc.

// Same soft-delete-friendly resolution as getRelatedTasks(): a soft-deleted
// blocker still resolves so the UI can show "(deleted)"; only a purged task
// (404) is filtered out.
export async function getBlockingTasks(taskId: string): Promise<TaskDoc[]> {
  const task = await getTaskById(taskId);
  const ids = task?.blocked_by ?? [];
  if (!ids.length) return [];
  const resolved = await Promise.all(ids.map(id => getTaskById(id)));
  return resolved.filter((t): t is TaskDoc => t !== null);
}

// "Done" is positional (column_id === the blocker's own project's last
// column), computed at read time, so a blocker's status can never drift out of
// sync with a separately-stored boolean.
export function isBlockerResolved(blocker: TaskDoc, lastColByProject: Record<string, string | undefined>): boolean {
  if (blocker.deleted) return true; // a deleted blocker can no longer hold anything up
  // Nor can one in an archived project: it can't be reached to finish it.
  if (!(blocker.project_id in lastColByProject)) return true;
  const lastCol = lastColByProject[blocker.project_id];
  return lastCol !== undefined && blocker.column_id === lastCol;
}

// Internal to entities/: not re-exported from the db barrel.
export function computeBlockedTaskIds(all: TaskDoc[], lastColByProject: Record<string, string | undefined>): Set<string> {
  const byId = new Map(all.map(t => [t._id!, t]));
  const blocked = new Set<string>();
  for (const t of all) {
    if (!t.blocked_by?.length) continue;
    const stillBlocked = t.blocked_by.some(id => {
      const blocker = byId.get(id);
      return blocker && !isBlockerResolved(blocker, lastColByProject);
    });
    if (stillBlocked) blocked.add(t._id!);
  }
  return blocked;
}

// Board/list-card indicator, same pattern as getTaskIdsWithRelatedLinks above
// — one full scan instead of a per-card query.
export async function getTaskIdsBlocked(): Promise<Set<string>> {
  const [all, allProjects] = await Promise.all([getAllTasksRaw(), getProjects()]);
  const lastColByProject = Object.fromEntries(allProjects.map(p => [p._id, p.columns.at(-1)?.id]));
  return computeBlockedTaskIds(all, lastColByProject);
}

// Walks blockerId's own `blocked_by` chain looking for taskId — if found,
// linking blockerId onto taskId would close a cycle (taskId waiting on
// blockerId waiting on ... waiting on taskId, which can never resolve).
// A plain visited-set DFS is enough: these dependency graphs are small and
// shallow by construction.
function wouldCreateCycle(taskId: string, blockerId: string, byId: Map<string, TaskDoc>): boolean {
  const visited = new Set<string>();
  const stack = [blockerId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === taskId) return true;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const next of byId.get(id)?.blocked_by ?? []) stack.push(next);
  }
  return false;
}

// Immediate-write, same as linkRelatedTask above. Throws (rather than
// silently no-op'ing) on a cycle specifically, so the UI can show a
// distinct "that would create a circular dependency" message instead of
// the generic failure toast every other write error gets.
export async function linkBlockedBy(taskId: string, blockerId: string): Promise<void> {
  if (taskId === blockerId) return;
  const task = await getTaskById(taskId);
  if (!task) return;
  if (task.blocked_by?.includes(blockerId)) return;
  const all = await getAllTasksRaw();
  const byId = new Map(all.map(t => [t._id!, t]));
  if (wouldCreateCycle(taskId, blockerId, byId)) throw new Error('circular dependency');
  await updateTaskFrom(taskId, doc => doc.blocked_by?.includes(blockerId) ? null : { blocked_by: [...(doc.blocked_by ?? []), blockerId] });
}

export async function unlinkBlockedBy(taskId: string, blockerId: string): Promise<void> {
  const task = await getTaskById(taskId);
  if (task?.blocked_by?.includes(blockerId)) {
    await updateTaskFrom(taskId, doc => doc.blocked_by?.includes(blockerId) ? { blocked_by: doc.blocked_by.filter(id => id !== blockerId) } : null);
  }
}
