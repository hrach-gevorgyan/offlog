import { beforeEach, describe, expect, it, vi } from 'vitest';
import db, {
  createProject, createTask, updateTask, deleteTask, deleteProject, removeColumn, reorderColumns, addColumn, renameColumn,
  addAttachment, getAttachmentBlob, exportProjectDocs, importJSON,
  getConflicts, resolveConflict, addCustomFieldDef, getCustomFieldDefs, checkIntegrity, repairDatabase,
  emptyTrash, deleteForever, pruneOldDeletedTasks, clearLogs, wipeAndReseed, getRecentLogs,
  linkRelatedTask, unlinkRelatedTask, linkBlockedBy, unlinkBlockedBy,
  maybePruneOldLogs, maybePruneOldDeletedTasks, renameTag, deleteTagEverywhere, findSimilarNotes,
  invalidateTaskCache, syncOnResume, syncState, initIndexes, updateProject, getProjects,
} from '../src/lib/db';
import { catchUpWeb } from '../src/lib/notifications';
import { isBackupDue } from '../src/lib/autoBackup';
import { setSyncEnabled, setSyncUrl } from '../src/config';
import type { TaskDoc } from '../src/lib/types';
import { describeLog } from '../src/lib/logFormat';

beforeEach(async () => {
  localStorage.clear();
  const all = await db.allDocs({ include_docs: true, conflicts: true });
  const dels = all.rows.filter(r => !r.id.startsWith('_')).map(r => ({ ...(r.doc as any), _deleted: true }));
  if (dels.length) await db.bulkDocs(dels);
  for (const row of all.rows as any[]) {
    for (const rev of row.doc?._conflicts ?? []) {
      try { await db.remove(row.id, rev); } catch { /* already gone */ }
    }
  }
  invalidateTaskCache();
  await db.put({ _id: 'space:unsorted', type: 'space', name: 'Unsorted', color: '#6B7280', position: 0 });
});

async function projectWithTask(title = 'T') {
  const p = await createProject('space:unsorted', 'P');
  const t = await createTask(p._id!, 'space:unsorted', p.columns[0].id, title);
  return { p, t };
}

// The deleted leaf as stored -- what compaction keeps and replication sends.
async function deletedLeaf(id: string): Promise<Record<string, unknown>> {
  const leaves = await db.get(id, { open_revs: 'all' }) as unknown as { ok?: Record<string, unknown> }[];
  const leaf = leaves.map(l => l.ok).find(d => d?._deleted);
  expect(leaf).toBeDefined();
  return leaf!;
}

async function attachmentText(content: Blob | Buffer): Promise<string> {
  if (typeof (content as Blob).text === 'function') return (content as Blob).text();
  return Buffer.from(content as Buffer).toString('utf-8');
}

function expectBareTombstone(leaf: Record<string, unknown>) {
  expect(Object.keys(leaf).filter(k => !['_id', '_rev', '_deleted', '_revisions'].includes(k))).toEqual([]);
}

describe('single-project backup keeps attachments', () => {
  it('a project export carries the attachment bytes and restores them in place', async () => {
    const { p, t } = await projectWithTask('With file');
    await addAttachment(t._id!, { filename: 'a.txt', base64Data: btoa('hello world'), size: 11 });
    const exported = JSON.parse(JSON.stringify(await exportProjectDocs(p._id!)));
    const task = exported.find((d: TaskDoc) => d._id === t._id);
    expect(Object.values<{ data?: string }>(task._attachments)[0].data).toBe(btoa('hello world'));
    expect(await importJSON(exported)).toEqual({ ok: 2, skipped: 0 });
    const after = await db.get<TaskDoc & { _attachments?: object }>(t._id!);
    expect(Object.keys(after._attachments ?? {})).toHaveLength(1);
    expect(after.attachments).toHaveLength(1);
    expect(await attachmentText(await getAttachmentBlob(t._id!, after.attachments![0].key))).toBe('hello world');
  });

  it('restoring a stub-only file onto a doc that still has the attachment keeps it', async () => {
    const { p, t } = await projectWithTask('With file');
    await addAttachment(t._id!, { filename: 'a.txt', base64Data: btoa('hello world'), size: 11 });
    // What older project exports wrote: the task as cached, stubs and all.
    const stubbed = JSON.parse(JSON.stringify([await db.get(p._id!), await db.get(t._id!)]));
    await importJSON(stubbed);
    const after = await db.get<TaskDoc & { _attachments?: object }>(t._id!);
    expect(after.attachments).toHaveLength(1);
    expect(await attachmentText(await getAttachmentBlob(t._id!, after.attachments![0].key))).toBe('hello world');
  });
});

