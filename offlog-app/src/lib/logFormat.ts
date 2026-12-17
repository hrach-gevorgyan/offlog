// Shared plain-English formatting for `log:` changelog docs, so every view
// that renders history (TimeTravelView, TaskHistoryPanel) produces identical
// descriptions rather than each deriving its own drifting copy.

import { fmtTime, fmtDay, dayOf } from './utils';

// A single field's before/after pair as updateTask() records it, and the
// changelog fields these formatters read off a `log:` doc. Every field is
// optional and most values are `unknown`: which keys a log entry carries
// depends on the mutation, and a value can be any JSON a task field holds.
// `changed` is set when logChange() stored excerpts in place of long values:
// two different notes can share an excerpt, so the flag, not a comparison of
// the stored values, says the field changed.
export interface LogDiff { from?: unknown; to?: unknown; changed?: boolean }

export interface LogEntry {
  action?: string;
  ref?: unknown;
  field?: string;
  from?: unknown;
  to?: unknown;
  diffs?: Record<string, LogDiff>;
  task_title?: string;
  project_name?: string;
  space_name?: string;
  field_name?: string;
}

const FIELD_LABEL: Record<string, string> = {
  title: 'Title', body: 'Notes', priority: 'Priority',
  due_date: 'Due date', reminder_at: 'Reminder', remindOnDue: 'Remind on due date',
  tags: 'Tags', name: 'Name', columns: 'Statuses',
  pinned: 'Pinned', archived: 'Archived', column_id: 'Status',
  checklist: 'Steps', custom_values: 'Fields', archivedWithProject: 'Archived with its project',
  color: 'Color', icon: 'Icon', recurrence: 'Repeat', related: 'Related tasks',
  recurrenceInterval: 'Repeat interval', recurrenceWeekdaysOnly: 'Weekdays only',
  blocked_by: 'Blocked by', attachments: 'Attachments',
};

const PRIO: Record<number, string> = { 1: 'Low', 2: 'Medium', 3: 'High' };
export const ACTION_LABEL: Record<string, string> = { create: 'Created', update: 'Edited', move: 'Moved', delete: 'Deleted' };

// Booleans always read as plain Yes/No (not the same as "no value").
function fmtVal(field: string, val: unknown): string {
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (val == null || val === '') return '—';
  if (field === 'body') return 'updated';
  if (field === 'priority') return PRIO[val as number] ?? String(val);
  if (field === 'tags') return Array.isArray(val) ? (val.join(', ') || 'none') : String(val);
  if (field === 'columns') return Array.isArray(val) ? val.map((c: { name: string }) => c.name).join(', ') : String(val);
  if (field === 'checklist') return Array.isArray(val) ? `${val.length} item${val.length === 1 ? '' : 's'}` : 'updated';
  if (field === 'custom_values') return 'updated';
  if (field === 'recurrence') return val === 'daily' ? 'Daily' : val === 'weekly' ? 'Weekly' : val === 'monthly' ? 'Monthly' : String(val);
  if (field === 'due_date') return fmtDay(dayOf(val as string), { year: true });
  if (field === 'reminder_at') { const d = new Date(val as string); return `${fmtDay(d, { year: true })}, ${fmtTime(d)}`; }
  if (Array.isArray(val)) return val.length ? `${val.length} item${val.length === 1 ? '' : 's'}` : 'none';
  if (typeof val === 'object') return 'updated';
  const s = String(val);
  return s.length > 40 ? s.slice(0, 40) + '…' : s;
}

const VERB_FIELDS = new Set(['pinned', 'archived']);

export function describeField(field: string, from: unknown, to: unknown): string {
  if (field === 'pinned') return to ? 'Pinned' : 'Unpinned';
  if (field === 'archived') return to ? 'Archived' : 'Taken out of archive';
  if (field === 'due_date') return from == null ? `Due date set to ${fmtVal(field, to)}` : to == null ? 'Due date removed' : `Due date moved to ${fmtVal(field, to)}`;
  if (field === 'reminder_at') return to == null ? 'Reminder removed' : `Reminder set for ${fmtVal(field, to)}`;
  if (field === 'remindOnDue') return to ? 'Reminder now follows the due date' : 'Reminder no longer follows the due date';
  if (field === 'recurrence') return to == null ? 'Repeat turned off' : `Set to repeat ${fmtVal(field, to).toLowerCase()}`;
  if (field === 'tags') return `Tags changed to ${fmtVal(field, to)}`;
  if (field === 'priority') return `Priority changed to ${fmtVal(field, to)}`;
  if (field === 'title' || field === 'name') return `Renamed to "${to}"`;
  if (field === 'body') return 'Notes updated';
  if (field === 'checklist') return 'Steps updated';
  if (field === 'custom_values') return 'Fields updated';
  if (field === 'columns') return 'Statuses updated';
  if (field === 'related') return 'Related tasks changed';
  if (field === 'blocked_by') return 'Blocking tasks changed';
  if (field === 'repaired') return 'Fixed by Check and repair';
  if (field === 'conflict') return 'Version chosen after a sync conflict';
  return `${FIELD_LABEL[field] ?? field} changed`;
}

