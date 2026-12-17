import type { CustomFieldDef, TaskDoc } from '../../types';

// A sort key is a built-in name or a custom field's own id ("field:<nanoid>"),
// known only at runtime. Anything that isn't a built-in sorts as a field.
export type SortCol = string;
export type SortSpec = { col: SortCol; asc: boolean }[];

// Default sort is priority descending (High → Medium → Low): compareBy('priority')
// returns high-first with asc:true.
export const DEFAULT_SORT: SortSpec = [{ col: 'priority', asc: true }];

export const BUILTIN_SORT_COLS: SortCol[] = ['title', 'column', 'priority', 'due', 'created', 'updated', 'source'];

const isEmptyField = (col: SortCol, t: TaskDoc) => col.startsWith('field:') && (t.custom_values?.[col] ?? '') === '';

export function compareBy(col: SortCol, a: TaskDoc, b: TaskDoc, colName: (id: string) => string, fields: CustomFieldDef[]): number {
  if (col === 'title')    return a.title.localeCompare(b.title);
  if (col === 'column')   return colName(a.column_id).localeCompare(colName(b.column_id));
  if (col === 'priority') return b.priority - a.priority;
  if (col === 'due')      return (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999');
  if (col === 'created')  return a.created_at.localeCompare(b.created_at);
  if (col === 'updated')  return a.updated_at.localeCompare(b.updated_at);
  if (col === 'source')   return a.source.localeCompare(b.source);
  if (col.startsWith('field:')) {
    const av = a.custom_values?.[col], bv = b.custom_values?.[col];
    // An unset field sorts last in both directions (sortTasks never flips
    // a comparison that involves one): it isn't "less than" a real value.
    if ((av ?? '') === '' && (bv ?? '') === '') return 0;
    if ((av ?? '') === '') return 1;
    if ((bv ?? '') === '') return -1;
    if (fields.find(f => f.id === col)?.type === 'number') return Number(av) - Number(bv);
    return String(av).localeCompare(String(bv));
  }
  return 0;
}

export function sortTasks(tasks: TaskDoc[], spec: SortSpec, pinnedFirst: boolean, colName: (id: string) => string, fields: CustomFieldDef[]): TaskDoc[] {
  return [...tasks].sort((a, b) => {
    if (pinnedFirst && !!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
    for (const { col, asc } of spec) {
      const cmp = compareBy(col, a, b, colName, fields);
      if (cmp !== 0) return asc || isEmptyField(col, a) || isEmptyField(col, b) ? cmp : -cmp;
    }
    return 0;
  });
}

// Plain click sorts by that column alone, or flips it if it already is the
// only key. Additive (Shift) adds it as the next tiebreaker, or flips it in place.
export function nextSort(spec: SortSpec, col: SortCol, additive: boolean): SortSpec {
  const existing = spec.find(s => s.col === col);
  if (additive) return existing ? spec.map(s => s.col === col ? { ...s, asc: !s.asc } : s) : [...spec, { col, asc: true }];
  return existing && spec.length === 1 ? [{ col, asc: !existing.asc }] : [{ col, asc: true }];
}

// With more than one key, the arrow carries its tiebreaker position (↑2).
// Priority's first order is High first: it reads, and is named, descending.
export function sortIconFor(col: SortCol, spec: SortSpec): string {
  const idx = spec.findIndex(s => s.col === col);
  if (idx === -1) return '↕';
  const arrow = spec[idx].asc !== (col === 'priority') ? '↑' : '↓';
  return spec.length > 1 ? `${arrow}${idx + 1}` : arrow;
}
