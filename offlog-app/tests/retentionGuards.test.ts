import { beforeEach, describe, expect, it } from 'vitest';
import db, { createProject, createTask, deleteTask, pruneOldDeletedTasks, pruneOldLogs, getTaskById, invalidateTaskCache } from '../src/lib/db';

// The retention prunes are hard deletes, so what they must never touch is
// asserted directly: an active task untouched for months, a document that is
// not a log, a log newer than the window. db.test.ts covers what they remove.
beforeEach(async () => {
  localStorage.clear();
  const all = await db.allDocs({ include_docs: true });
  const dels = all.rows.map(r => ({ ...(r.doc as object), _id: r.id, _rev: r.value.rev, _deleted: true }));
  if (dels.length) await db.bulkDocs(dels);
  invalidateTaskCache();
  await db.put({ _id: 'space:unsorted', type: 'space', name: 'Unsorted', color: '#6B7280', position: 0, updated_at: new Date().toISOString(), source: 'pc' });
});

const monthsAgo = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d.toISOString(); };

describe('retention prunes never touch live data', () => {
  it('an active task untouched for a year is kept; only the old trashed one goes', async () => {
    const p = await createProject('space:unsorted', 'P');
    const active = await createTask(p._id, 'space:unsorted', p.columns[0].id, 'Quiet but alive');
    const trashed = await createTask(p._id, 'space:unsorted', p.columns[0].id, 'Old trash');
    await deleteTask(trashed._id!);
    for (const id of [active._id!, trashed._id!]) {
      const doc = await db.get<Record<string, unknown>>(id);
      await db.put({ ...doc, updated_at: monthsAgo(12) });
    }
    invalidateTaskCache();
    expect(await pruneOldDeletedTasks()).toBe(1);
    expect((await getTaskById(active._id!))?.title).toBe('Quiet but alive');
    await expect(db.get(trashed._id!)).rejects.toMatchObject({ status: 404 });
  });

  it('a trashed task with no timestamp is kept rather than guessed old', async () => {
    const p = await createProject('space:unsorted', 'P');
    const t = await createTask(p._id, 'space:unsorted', p.columns[0].id, 'No stamp');
    await deleteTask(t._id!);
    const doc = await db.get<Record<string, unknown>>(t._id!);
    delete doc.updated_at;
    await db.put(doc);
    invalidateTaskCache();
    expect(await pruneOldDeletedTasks()).toBe(0);
    expect(await db.get(t._id!)).toBeTruthy();
  });

  it('log pruning removes only old log entries, never a newer one or another doc type', async () => {
    const old = `log:${monthsAgo(24)}-aaaa`;
    const fresh = `log:${new Date().toISOString()}-bbbb`;
    await db.bulkDocs([
      { _id: old, type: 'log' },
      { _id: fresh, type: 'log' },
      { _id: 'meta:keep', type: 'meta' },
    ]);
    const before = (await db.allDocs({ startkey: 'log:', endkey: 'log:￿' })).rows.length;
    const removed = await pruneOldLogs();
    const after = (await db.allDocs({ startkey: 'log:', endkey: 'log:￿' })).rows.map(r => r.id);
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(after).toContain(fresh);
    expect(after).not.toContain(old);
    expect(after.length).toBe(before - removed);
    expect(await db.get('meta:keep')).toBeTruthy();
    expect(await db.get('space:unsorted')).toBeTruthy();
  });
});