// Must not reuse fmtVal for this comparison: fmtVal collapses checklist and
// custom-field edits to a fixed display string, which would make every real
// edit there look like a no-op.
//
// undefined/null and an empty object/array count as the same "nothing here"
// state. db.ts's updateTask() applies the same rule when writing, but this
// display-layer filter is still needed so already-stored diffs of the shape
// {from: undefined, to: {}} don't show a false "Custom fields updated" /
// "Checklist updated" clause.
function isEmpty(v: unknown): boolean {
  return v == null || (typeof v === 'object' && Object.keys(v).length === 0);
}

export function hasRealChange(from: unknown, to: unknown): boolean {
  if (typeof from === 'boolean' || typeof to === 'boolean') return !!from !== !!to;
  if (isEmpty(from) && isEmpty(to)) return false;
  return JSON.stringify(from) !== JSON.stringify(to);
}

export function isRealDiff(d: LogDiff): boolean {
  return !!d.changed || hasRealChange(d.from, d.to);
}

const MAX_CLAUSES = 3;

// Bookkeeping that rides along with a visible change (archived, a move) and
// means nothing on its own to a reader.
const HIDDEN_FIELDS = new Set(['archivedWithProject', 'space_id', 'position', 'default_view', 'repeat_day', 'snoozed_from', 'last_done']);

// What a person should read of an entry's diffs. Both History views use this.
export function visibleDiffs(diffs: Record<string, LogDiff>): [string, LogDiff][] {
  return Object.entries(diffs).filter(([field, d]) => !HIDDEN_FIELDS.has(field) && isRealDiff(d));
}

function fmtDiffs(diffs: Record<string, LogDiff>): string {
  const clauses = visibleDiffs(diffs)
    .map(([field, d]) => describeField(field, d.from, d.to));
  if (clauses.length === 0) return 'Details updated';
  if (clauses.length > MAX_CLAUSES) {
    return clauses.slice(0, MAX_CLAUSES).join(' · ') + ` · +${clauses.length - MAX_CLAUSES} more change${clauses.length - MAX_CLAUSES === 1 ? '' : 's'}`;
  }
  return clauses.join(' · ');
}

export function fmt(ts: string) {
  const d = new Date(ts);
  return `${fmtDay(d)} · ${fmtTime(d)}`;
}

// Derived from the ref id's own prefix (space:/project:/task:), the same
// convention db.ts relies on -- otherwise create/delete always read as
// "task" regardless of what was actually created or deleted.
export function entityLabel(log: LogEntry): string {
  if (typeof log.ref !== 'string') return 'task';
  if (log.ref.startsWith('project:')) return 'project';
  if (log.ref.startsWith('space:')) return 'space';
  if (log.ref.startsWith('field:')) return 'field';
  return 'task';
}

export function describeLog(log: LogEntry): string {
  const who = log.task_title ? `"${log.task_title}"`
    : log.project_name ? `"${log.project_name}"`
    : log.space_name ? `"${log.space_name}"`
    : log.field_name ? `"${log.field_name}"`
    : null;

  if (log.action === 'create') return `Created ${entityLabel(log)} ${who ?? ''}`.trim();
  // A task's delete is a move to the Recycle bin; leaving the bin is logged
  // again with field 'purged'. Spaces and projects are deleted outright.
  if (log.action === 'delete' && log.field === 'purged') return `Deleted ${who ?? 'task'} for good`;
  if (log.action === 'delete' && entityLabel(log) === 'task') return `Moved ${who ?? 'task'} to the Recycle bin`;
  if (log.action === 'delete') return `Deleted ${entityLabel(log)} ${who ?? ''}`.trim();

  if (log.action === 'move') {
    let text = `Moved ${who ?? 'task'} from "${log.from ?? '?'}" → "${log.to ?? '?'}"`;
    if (log.diffs && Object.keys(log.diffs).length) text += ' · ' + fmtDiffs(log.diffs);
    return text;
  }

  if (log.diffs) {
    // A lone pin/archive change is a verb on the item (Archived "X"), not a
    // change "on" it, which reads like a date or a place.
    const real = visibleDiffs(log.diffs);
    if (real.length === 1 && VERB_FIELDS.has(real[0][0]) && who) return `${describeField(real[0][0], real[0][1].from, real[0][1].to)} ${who}`;
    return fmtDiffs(log.diffs) + (who ? ` on ${who}` : '');
  }

  // undoDelete() logs a single-field 'deleted' true->false update rather
  // than reusing the 'delete' action (reserved for the forward delete, whose
  // entity type varies by ref prefix). Without this case it falls through to
  // the generic field formatter below and shows a raw "deleted: Yes → No".
  if (log.field === 'deleted') return `Restored ${entityLabel(log)} ${who ?? ''}`.trim();

  if (log.field) {
    const label = FIELD_LABEL[log.field] ?? log.field;
    const from  = fmtVal(log.field, log.from);
    const to    = fmtVal(log.field, log.to);
    const on    = who ? ` on ${who}` : '';
    if (log.field === 'color' || log.field === 'icon') return `${label} changed${on}`;
    if (log.field === 'position') return `Order changed${on}`;
    // Older entries hold the space's id in place of its name.
    if (log.field === 'space_id') return `Moved ${who ?? 'project'} to ${typeof log.to === 'string' && log.to && !log.to.startsWith('space:') ? `"${log.to}"` : 'another space'}`;
    if (VERB_FIELDS.has(log.field) && who) return `${describeField(log.field, log.from, log.to)} ${who}`;
    return from === '—' ? `${label} set to ${to}${on}` : `${label}: ${from} → ${to}${on}`;
  }

  return `Updated ${who ?? 'item'}`;
}
