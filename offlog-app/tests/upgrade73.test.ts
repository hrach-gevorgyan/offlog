import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type * as Db from '../src/lib/db';
import { columnTasks, stepSlot } from '../src/lib/shared/cardOrder';
import { parseBackup } from '../src/lib/shared/settingsHelpers';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

// A database and a backup made by Offlog 7.3.0 (c9048bd9), opened by this
// version. The fixtures were written by 7.3.0's own db code on
// pouchdb-adapter-memory, run from a checkout of that commit: spaces, a
// project with an added status, tasks in every state (done, pinned,
// archived alone and with their project, in the bin, deleted forever,
// repeating, reminders, steps, tags with a color, all four custom-field
// kinds, two attachments, related and blocked-by links, priority missing / 0
// / text, three cards on one position), Focus, a saved filter, a project
// note, the sync-host doc, an unsettled conflict and the History index.
//   database.json: every leaf of every doc, with _revisions and attachments
//                  (db.get open_revs:'all', revs, attachments), tombstones too.
//   backup.json:   Settings → Back up's "Everything" file.
//   expected.json: what 7.3.0 showed: each status's cards in board order,
//                  the done status per project, bin, archived, conflicts,
//                  and the winning revision of every doc.
const FIX = path.join(__dirname, 'fixtures', 'v7.3.0');
const read = (f: string) => fs.readFileSync(path.join(FIX, f), 'utf8');
const dump = JSON.parse(read('database.json')) as Record<string, any>[];
const expected = JSON.parse(read('expected.json')) as {
  board: Record<string, Record<string, string[]>>; doneColumn: Record<string, string>;
  deleted: string[]; archivedTasks: string[]; conflicts: string[]; winners: Record<string, string>; purged: string;
};

// A fresh database per test: wiping by deletion leaves tombstones that outrank
// the fixture's rev-1 docs.
let D: typeof Db;
async function freshApp() {
  if (D) await D.default.destroy();
  vi.resetModules();
  D = await import('../src/lib/db');
}

// An attachment's bytes as text; Node's PouchDB hands back a Buffer.
async function text(b: Blob | Buffer) {
  return Buffer.isBuffer(b) ? b.toString() : Buffer.from(await b.arrayBuffer()).toString();
}

// The 7.3.0 database as the new app finds it on disk.
async function loadOldDatabase() {
  const res = await D.default.bulkDocs(dump as never[], { new_edits: false });
  expect(res.filter(r => 'error' in r && r.error)).toEqual([]);
  D.invalidateTaskCache();
}

