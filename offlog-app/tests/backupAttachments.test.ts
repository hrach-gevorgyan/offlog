import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';

// The phone's two backups, the daily automatic copy and "Back up now", run
// against a real in-memory database holding one attached file: the file's
// bytes must be inside what is written, not a stub that restores as nothing.
const m = vi.hoisted(() => ({ native: false }));
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return { ...actual, isTauri: () => false, isNativePlatform: () => m.native };
});
const fsx = vi.hoisted(() => ({ writeFile: vi.fn(async (_: { data: string }) => {}) }));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    mkdir: async () => {},
    writeFile: (a: { data: string }) => fsx.writeFile(a),
    readdir: async () => ({ files: [] }),
    deleteFile: async () => {},
  },
}));
const saved = vi.hoisted(() => ({ downloadBlob: vi.fn(async (_c: string, _m: string, _f: string) => {}) }));
vi.mock('../src/lib/shared/settingsHelpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/shared/settingsHelpers')>();
  return { ...actual, downloadBlob: (c: string, mime: string, f: string) => saved.downloadBlob(c, mime, f) };
});

import db, { addAttachment, invalidateTaskCache } from '../src/lib/db';
import { runAutoBackupIfDue } from '../src/lib/autoBackup';
import PrefsPage from '../src/lib/phone/settings/PrefsPage.svelte';
import type { TaskDoc } from '../src/lib/types';

const PAYLOAD = 'the only copy of this receipt';

async function wipeAll() {
  const all = await db.allDocs({ include_docs: true });
  const dels = all.rows.filter(r => !r.id.startsWith('_')).map(r => ({ ...(r.doc as object), _deleted: true }));
  if (dels.length) await db.bulkDocs(dels as never);
  invalidateTaskCache();
}

async function seedTaskWithFile() {
  const task: TaskDoc = {
    _id: 'task:receipt', type: 'task', project_id: 'project:p1', space_id: 'space:unsorted',
    column_id: 'col:todo', title: 'Receipt', body: '', priority: 2,
    due_date: null, reminder_at: null, tags: [], position: 1024, deleted: false,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', source: 'phone',
  };
  await db.put(task);
  await addAttachment('task:receipt', {
    filename: 'receipt.txt',
    base64Data: Buffer.from(PAYLOAD, 'utf8').toString('base64'),
    size: PAYLOAD.length,
  });
}

// The file's bytes, read out of a backup's JSON the way a restore would see them.
function fileBytesIn(json: string): string[] {
  const docs = JSON.parse(json) as Array<{ _id: string; _attachments?: Record<string, { data?: string; stub?: boolean }> }>;
  const task = docs.find(d => d._id === 'task:receipt')!;
  return Object.values(task._attachments ?? {}).map(a => (a.data ? Buffer.from(a.data, 'base64').toString('utf8') : '(stub)'));
}

beforeEach(async () => {
  localStorage.clear();
  fsx.writeFile.mockClear();
  saved.downloadBlob.mockClear();
  await wipeAll();
  await seedTaskWithFile();
});
afterEach(() => { cleanup(); m.native = false; });

describe('phone backups carry attached files', () => {
  it('the daily automatic copy holds the attachment bytes', async () => {
    m.native = true;
    await runAutoBackupIfDue();
    expect(fsx.writeFile).toHaveBeenCalledTimes(1);
    expect(fileBytesIn(fsx.writeFile.mock.calls[0][0].data)).toEqual([PAYLOAD]);
  });

  it('"Back up now" with Everything holds the attachment bytes', async () => {
    const { getByRole } = render(PrefsPage, { page: 'data' });
    await fireEvent.click(getByRole('button', { name: 'Back up now' }));
    await waitFor(() => expect(saved.downloadBlob).toHaveBeenCalledTimes(1));
    const [content, mime] = saved.downloadBlob.mock.calls[0];
    expect(mime).toBe('application/json');
    expect(fileBytesIn(content)).toEqual([PAYLOAD]);
  });
});
