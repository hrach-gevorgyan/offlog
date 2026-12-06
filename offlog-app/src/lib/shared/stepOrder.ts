// Moving a task's steps, the same on both shells.

// The list with one item moved, or null when that changes nothing.
export function moveItem<T>(items: T[], from: number, to: number): T[] | null {
  if (to < 0 || to >= items.length || to === from) return null;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

// Where the dragged row lands when let go at `y`: before the first row whose
// middle is below it. The dragged row leaves a gap, so those after it shift up.
export function dropIndex(rows: (HTMLElement | null | undefined)[], count: number, y: number, dragging: number): number {
  const t = rows.slice(0, count).findIndex(r => r && y < r.getBoundingClientRect().top + r.offsetHeight / 2);
  if (t < 0) return count - 1;
  return t > dragging ? t - 1 : t;
}
