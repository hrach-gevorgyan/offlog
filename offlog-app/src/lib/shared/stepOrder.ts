// Moving a task's steps, the same on both shells.

// The list with one item moved, or null when that changes nothing.
export function moveItem<T>(items: T[], from: number, to: number): T[] | null {
  if (to < 0 || to >= items.length || to === from) return null;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

// A step being edited is followed by the step itself, or by its old text once
// the list was replaced (a change from another device), never by its place:
// a move or a removal above it during the edit would put the text on another.
type Step = { text: string; done: boolean };
export interface OpenStep { ref: Step; was: string; at: number }

export function findStep(items: Step[], open: OpenStep): number {
  const i = items.indexOf(open.ref);
  return i >= 0 ? i : items.findIndex(s => s.text === open.was);
}

// The list with the edited text saved, or null when nothing changes. A step
// gone meanwhile comes back at the end, so the typing isn't lost.
export function saveStepEdit(items: Step[], open: OpenStep, text: string): Step[] | null {
  if (!text) return null;
  const i = findStep(items, open);
  if (i < 0) return text === open.was ? null : [...items, { text, done: false }];
  if (items[i].text === text) return null;
  return items.map((s, j) => (j === i ? { ...s, text } : s));
}

// Where the dragged row lands when let go at `y`: before the first row whose
// middle is below it. The dragged row leaves a gap, so those after it shift up.
export function dropIndex(rows: (HTMLElement | null | undefined)[], count: number, y: number, dragging: number): number {
  const t = rows.slice(0, count).findIndex(r => r && y < r.getBoundingClientRect().top + r.offsetHeight / 2);
  if (t < 0) return count - 1;
  return t > dragging ? t - 1 : t;
}
