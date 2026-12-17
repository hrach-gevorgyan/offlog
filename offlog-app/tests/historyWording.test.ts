import { describe, expect, it } from 'vitest';
import { describeLog, describeField, hasRealChange, entityLabel } from '../src/lib/logFormat';
import { fmtConflictValue, statusNamesOf, placeNamesOf, conflictFieldLabel } from '../src/lib/shared/conflictFormat';

// The History and Resolve-conflicts wording for every value shape: what a
// person reads, never a raw id, JSON blob, or a "changed" for a no-op.
describe('describeLog: single-field entries', () => {
  const one = (field: string, from: unknown, to: unknown, title = 'Pay rent') => describeLog({ action: 'update', ref: 'task:1', field, from, to, task_title: title });

  it('formats each value type for a reader', () => {
    expect(one('priority', 1, 3)).toBe('Priority: Low → High on "Pay rent"');
    expect(one('priority', null, 9)).toBe('Priority set to 9 on "Pay rent"');
    expect(one('tags', ['a'], [])).toBe('Tags: a → none on "Pay rent"');
    expect(one('tags', 'x', 'y')).toBe('Tags: x → y on "Pay rent"');
    expect(one('columns', [{ name: 'To do' }], [{ name: 'To do' }, { name: 'Done' }])).toBe('Statuses: To do → To do, Done on "Pay rent"');
    expect(one('checklist', [{}], [{}, {}])).toBe('Steps: 1 item → 2 items on "Pay rent"');
    expect(one('checklist', 'x', 'y')).toBe('Steps: updated → updated on "Pay rent"');
    expect(one('custom_values', { a: 1 }, { a: 2 })).toBe('Fields: updated → updated on "Pay rent"');
    expect(one('recurrence', 'daily', 'monthly')).toBe('Repeat: Daily → Monthly on "Pay rent"');
    expect(one('recurrence', 'weekly', 'yearly')).toBe('Repeat: Weekly → yearly on "Pay rent"');
    expect(one('body', 'old', 'new')).toBe('Notes: updated → updated on "Pay rent"');
    expect(one('remindOnDue', false, true)).toBe('Remind on due date: No → Yes on "Pay rent"');
    expect(one('related', [], ['task:2', 'task:3'])).toBe('Related tasks: none → 2 items on "Pay rent"');
    expect(one('weird', {}, { a: 1 })).toBe('weird: updated → updated on "Pay rent"');
    expect(one('title', 'a', 'x'.repeat(50))).toBe(`Title: a → ${'x'.repeat(40)}… on "Pay rent"`);
    expect(one('due_date', '2025-03-04', '2025-03-09')).toBe('Due date: 4 Mar 2025 → 9 Mar 2025 on "Pay rent"');
  });

  it('a pin or archive reads as a verb on the item, or plain without a name', () => {
    expect(one('pinned', false, true)).toBe('Pinned "Pay rent"');
    expect(describeLog({ action: 'update', ref: 'task:1', field: 'archived', from: false, to: true })).toBe('Archived: No → Yes');
  });

  it('an entry with no field and no diffs says what was updated', () => {
    expect(describeLog({ action: 'update', ref: 'task:1', project_name: 'Home' })).toBe('Updated "Home"');
    expect(describeLog({ action: 'update' })).toBe('Updated item');
  });
});

describe('describeLog: names and kinds', () => {
  it('picks the first name the entry carries and the kind from the id prefix', () => {
    expect(describeLog({ action: 'create', ref: 'space:w', space_name: 'Work' })).toBe('Created space "Work"');
    expect(describeLog({ action: 'create', ref: 'field:f', field_name: 'Cost' })).toBe('Created field "Cost"');
    expect(describeLog({ action: 'create', ref: 42 })).toBe('Created task');
    expect(describeLog({ action: 'delete', ref: 'space:w' })).toBe('Deleted space');
    expect(describeLog({ action: 'delete', ref: 'task:1' })).toBe('Moved task to the Recycle bin');
    expect(describeLog({ action: 'delete', ref: 'task:1', field: 'purged' })).toBe('Deleted task for good');
    expect(entityLabel({ ref: 'log:x' })).toBe('task');
  });

  it('a move without names shows question marks, never undefined', () => {
    expect(describeLog({ action: 'move', ref: 'task:1' })).toBe('Moved task from "?" → "?"');
    expect(describeLog({ action: 'move', ref: 'task:1', task_title: 'A', from: 'To do', to: 'Done', diffs: {} })).toBe('Moved "A" from "To do" → "Done"');
  });
});

describe('describeLog: multi-field diffs', () => {
  it('shows three clauses, then counts the rest', () => {
    const diffs = {
      title: { from: 'a', to: 'b' }, priority: { from: 1, to: 2 }, tags: { from: [], to: ['x'] },
      body: { from: 'x', to: 'y' }, pinned: { from: false, to: true },
    };
    expect(describeLog({ action: 'update', ref: 'task:1', diffs })).toBe('Renamed to "b" · Priority changed to Medium · Tags changed to x · +2 more changes');
    const four = { ...diffs, pinned: { from: true, to: true } };
    expect(describeLog({ action: 'update', ref: 'task:1', diffs: four })).toBe('Renamed to "b" · Priority changed to Medium · Tags changed to x · +1 more change');
  });

  it('diffs that change nothing read as "Details updated"', () => {
    expect(describeLog({ action: 'update', ref: 'task:1', diffs: { custom_values: { from: undefined, to: {} }, checklist: { from: [], to: null } } })).toBe('Details updated');
  });
});