// The desktop builds the new order, then waits for "becomes the last status"
// to be confirmed; a status added or renamed on another device meanwhile was
// written over with the list read before the dialog.
describe('reorderColumns applies the order to the project as it is now', () => {
  it('keeps a status added and a rename made after the order was read', async () => {
    const p = await createProject('space:unsorted', 'Order');
    const [a, b, c, d] = p.columns;
    const added = await addColumn(p._id!, 'Waiting');
    const waiting = added.columns.find(col => col.name === 'Waiting')!;
    await renameColumn(p._id!, b.id, 'Doing now');
    const proj = await reorderColumns(p._id!, [b, a, c, d]);
    expect(proj.columns.map(col => col.id)).toEqual([b.id, a.id, c.id, waiting.id, d.id]);
    expect(proj.columns[0].name).toBe('Doing now');
  });
});

describe('removeColumn never completes or resets a repeating task', () => {
  it('removing the first of two statuses lands the task on a live status with its due date unchanged', async () => {
    const p = await createProject('space:unsorted', 'P');
    await removeColumn(p._id!, p.columns[1].id);
    await removeColumn(p._id!, p.columns[2].id);
    const t = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'Weekly review', { due_date: '2026-10-01', recurrence: 'weekly' });
    const proj = await removeColumn(p._id!, p.columns[0].id);
    const after = await db.get<TaskDoc>(t._id!);
    expect(proj.columns.map(c => c.id)).toEqual([p.columns[3].id]);
    expect(after.column_id).toBe(p.columns[3].id);
    expect(after.due_date).toBe('2026-10-01');
  });
});

describe('resolveConflict acts only on the versions the screen showed', () => {
  // A fresh id per test: a tombstone left by beforeEach outranks a new rev-1.
  async function makeConflict(id: string) {
    await db.put({ _id: id, type: 'task', project_id: 'project:x', title: 'base' });
    const base = await db.get<any>(id);
    const h = base._rev.split('-')[1];
    await db.bulkDocs([{ ...base, _rev: '2-aaaa', title: 'A edit', _revisions: { start: 2, ids: ['aaaa', h] } }], { new_edits: false });
    await db.bulkDocs([{ ...base, _rev: '2-bbbb', title: 'B edit', _revisions: { start: 2, ids: ['bbbb', h] } }], { new_edits: false });
    return h;
  }

  it('refuses when sync extended a branch after the screen rendered', async () => {
    const h = await makeConflict('task:c1');
    const shown = (await getConflicts()).find(c => c.docId === 'task:c1')!;
    const loser = shown.versions.find(v => !v.isCurrent)!;
    await db.bulkDocs([{ ...loser.doc, _rev: '3-cccc', title: 'more', _revisions: { start: 3, ids: ['cccc', loser.rev.split('-')[1], h] } }], { new_edits: false });
    await expect(resolveConflict('task:c1', 'current', '', shown.versions.map(v => v.doc._rev)))
      .rejects.toMatchObject({ name: 'ConflictChangedError' });
    const doc = await db.get<any>('task:c1', { conflicts: true });
    expect(doc._conflicts).toHaveLength(1); // nothing discarded
  });

  it('resolves normally when nothing changed', async () => {
    await makeConflict('task:c2');
    const shown = (await getConflicts()).find(c => c.docId === 'task:c2')!;
    const current = shown.versions[0].doc.title;
    await resolveConflict('task:c2', 'current', '', shown.versions.map(v => v.doc._rev));
    const doc = await db.get<any>('task:c2', { conflicts: true });
    expect(doc.title).toBe(current);
    expect(doc._conflicts ?? []).toEqual([]);
    expect((await getRecentLogs(5)).filter(l => l.ref === 'task:c2').map(describeLog)).toEqual([`Version chosen after a sync conflict on "${current}"`]);
  });

  it('a delete reads as a delete in History, whichever way it was made', async () => {
    const { p } = await projectWithTask();
    const t = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'Gone');
    await updateTask(t._id!, { deleted: true });
    expect(describeLog((await getRecentLogs(10)).find(l => l.ref === t._id && l.action !== 'create')!)).toBe('Moved "Gone" to the Recycle bin');
  });

  it('a repaired task says so in History', async () => {
    const { p } = await projectWithTask();
    const t = await createTask(p._id!, 'space:unsorted', 'col:gone', 'Lost');
    const { issues } = await checkIntegrity();
    await repairDatabase(issues);
    expect((await getRecentLogs(10)).filter(l => l.ref === t._id).map(describeLog)).toContain('Fixed by Check and repair on "Lost"');
  });

  it('getConflicts never loads the log range', async () => {
    await createTask('project:x', 'space:unsorted', 'col:x', 'logged');
    const spy = vi.spyOn(db, 'allDocs');
    try {
      await getConflicts();
      const unranged = spy.mock.calls.filter(([o]) => !o || !('startkey' in o || 'keys' in o));
      expect(unranged).toEqual([]);
    } finally { spy.mockRestore(); }
  });
});

