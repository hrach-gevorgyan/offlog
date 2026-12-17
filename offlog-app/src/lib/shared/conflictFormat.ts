import { PRIORITY_LABEL } from '../constants';
import { fmtDay, fmtTime, dayOf } from '../utils';
import type { ConflictInfo } from '../db';

// What a conflict is about. Only tasks, projects and spaces have a name of
// their own; everything else is named for what a person knows it by.
export function conflictSubject(c: Pick<ConflictInfo, 'docId' | 'type' | 'label'>): { name: string; kind: string } {
  if (c.docId === 'meta:custom_fields') return { name: 'Your fields', kind: 'the list in Settings' };
  if (c.docId === 'meta:sync-host') return { name: 'The computer that runs sync', kind: '' };
  if (c.type === 'tag_color') return { name: `#${c.docId.replace(/^tag:/, '')}`, kind: 'tag color' };
  if (c.docId.startsWith('meta:')) return c.label === c.docId ? { name: 'A setting', kind: '' } : { name: c.label, kind: c.type === 'project notes' ? c.type : 'saved filter' };
  return { name: c.label, kind: c.type };
}

// Bookkeeping no one can choose by.
const HIDDEN = new Set(['device_id', 'archivedWithProject']);
export const conflictFields = (differing: string[]) => differing.filter(f => !HIDDEN.has(f) || differing.length === 1);

// How the Resolve conflicts screen shows a field's value, on both shells.
// Values come from arbitrary doc types, so structured ones get a shape a
// person can read: raw JSON showed a status rename as 200 characters of
// column ids with the one changed word buried inside.
// `fieldNames` maps custom-field ids to names; values are keyed by id.
// `statusNames` maps status (column) ids to names, from statusNamesOf().
// `placeNames` does the same for projects and spaces, from placeNamesOf().
export function fmtConflictValue(field: string, v: unknown, fieldNames: Record<string, string>, statusNames: Record<string, string> = {}, placeNames: Record<string, string> = {}): string {
  if (v === undefined || v === null || v === '') return '—';

  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (field === 'priority' || field === 'filterPrio') return PRIORITY_LABEL[v as number] ?? String(v);
  if (field === 'attachments' && Array.isArray(v)) return v.map(a => (a as { filename?: string })?.filename ?? '?').join(', ') || '—';
  if ((field === 'due_date' || field === 'last_done') && typeof v === 'string') return fmtDay(dayOf(v), { weekday: true });
  // Stored in UTC; shown on the local calendar and clock, like everywhere else.
  if ((field === 'reminder_at' || field === 'snoozed_from') && typeof v === 'string' && !isNaN(Date.parse(v))) {
    const d = new Date(v);
    return `${fmtDay(d, { weekday: true })} ${fmtTime(d)}`;
  }
  if ((field === 'column_id' || field === 'filterCol') && typeof v === 'string') return statusNames[v] ?? 'a removed status';
  if ((field === 'project_id' || field === 'space_id') && typeof v === 'string') return placeNames[v] ?? (field === 'space_id' ? 'a removed space' : 'a removed project');
  if (field === 'columns' && Array.isArray(v)) {
    return v.map(c => (c as { name?: string })?.name ?? '?').join(' → ') || '—';
  }
  if (field === 'fields' && Array.isArray(v)) {
    return v.map(f => { const { name, type } = f as { name?: string; type?: string }; return `${name ?? '?'}${type ? ` (${type})` : ''}`; }).join(', ') || 'None';
  }
  if (field === 'default_view') return v === 'list' || v === 'table' ? 'List' : 'Board';
  if (field === 'color') return 'This color';
  if (field === 'checklist' && Array.isArray(v)) {
    if (!v.length) return '—';
    const done = v.filter(i => (i as { done?: boolean })?.done).length;
    const texts = v.map(i => (i as { text?: string })?.text ?? '').filter(Boolean);
    return `${v.length} item${v.length === 1 ? '' : 's'}, ${done} done — ${texts.join(', ')}`;
  }
  if (field === 'custom_values' && typeof v === 'object') {
    const pairs = Object.entries(v as Record<string, unknown>)
      .map(([id, val]) => `${fieldNames[id] ?? 'deleted field'}: ${val ?? '—'}`);
    return pairs.length ? pairs.join(', ') : '—';
  }
  // Task ids mean nothing to a reader, and resolving every one of them for
  // a screen this rare is not worth the round-trips -- the count is the
  // part that differs in practice.
  if ((field === 'related' || field === 'blocked_by') && Array.isArray(v)) {
    return v.length ? `${v.length} task${v.length === 1 ? '' : 's'}` : '—';
  }

  // Nothing here may reach a person as code: what it can't name, it counts.
  if (Array.isArray(v)) return !v.length ? '—' : v.some(x => typeof x === 'object') ? `${v.length} item${v.length === 1 ? '' : 's'}` : v.join(', ');
  if (typeof v === 'object') return 'Changed';
  const str = String(v);
  // Notes whole: two versions often differ only far into the text.
  if (field === 'body') return str;
  return str.length > 120 ? str.slice(0, 120) + '…' : str;
}

export const statusNamesOf = (projects: { columns?: { id: string; name: string }[] }[]): Record<string, string> =>
  Object.fromEntries(projects.flatMap(p => (p.columns ?? []).map(c => [c.id, c.name])));

export const placeNamesOf = (docs: { _id: string; name: string }[]): Record<string, string> =>
  Object.fromEntries(docs.map(d => [d._id, d.name]));

const CONFLICT_FIELD_LABELS: Record<string, string> = {
  title: 'Title', name: 'Name', body: 'Notes', priority: 'Priority',
  due_date: 'Due date', reminder_at: 'Reminder', tags: 'Tags',
  column_id: 'Status', project_id: 'Project', space_id: 'Space', checklist: 'Steps', custom_values: 'Fields',
  related: 'Related', blocked_by: 'Blocked by', pinned: 'Pinned',
  archived: 'Archived', archivedWithProject: 'Archived with its project', deleted: 'In Recycle bin', position: 'Order',
  attachments: 'Attachments', recurrence: 'Repeats', recurrenceInterval: 'Repeats every', recurrenceWeekdaysOnly: 'Weekdays only',
  repeat_day: 'Repeats on day', remindOnDue: 'Remind on due date', snoozed_from: 'Snoozed from', last_done: 'Last done',
  columns: 'Statuses', fields: 'Fields', device_id: 'Computer', search: 'Search', filterCol: 'Status', filterPrio: 'Priority', filterTag: 'Tag', customFieldFilters: 'Field filters', color: 'Color', icon: 'Icon', default_view: 'Default view',
};
export const conflictFieldLabel = (f: string) => CONFLICT_FIELD_LABELS[f] ?? (f.charAt(0).toUpperCase() + f.slice(1)).replace(/_/g, ' ');
