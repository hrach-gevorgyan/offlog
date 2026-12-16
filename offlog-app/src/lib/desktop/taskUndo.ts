import { updateTask } from '../db';
import { reloadTasks } from '../store';
import { offerUndo, shortTitle } from '../undoToast';
import type { Column, TaskDoc } from '../types';

/** Undo that writes back what `entries` held before the change. */
export function offerRestore(key: string, msg: string, entries: [string, Partial<TaskDoc>][]): void {
  offerUndo(key, msg, async () => {
    for (const [id, before] of entries) await updateTask(id, before);
    await reloadTasks();
  }, true);
}

/** After a card reached another status; `before` is its moveSnapshot(). */
export function offerMoveBack(task: TaskDoc, before: Partial<TaskDoc>, colId: string, columns: Column[], note = ''): void {
  const done = colId === columns.at(-1)?.id, title = shortTitle(task.title);
  offerRestore(`move:${task._id}`, done ? `Finished "${title}"${note}` : `Moved "${title}" to ${columns.find(c => c.id === colId)?.name ?? ''}`, [[task._id!, before]]);
}