describe('a one-project backup', () => {
  it('takes the colors of its tags along', async () => {
    const { p } = await projectWithTask();
    await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'Tagged', { tags: ['garden'] });
    await db.put({ _id: 'tag:garden', type: 'tag_color', color: '#33aa22' } as never);
    await db.put({ _id: 'tag:other', type: 'tag_color', color: '#112233' } as never);
    expect((await exportProjectDocs(p._id!)).filter(d => String(d._id).startsWith('tag:')).map(d => d._id)).toEqual(['tag:garden']);
  });
});

describe('a restore the database refuses as a whole', () => {
  it('a hand-edited task without a title or with nonsense in it still opens', async () => {
    await importJSON([{ _id: 'task:odd', type: 'task', project_id: 'project:x', title: 7, tags: 'a', position: null }] as never);
    expect(await db.get<TaskDoc>('task:odd')).toMatchObject({ title: 'Untitled task', tags: [], priority: 0, position: 0 });
  });

  it('still saves what can be saved, one by one', async () => {
    const spy = vi.spyOn(db, 'bulkDocs').mockRejectedValueOnce(new Error('missing_stub'));
    const doc = (id: string) => ({ _id: id, type: 'task', project_id: 'project:x', title: id });
    const r = await importJSON([doc('task:r1'), doc('task:r2')] as never);
    spy.mockRestore();
    expect(r.ok).toBe(2);
    expect((await db.get<TaskDoc>('task:r2')).title).toBe('task:r2');
  });
});

describe('restoring an older backup keeps newer custom fields', () => {
  it('merges field definitions by id, so Repair keeps values of fields made after the backup', async () => {
    const { p } = await projectWithTask();
    await addCustomFieldDef('Old', 'text');
    const backup = JSON.parse(JSON.stringify((await db.allDocs({ include_docs: true })).rows.map(r => r.doc).filter(d => !d!._id.startsWith('_'))));
    const fid = (await addCustomFieldDef('Client', 'text')).at(-1)!.id;
    const t = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'After backup', { custom_values: { [fid]: 'ACME' } });
    await importJSON(backup);
    expect((await getCustomFieldDefs()).map(f => f.name)).toEqual(['Old', 'Client']);
    const { issues } = await checkIntegrity();
    await repairDatabase(issues);
    expect((await db.get<TaskDoc>(t._id!)).custom_values).toEqual({ [fid]: 'ACME' });
  });

  it('an incoming definition wins over the local one with the same id', async () => {
    const fid = (await addCustomFieldDef('Local name', 'text')).at(-1)!.id;
    await importJSON([{ _id: 'meta:custom_fields', type: 'meta', fields: [{ id: fid, name: 'Backup name', type: 'text' }] }]);
    expect(await getCustomFieldDefs()).toEqual([{ id: fid, name: 'Backup name', type: 'text' }]);
  });
});

