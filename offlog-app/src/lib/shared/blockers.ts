import { get } from 'svelte/store';
import { getBlockingTasks, isBlockerResolved } from '../db';
import { projects } from '../store';
import type { TaskDoc } from '../types';

// Finishing a blocked task is allowed; its toast only says so. Read before the
// write. A failed read just leaves the note out.
export async function openBlockersNote(task: TaskDoc): Promise<string> {
  if (!task.blocked_by?.length) return '';
  try {
    const last = Object.fromEntries(get(projects).map(p => [p._id, p.columns.at(-1)?.id]));
    const open = (await getBlockingTasks(task._id)).filter(b => !isBlockerResolved(b, last)).length;
    return open ? `, though ${open} blocker${open === 1 ? ' is' : 's are'} still open` : '';
  } catch { return ''; }
}
