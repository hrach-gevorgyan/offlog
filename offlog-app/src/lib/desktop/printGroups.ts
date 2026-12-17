import type { ProjectDoc, TaskDoc } from '../types';
import { shownColumnId } from '../utils';

// What a printed project lists: its open tasks under their statuses, in the
// order given. Finished ones are left out, as on any paper to-do list; a
// one-status project has no finished tasks.
export function printGroups(project: ProjectDoc, tasks: TaskDoc[]): { id: string; name: string; tasks: TaskDoc[] }[] {
  const open = project.columns.length > 1 ? project.columns.slice(0, -1) : project.columns;
  return open.map(c => ({ ...c, tasks: tasks.filter(t => shownColumnId(t, project.columns) === c.id) })).filter(g => g.tasks.length);
}
