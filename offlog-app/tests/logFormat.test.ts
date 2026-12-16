import { describe, expect, it } from 'vitest';
import { describeLog } from '../src/lib/logFormat';

describe('describeLog (regression: raw "deleted: Yes → No" instead of "Restored task", 2026-07-22)', () => {
  // Real bug: undoDelete() logs a single-field 'deleted' true->false
  // update (not the 'delete' action, which is reserved for the forward
  // delete). Without a special case, this fell through to the generic
  // field formatter and showed "deleted: Yes → No" verbatim in Time
  // Travel instead of readable text.
  it('formats a restored task as "Restored task <title>", not raw field text', () => {
    const text = describeLog({ field: 'deleted', from: true, to: false, task_title: 'Buy milk', ref: 'task:abc' });
    expect(text).toBe('Restored task "Buy milk"');
    expect(text).not.toMatch(/deleted/i);
    expect(text).not.toMatch(/Yes|No/);
  });

  it('still formats a forward delete via the delete action, not the field branch', () => {
    const text = describeLog({ action: 'delete', task_title: 'Buy milk', ref: 'task:abc' });
    expect(text).toBe('Moved "Buy milk" to the Recycle bin');
  });

  it('tells a delete for good from a move to the Recycle bin; projects are deleted outright', () => {
    expect(describeLog({ action: 'delete', field: 'purged', task_title: 'Buy milk', ref: 'task:abc' })).toBe('Deleted "Buy milk" for good');
    expect(describeLog({ action: 'delete', project_name: 'Work', ref: 'project:xyz' })).toBe('Deleted project "Work"');
  });

  it('resolves entity type (project/space/field) from the ref prefix for a restored item', () => {
    expect(describeLog({ field: 'deleted', from: true, to: false, project_name: 'Work', ref: 'project:xyz' }))
      .toBe('Restored project "Work"');
  });
});

describe('describeLog: nothing internal reaches a reader', () => {
  const project = (field: string, from: unknown, to: unknown) => describeLog({ action: 'update', field, from, to, project_name: 'Work', ref: 'project:1' });
  it('names a space, and reads old entries that hold its id', () => {
    expect(project('space_id', 'Unsorted', 'Home')).toBe('Moved "Work" to "Home"');
    expect(project('space_id', 'space:unsorted', 'space:k3j9x')).toBe('Moved "Work" to another space');
  });
  it('color, icon and order say what changed, not the value', () => {
    expect(project('color', '#aa3322', '#33aa22')).toBe('Color changed on "Work"');
    expect(project('icon', 'a', 'b')).toBe('Icon changed on "Work"');
    expect(project('position', 2, 7)).toBe('Order changed on "Work"');
  });
  it('says a repair or a chosen version changed it', () => {
    const t = (how: string) => describeLog({ action: 'update', task_title: 'T', ref: 'task:1', diffs: { [how]: { from: false, to: true } } });
    expect(t('repaired')).toBe('Fixed by Check and repair on "T"');
    expect(t('conflict')).toBe('Version chosen after a sync conflict on "T"');
  });
});

describe('describeLog: note edits, excerpted and full-body', () => {
  const ex = 'A'.repeat(120) + '…';

  it('reads an excerpted note edit as "Notes updated" even when both excerpts match', () => {
    expect(describeLog({ action: 'update', task_title: 'T', ref: 'task:1', diffs: { body: { from: ex, to: ex, changed: true } } }))
      .toBe('Notes updated on "T"');
  });

  it('reads an old entry holding both full bodies the same way, never echoing the text', () => {
    const text = describeLog({ action: 'update', task_title: 'T', ref: 'task:1',
      diffs: { body: { from: 'secret old body '.repeat(50), to: 'secret new body '.repeat(50) } } });
    expect(text).toBe('Notes updated on "T"');
  });

  it('shows a move that also edited the note', () => {
    expect(describeLog({ action: 'move', from: 'Idea', to: 'Task', task_title: 'T', ref: 'task:1',
      diffs: { body: { from: ex, to: ex, changed: true } } }))
      .toBe('Moved "T" from "Idea" → "Task" · Notes updated');
  });
});

describe('describeLog: pin and archive read as verbs on the item', () => {
  it('a lone pin/archive diff names the task directly, without "on"', () => {
    expect(describeLog({ action: 'update', task_title: 'Plan', ref: 'task:a', diffs: { archived: { from: false, to: true } } })).toBe('Archived "Plan"');
    expect(describeLog({ action: 'update', task_title: 'Plan', ref: 'task:a', diffs: { pinned: { from: false, to: true } } })).toBe('Pinned "Plan"');
    expect(describeLog({ field: 'pinned', from: true, to: false, task_title: 'Plan', ref: 'task:a' })).toBe('Unpinned "Plan"');
  });

  it('a project-archive marker riding along is not shown', () => {
    expect(describeLog({ action: 'update', task_title: 'Plan', ref: 'task:a', diffs: { archived: { from: true, to: false }, archivedWithProject: { from: true, to: undefined } } })).toBe('Taken out of archive "Plan"');
  });

  it('other changes keep "on", alone or mixed with a pin', () => {
    expect(describeLog({ action: 'update', task_title: 'Plan', ref: 'task:a', diffs: { related: { from: [], to: ['task:b'] } } })).toBe('Related tasks changed on "Plan"');
    expect(describeLog({ action: 'update', task_title: 'Plan', ref: 'task:a', diffs: { pinned: { from: false, to: true }, priority: { from: 1, to: 3 } } })).toMatch(/ on "Plan"$/);
  });
});