describe('describeField', () => {
  it('words each field change', () => {
    expect(describeField('archived', true, false)).toBe('Taken out of archive');
    expect(describeField('pinned', true, false)).toBe('Unpinned');
    expect(describeField('due_date', null, '2025-01-02')).toBe('Due date set to 2 Jan 2025');
    expect(describeField('due_date', '2025-01-01', null)).toBe('Due date removed');
    expect(describeField('due_date', '2025-01-01', '2025-01-02')).toBe('Due date moved to 2 Jan 2025');
    expect(describeField('reminder_at', 'x', null)).toBe('Reminder removed');
    expect(describeField('remindOnDue', true, false)).toBe('Reminder no longer follows the due date');
    expect(describeField('remindOnDue', false, true)).toBe('Reminder now follows the due date');
    expect(describeField('recurrence', 'daily', null)).toBe('Repeat turned off');
    expect(describeField('recurrence', null, 'weekly')).toBe('Set to repeat weekly');
    expect(describeField('name', 'a', 'B')).toBe('Renamed to "B"');
    expect(describeField('checklist', [], [{}])).toBe('Steps updated');
    expect(describeField('custom_values', {}, { a: 1 })).toBe('Fields updated');
    expect(describeField('columns', [], [])).toBe('Statuses updated');
    expect(describeField('related', [], [])).toBe('Related tasks changed');
    expect(describeField('blocked_by', [], [])).toBe('Blocking tasks changed');
    expect(describeField('color', 'a', 'b')).toBe('Color changed');
    expect(describeField('zzz', 'a', 'b')).toBe('zzz changed');
  });

  it('hasRealChange: booleans by truthiness, empties as equal, the rest by value', () => {
    expect(hasRealChange(undefined, false)).toBe(false);
    expect(hasRealChange(false, true)).toBe(true);
    expect(hasRealChange(null, [])).toBe(false);
    expect(hasRealChange({}, { a: 1 })).toBe(true);
    expect(hasRealChange([1, 2], [1, 2])).toBe(false);
  });
});

describe('fmtConflictValue', () => {
  const f = (field: string, v: unknown) => fmtConflictValue(field, v, { f1: 'Cost' });
  it('reads structured values', () => {
    expect(f('title', '')).toBe('—');
    expect(f('columns', [{ name: 'To do' }, {}])).toBe('To do → ?');
    expect(f('columns', [])).toBe('—');
    expect(f('checklist', [])).toBe('—');
    expect(f('checklist', [{ text: 'Buy', done: true }])).toBe('1 item, 1 done — Buy');
    expect(f('checklist', [{ text: 'a' }, { done: true }])).toBe('2 items, 1 done — a');
    expect(f('custom_values', { f1: 5, gone: null })).toBe('Cost: 5, deleted field: —');
    expect(f('custom_values', {})).toBe('—');
    expect(f('related', ['task:a'])).toBe('1 task');
    expect(f('blocked_by', ['a', 'b'])).toBe('2 tasks');
    expect(f('related', [])).toBe('—');
    expect(f('tags', ['a', { b: 1 }])).toBe('2 items');
    expect(f('tags', [])).toBe('—');
    expect(f('other', { a: 1 })).toBe('Changed');
    expect(f('pinned', true)).toBe('Yes');
    expect(f('archived', false)).toBe('No');
  });

  it('shortens long text, but shows notes whole', () => {
    const long = 'n'.repeat(130);
    expect(f('title', long)).toBe('n'.repeat(120) + '…');
    expect(f('body', long)).toBe(long);
  });

  it('a removed status, project or space is named as removed, not by id', () => {
    expect(f('column_id', 'c9')).toBe('a removed status');
    expect(f('project_id', 'project:x')).toBe('a removed project');
    expect(f('space_id', 'space:x')).toBe('a removed space');
    expect(f('reminder_at', 'not a date')).toBe('not a date');
  });

  it('name maps come from projects and docs', () => {
    expect(statusNamesOf([{ columns: [{ id: 'c1', name: 'To do' }] }, {}])).toEqual({ c1: 'To do' });
    expect(placeNamesOf([{ _id: 'space:a', name: 'A' }])).toEqual({ 'space:a': 'A' });
    expect(conflictFieldLabel('column_id')).toBe('Status');
    expect(conflictFieldLabel('mystery')).toBe('Mystery');
  });
});

// A conflict showed the raw field name "ArchivedWithProject".
describe('every stored task field has a plain name or is hidden', () => {
  it('in conflicts', async () => {
    const { conflictFieldLabel, conflictFields } = await import('../src/lib/shared/conflictFormat');
    expect(conflictFields(['archivedWithProject', 'title'])).toEqual(['title']);
    for (const f of ['checklist', 'archivedWithProject', 'remindOnDue', 'snoozed_from', 'last_done', 'repeat_day']) {
      expect(conflictFieldLabel(f)).not.toMatch(/[A-Z][a-z]+[A-Z]|_/);
    }
  });
});