describe('purges write bare tombstones', () => {
  it('emptyTrash: no title, no attachments in the deleted revision, and a delete log entry', async () => {
    const { t } = await projectWithTask('Secret');
    await addAttachment(t._id!, { filename: 'a.txt', base64Data: btoa('x'), size: 1 });
    await deleteTask(t._id!);
    expect(await emptyTrash()).toBe(1);
    expectBareTombstone(await deletedLeaf(t._id!));
    const logs = await getRecentLogs(10);
    expect(logs.some(l => l.ref === t._id && l.action === 'delete' && l.field === 'purged' && l.task_title === 'Secret')).toBe(true);
  });

  it('deleteForever logs the purge', async () => {
    const { t } = await projectWithTask('Gone');
    await deleteTask(t._id!);
    await deleteForever(t._id!);
    const logs = await getRecentLogs(10);
    expect(logs.some(l => l.ref === t._id && l.action === 'delete' && l.field === 'purged')).toBe(true);
  });

  it('pruneOldDeletedTasks', async () => {
    const { t } = await projectWithTask('Old');
    const doc = await db.get<TaskDoc>(t._id!);
    await db.put({ ...doc, deleted: true, updated_at: '2020-01-01T00:00:00.000Z' });
    invalidateTaskCache();
    expect(await pruneOldDeletedTasks()).toBe(1);
    expectBareTombstone(await deletedLeaf(t._id!));
  });

  it('deleteProject', async () => {
    const { p, t } = await projectWithTask('In project');
    await deleteProject(p._id!);
    expectBareTombstone(await deletedLeaf(t._id!));
  });

  it('clearLogs', async () => {
    await projectWithTask();
    const logId = (await db.allDocs({ startkey: 'log:', endkey: 'log:￿' })).rows[0].id;
    await clearLogs();
    expectBareTombstone(await deletedLeaf(logId));
  });

  it('wipeAndReseed tombstones bare and leaves _design docs alone', async () => {
    await initIndexes();
    const designBefore = (await db.allDocs({ startkey: '_design/', endkey: '_design/￿' })).rows.map(r => r.id);
    expect(designBefore.length).toBeGreaterThan(0);
    const { t } = await projectWithTask();
    await wipeAndReseed();
    expectBareTombstone(await deletedLeaf(t._id!));
    const designAfter = (await db.allDocs({ startkey: '_design/', endkey: '_design/￿' })).rows.map(r => r.id);
    expect(designAfter).toEqual(designBefore);
  });
});

describe('link writes compute from the fresh doc', () => {
  it('two concurrent related links on the same task both land', async () => {
    const { p, t: a } = await projectWithTask('A');
    const b = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'B');
    const c = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'C');
    await Promise.all([linkRelatedTask(a._id!, b._id!), linkRelatedTask(a._id!, c._id!)]);
    expect((await db.get<TaskDoc>(a._id!)).related?.sort()).toEqual([b._id, c._id].sort());
    await Promise.all([unlinkRelatedTask(a._id!, b._id!), linkRelatedTask(b._id!, c._id!)]);
    expect((await db.get<TaskDoc>(a._id!)).related).toEqual([c._id]);
  });

  it('two concurrent blocked-by links on the same task both land, and unlinks do not resurrect', async () => {
    const { p, t: a } = await projectWithTask('A');
    const b = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'B');
    const c = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'C');
    await Promise.all([linkBlockedBy(a._id!, b._id!), linkBlockedBy(a._id!, c._id!)]);
    expect((await db.get<TaskDoc>(a._id!)).blocked_by?.sort()).toEqual([b._id, c._id].sort());
    await Promise.all([unlinkBlockedBy(a._id!, b._id!), unlinkBlockedBy(a._id!, c._id!)]);
    expect((await db.get<TaskDoc>(a._id!)).blocked_by).toEqual([]);
  });
});

describe('reminder clears never null a newer reminder', () => {
  it('a stale catch-up snapshot leaves a reminder set since then in place', async () => {
    const { t } = await projectWithTask();
    const old = new Date(Date.now() - 3 * 86400_000).toISOString();
    await updateTask(t._id!, { reminder_at: old });
    const snapshot = await db.get<TaskDoc>(t._id!);
    const fresh = new Date(Date.now() + 86400_000).toISOString();
    await updateTask(t._id!, { reminder_at: fresh });
    await catchUpWeb([snapshot]);
    expect((await db.get<TaskDoc>(t._id!)).reminder_at).toBe(fresh);
  });

  it('still clears the stale reminder when nothing changed', async () => {
    const { t } = await projectWithTask();
    await updateTask(t._id!, { reminder_at: new Date(Date.now() - 3 * 86400_000).toISOString() });
    await catchUpWeb([await db.get<TaskDoc>(t._id!)]);
    expect((await db.get<TaskDoc>(t._id!)).reminder_at).toBeNull();
  });
});