async function boardNow() {
  const projects: ProjectDoc[] = [...await D.getProjects(), ...await D.getArchivedProjects()];
  const board: Record<string, Record<string, string[]>> = {};
  for (const p of projects) {
    const ts = await D.getTasksForProject(p._id!);
    board[p._id!] = Object.fromEntries(p.columns.map(c => [c.id, columnTasks(ts, c.id, p.columns).map(t => t._id!)]));
  }
  return { projects, board };
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-18T12:00:00.000Z')); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(async () => { localStorage.clear(); await freshApp(); });

describe('a 7.3.0 database opened by this version', () => {
  it('starts without rewriting anything, and every task is where it was', async () => {
    await loadOldDatabase();

    // The start-up data path (store.init minus the platform pieces).
    await D.seedIfEmpty();
    await D.getSpaces();
    const { projects, board } = await boardNow();
    await D.initIndexes();
    await D.scanConflicts();
    D.maybePruneOldLogs();
    D.maybePruneOldDeletedTasks();
    await new Promise(r => setTimeout(r, 50));

    expect(board).toEqual(expected.board);
    for (const p of projects) expect(p.columns.at(-1)!.id).toBe(expected.doneColumn[p._id!]);
    expect((await D.getAllDeletedTasks()).map(t => t._id).sort()).toEqual(expected.deleted);
    expect(await D.getTaskById(expected.purged)).toBeNull();
    const conflicts = await D.getConflicts();
    expect(conflicts.map(c => c.docId)).toEqual(expected.conflicts);

    // Nothing was rewritten: a rewrite at start would send every doc to the
    // other devices (and to a 7.3.0 one still syncing).
    const after = await D.default.allDocs();
    const revs = Object.fromEntries(after.rows.filter(r => !r.id.startsWith('_')).map(r => [r.id, r.value.rev]));
    expect(revs).toEqual(expected.winners);
  });

  it('archived tasks, steps, links, fields, tags, attachments, History and the note all read', async () => {
    await loadOldDatabase();
    const archived = (await D.default.allDocs<TaskDoc>({ startkey: 'task:', endkey: 'task:￰', include_docs: true }))
      .rows.flatMap(r => r.doc?.archived ? [r.id] : []).sort();
    expect(archived).toEqual(expected.archivedTasks);

    const measure = dump.find(d => d.title === 'Measure kitchen')!;
    const t = (await D.getTaskById(measure._id))!;
    expect(t.attachments?.map(a => a.filename).sort()).toEqual(['photo.png', 'plan.txt']);
    const plan = t.attachments!.find(a => a.filename === 'plan.txt')!;
    expect(await text(await D.getAttachmentBlob(t._id!, plan.key))).toBe('kitchen plan v1');
    expect(t.related?.length).toBe(1);
    expect((await D.getTaskById(t.related![0]))!.title).toMatch(/^Pick tiles/);

    const defs = await D.getCustomFieldDefs();
    expect(defs.map(d => [d.name, d.type]).sort()).toEqual([['Contractor', 'text'], ['Cost', 'number'], ['Ordered on', 'date'], ['Room', 'select']]);
    const plumber = (await D.getTaskById(dump.find(d => d.title === 'Call plumber')!._id))!;
    expect(Object.values(plumber.custom_values ?? {}).sort()).toEqual([120, '2026-12-01', 'Bath', 'Bob'].sort());
    expect(plumber.remindOnDue).toBe(true);
    expect((await D.getTagColorOverrides()).urgent).toBe('#e35868');
    expect(await D.getFocusRecord()).toMatchObject({ date: '2026-12-18', taskIds: expect.arrayContaining([measure._id]) });
    const reno = (await D.getProjects()).find(p => p.name === 'Renovation')!;
    expect(await D.getProjectNote(reno._id!)).toContain('5000 total');
    expect((await D.getSavedFilterRecords(reno._id!)).map(f => f.name)).toEqual(['Urgent']);
    expect((await D.getLogsForTask(measure._id)).length).toBeGreaterThan(0);
    await expect(D.exportTasksCSV()).resolves.toContain('No priority field');
    await expect(D.getDashboardData()).resolves.toBeTruthy();
  });

  it('the integrity check finds nothing but the open conflict', async () => {
    await loadOldDatabase();
    const { issues } = await D.checkIntegrity();
    expect(issues.map(i => [i.type, i.docId])).toEqual(expected.conflicts.map(id => ['conflict', id]));
  });

  it('a task with no priority, priority 0 or priority as text still saves', async () => {
    await loadOldDatabase();
    for (const id of ['task:legacy-noprio', 'task:legacy-prio0', 'task:legacy-priotext']) {
      await D.updateTask(id, { title: 'Edited ' + id });
      const t = (await D.getTaskById(id))!;
      expect(t.title).toBe('Edited ' + id);
      expect(t.column_id).toBe(dump.find(d => d._id === id)!.column_id);
    }
    await D.updateTask('task:legacy-noprio', { priority: 3 });
    expect((await D.getTaskById('task:legacy-noprio'))!.priority).toBe(3);
  });

  it('three cards 7.3.0 left on one position move where they are put', async () => {
    await loadOldDatabase();
    const reno = (await D.getProjects()).find(p => p.name === 'Renovation')!;
    const col = reno.columns.find(c => c.name === 'Waiting')!.id;
    const before = columnTasks(await D.getTasksForProject(reno._id!), col, reno.columns);
    expect(before.map(t => t._id)).toEqual(expected.board[reno._id!][col]);
    const c = before.find(t => t._id === 'task:legacy-tie-c')!;
    const slot = stepSlot(before, c, -1)!;
    await D.updateTask(c._id!, { position: await D.positionFor(slot) });
    D.invalidateTaskCache();
    const after = columnTasks(await D.getTasksForProject(reno._id!), col, reno.columns).map(t => t._id);
    const old = expected.board[reno._id!][col];
    // One place up, everything else in its old order.
    expect(after).toEqual([...old.slice(0, 2), 'task:legacy-tie-c', old[2]]);
  });
});

describe('a 7.3.0 backup restored by this version', () => {
  const backup = read('backup.json');

  it('previews and restores onto a fresh install with every task in its place', async () => {
    await D.seedIfEmpty();
    const docs = parseBackup(backup);
    const preview = D.analyzeImport(docs);
    expect(preview.toSkip).toBe(0);
    expect(preview.byType.task).toBe(docs.filter(d => d.type === 'task').length);

    const { ok, skipped } = await D.importJSON(docs);
    expect(skipped).toBe(0);
    expect(ok).toBe(preview.toCreate);

    const { board } = await boardNow();
    expect(board).toEqual(expected.board);
    expect((await D.getAllDeletedTasks()).map(t => t._id).sort()).toEqual(expected.deleted);
    const measure = docs.find(d => d.title === 'Measure kitchen')!;
    const t = (await D.getTaskById(measure._id))!;
    const plan = t.attachments!.find(a => a.filename === 'plan.txt')!;
    expect(await text(await D.getAttachmentBlob(t._id!, plan.key))).toBe('kitchen plan v1');
    expect((await D.getCustomFieldDefs()).length).toBe(4);
    const reno = (await D.getProjects()).find(p => p.name === 'Renovation')!;
    expect(await D.getProjectNote(reno._id!)).toContain('5000 total');
    expect((await D.getSavedFilterRecords(reno._id!)).map(f => f.name)).toEqual(['Urgent']);
    const { issues } = await D.checkIntegrity();
    expect(issues).toEqual([]);
  });

  it('restored over the same 7.3.0 database, nothing doubles and nothing moves', async () => {
    await loadOldDatabase();
    const count = async () => (await D.default.allDocs({ startkey: 'task:', endkey: 'task:￰' })).rows.length;
    const n = await count();
    const { skipped } = await D.importJSON(parseBackup(backup));
    expect(skipped).toBe(0);
    expect(await count()).toBe(n);
    expect((await boardNow()).board).toEqual(expected.board);
  });
});
