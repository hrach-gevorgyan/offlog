import { beforeEach, describe, expect, it } from 'vitest';
import db, { createProject, createTask, updateTask, archiveProject, exportTasksCSV, invalidateTaskCache, addCustomFieldDef } from '../src/lib/db';
import type { SpaceDoc } from '../src/lib/types';

beforeEach(async () => {
  const all = await db.allDocs({ include_docs: true });
  const dels = all.rows.map(r => ({ ...(r.doc as object), _deleted: true }));
  if (dels.length) await db.bulkDocs(dels);
  invalidateTaskCache();
  const space: SpaceDoc = { _id: 'space:home', type: 'space', name: 'Home', color: '#6B7280', position: 0, updated_at: '', source: 'pc' };
  await db.put(space);
});

const rows = (csv: string) => csv.replace(/^﻿/, '').split('\r\n');

describe('exportTasksCSV', () => {
  it('starts with a BOM so Excel reads UTF-8', async () => {
    expect((await exportTasksCSV()).charCodeAt(0)).toBe(0xFEFF);
  });

  it('keeps a formula-looking title as plain text', async () => {
    const p = await createProject('space:home', 'P');
    await createTask(p._id, 'space:home', p.columns[0].id, '=HYPERLINK("http://x","y")');
    await createTask(p._id, 'space:home', p.columns[0].id, '-5 kg');
    const csv = rows(await exportTasksCSV());
    expect(csv.some(r => r.startsWith(`"'=HYPERLINK(""http://x"",""y"")"`))).toBe(true);
    expect(csv.some(r => r.startsWith(`"'-5 kg"`))).toBe(true);
  });

  it('names the space, project and status of a task in an archived project, with its notes and reminder', async () => {
    const p = await createProject('space:home', 'Old');
    const t = await createTask(p._id, 'space:home', p.columns[0].id, 'Kept');
    await updateTask(t._id!, { body: 'some notes', reminder_at: new Date(2030, 0, 1, 0, 30).toISOString() });
    await createTask(p._id, 'space:home', p.columns.at(-1)!.id, 'Finished');
    await archiveProject(p._id);
    const [header, ...body] = rows(await exportTasksCSV());
    const row = body.find(r => r.startsWith('"Kept"'))!;
    expect(body.find(r => r.startsWith('"Finished"'))).toContain(`"${p.columns.at(-1)!.name}","Yes"`);
    expect(header).toBe('"Title","Space","Project","Status","Archived","Priority","Due Date","Reminder","Tags","Notes","Created","Updated"');
    expect(row).toContain(`"Kept","Home","Old","${p.columns[0].name}","Yes"`);
    expect(row).toContain('"2030-01-01 00:30"');
    expect(row).toContain('"some notes"');
  });

  it('writes times in local time, leaves an active task unmarked, and gives each field its own column', async () => {
    const [field] = await addCustomFieldDef('Budget', 'number');
    const p = await createProject('space:home', 'Live');
    const t = await createTask(p._id, 'space:home', p.columns[0].id, 'Now');
    await updateTask(t._id!, { custom_values: { [field.id]: 120 } });
    const created = new Date((await db.get<{ created_at: string }>(t._id!)).created_at);
    const [header, row] = rows(await exportTasksCSV());
    expect(header).toContain('"Notes","Budget","Created"');
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${created.getFullYear()}-${pad(created.getMonth() + 1)}-${pad(created.getDate())} ${pad(created.getHours())}:${pad(created.getMinutes())}`;
    expect(row).toContain(`"${p.columns[0].name}","","Low"`);
    expect(row).toContain(`"","120","${stamp}"`);
  });
});
