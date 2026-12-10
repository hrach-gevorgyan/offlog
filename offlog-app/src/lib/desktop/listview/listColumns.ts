// Title (and the mark-done circle) are always shown and always first;
// every other column is optional and reorderable. A column key is a
// built-in name or a custom field's own id ("field:<nanoid>"), which can't
// collide with a built-in.
export type ColKey = string;

const COL_LABELS: Record<string, string> = {
  status: 'Status', priority: 'Priority', due: 'Due', tags: 'Tags',
  created: 'Created', updated: 'Updated', source: 'Device',
};
const COL_WIDTH: Record<string, string> = {
  status: '120px', priority: '100px', due: '130px', tags: 'minmax(140px,200px)',
  created: '110px', updated: '110px', source: '90px',
};
export const DEFAULT_ORDER: ColKey[] = ['status', 'priority', 'due', 'tags', 'created', 'updated', 'source'];
// Priority shows by default: the column is the only place a row says it.
export const DEFAULT_COLS: Record<ColKey, boolean> = { status: true, priority: true, due: true, tags: true, created: false, updated: false, source: false };

export const builtinLabel = (key: ColKey): string | undefined => COL_LABELS[key];
export const colWidth = (key: ColKey): string => COL_WIDTH[key] ?? '130px';
export const isCustomCol = (key: ColKey): boolean => key.startsWith('field:');

// The Status column sorts by 'column'; Tags isn't sortable.
export const sortKeyFor = (key: ColKey): string | null => key === 'tags' ? null : key === 'status' ? 'column' : key;

// A saved order against the keys known now: never drop a known key, never keep a stale one.
export function reconcileOrder(saved: ColKey[], known: ColKey[]): ColKey[] {
  return [...saved.filter(k => known.includes(k)), ...known.filter(k => !saved.includes(k))];
}

export function moveColumn(order: ColKey[], dragged: ColKey, target: ColKey, side: 'left' | 'right' | null): ColKey[] {
  const next = order.filter(k => k !== dragged);
  let targetIdx = next.indexOf(target);
  if (side === 'right') targetIdx += 1;
  next.splice(targetIdx, 0, dragged);
  return next;
}
