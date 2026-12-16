import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Exporting and picking a backup file on each platform: the text written is
// exactly the backup, and a wrong file gets a message a person can act on.
const plat = vi.hoisted(() => ({ tauri: false }));
vi.mock('../src/config', async (orig) => ({ ...(await orig<typeof import('../src/config')>()), isTauri: () => plat.tauri }));
const share = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/lib/shared/shareFile', () => ({ shareViaCache: (...a: unknown[]) => share(...a) }));
const dlg = vi.hoisted(() => ({ save: vi.fn(), writeTextFile: vi.fn(async () => {}), }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: (o: unknown) => dlg.save(o) }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeTextFile: (p: string, t: string) => dlg.writeTextFile(p, t) }));
const docDir = vi.hoisted(() => ({ fail: false }));
vi.mock('@tauri-apps/api/path', () => ({
  documentDir: async () => { if (docDir.fail) throw new Error('no Documents'); return 'C:/Docs'; },
  join: async (...p: string[]) => p.join('/'),
}));
const clip = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('@capacitor/clipboard', () => ({ Clipboard: { write: (o: unknown) => clip.write(o) } }));

import { downloadBlob, pickBackupFile, parseBackup, summarizeIssues, formatStorageEstimate, copyText } from '../src/lib/shared/settingsHelpers';

beforeEach(() => {
  plat.tauri = false; docDir.fail = false;
  share.mockClear(); dlg.save.mockReset(); dlg.writeTextFile.mockClear(); clip.write.mockReset();
});
afterEach(() => { delete (window as { Capacitor?: unknown }).Capacitor; vi.restoreAllMocks(); });

describe('downloadBlob', () => {
  it('Android hands the text to the share sheet as UTF-8', async () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    await downloadBlob('[{"a":1}]', 'application/json', 'offlog-backup.json');
    expect(share).toHaveBeenCalledWith('offlog-backup.json', '[{"a":1}]', true);
    expect(dlg.save).not.toHaveBeenCalled();
  });

  it('Windows offers Documents with the extension filter and writes the exact text', async () => {
    plat.tauri = true;
    dlg.save.mockResolvedValue('E:/b.csv');
    await downloadBlob('a,b\n1,2', 'text/csv', 'tasks.csv');
    expect(dlg.save).toHaveBeenCalledWith({ defaultPath: 'C:/Docs/tasks.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    expect(dlg.writeTextFile).toHaveBeenCalledWith('E:/b.csv', 'a,b\n1,2');
  });

  it('Windows: no Documents folder still offers the bare file name', async () => {
    plat.tauri = true; docDir.fail = true;
    dlg.save.mockResolvedValue('E:/t.csv');
    await downloadBlob('a', 'text/csv', 'tasks.csv');
    expect(dlg.save).toHaveBeenCalledWith({ defaultPath: 'tasks.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
  });

  it('Windows: a cancelled dialog writes nothing', async () => {
    plat.tauri = true;
    dlg.save.mockResolvedValue(null);
    await downloadBlob('x', 'text/plain', 'notes.txt');
    expect(dlg.save).toHaveBeenCalledTimes(1);
    expect(dlg.writeTextFile).not.toHaveBeenCalled();
  });

  it('a browser downloads it under the given name', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe('b.json'); });
    (URL as { createObjectURL?: unknown }).createObjectURL = vi.fn(() => 'blob:y');
    await downloadBlob('[]', 'application/json', 'b.json');
    expect(click).toHaveBeenCalledTimes(1);
  });
});

describe('picking a backup', () => {
  function pick(file: File | undefined) {
    vi.restoreAllMocks();
    const inputs: HTMLInputElement[] = [];
    const orig = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => { const el = orig(tag); if (tag === 'input') inputs.push(el as HTMLInputElement); return el; }) as typeof document.createElement);
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const onPicked = vi.fn(), onError = vi.fn();
    pickBackupFile(onPicked, onError);
    const input = inputs[0];
    Object.defineProperty(input, 'files', { value: file ? [file] : [] });
    return { input, onPicked, onError, fire: () => (input.onchange as () => Promise<void>)() };
  }

  it('hands back the parsed docs with the file name and modified time', async () => {
    const p = pick(new File(['[{"_id":"task:1"}]'], 'b.json', { lastModified: Date.UTC(2026, 0, 2) }));
    expect(p.input.accept).toBe('.json,application/json');
    await p.fire();
    expect(p.onPicked).toHaveBeenCalledWith([{ _id: 'task:1' }], 'b.json', '2026-01-02T00:00:00.000Z');
    expect(p.onError).not.toHaveBeenCalled();
  });

  it('a file that is not a backup reports why; no file chosen does nothing', async () => {
    const p = pick(new File(['<html>'], 'page.html'));
    await p.fire();
    expect(p.onError).toHaveBeenCalledWith("That doesn't look like an Offlog backup file.");
    const none = pick(undefined);
    await none.fire();
    expect(none.onPicked).not.toHaveBeenCalled();
    expect(none.onError).not.toHaveBeenCalled();
  });

  it('parseBackup refuses JSON that is not a list', () => {
    expect(() => parseBackup('{"a":1}')).toThrow("That doesn't look like an Offlog backup file.");
    expect(parseBackup('[]')).toEqual([]);
  });
});

describe('small helpers', () => {
  it('summarizeIssues counts by type, most first, with real plurals', () => {
    expect(summarizeIssues([{ type: 'conflict' }, { type: 'no_columns' }, { type: 'conflict' }, { type: 'custom' }])).toEqual([
      { text: '2 items edited on two devices', manual: true },
      { text: '1 project with no statuses', manual: true },
      { text: '1 custom', manual: false },
    ]);
  });

  it('formatStorageEstimate picks MB or GB for the quota and never divides by zero', () => {
    expect(formatStorageEstimate(5 * 1048576, 2 * 1073741824)).toEqual({ info: '5.0 MB used / 2.0 GB quota', percent: 5 / 2048 });
    expect(formatStorageEstimate(1048576, 0)).toEqual({ info: '1.0 MB used / 0 MB quota', percent: 0 });
  });

  it('copyText reports whether the clipboard took it', async () => {
    clip.write.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    expect(await copyText('abc')).toBe(true);
    expect(clip.write).toHaveBeenCalledWith({ string: 'abc' });
    expect(await copyText('abc')).toBe(false);
  });
});
