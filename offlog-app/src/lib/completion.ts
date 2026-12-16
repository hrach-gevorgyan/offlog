import type { TaskDoc } from './types';

// A repeating task is back in its list, unfinished, the moment it is finished,
// so the second click of a double click would finish the next turn too.
const SECOND_CLICK_MS = 600;
const finishing = new Set<string>();

/** Runs a done-circle's write; a call for the same task meanwhile does nothing. */
export async function finishOnce<T>(task: TaskDoc, write: () => Promise<T>): Promise<T | undefined> {
  const id = task._id!;
  if (finishing.has(id)) return undefined;
  finishing.add(id);
  const settled = task.recurrence ? new Promise(r => setTimeout(r, SECOND_CLICK_MS)) : Promise.resolve();
  try { return await write(); }
  finally { settled.then(() => finishing.delete(id)); }
}

// Everything one status change can rewrite: the status itself and, when a
// repeating task reaches its last status, the next date, reminder and fresh
// checklist (updateTask's recurrence reset). Every "Undo" of a status change
// restores exactly these; tests/db.test.ts fails if the reset writes a field
// missing here.
export const COMPLETION_FIELDS = ['column_id', 'due_date', 'reminder_at', 'checklist', 'repeat_day', 'snoozed_from', 'last_done'] as const;
export type CompletionSnapshot = Pick<TaskDoc, typeof COMPLETION_FIELDS[number]>;

/** With the position, which a move to another status also sets. */
export const moveSnapshot = (t: TaskDoc): Partial<TaskDoc> => ({ ...completionSnapshot(t), position: t.position });

export function completionSnapshot(t: TaskDoc): CompletionSnapshot {
  return Object.fromEntries(COMPLETION_FIELDS.map(k => [k, t[k]])) as CompletionSnapshot;
}
