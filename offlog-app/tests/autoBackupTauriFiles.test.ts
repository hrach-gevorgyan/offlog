import { describe, expect, it, vi, beforeEach } from 'vitest';

// The Windows backup folder, with the Tauri fs/path plugins mocked: a debug
// build keeps its own folder so the installed app's copies are never rotated
// out, and the kept copies are rotated, listed and measured from it.
const debug = vi.hoisted(() => ({ value: true as boolean | Error }));
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return {
    ...actual, isTauri: () => true, isNativePlatform: () => false,
    invokeTauri: vi.fn(async (cmd: string) => {
      if (cmd !== 'is_debug_build') throw new Error(cmd);
      if (debug.value instanceof Error) throw debug.value;
      return debug.value;
    }),
  };
});
const fsMock = vi.hoisted(() => ({
  entries: [] as { name?: string }[],
  sizes: {} as Record<string, number | Error>,
  writeTextFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  readDir: vi.fn(),
  remove: vi.fn(async () => {}),
  exists: vi.fn(async () => true),
  stat: vi.fn(),
  readTextFile: vi.fn(async () => '[]'),
}));
vi.mock('@tauri-apps/plugin-fs', () => fsMock);
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: async () => 'C:/data', join: async (...p: string[]) => p.join('/') }));

async function load() {
  vi.resetModules();
  return import('../src/lib/autoBackup');
}
const name = (day: number) => `offlog-autobackup-2026-02-${String(day).padStart(2, '0')}T08-00-00-000Z.json`;

beforeEach(() => {
  localStorage.clear();
  debug.value = true;
  fsMock.entries = []; fsMock.sizes = {};
  fsMock.writeTextFile.mockClear(); fsMock.mkdir.mockClear(); fsMock.remove.mockClear(); fsMock.readTextFile.mockClear();
  fsMock.exists.mockReset().mockResolvedValue(true);
  fsMock.readDir.mockReset().mockImplementation(async () => fsMock.entries);
  fsMock.stat.mockReset().mockImplementation(async (p: string) => {
    const v = fsMock.sizes[p.split('/').pop()!];
    if (v instanceof Error) throw v;
    return { size: v };
  });
  vi.restoreAllMocks();
});

describe('Windows backup folder', () => {
  it('a debug build writes to its own folder, creating it, and rotates past seven', async () => {
    const ab = await load();
    const { default: db } = await import('../src/lib/db');
    vi.spyOn(db, 'allDocs').mockResolvedValue({ rows: [{ doc: { _id: 'task:a' } }] } as never);
    fsMock.exists.mockResolvedValue(false);
    fsMock.entries = [...Array.from({ length: 8 }, (_, i) => ({ name: name(i + 1) })), {}];
    await ab.runAutoBackupIfDue();
    expect(fsMock.mkdir).toHaveBeenCalledWith('C:/data/auto-backups-dev', { recursive: true });
    expect(String((fsMock.writeTextFile.mock.calls[0] as unknown[])[0])).toMatch(/^C:\/data\/auto-backups-dev\/offlog-autobackup-/);
    expect(fsMock.remove.mock.calls).toEqual([[`C:/data/auto-backups-dev/${name(1)}`]]);
  });

  it('a release build, or a failed build check, uses the real folder', async () => {
    debug.value = false;
    let ab = await load();
    await ab.readAutoBackup(name(1));
    expect(fsMock.readTextFile).toHaveBeenLastCalledWith(`C:/data/auto-backups/${name(1)}`);
    debug.value = new Error('no command');
    ab = await load();
    await ab.readAutoBackup(name(2));
    expect(fsMock.readTextFile).toHaveBeenLastCalledWith(`C:/data/auto-backups/${name(2)}`);
  });

  it('lists real copies newest first and skips one that vanished mid-scan', async () => {
    const ab = await load();
    fsMock.entries = [{ name: name(1) }, { name: 'desktop.ini' }, { name: name(3) }, { name: name(2) }, {}];
    fsMock.sizes = { [name(1)]: 10, [name(2)]: new Error('gone'), [name(3)]: 30 };
    expect(await ab.listAutoBackups()).toEqual([
      { name: name(3), at: '2026-02-03T08:00:00.000Z', bytes: 30 },
      { name: name(1), at: '2026-02-01T08:00:00.000Z', bytes: 10 },
    ]);
  });

  it('usage sums what it can stat; a missing folder reports nothing', async () => {
    const ab = await load();
    fsMock.entries = [{ name: name(1) }, { name: name(2) }, { name: name(3) }, {}];
    fsMock.sizes = { [name(1)]: 10, [name(2)]: new Error('gone'), [name(3)]: 5 };
    expect(await ab.getAutoBackupUsage()).toEqual({ count: 2, bytes: 15 });
    fsMock.exists.mockResolvedValue(false);
    expect(await ab.getAutoBackupUsage()).toBeNull();
    expect(await ab.listAutoBackups()).toEqual([]);
  });
});
