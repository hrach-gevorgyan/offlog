import { describe, expect, it } from 'vitest';
import db, { createProject, createTask, saveTaskEdits, updateTask, moveTaskToProject, deleteTask } from '../src/lib/db';
import { mergeSteps } from '../src/lib/db/entities/taskMerge';
import type { TaskDoc } from '../src/lib/types';

// An editor saves against the task it opened; what another device changed in
// the meantime must still be there afterwards.
const S = (...names: string[]) => names.map(n => ({ text: n.replace('*', ''), done: n.endsWith('*') }));
const names = (steps: { text: string; done: boolean }[]) => steps.map(s => s.text + (s.done ? '*' : '')).join(' ');

describe('mergeSteps', () => {
  it.each([
    ['a tick here keeps a step added there', 'a b', 'a* b', 'a b c', 'a* b c'],
    ['a step added on each side', 'a', 'a x', 'a y', 'a x y'],
    ['removed here stays removed, ticked there or not', 'a b', 'b', 'a* b', 'b'],
    ['removed there goes, unless it was ticked here', 'a b c', 'a b* c', 'c', 'b* c'],
    ['moved there, ticked here', 'a b c', 'a b* c', 'c a b', 'c a b*'],
    ['moved here, ticked there', 'a b c', 'c a b', 'a b* c', 'c a b*'],
    ['renamed here', 'a b', 'a z', 'a b c', 'a z c'],
    ['equal texts are told apart by their order', 'a a', 'a a*', 'a a b', 'a a* b'],
    ['all removed here', 'a', '', 'a b', 'b'],
  ])('%s', (_n, base, mine, theirs, out) => {
    const l = (s: string) => S(...s.split(' ').filter(Boolean));
    expect(names(mergeSteps(l(base), l(mine), l(theirs)))).toBe(out);
  });
});

describe('saveTaskEdits', () => {
  async function setup() {
    const p = await createProject('space:unsorted', 'Here');
    const t = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'T', { tags: ['a', 'b'], checklist: S('one', 'two'), custom_values: { f1: 'x', f2: 'y' } });
    return { p, t: await db.get(t._id!) as TaskDoc };
  }

  it('keeps tags, steps and fields that synced in while it was open', async () => {
    const { p, t } = await setup();
    await updateTask(t._id!, { tags: ['a', 'b', 'phone'], checklist: S('one', 'two', 'three'), custom_values: { f1: 'x', f2: 'phone' }, priority: 3 });
    const r = await saveTaskEdits(t._id!, t, { tags: ['b', 'pc'], checklist: S('one*', 'two'), custom_values: { f1: 'pc', f2: 'y' } }, p);
    expect(r.tags).toEqual(['b', 'phone', 'pc']);
    expect(names(r.checklist!)).toBe('one* two three');
    expect(r.custom_values).toEqual({ f1: 'pc', f2: 'phone' });
    expect(r.priority).toBe(3);
  });

  it('a status picked after the task moved lands in the new project, done staying done', async () => {
    const { p, t } = await setup();
    const other = await createProject('space:unsorted', 'There');
    await moveTaskToProject(t._id!, other._id!);
    const picked = await saveTaskEdits(t._id!, t, { column_id: p.columns[1].id }, p);
    expect(picked.column_id).toBe(other.columns.find(c => c.name === p.columns[1].name)!.id);
    const done = await saveTaskEdits(t._id!, t, { column_id: p.columns.at(-1)!.id }, p);
    expect(done.column_id).toBe(other.columns.at(-1)!.id);
  });

  it('finishing a turn the phone already finished does not skip the next one', async () => {
    const { p, t } = await setup();
    await updateTask(t._id!, { recurrence: 'daily', due_date: '2026-12-14' });
    const opened = await db.get(t._id!) as TaskDoc;
    await updateTask(t._id!, { column_id: p.columns.at(-1)!.id });
    const r = await saveTaskEdits(t._id!, opened, { column_id: p.columns.at(-1)!.id }, p);
    expect(r.due_date).toBe('2026-12-15');
  });

  it('keeps the edits on a task deleted meanwhile, and reports it', async () => {
    const { p, t } = await setup();
    await deleteTask(t._id!);
    const r = await saveTaskEdits(t._id!, t, { title: 'typed' }, p);
    expect(r).toMatchObject({ deleted: true, title: 'typed' });
  });
});
