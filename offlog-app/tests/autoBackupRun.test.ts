import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// runAutoBackupIfDue on the Windows app, with the file system mocked: it
// reads through the app's own database instance, and a failed run isn't
// repeated at every hourly housekeeping.
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return { ...actual, isTauri: () => true, isNativePlatform: () => false, invokeTauri: vi.fn(async () => false) };
});
const fsMock = vi.hoisted(() => ({
  writeTextFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  readDir: vi.fn(async () => []),
  remove: vi.fn(async () => {}),
  exists: vi.fn(async () => true),
}));
vi.mock('@tauri-apps/plugin-fs', () => fsMock);
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: async () => 'C:/data', join: async (...p: string[]) => p.join('/') }));

import { runAutoBackupIfDue } from '../src/lib/autoBackup';
import db from '../src/lib/db';

let opened = 0;
const RealPouch = window.PouchDB;
let reads: ReturnType<typeof vi.spyOn>;
let closes: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  opened = 0;
  localStorage.removeItem('offlog_auto_backup_last_run');
  window.PouchDB = new Proxy(RealPouch, {
    construct(target, args) { opened++; return Reflect.construct(target, args); },
  });
  reads = vi.spyOn(db, 'allDocs').mockResolvedValue({ rows: [{ doc: { _id: 'task:a' } }] } as never);
  closes = vi.spyOn(db, 'close');
});
afterEach(() => { window.PouchDB = RealPouch; reads.mockRestore(); closes.mockRestore(); vi.useRealTimers(); fsMock.writeTextFile.mockReset(); fsMock.writeTextFile.mockImplementation(async () => {}); });

describe('runAutoBackupIfDue', () => {
  // A second instance shares the app's IndexedDB connection, so closing it
  // would cut the app off; the memory adapter can't show that, so this
  // asserts no second instance exists at all.
  it('reads through the app\'s own database and never opens or closes another', async () => {
    await runAutoBackupIfDue();
    expect(fsMock.writeTextFile).toHaveBeenCalledTimes(1);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(opened).toBe(0);
    expect(closes).not.toHaveBeenCalled();
  });

  // Seven empty copies would push out every real one.
  it('makes no copy of a database without tasks', async () => {
    reads.mockResolvedValue({ rows: [{ doc: { _id: 'space:a' } }] });
    await runAutoBackupIfDue();
    expect(fsMock.writeTextFile).not.toHaveBeenCalled();
    expect(localStorage.getItem('offlog_auto_backup_last_run')).toBeNull();
  });

  it('waits hours, not the next hourly housekeeping, before retrying a failed backup', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-26T10:00:00Z'));
    fsMock.writeTextFile.mockRejectedValue(new Error('disk full'));
    await runAutoBackupIfDue();
    expect(reads).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-11-26T11:00:00Z'));
    await runAutoBackupIfDue();
    expect(reads).toHaveBeenCalledTimes(1);

    fsMock.writeTextFile.mockImplementation(async () => {});
    vi.setSystemTime(new Date('2026-11-26T16:30:00Z'));
    await runAutoBackupIfDue();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('offlog_auto_backup_last_run')).toBe('2026-11-26T16:30:00.000Z');
  });
});