describe('sync restarts on resume', () => {
  it('kicks a sync when enabled and leaves an explicit pause alone', () => {
    setSyncUrl('');
    setSyncEnabled(false);
    syncState.status = 'error';
    syncOnResume();
    expect(syncState.status).toBe('error');
    setSyncEnabled(true);
    syncOnResume(); // no URL: syncNow() settles straight to idle
    expect(syncState.status).toBe('idle');
  });
});

describe('a clock that was set ahead does not stall housekeeping', () => {
  it('isBackupDue treats a future last-run stamp as due', () => {
    const now = new Date('2026-10-02T12:00:00Z');
    expect(isBackupDue('2027-01-01T00:00:00.000Z', now)).toBe(true);
    expect(isBackupDue('2026-10-02T11:00:00.000Z', now)).toBe(false);
  });

  it('maybePrune* run when their stamp is in the future', async () => {
    const future = String(Date.now() + 30 * 86400_000);
    localStorage.setItem('offlog_logs_pruned_at', future);
    localStorage.setItem('offlog_deleted_tasks_pruned_at', future);
    maybePruneOldLogs();
    maybePruneOldDeletedTasks();
    await vi.waitFor(() => {
      expect(Number(localStorage.getItem('offlog_logs_pruned_at'))).toBeLessThanOrEqual(Date.now());
      expect(Number(localStorage.getItem('offlog_deleted_tasks_pruned_at'))).toBeLessThanOrEqual(Date.now());
    });
  });
});

describe('findSimilarNotes tokenizes each unchanged note once', () => {
  it('a repeat call re-tokenizes only the input', async () => {
    const { p } = await projectWithTask();
    for (let i = 0; i < 5; i++) {
      await createTask(p._id!, 'space:unsorted', p.columns[0].id, `N${i}`, { body: `shared words about the quarterly report number ${i}` });
    }
    const input = 'shared words about the quarterly report draft';
    const first = await findSimilarNotes(null, input);
    const spy = vi.spyOn(String.prototype, 'match');
    try {
      const second = await findSimilarNotes(null, input);
      expect(second).toEqual(first);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });
});

describe('tag rename/delete and orphan repair', () => {
  it('rename and delete reach trashed tasks too, and count only live ones', async () => {
    const { p, t } = await projectWithTask();
    const trashed = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'Trashed', { tags: ['old'] });
    await updateTask(t._id!, { tags: ['old'] });
    await deleteTask(trashed._id!);
    expect(await renameTag('old', 'new')).toBe(1);
    expect((await db.get<TaskDoc>(trashed._id!)).tags).toEqual(['new']);
    expect(await deleteTagEverywhere('new')).toBe(1);
    expect((await db.get<TaskDoc>(trashed._id!)).tags).toEqual([]);
  });

  it('an orphaned task repaired into Unsorted takes that project\'s space', async () => {
    await db.put({ _id: 'space:work', type: 'space', name: 'Work', color: '#000000', position: 1 });
    await createProject('space:unsorted', 'Home');
    await db.put({ _id: 'task:orphan', type: 'task', project_id: 'project:gone', space_id: 'space:work', column_id: 'col:x', title: 'Orphan', tags: [], priority: 1, position: 0 });
    invalidateTaskCache();
    const { issues } = await checkIntegrity();
    await repairDatabase(issues.filter(i => i.type === 'orphaned_task'));
    expect((await db.get<TaskDoc>('task:orphan')).space_id).toBe('space:unsorted');
  });
});

