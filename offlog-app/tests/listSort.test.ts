import { describe, expect, it } from 'vitest';
import type { CustomFieldDef, TaskDoc } from '../src/lib/types';
import { DEFAULT_SORT, nextSort, sortIconFor, sortTasks } from '../src/lib/desktop/listview/listSort';
import { moveColumn, reconcileOrder, sortKeyFor } from '../src/lib/desktop/listview/listColumns';

const mk = (title: string, o: Partial<TaskDoc> = {}): TaskDoc => ({
  _id: `task:${title}`, type: 'task', project_id: 'project:p', column_id: 'col:a', title, priority: 1, tags: [],
  due_date: null, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', position: 1, source: 'pc', ...o,
} as TaskDoc);
const names: Record<string, string> = { 'col:a': 'Doing', 'col:b': 'Backlog' };
const colName = (id: string) => names[id] ?? '—';
const fields: CustomFieldDef[] = [{ id: 'field:n', name: 'Points', type: 'number' }];
const titles = (ts: TaskDoc[]) => ts.map(t => t.title);

describe('sortTasks', () => {
  it('defaults to High first, keeping the input order on ties', () => {
    const r = sortTasks([mk('a', { priority: 1 }), mk('b', { priority: 3 }), mk('c', { priority: 2 }), mk('d', { priority: 3 })], DEFAULT_SORT, false, colName, []);
    expect(titles(r)).toEqual(['b', 'd', 'c', 'a']);
  });

  it('sorts a status by its name, not its id', () => {
    const r = sortTasks([mk('a', { column_id: 'col:a' }), mk('b', { column_id: 'col:b' })], [{ col: 'column', asc: true }], false, colName, []);
    expect(titles(r)).toEqual(['b', 'a']);
  });

  it('puts an undated task last when ascending', () => {
    const r = sortTasks([mk('none'), mk('late', { due_date: '2026-05-02' }), mk('soon', { due_date: '2026-05-01' })], [{ col: 'due', asc: true }], false, colName, []);
    expect(titles(r)).toEqual(['soon', 'late', 'none']);
  });

  it('uses the next key as a tiebreaker', () => {
    const r = sortTasks([mk('b', { priority: 2 }), mk('a', { priority: 2 }), mk('c', { priority: 3 })],
      [{ col: 'priority', asc: true }, { col: 'title', asc: false }], false, colName, []);
    expect(titles(r)).toEqual(['c', 'b', 'a']);
  });

  it('puts pinned tasks first only when asked', () => {
    const ts = [mk('a'), mk('b', { pinned: true })];
    expect(titles(sortTasks(ts, [{ col: 'title', asc: true }], false, colName, []))).toEqual(['a', 'b']);
    expect(titles(sortTasks(ts, [{ col: 'title', asc: true }], true, colName, []))).toEqual(['b', 'a']);
  });

  it('compares a number field as numbers and keeps an unset one last in both directions', () => {
    const ts = [mk('unset'), mk('ten', { custom_values: { 'field:n': '10' } }), mk('nine', { custom_values: { 'field:n': '9' } })];
    expect(titles(sortTasks(ts, [{ col: 'field:n', asc: true }], false, colName, fields))).toEqual(['nine', 'ten', 'unset']);
    expect(titles(sortTasks(ts, [{ col: 'field:n', asc: false }], false, colName, fields))).toEqual(['ten', 'nine', 'unset']);
  });

  it('never reorders its input array', () => {
    const ts = [mk('b'), mk('a')];
    sortTasks(ts, [{ col: 'title', asc: true }], false, colName, []);
    expect(titles(ts)).toEqual(['b', 'a']);
  });
});

describe('nextSort and sortIconFor', () => {
  it('a plain click sorts by that column alone, and flips it when it already is the only key', () => {
    expect(nextSort(DEFAULT_SORT, 'title', false)).toEqual([{ col: 'title', asc: true }]);
    expect(nextSort([{ col: 'title', asc: true }], 'title', false)).toEqual([{ col: 'title', asc: false }]);
    expect(nextSort([{ col: 'title', asc: true }, { col: 'due', asc: true }], 'title', false)).toEqual([{ col: 'title', asc: true }]);
  });

  it('Shift adds a tiebreaker, or flips one in place', () => {
    const two = nextSort(DEFAULT_SORT, 'due', true);
    expect(two).toEqual([{ col: 'priority', asc: true }, { col: 'due', asc: true }]);
    expect(nextSort(two, 'priority', true)).toEqual([{ col: 'priority', asc: false }, { col: 'due', asc: true }]);
  });

  it('numbers the arrow only when there is more than one key', () => {
    expect(sortIconFor('title', DEFAULT_SORT)).toBe('↕');
    expect(sortIconFor('priority', DEFAULT_SORT)).toBe('↓');
    expect(sortIconFor('due', [{ col: 'priority', asc: true }, { col: 'due', asc: false }])).toBe('↓2');
  });
});

describe('list columns', () => {
  it('keeps a saved order, drops a stale key and appends a new one', () => {
    expect(reconcileOrder(['due', 'gone', 'status'], ['status', 'due', 'field:x'])).toEqual(['due', 'status', 'field:x']);
  });

  it('drops a dragged column on the chosen side of the target', () => {
    expect(moveColumn(['a', 'b', 'c', 'd'], 'd', 'b', 'left')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveColumn(['a', 'b', 'c', 'd'], 'a', 'c', 'right')).toEqual(['b', 'c', 'a', 'd']);
  });

  it('sorts Status by status and leaves Tags unsortable', () => {
    expect(sortKeyFor('status')).toBe('column');
    expect(sortKeyFor('tags')).toBeNull();
    expect(sortKeyFor('due')).toBe('due');
  });
});

describe('Priority\'s arrow', () => {
  it('reads High first as descending, and Low first as ascending', () => {
    expect(sortIconFor('priority', [{ col: 'priority', asc: true }])).toBe('↓');
    expect(sortIconFor('priority', [{ col: 'priority', asc: false }])).toBe('↑');
    expect(sortIconFor('title', [{ col: 'title', asc: true }])).toBe('↑');
  });
});
