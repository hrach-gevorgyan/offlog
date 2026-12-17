import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

// Backing up while one is still being prepared, and a passing "wrong file"
// message, on both shells.
const h = vi.hoisted(() => ({
  download: vi.fn(),
  picked: null as null | { ok: (docs: unknown[], name: string, modified: string) => void; err: (m: string) => void },
  importJSON: vi.fn(async () => ({ ok: 2, skipped: 0 })),
}));
vi.mock('../src/lib/shared/settingsHelpers', async (orig) => ({
  ...(await orig<typeof import('../src/lib/shared/settingsHelpers')>()),
  downloadBlob: (...a: unknown[]) => h.download(...a),
  pickBackupFile: (ok: never, err: never) => { h.picked = { ok, err }; },
}));
vi.mock('../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../src/lib/db')>()),
  importJSON: () => h.importJSON(),
  exportTasksCSV: async () => 'csv',
  analyzeImport: () => ({ toCreate: 2, toSkip: 0, byType: { task: 2 } }),
}));

import { BackupSettings } from '../src/lib/shared/settings/backupSettings.svelte';
import PrefsPage from '../src/lib/phone/settings/PrefsPage.svelte';

const DOCS = [{ _id: 'task:a', type: 'task' }, { _id: 'task:b', type: 'task' }];
let release: () => void = () => {};
beforeEach(() => {
  h.download.mockReset();
  h.download.mockImplementation(() => new Promise<void>(r => { release = r; }));
  h.importJSON.mockClear();
  h.picked = null;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('PC backup', () => {
  it('a second Back up or Export CSV while one is open is ignored, and works again after', async () => {
    const b = new BackupSettings();
    const first = b.doBackup();
    await vi.waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
    await b.doBackup();
    await b.doExportCSV();
    expect(h.download).toHaveBeenCalledTimes(1);
    release(); await first;
    h.download.mockResolvedValue(undefined);
    await b.doExportCSV();
    expect(h.download).toHaveBeenCalledTimes(2);
  });

  it('the restore result stays when a wrong file was picked just before', async () => {
    vi.useFakeTimers();
    const b = new BackupSettings();
    b.handleImport();
    h.picked!.err("That doesn't look like an Offlog backup file.");
    vi.advanceTimersByTime(2000);
    b.handleImport();
    h.picked!.ok(DOCS, 'offlog-backup.json', '');
    await b.confirmImport();
    expect(b.importPreview).toBeNull();
    expect(b.importFileName).toBe('');
    expect(b.importStatus).toBe('Restored 2 items');
    vi.advanceTimersByTime(5000);
    expect(b.importStatus).toBe('Restored 2 items');
  });
});

describe('phone backup', () => {
  it('a second tap on Back up now while the share sheet is open is ignored', async () => {
    const { getByRole } = render(PrefsPage, { page: 'data' });
    await fireEvent.click(getByRole('button', { name: 'Back up now' }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
    await fireEvent.click(getByRole('button', { name: 'Back up now' }));
    await fireEvent.click(getByRole('button', { name: 'Export as spreadsheet' }));
    await new Promise(r => setTimeout(r, 20));
    expect(h.download).toHaveBeenCalledTimes(1);
    release();
  });

  it('the restore result stays when a wrong file was picked just before', async () => {
    const { getByRole } = render(PrefsPage, { page: 'data' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await fireEvent.click(getByRole('button', { name: 'Restore from a file' }));
    h.picked!.err("That doesn't look like an Offlog backup file.");
    vi.advanceTimersByTime(2000);
    await fireEvent.click(getByRole('button', { name: 'Restore from a file' }));
    h.picked!.ok(DOCS, 'offlog-backup.json', '');
    await tick();
    await fireEvent.click(getByRole('button', { name: /^Restore 2 items/ }));
    await vi.waitFor(() => expect(h.importJSON).toHaveBeenCalled());
    await vi.waitFor(() => expect(getByRole('button', { name: 'Restore from a file' }).textContent).toContain('Restored 2 items'));
    vi.advanceTimersByTime(5000);
    await Promise.resolve();
    expect(getByRole('button', { name: 'Restore from a file' }).textContent).toContain('Restored 2 items');
  });
});
