import type { TaskDoc } from './types';

// Everything one status change can rewrite: the status itself and, when a
// repeating task reaches its last status, the next date, reminder and fresh
// checklist (updateTask's recurrence reset). Every "Undo" of a status change
// restores exactly these; tests/db.test.ts fails if the reset writes a field
// missing here.
export const COMPLETION_FIELDS = ['column_id', 'due_date', 'reminder_at', 'checklist', 'repeat_day', 'snoozed_from', 'last_done'] as const;
export type CompletionSnapshot = Pick<TaskDoc, typeof COMPLETION_FIELDS[number]>;

export function completionSnapshot(t: TaskDoc): CompletionSnapshot {
  return Object.fromEntries(COMPLETION_FIELDS.map(k => [k, t[k]])) as CompletionSnapshot;
}
