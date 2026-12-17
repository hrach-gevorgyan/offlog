import { describe, expect, it } from 'vitest';
import { filterTasks } from '../src/lib/utils';
import { printGroups } from '../src/lib/desktop/printGroups';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

// A status removed on another device: its tasks show in the first status on
// the Board, but print, the status filter and counts looked for the old id.
const project = { _id: 'project:p', columns: [{ id: 'col:a', name: 'To do' }, { id: 'col:b', name: 'Doing' }, { id: 'col:z', name: 'Done' }] } as ProjectDoc;
const t = (id: string, column_id: string) => ({ _id: id, title: id, column_id, priority: 2, tags: [] }) as Partial<TaskDoc> as TaskDoc;
const tasks = [t('kept', 'col:a'), t('orphan', 'col:gone'), t('doing', 'col:b')];

describe('a task whose status was removed elsewhere', () => {
  it('prints under the first status', () => {
    expect(printGroups(project, tasks).find(g => g.id === 'col:a')!.tasks.map(x => x._id)).toEqual(['kept', 'orphan']);
  });
  it('is found by a filter on the first status', () => {
    expect(filterTasks(tasks, '', 'col:a', 0, '', [], project.columns).map(x => x._id)).toEqual(['kept', 'orphan']);
  });
  it('a filter on a status removed elsewhere is off, not hiding everything', () => {
    expect(filterTasks(tasks, '', 'col:gone-too', 0, '', [], project.columns)).toHaveLength(3);
  });
});