describe('audit 2026-10-09: data-safety fixes', () => {
  it('Delete forever refuses a task another device restored meanwhile', async () => {
    const { t } = await projectWithTask('Restored elsewhere');
    await deleteTask(t._id!);
    const doc = await db.get<TaskDoc>(t._id!);
    await db.put({ ...doc, deleted: false }); // the restore arriving over sync
    invalidateTaskCache();
    await expect(deleteForever(t._id!)).rejects.toThrow();
    expect((await db.get<TaskDoc>(t._id!)).deleted).toBe(false);
  });

  it('a single-project export carries the field definitions its values need', async () => {
    const [field] = await addCustomFieldDef('Budget', 'number');
    const { p, t } = await projectWithTask('Priced');
    await updateTask(t._id!, { custom_values: { [field.id]: 40 } });
    const exported = JSON.parse(JSON.stringify(await exportProjectDocs(p._id!)));
    await db.remove(await db.get('meta:custom_fields'));
    await importJSON(exported);
    expect((await getCustomFieldDefs()).map(f => f.id)).toContain(field.id);
  });

  it('a task in a status only the losing side of a project conflict has is not reported or moved', async () => {
    const base = { type: 'project', space_id: 'space:unsorted', name: 'Shared', position: 0, created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z' };
    await db.bulkDocs([
      { ...base, _id: 'project:split-cols', _rev: '1-aaaa', columns: [{ id: 'col:todo', name: 'To do' }, { id: 'col:review', name: 'Review' }, { id: 'col:done', name: 'Done' }] },
      { ...base, _id: 'project:split-cols', _rev: '1-bbbb', name: 'Shared (renamed)', columns: [{ id: 'col:todo', name: 'To do' }, { id: 'col:done', name: 'Done' }] },
    ] as never, { new_edits: false });
    const t = await createTask('project:split-cols', 'space:unsorted', 'col:review', 'In review');
    const { issues } = await checkIntegrity();
    expect(issues.filter(i => i.type === 'invalid_column')).toEqual([]);
    expect(issues.some(i => i.type === 'conflict' && i.docId === 'project:split-cols')).toBe(true);
    await repairDatabase();
    expect((await db.get<TaskDoc>(t._id!)).column_id).toBe('col:review');
  });

  it('values for a field defined only on the losing side of a conflict are not orphans', async () => {
    const { t } = await projectWithTask('Field value');
    await db.bulkDocs([
      { _id: 'meta:custom_fields', _rev: '1-aaaa', type: 'meta', fields: [{ id: 'field:phone', name: 'Phone', type: 'text' }] },
      { _id: 'meta:custom_fields', _rev: '1-bbbb', type: 'meta', fields: [{ id: 'field:pc', name: 'PC', type: 'text' }] },
    ] as never, { new_edits: false });
    await updateTask(t._id!, { custom_values: { 'field:phone': 'a', 'field:pc': 'b' } });
    const { issues } = await checkIntegrity();
    expect(issues.filter(i => i.type === 'orphaned_custom_value')).toEqual([]);
    expect(issues.some(i => i.type === 'conflict' && i.docId === 'meta:custom_fields')).toBe(true);
  });

  it('repair leaves missing-reference fixes alone while a sync is running', async () => {
    const t = await createTask('project:not-arrived-yet', 'space:unsorted', 'col:x', 'Early arrival');
    syncState.status = 'syncing';
    try {
      const r = await repairDatabase();
      expect(r.skipped).toBeGreaterThan(0);
      expect((await db.get<TaskDoc>(t._id!)).project_id).toBe('project:not-arrived-yet');
    } finally { syncState.status = 'idle'; }
    await repairDatabase();
    expect((await db.get<TaskDoc>(t._id!)).project_id).not.toBe('project:not-arrived-yet');
  });

  // A first pull cut off part way leaves tasks whose project comes later;
  // the status is then 'error' or 'offline', not 'syncing'.
  it('also waits after a sync that failed, or on a paired device that never finished one', async () => {
    const t = await createTask('project:still-coming', 'space:unsorted', 'col:x', 'Cut off');
    const lastSynced = syncState.lastSynced;
    try {
      for (const status of ['error', 'offline'] as const) {
        syncState.status = status;
        expect((await repairDatabase()).skipped).toBeGreaterThan(0);
        expect((await db.get<TaskDoc>(t._id!)).project_id).toBe('project:still-coming');
      }
      syncState.status = 'idle';
      syncState.lastSynced = null;
      localStorage.setItem('offlog_sync_url', 'http://192.168.1.20:5984/offlog');
      expect((await repairDatabase()).skipped).toBeGreaterThan(0);
      expect((await db.get<TaskDoc>(t._id!)).project_id).toBe('project:still-coming');
    } finally {
      syncState.status = 'idle';
      syncState.lastSynced = lastSynced;
      localStorage.removeItem('offlog_sync_url');
    }
  });
});

describe('two changes to a project at once', () => {
  it('both land: a status renamed as the view is switched', async () => {
    const p = await createProject('space:unsorted', 'Both');
    await Promise.all([renameColumn(p._id!, p.columns[0].id, 'Renamed'), updateProject(p._id!, { default_view: 'list' })]);
    const now = (await getProjects()).find(x => x._id === p._id)!;
    expect(now.columns[0].name).toBe('Renamed');
    expect(now.default_view).toBe('list');
  });
});
