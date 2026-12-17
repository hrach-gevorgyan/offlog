import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Handing an attachment to the user on each platform: the name is always
// sanitised before it can become a path, and the exact bytes are written.
const plat = vi.hoisted(() => ({ native: false, tauri: false, invoke: vi.fn() }));
vi.mock('../src/config', async (orig) => ({
  ...(await orig<typeof import('../src/config')>()),
  isNativePlatform: () => plat.native,
  isTauri: () => plat.tauri,
  invokeTauri: (cmd: string, args?: unknown) => plat.invoke(cmd, args),
}));
const share = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/lib/shared/shareFile', () => ({ shareViaCache: (...a: unknown[]) => share(...a) }));
const dlg = vi.hoisted(() => ({ save: vi.fn(), writeFile: vi.fn(async () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: (o: unknown) => dlg.save(o) }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: (p: string, b: Uint8Array) => dlg.writeFile(p, b) }));
vi.mock('@tauri-apps/api/path', () => ({ documentDir: async () => 'C:/Docs', join: async (...p: string[]) => p.join('/') }));

import { openAttachmentFile, saveAttachmentFile, base64ToBlob, blobToBase64, formatExtrasSummary } from '../src/lib/shared/taskHelpers';

const blob = () => new Blob([new Uint8Array([0, 1, 2, 250])], { type: 'application/pdf' });

beforeEach(() => {
  plat.native = false; plat.tauri = false;
  plat.invoke.mockReset().mockResolvedValue(undefined);
  share.mockClear(); dlg.save.mockReset(); dlg.writeFile.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('openAttachmentFile', () => {
  it('Android shares a sanitised copy from the cache, as binary', async () => {
    plat.native = true;
    await openAttachmentFile(blob(), '../../secret/x.pdf');
    expect(share).toHaveBeenCalledWith('x.pdf', 'AAEC+g==', false);
    expect(plat.invoke).not.toHaveBeenCalled();
  });

  it('Windows opens it through the app with the sanitised name', async () => {
    plat.tauri = true;
    await openAttachmentFile(blob(), 'C:\\Windows\\..\\evil<1>.pdf');
    expect(plat.invoke).toHaveBeenCalledWith('open_attachment', { name: 'evil_1_.pdf', data: 'AAEC+g==' });
    expect(share).not.toHaveBeenCalled();
  });

  it('a browser downloads it under the sanitised name', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const created: HTMLAnchorElement[] = [];
    const orig = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => { const el = orig(tag); if (tag === 'a') created.push(el as HTMLAnchorElement); return el; }) as typeof document.createElement);
    (URL as { createObjectURL?: unknown }).createObjectURL = vi.fn(() => 'blob:x');
    (URL as { revokeObjectURL?: unknown }).revokeObjectURL = vi.fn();
    await openAttachmentFile(blob(), '..');
    expect(click).toHaveBeenCalledTimes(1);
    expect(created[0].download).toBe('attachment');
    expect(created[0].href).toBe('blob:x');
  });
});

describe('saveAttachmentFile on Windows', () => {
  it('offers Documents with the file name and type, then writes the exact bytes', async () => {
    plat.tauri = true;
    dlg.save.mockResolvedValue('D:/out/report.pdf');
    await saveAttachmentFile(blob(), 'folder/report.pdf');
    expect(dlg.save).toHaveBeenCalledWith({ defaultPath: 'C:/Docs/report.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    expect(dlg.writeFile).toHaveBeenCalledTimes(1);
    const [path, bytes] = dlg.writeFile.mock.calls[0] as unknown as [string, Uint8Array];
    expect(path).toBe('D:/out/report.pdf');
    expect([...bytes]).toEqual([0, 1, 2, 250]);
  });

  it('a cancelled save dialog writes nothing', async () => {
    plat.tauri = true;
    dlg.save.mockResolvedValue(null);
    await saveAttachmentFile(blob(), 'r.pdf');
    expect(dlg.writeFile).not.toHaveBeenCalled();
  });
});

describe('saveAttachmentFile on an Android tablet', () => {
  it('hands the exact bytes to the share sheet, since a download link does nothing there', async () => {
    plat.native = true;
    await saveAttachmentFile(blob(), 'folder/report.pdf');
    expect(share).toHaveBeenCalledWith('report.pdf', 'AAEC+g==', false);
    expect(dlg.save).not.toHaveBeenCalled();
  });
});

describe('base64 round trip', () => {
  it('base64ToBlob is the inverse of blobToBase64, keeping the type', async () => {
    const b = base64ToBlob('AAEC+g==', 'image/png');
    expect(b.type).toBe('image/png');
    expect([...new Uint8Array(await b.arrayBuffer())]).toEqual([0, 1, 2, 250]);
    expect(await blobToBase64(b)).toBe('AAEC+g==');
  });
});

describe('formatExtrasSummary', () => {
  const t = (id: string) => ({ _id: id }) as never;
  it('lists what is set, two balanced lines', () => {
    expect(formatExtrasSummary('', 'weekly', 2, false, [{ text: 'a', done: true }, { text: 'b', done: false }], [t('x')], [t('y'), t('z')], 1, [{} as never, {} as never], ' n ')).toEqual([
      'Repeats every 2 weeks · 1/2 steps · 1 related', 'blocked by 1 · 2 attachments · notes',
    ]);
  });

  it('words each repeat and blocker state', () => {
    const one = (repeat: string | null, interval: number, weekdays: boolean, blocking: never[] = [], unresolved = 0) =>
      formatExtrasSummary('', repeat, interval, weekdays, [], [], blocking, unresolved, [], '').join('');
    expect(one('daily', 1, true)).toBe('Repeats weekdays');
    expect(one('daily', 3, false)).toBe('Repeats every 3 days');
    expect(one('monthly', 2, false)).toBe('Repeats every 2 months');
    expect(one('monthly', 1, false)).toBe('Repeats monthly');
    expect(one(null, 1, false, [t('a')])).toBe('blocker done');
    expect(one(null, 1, false, [t('a'), t('b')])).toBe('2 blockers done');
  });

  it('with nothing set, names what could be', () => {
    const [a, b] = formatExtrasSummary('', null, 1, false, [], [], [], 0, [], '  ');
    expect(a.endsWith(',')).toBe(true);
    expect(a + ' ' + b).toBe('Repeat, reminder, steps, fields, linked tasks, attachments');
  });
});
