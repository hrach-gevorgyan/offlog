import { describe, expect, it, vi, beforeEach } from 'vitest';

// The Android backup path, with @capacitor/filesystem mocked: where the copy
// is written, that only the newest seven are kept, and how the kept copies
// are listed, measured and read back.
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return { ...actual, isTauri: () => false, isNativePlatform: () => true };
});
const fsx = vi.hoisted(() => ({
  files: [] as { name: string; type: string; size?: number }[],
  mkdir: vi.fn(async () => {}),
  writeFile: vi.fn(async () => {}),
  readdir: vi.fn(),
  deleteFile: vi.fn(async () => {}),
  readFile: vi.fn(),
}));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    mkdir: (a: unknown) => fsx.mkdir(a),
    writeFile: (a: unknown) => fsx.writeFile(a),
    readdir: (a: unknown) => fsx.readdir(a),
    deleteFile: (a: unknown) => fsx.deleteFile(a),
    readFile: (a: unknown) => fsx.readFile(a),
  },
}));

import { runAutoBackupIfDue, listAutoBackups, getAutoBackupUsage, readAutoBackup, setAutoBackupEnabled } from '../src/lib/autoBackup';
import db from '../src/lib/db';

const name = (day: number) => `offlog-autobackup-2026-01-${String(day).padStart(2, '0')}T08-00-00-000Z.json`;

beforeEach(() => {
  localStorage.clear();
  fsx.files = [];
  fsx.mkdir.mockClear(); fsx.writeFile.mockClear(); fsx.deleteFile.mockClear();
  fsx.readdir.mockReset().mockImplementation(async () => ({ files: fsx.files }));
  fsx.readFile.mockReset();
  vi.restoreAllMocks();
});

describe('runAutoBackupIfDue on Android', () => {
  it('writes every non-internal doc to app storage and keeps the newest seven', async () => {
    vi.spyOn(db, 'allDocs').mockResolvedValue({ rows: [{ doc: { _id: 'task:a', title: 'A' } }, { doc: { _id: '_design/x' } }, { id: 'gone' }] } as never);
    fsx.files = Array.from({ length: 9 }, (_, i) => ({ name: name(i + 1), type: 'file' }));
    await runAutoBackupIfDue();
    expect(fsx.mkdir).toHaveBeenCalledWith({ path: 'auto-backups', directory: 'DATA', recursive: true });
    const write = fsx.writeFile.mock.calls[0][0] as { path: string; data: string; directory: string; encoding: string };
    expect(write.path).toMatch(/^auto-backups\/offlog-autobackup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/);
    expect(write.directory).toBe('DATA');
    expect(write.encoding).toBe('utf8');
    expect(JSON.parse(write.data)).toEqual([{ _id: 'task:a', title: 'A' }]);
    expect(fsx.deleteFile.mock.calls.map(c => c[0])).toEqual([
      { path: `auto-backups/${name(1)}`, directory: 'DATA' },
      { path: `auto-backups/${name(2)}`, directory: 'DATA' },
    ]);
    expect(localStorage.getItem('offlog_auto_backup_last_run')).not.toBeNull();
  });

  it('switched off, it reads nothing and writes nothing', async () => {
    const reads = vi.spyOn(db, 'allDocs');
    setAutoBackupEnabled(false);
    await runAutoBackupIfDue();
    expect(reads).not.toHaveBeenCalled();
    expect(fsx.writeFile).not.toHaveBeenCalled();
  });

  it('a folder that already exists is fine; a failed write leaves the last-run stamp unset', async () => {
    vi.spyOn(db, 'allDocs').mockResolvedValue({ rows: [{ doc: { _id: 'task:a' } }] } as never);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fsx.mkdir.mockRejectedValueOnce(new Error('exists'));
    fsx.writeFile.mockRejectedValueOnce(new Error('disk full'));
    await runAutoBackupIfDue();
    expect(fsx.writeFile).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('offlog_auto_backup_last_run')).toBeNull();
  });
});

describe('kept copies on Android', () => {
  it('lists only real copies, newest first, with their sizes', async () => {
    fsx.files = [
      { name: name(3), type: 'file', size: 30 },
      { name: 'notes.txt', type: 'file', size: 1 },
      { name: name(5), type: 'directory' },
      { name: name(4), type: 'file' },
    ];
    expect(await listAutoBackups()).toEqual([
      { name: name(4), at: '2026-01-04T08:00:00.000Z', bytes: 0 },
      { name: name(3), at: '2026-01-03T08:00:00.000Z', bytes: 30 },
    ]);
  });

  it('an unreadable folder lists as empty and measures as nothing', async () => {
    fsx.readdir.mockRejectedValue(new Error('missing'));
    expect(await listAutoBackups()).toEqual([]);
    expect(await getAutoBackupUsage()).toBeNull();
  });

  it('usage counts files only and sums their sizes', async () => {
    fsx.files = [{ name: name(1), type: 'file', size: 100 }, { name: name(2), type: 'file', size: 50 }, { name: 'sub', type: 'directory', size: 4096 }, { name: 'x', type: 'file' }];
    expect(await getAutoBackupUsage()).toEqual({ count: 3, bytes: 150 });
  });

  it('reads a copy back as text, whether the plugin returns a string or a Blob', async () => {
    fsx.readFile.mockResolvedValueOnce({ data: '[1]' }).mockResolvedValueOnce({ data: new Blob(['[2]']) });
    expect(await readAutoBackup(name(1))).toBe('[1]');
    expect(await readAutoBackup(name(1))).toBe('[2]');
    expect(fsx.readFile).toHaveBeenCalledWith({ path: `auto-backups/${name(1)}`, directory: 'DATA', encoding: 'utf8' });
  });

  it('refuses a path instead of a copy name', async () => {
    await expect(readAutoBackup('../offlog.db')).rejects.toThrow('not an automatic backup');
    expect(fsx.readFile).not.toHaveBeenCalled();
  });
});
