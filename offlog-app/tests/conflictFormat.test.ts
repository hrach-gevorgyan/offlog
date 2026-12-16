import { describe, expect, it } from 'vitest';
import { conflictSubject, conflictFields, fmtConflictValue, conflictFieldLabel, statusNamesOf, placeNamesOf } from '../src/lib/shared/conflictFormat';

describe('fmtConflictValue', () => {
  it('shows a due date as a day, not as the stored string', () => {
    expect(fmtConflictValue('due_date', '2030-10-09', {})).toBe('Wed 9 Oct 2030');
  });

  it('shows a reminder on the local calendar and clock', () => {
    const at = new Date(2030, 9, 9, 7, 0);
    const out = fmtConflictValue('reminder_at', at.toISOString(), {});
    expect(out).toMatch(/^Wed 9 Oct 2030 /);
    expect(out).not.toContain('T');
  });

  it('names files, priority and yes/no, never raw data', () => {
    expect(fmtConflictValue('attachments', [{ key: 'att:1', filename: 'a.pdf' }, { key: 'att:2', filename: 'b.png' }], {})).toBe('a.pdf, b.png');
    expect(fmtConflictValue('priority', 3, {})).toBe('High');
    expect(fmtConflictValue('pinned', false, {})).toBe('No');
    expect(conflictFieldLabel('attachments')).toBe('Attachments');
  });

  it('names custom fields and statuses', () => {
    expect(fmtConflictValue('custom_values', { 'field:a': 3 }, { 'field:a': 'Budget' })).toBe('Budget: 3');
    expect(fmtConflictValue('columns', [{ name: 'To do' }, { name: 'Done' }], {})).toBe('To do → Done');
    const names = statusNamesOf([{ columns: [{ id: 'col:a', name: 'Idea' }] }]);
    expect(fmtConflictValue('column_id', 'col:a', {}, names)).toBe('Idea');
    expect(fmtConflictValue('column_id', 'col:gone', {}, names)).toBe('a removed status');
  });

  it('names the project and space a task was moved to', () => {
    const names = placeNamesOf([{ _id: 'project:a', name: 'Errands' }, { _id: 'space:h', name: 'Home' }]);
    expect(fmtConflictValue('project_id', 'project:a', {}, {}, names)).toBe('Errands');
    expect(fmtConflictValue('space_id', 'space:h', {}, {}, names)).toBe('Home');
    expect(fmtConflictValue('project_id', 'project:gone', {}, {}, names)).toBe('a removed project');
    expect(conflictFieldLabel('project_id')).toBe('Project');
  });

  it('uses the shared vocabulary for labels', () => {
    expect(conflictFieldLabel('deleted')).toBe('In Recycle bin');
    expect(conflictFieldLabel('column_id')).toBe('Status');
  });
});

describe('every kind of record is named in words', () => {
  it.each([
    ['meta:custom_fields', 'meta', 'meta:custom_fields', 'Your fields'],
    ['meta:sync-host', 'meta', 'Home PC', 'The computer that runs sync'],
    ['tag:garden', 'tag_color', 'tag:garden', '#garden'],
    ['meta:something_new', 'meta', 'meta:something_new', 'A setting'],
    ['task:1', 'task', 'Call the bank', 'Call the bank'],
  ])('%s', (docId, type, label, name) => {
    const s = conflictSubject({ docId, type, label });
    expect(s.name).toBe(name);
    expect(s.kind).not.toMatch(/meta|_|:/);
  });

  it('no value reads as code', () => {
    const values: [string, unknown][] = [
      ['fields', [{ id: 'field:k1', name: 'Cost', type: 'number' }]], ['color', '#33aa22'], ['default_view', 'kanban'],
      ['customFieldFilters', [{ fieldId: 'field:k1', value: 'x' }]], ['anything', { a: 1 }],
    ];
    const shown = values.map(([f, v]) => fmtConflictValue(f, v, {}));
    expect(shown).toEqual(['Cost (number)', 'This color', 'Board', '1 item', 'Changed']);
    expect(conflictFields(['name', 'device_id'])).toEqual(['name']);
  });
});
