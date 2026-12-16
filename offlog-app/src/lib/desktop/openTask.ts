import { get } from 'svelte/store';
import { getTaskById } from '../db';
import { projects, showError } from '../store';
import type { ProjectDoc, TaskDoc } from '../types';

// The task behind a link (related, blocked by, History) with its project, or
// null once the reason is on screen.
export async function taskToOpen(id: string): Promise<{ task: TaskDoc; project: ProjectDoc } | null> {
  try {
    const task = await getTaskById(id);
    if (!task) { showError('This task no longer exists.'); return null; }
    const project = get(projects).find(p => p._id === task.project_id);
    if (project) return { task, project };
  } catch { /* said below */ }
  showError('Could not open this task. Please try again.');
  return null;
}
