import type { Column, TaskDoc } from '../../types';
import { updateTask, computeDropPosition, archiveTask, unarchiveTask, duplicateTask, deleteTask, positionFor } from '../../db';
import type { Slot } from '../../db';
import { offerUndo, shortTitle } from '../../undoToast';
import { reloadTasks, showError } from '../../store';
import { confirmAction } from '../../confirm';
import { moveSnapshot } from '../../completion';
import { openBlockersNote } from '../../shared/blockers';
import { offerMoveBack } from '../taskUndo';
import { haptic } from '../../haptics';

// A Board card's "⋯" actions. Each writes immediately rather than batching
// into a form save the way CardDetail's fields do — a Board card action takes
// effect the moment it's clicked.

// Only the write can fail the action: a refresh that fails after it leaves
// the change saved, and the lists catch up on the next change.
const refresh = () => reloadTasks().catch(() => {});

export async function togglePin(task: TaskDoc) {
  try {
    await updateTask(task._id!, { pinned: !task.pinned });
    await refresh();
    haptic(task.pinned ? 'off' : 'on');
  } catch {
    showError('Could not update task. Please try again.');
  }
}

export async function archiveCard(task: TaskDoc) {
  const id = task._id!;
  try {
    await archiveTask(id);
    await refresh();
  } catch {
    showError('Could not archive task. Please try again.');
    return;
  }
  offerUndo(`archive:${id}`, `Archived "${shortTitle(task.title)}"`, async () => { await unarchiveTask(id); await reloadTasks(); });
}

// The copy can land out of sight further down the status, so the toast
// confirms it. Undo is updateTask, not deleteTask, as on the phone.
export async function duplicateCard(task: TaskDoc) {
  let copyId: string;
  try {
    copyId = (await duplicateTask(task._id!))._id!;
  } catch {
    showError('Could not duplicate task. Please try again.');
    return;
  }
  await refresh();
  offerCopyUndo(copyId, task.title);
}

/** The toast after a duplicate, here and in the task window. */
export function offerCopyUndo(copyId: string, title: string) {
  offerUndo(`duplicate:${copyId}`, `Duplicated "${shortTitle(title)}"`, async () => { await updateTask(copyId, { deleted: true }); await refresh(); });
}

/** Appends to the end of `colTasks`, the cards the target status shows. */
export async function moveCard(task: TaskDoc, colId: string, colTasks: TaskDoc[], columns: Column[]) {
  const before = moveSnapshot(task);
  const note = colId === columns.at(-1)?.id ? await openBlockersNote(task) : '';
  try {
    await updateTask(task._id!, { column_id: colId, position: computeDropPosition(colTasks, null) });
    await refresh();
  } catch {
    showError('Could not move task. Please try again.');
    return;
  }
  offerMoveBack(task, before, colId, columns, note);
}

/** Move up and Move down; false when it was not saved. */
export async function stepCard(task: TaskDoc, slot: Slot<TaskDoc>): Promise<boolean> {
  try {
    await updateTask(task._id!, { position: await positionFor(slot) });
    await refresh();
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
    await refresh();
  } catch {
    showError('Could not delete task. Please try again.');
  }
}
