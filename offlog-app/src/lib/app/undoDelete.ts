import { get } from 'svelte/store';
import { reloadTasks, showError } from '../store';
import { getTaskById, undoDelete } from '../db';
import { offerUndo, shortTitle } from '../undoToast';
import { isPhone, showToast } from '../phone/nav';

/** The Undo offer after a delete. Looks up the id just deleted, never "the
    most recent deletion": a synced or clock-skewed delete can outrank it, and
    Undo would then restore a different task. */
export async function showUndoToast(id: string): Promise<void> {
  const task = await getTaskById(id);
  if (!task || !task.deleted) return;
  // The phone shows it in its own snackbar, above the navigation bar.
  if (get(isPhone)) {
    showToast(`Deleted "${shortTitle(task.title)}"`, async () => {
      try { await undoDelete(id); await reloadTasks(); } catch { showError('Could not undo. Please try again.'); }
    });
    return;
  }
  offerUndo(`delete:${id}`, `Deleted "${shortTitle(task.title)}"`, async () => { await undoDelete(id); await reloadTasks(); });
}
