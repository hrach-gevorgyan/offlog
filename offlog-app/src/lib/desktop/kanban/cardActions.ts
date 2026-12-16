import type { Column, TaskDoc } from '../../types';
import { updateTask, computeDropPosition, archiveTask, unarchiveTask, duplicateTask, deleteTask } from '../../db';
import { offerUndo, shortTitle } from '../../undoToast';
import { reloadTasks, showError } from '../../store';
import { confirmAction } from '../../confirm';
import { moveSnapshot } from '../../completion';
import { openBlockersNote } from '../../shared/blockers';
import { offerMoveBack } from '../taskUndo';
import { hapticToggle } from '../../haptics';

// A Board card's "⋯" actions. Each writes immediately rather than batching
// into a form save the way CardDetail's fields do — a Board card action takes
// effect the moment it's clicked.

export async function togglePin(task: TaskDoc) {
  try {
    await updateTask(task._id!, { pinned: !task.pinned });
    await reloadTasks();
    hapticToggle();
  } catch {
    showError('Could not update task. Please try again.');
  }
}

export async function archiveCard(task: TaskDoc) {
  const id = task._id!;
  try {
    await archiveTask(id);
    await reloadTasks();
  } catch {
    showError('Could not archive task. Please try again.');
    return;
  }
  offerUndo(`archive:${id}`, `Archived "${shortTitle(task.title)}"`, async () => { await unarchiveTask(id); await reloadTasks(); });
}

export async function duplicateCard(task: TaskDoc) {
  try {
    await duplicateTask(task._id!);
    await reloadTasks();
  } catch {
    showError('Could not duplicate task. Please try again.');
  }
}

/** Appends to the end of `colTasks`, the cards the target status shows. */
export async function moveCard(task: TaskDoc, colId: string, colTasks: TaskDoc[], columns: Column[]) {
  const before = moveSnapshot(task);
  const note = colId === columns.at(-1)?.id ? await openBlockersNote(task) : '';
  try {
    await updateTask(task._id!, { column_id: colId, position: computeDropPosition(colTasks, null) });
    await reloadTasks();
  } catch {
    showError('Could not move task. Please try again.');
    return;
  }
  offerMoveBack(task, before, colId, columns, note);
}

/** Move up and Move down; false when it was not saved. */
export async function stepCard(task: TaskDoc, position: number): Promise<boolean> {
  try {
    await updateTask(task._id!, { position });
    await reloadTasks();
    return true;
  } catch {
    showError('Could not move task. Please try again.');
    return false;
  }
}

export async function deleteCard(task: TaskDoc) {
  if (!(await confirmAction('Move this task to the Recycle bin?', { danger: true, confirmLabel: 'Delete' }))) return;
  try {
    await deleteTask(task._id!);
    await reloadTasks();
  } catch {
    showError('Could not delete task. Please try again.');
  }
}
