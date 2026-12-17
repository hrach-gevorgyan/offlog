// What Quick Add's form hands over, and turning it into a task: shared by the
// panel and the small window.
import { get } from 'svelte/store';
import { createTask, ensureFreshTagColor } from './db';
import { projects } from './store';
import type { TaskDoc } from './types';

export interface QuickTask {
  title: string;
  projectId: string;
  priority: 1 | 2 | 3 | null;
  due_date: string | null;
  reminder_at: string | null;
  tags: string[];
  body: string;
}

// A reason to show as it is.
export class QuickAddError extends Error {}

export async function createQuickTask(t: QuickTask): Promise<TaskDoc> {
  const proj = get(projects).find(p => p._id === t.projectId);
  if (!proj) throw new QuickAddError('That project is gone. Choose another one.');
  const firstCol = proj.columns[0]?.id;
  if (!firstCol) throw new QuickAddError("This project has no statuses, so there's nowhere to add this task. Add a status first.");
  // Before createTask, not after: once the task is saved these tags are
  // themselves the "already persisted" record, and ensureFreshTagColor would
  // see each one as not-new and skip it. Sequential, not parallel: each #tag
  // needs to see the color the previous one just claimed.
  for (const tag of t.tags) {
    try { await ensureFreshTagColor(tag, t.tags.filter(x => x !== tag)); }
    catch (e) { console.warn('tag color assignment failed', e); }
  }
  return createTask(proj._id, proj.space_id, firstCol, t.title, {
    priority: t.priority ?? undefined,
    due_date: t.due_date,
    reminder_at: t.reminder_at,
    tags: t.tags.length ? t.tags : undefined,
    ...(t.body ? { body: t.body } : {}),
  });
}
