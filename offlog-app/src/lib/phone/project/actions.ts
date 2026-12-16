import { get } from 'svelte/store';
import { updateProject, updateTask, getBlockingTasks, isBlockerResolved } from '../../db';
import { projects, reloadTasks, showError } from '../../store';
import { hapticToggle } from '../../haptics';
import { showToast } from '../nav';
import type { ProjectDoc, TaskDoc } from '../../types';
import { markLeaving, markReturning } from '../rowMotion';
import { completionSnapshot, finishOnce } from '../../completion';

// Project writes shown at once: the store is patched before the write
// and put back if the write fails.
export async function patchProject(id: string, changes: Partial<ProjectDoc>, fail: string): Promise<boolean> {
  const prev = get(projects).find(p => p._id === id);
  if (!prev) return false;
  projects.update(ps => ps.map(p => (p._id === id ? { ...p, ...changes } : p)));
  try {
    await updateProject(id, changes);
    return true;
  } catch {
    projects.update(ps => ps.map(p => (p._id === id ? prev : p)));
    showError(fail);
    return false;
  }
}

// Board or List is kept per device: the desktop writes default_view on a
// switch without ever reading it, so following the synced value would
// let the PC change how the phone opens a project. default_view only
// decides the first open here ('table' is a legacy value read as List).
const viewKey = (id: string) => `offlog_phone_view_${id}`;
export function isList(p: ProjectDoc): boolean {
  try {
    const v = localStorage.getItem(viewKey(p._id));
    if (v) return v === 'list';
  } catch { /* storage unavailable: fall back to the project */ }
  return p.default_view === 'list' || p.default_view === 'table';
}

export function forgetView(projectId: string) {
  try { localStorage.removeItem(viewKey(projectId)); } catch { /* nothing kept */ }
}

// Returns the value set; not kept when storage is unavailable.
export function setView(p: ProjectDoc, list: boolean): boolean {
  try { localStorage.setItem(viewKey(p._id), list ? 'list' : 'board'); } catch { /* not kept */ }
  return list;
}

// Replaces the project in the store with what a column write returned.
export function adopt(doc: ProjectDoc) {
  projects.update(ps => ps.map(p => (p._id === doc._id ? doc : p)));
}

// What a status change can touch (completion.ts), plus the position a move
// to another status sets.
export const snapshot = (t: TaskDoc): Partial<TaskDoc> => ({ ...completionSnapshot(t), position: t.position });

// Finishing moves a task to its project's last status, un-finishing to the
// first. A one-status project has nothing to move between. Resolves false
// when nothing was written.
export const canFinish = (p: ProjectDoc) => p.columns.length > 1;
export async function toggleDone(task: TaskDoc, project: ProjectDoc): Promise<boolean> {
  if (!canFinish(project)) return false;
  return await finishOnce(task, () => writeDone(task, project)) ?? false;
}
async function writeDone(task: TaskDoc, project: ProjectDoc): Promise<boolean> {
  const last = project.columns.at(-1)?.id;
  const done = task.column_id === last;
  const target = done ? project.columns[0]?.id : last;
  if (!target) return false;
  const before = snapshot(task);
  const open = done ? 0 : await openBlockers(task);
  markLeaving(task._id);
  try {
    await updateTask(task._id, { column_id: target });
    hapticToggle();
  } catch {
    showError('Could not update this task. Please try again.');
    return false;
  }
  try { await reloadTasks(); } catch { /* the write landed; lists catch up on the next change */ }
  const text = `${done ? 'Not done' : 'Done'}: ${task.title}`
    + (open ? `, though ${open} blocker${open === 1 ? ' is' : 's are'} still open` : '');
  showToast(text, () => { markReturning(task._id); return restore([[task._id, before]]); });
  return true;
}

// Finishing a blocked task is allowed; the toast only says so. A failed read
// just leaves the note out.
async function openBlockers(task: TaskDoc): Promise<number> {
  if (!task.blocked_by?.length) return 0;
  try {
    const last = Object.fromEntries(get(projects).map(p => [p._id, p.columns.at(-1)?.id]));
    return (await getBlockingTasks(task._id)).filter(b => !isBlockerResolved(b, last)).length;
  } catch { return 0; }
}

// Writes each task's earlier values back; the Undo behind every bulk or
// reversible task change.
export async function restore(entries: [string, Partial<TaskDoc>][]): Promise<void> {
  try {
    for (const [id, changes] of entries) await updateTask(id, changes);
  } catch {
    showError('Could not undo. Please try again.');
    return;
  }
  try { await reloadTasks(); } catch { /* the undo landed; lists catch up on the next change */ }
}
