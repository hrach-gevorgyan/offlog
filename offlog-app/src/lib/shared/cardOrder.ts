import { shownColumnId } from '../utils';
import type { TaskDoc } from '../types';
import { computeDropPosition } from '../db';

// A status's cards as the board shows them: pinned first, then by position.
// With the project's `columns`, a card whose status is gone shows under the
// first (utils.ts shownColumnId).
export function columnTasks(tasks: TaskDoc[], colId: string, columns?: { id: string }[]): TaskDoc[] {
  return tasks.filter(t => (columns ? shownColumnId(t, columns) : t.column_id) === colId)
    .sort((a, b) => (!!b.pinned !== !!a.pinned ? (b.pinned ? 1 : -1) : a.position - b.position));
}

// The position that moves `task` one place up or down past its visible
// neighbour among the cards sharing its pinned state, or null when it is
// already at that end. `col` is the whole status, filtered-out cards
// included, so the new position never lands on the wrong side of a hidden
// card; `visible` is what the user sees. Pinned and unpinned cards are
// ordered separately, so their positions never neighbour each other.
export function stepPosition(col: TaskDoc[], task: TaskDoc, dir: -1 | 1, visible: TaskDoc[] = col): number | null {
  const same = (t: TaskDoc) => !!t.pinned === !!task.pinned;
  const seen = visible.filter(same);
  const i = seen.findIndex(t => t._id === task._id);
  const next = i < 0 ? undefined : seen[i + dir];
  if (!next) return null;
  const others = col.filter(t => same(t) && t._id !== task._id);
  const k = others.findIndex(t => t._id === next._id);
  if (k < 0) return null;
  return computeDropPosition(others, dir < 0 ? k : k + 1);
}
