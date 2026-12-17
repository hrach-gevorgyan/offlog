import { updateTask, getTaskById } from '../db';
import { completionSnapshot } from '../completion';
import { dueDateToReminderInput } from './taskHelpers';
import type { ProjectDoc, TaskDoc } from '../types';

// The two bulk actions on Overdue, shared by the phone's Overdue screen and
// the desktop Agenda's Overdue group. Each returns what it wrote, as
// [id, earlier values], so Undo covers exactly those tasks even when a write
// fails part-way; `failed` says one did.
export type BulkEntry = [string, Partial<TaskDoc>];
export interface BulkResult { written: BulkEntry[]; failed: boolean }

// A task that changed since the list was read (ticked, synced, moved) is left
// alone, so a repeat can't advance twice and a stale status never lands in
// another project. Only these fields decide what each action writes.
async function unchanged(t: TaskDoc): Promise<TaskDoc | null> {
  const now = await getTaskById(t._id);
  if (!now || now.deleted || now.archived) return null;
  return now.column_id === t.column_id && now.due_date === t.due_date && now.project_id === t.project_id ? now : null;
}

// Repeating tasks stay: their due date is what the next repeat counts from,
// so moving it would shift the schedule.
export const movableToToday = (rows: TaskDoc[]) => rows.filter(t => !t.recurrence);

// Every task to today, as the due sheet would set it: a reminder that follows
// the due date moves with it.
export async function moveAllToToday(rows: TaskDoc[], today: string): Promise<BulkResult> {
  // Today's reminder time already past is no reminder: the PC would ring it
  // at once and the phone never, so neither does.
  const at = new Date(dueDateToReminderInput(today));
  const remind = at.getTime() > Date.now() ? at.toISOString() : null;
  const written: BulkEntry[] = [];
  try {
    for (const row of movableToToday(rows)) {
      const t = await unchanged(row);
      if (!t) continue;
      await updateTask(t._id, t.remindOnDue ? { due_date: today, reminder_at: remind } : { due_date: today });
      written.push([t._id, { due_date: t.due_date, reminder_at: t.reminder_at }]);
    }
    return { written, failed: false };
  } catch {
    return { written, failed: true };
  }
}

// A one-status project has nothing to finish into, and a task already in
// its last status is done.
export function completable(rows: TaskDoc[], projects: ProjectDoc[]): TaskDoc[] {
  const byId = new Map(projects.map(p => [p._id, p]));
  return rows.filter(t => {
    const p = byId.get(t.project_id);
    return !!p && p.columns.length > 1 && t.column_id !== p.columns.at(-1)?.id;
  });
}

// Each task to its project's last status, exactly as ticking it would:
// a repeating task moves on to its next date (updateTask's reset).
export async function completeAll(rows: TaskDoc[], projects: ProjectDoc[]): Promise<BulkResult> {
  const byId = new Map(projects.map(p => [p._id, p]));
  const written: BulkEntry[] = [];
  try {
    for (const row of completable(rows, projects)) {
      const t = await unchanged(row);
      if (!t) continue;
      const last = byId.get(t.project_id)!.columns.at(-1)!.id;
      await updateTask(t._id, { column_id: last });
      written.push([t._id, { ...completionSnapshot(t), position: t.position }]);
    }
    return { written, failed: false };
  } catch {
    return { written, failed: true };
  }
}

// What each action says, the same on both shells.
export const BULK_TEXT = {
  move: {
    done: (n: number, of: number) => (n < of ? `Moved ${n} of ${of} to today` : `Moved ${n} to today`),
    fail: 'Could not move every task. Please try again.',
    undoFail: 'Could not undo the move. Please try again.',
  },
  complete: {
    done: (n: number, of: number) => (n < of ? `Completed ${n} of ${of} tasks` : `Completed ${n} ${n === 1 ? 'task' : 'tasks'}`),
    fail: 'Could not complete every task. Please try again.',
    undoFail: 'Could not undo completing them. Please try again.',
  },
};

// Undo for either action: each task's earlier values written back.
export async function undoBulk(written: BulkEntry[]): Promise<void> {
  for (const [id, before] of written) await updateTask(id, before);
}
