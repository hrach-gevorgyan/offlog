import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { writable } from 'svelte/store';
import { tick } from 'svelte';
import { localDateStr, fmtDay } from '../src/lib/utils';

// SettingsPanel pulls in config, db, discovery, notifications and the
// update checker just to mount. All mocked so this stays a component test
// of saveSettings()' decision logic — what it writes, and what it refuses
// to do when the secure-storage write fails.
let storedUrl = 'http://old.local:5984/offlog';
let storedCreds = { user: 'olduser', pass: 'oldpass' };

const setSyncUrl = vi.fn((u: string) => { storedUrl = u; });
const clearPairedHost = vi.fn();
const setSyncCredentials = vi.fn().mockResolvedValue(undefined);
const getSyncCredentials = vi.fn().mockImplementation(async () => storedCreds);
// Flipped per test to render the Windows-only controls.
let tauri = false;
const server = vi.hoisted(() => ({ builtIn: false, paired: null as string | null }));
const invokeTauri = vi.fn().mockResolvedValue(undefined);

vi.mock('../src/config', () => ({
  getSyncUrl: () => storedUrl,
  getCalendarDots: () => 'priority', setCalendarDots: () => {}, CALENDAR_DOTS_CHANGED: 'offlog:calendar-dots-changed',
  setSyncUrl: (...a: unknown[]) => setSyncUrl(...(a as [string])),
  clearPairedHost: () => clearPairedHost(),
  syncsWithOwnSidecar: () => server.builtIn, getPairedHostUuid: () => server.paired,
  getSyncCredentials: (...a: unknown[]) => getSyncCredentials(...a),
  setSyncCredentials: (...a: unknown[]) => setSyncCredentials(...a),
  getDeviceId: () => 'dev:me',
  getDeviceName: () => 'PC', setDeviceName: vi.fn(),
  isSyncEnabled: () => true, setSyncEnabled: vi.fn(),
  getDefaultReminderTime: () => '09:00', setDefaultReminderTime: vi.fn(),
  getWeekStartsMonday: () => true, setWeekStartsMonday: vi.fn(),
  getTimeFormat24h: () => true, setTimeFormat24h: vi.fn(),
  getQuietHours: () => ({ enabled: false, from: '22:00', to: '07:00' }), setQuietHours: vi.fn(),
  getNotificationsEnabled: () => true, setNotificationsEnabled: vi.fn(),
  getAutoUpdateCheckEnabled: () => true, setAutoUpdateCheckEnabled: vi.fn(),
  isTauri: () => tauri, invokeTauri: (...a: unknown[]) => invokeTauri(...a),
  isAppLockEnabled: () => appLock.on, setAppLockPin: vi.fn(), clearAppLockPin: vi.fn(),
  APP_LOCK_CHANGED: 'offlog:app-lock-changed',
  getAppLockTimeoutMinutes: () => 5, setAppLockTimeoutMinutes: vi.fn(),
  getAppLockHint: () => '', isNativePlatform: () => false,
  isAppLockBiometricEnabled: () => false, setAppLockBiometricEnabled: vi.fn(),
  syncPrivacyScreen: vi.fn(),
  isHapticsEnabled: () => true, setHapticsEnabled: vi.fn(),
  isPrivacyScreenEnabled: () => false, setPrivacyScreenEnabled: vi.fn(),
  otherHostsDetected: writable([]),
  syncDataSetAside: writable<string | null>(null),
}));

const getConflicts = vi.fn().mockResolvedValue([]);
const getDeviceLastSeen = vi.fn().mockResolvedValue([]);
const getStorageBreakdown = vi.fn().mockResolvedValue(null);
vi.mock('../src/lib/db', () => ({
  default: { allDocs: vi.fn().mockResolvedValue({ rows: [] }) },
  __esModule: true,
  syncState: { status: 'idle', error: null, listeners: new Set() },
  syncNow: vi.fn(), startSync: vi.fn(), cancelSync: vi.fn(),
  importJSON: vi.fn(), analyzeImport: vi.fn(),
  exportProjectDocs: vi.fn().mockResolvedValue([]),
  exportTasksCSV: vi.fn().mockResolvedValue(''),
  getConflicts: (...a: unknown[]) => getConflicts(...a), resolveConflict: vi.fn(),
  // loadConflicts() resolves custom-field ids to names for the diff.
  getCustomFieldDefs: vi.fn().mockResolvedValue([]),
  getStorageBreakdown: (...a: unknown[]) => getStorageBreakdown(...a),
  subscribe: vi.fn().mockReturnValue({ cancel: vi.fn() }),
  getDeviceLastSeen: (...a: unknown[]) => getDeviceLastSeen(...a),
  runMaintenanceSteps: vi.fn(), wipeAndReseed: vi.fn(),
}));

const showError = vi.fn();
vi.mock('../src/lib/store', () => ({
  showError: (...a: unknown[]) => showError(...a),
  modalOpen: writable(false),
  projects: writable([]),
  spaces: writable([]),
  announceSyncHost: vi.fn(),
}));

vi.mock('../src/lib/discovery', () => ({
  discoveredHosts: writable([]), isScanning: writable(false),
  scanForHosts: vi.fn(), stopScan: vi.fn(), pairWithHost: vi.fn(),
}));

vi.mock('../src/lib/notifications', () => ({
  checkExactAlarmPermission: vi.fn().mockResolvedValue(undefined),
  rescheduleAll: vi.fn(),
  requestPermission: vi.fn().mockResolvedValue(undefined),
  permissionState: writable('default'),
}));

vi.mock('../src/lib/desktop/updateChecker', () => ({
  updateState: writable({ status: 'idle' }),
  showUpdateModal: writable(false),
  checkForUpdate: vi.fn(),
}));

const getAutoBackupUsage = vi.fn().mockResolvedValue(null);
const backup = vi.hoisted(() => ({ at: null as string | null }));
const autoCopies = vi.hoisted(() => ({ list: [] as { name: string; at: string; bytes: number }[], read: vi.fn() }));
vi.mock('../src/lib/autoBackup', () => ({
  isAutoBackupEnabled: () => true, setAutoBackupEnabled: vi.fn(),
  getLastAutoBackupAt: () => backup.at,
  listAutoBackups: async () => autoCopies.list, readAutoBackup: (...a: unknown[]) => autoCopies.read(...a),
  // loadBreakdown() reads this for the storage section. Omitting it left an
  // unhandled rejection that every test still "passed" through -- the exact
  // shape CLAUDE.md warns about: judge the run by its exit code.
  getAutoBackupUsage: (...a: unknown[]) => getAutoBackupUsage(...a),
}));

const setReduceTransparency = vi.hoisted(() => vi.fn());
const appLock = vi.hoisted(() => ({ on: false }));
vi.mock('../src/lib/theme', () => ({
  getThemeMode: () => 'system', setThemeMode: vi.fn(),
  getHighContrast: () => false, setHighContrast: vi.fn(),
  getReduceMotion: () => false, setReduceMotion: vi.fn(),
  getReduceTransparency: () => false, setReduceTransparency: (...a: unknown[]) => setReduceTransparency(...a),
  // motion.ts reads this to decide whether to zero every duration, and the
  // panel now animates on mount -- so it is called as soon as this component
  // renders, not only when a transition happens to run.
  prefersReducedMotion: () => false,
}));

// A day that can be moved on, for Settings left open overnight.
vi.mock('../src/lib/today', async (orig) => {
  const { writable, get } = await import('svelte/store');
  const real = await orig<typeof import('../src/lib/today')>();
  return { ...real, today: writable(get(real.today)) };
});

import dbDefault, { importJSON, syncState } from '../src/lib/db';
import { today } from '../src/lib/today';
import { spaces as spacesStore, projects as projectsStore } from '../src/lib/store';
import { closeOnBack, closeAll } from '../src/lib/modalStack';
import SettingsPanel from '../src/lib/desktop/SettingsPanel.svelte';
import { LIMITS, PRIVACY_URL } from '../src/lib/shared/privacyPoints';

// saveSettings() calls location.reload() after a sync change; jsdom has no
// navigation, so it is stubbed and asserted on instead.
const reload = vi.fn();

// The sync URL/credential fields live in the Advanced tab; the Sync tab
// carries pairing and device name. saveSettings() serves both.
async function openAdvancedTab(container: HTMLElement) {
  const nav = [...container.querySelectorAll('.nav-item')]
    .find(b => /Advanced/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
  await fireEvent.click(nav);
  return nav;
}

const saveButton = (container: HTMLElement) =>
  container.querySelector('.save-btn') as HTMLButtonElement;

const urlInput = (container: HTMLElement) =>
  container.querySelector('input[placeholder^="http://192.168"]') as HTMLInputElement;

beforeEach(() => {
  vi.clearAllMocks();
  storedUrl = 'http://old.local:5984/offlog';
  storedCreds = { user: 'olduser', pass: 'oldpass' };
  getSyncCredentials.mockReset().mockImplementation(async () => storedCreds);
  Object.assign(server, { builtIn: false, paired: null });
  vi.stubGlobal('location', { reload, href: 'http://localhost/' });
  getStorageBreakdown.mockResolvedValue(null);
  getAutoBackupUsage.mockResolvedValue(null);
});
// Unmounting leaves each panel's Back layer on the shared stack. Left there,
// a slow machine delivers an old test's Back during a later one and closes the
// wrong layer, so drop them and wait for their one Back to land.
async function dropLeftoverLayers() {
  if (closeAll()) await new Promise(r => { window.addEventListener('popstate', r, { once: true }); setTimeout(r, 1000); });
}
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); tauri = false; invokeTauri.mockReset(); invokeTauri.mockResolvedValue(undefined); await dropLeftoverLayers(); });

describe('SettingsPanel sync save', () => {
  it('is announced as a dialog, with a named list of sections', () => {
    const { getByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    expect(getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    expect(getByRole('navigation', { name: 'Settings sections' })).toBeTruthy();
  });

  it('writes nothing and does not reload when nothing changed', async () => {
    const { container } = render(SettingsPanel, { initialCategory: 'advanced' });
    await openAdvancedTab(container);

    await fireEvent.click(saveButton(container));

    expect(setSyncUrl).not.toHaveBeenCalled();
    expect(setSyncCredentials).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('persists a changed sync URL and reloads to restart replication', async () => {
    const { container } = render(SettingsPanel, { initialCategory: 'advanced' });
    await openAdvancedTab(container);

    const input = urlInput(container);
    await fireEvent.input(input, { target: { value: 'http://new.local:5984/offlog' } });
    await fireEvent.click(saveButton(container));

    expect(setSyncUrl).toHaveBeenCalledWith('http://new.local:5984/offlog');
    expect(clearPairedHost).toHaveBeenCalled();
    expect(setSyncCredentials).toHaveBeenCalledWith('olduser', 'oldpass');
    expect(reload).toHaveBeenCalled();
    expect(showError).not.toHaveBeenCalled();
  });

  // The credential write is the one step that can fail on a real device
  // (DPAPI/Keystore). Reloading anyway would drop the user into a sync
  // that cannot authenticate, with no indication why.
  it('surfaces an error and does NOT reload when the credential write fails', async () => {
    setSyncCredentials.mockRejectedValueOnce(new Error('keystore unavailable'));
    const { container } = render(SettingsPanel, { initialCategory: 'advanced' });
    await openAdvancedTab(container);

    const input = urlInput(container);
    await fireEvent.input(input, { target: { value: 'http://new.local:5984/offlog' } });
    await fireEvent.click(saveButton(container));

    expect(showError).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  // A secure-storage *read* failure must not wedge the panel: the save
  // falls through treating it as "nothing stored yet".
  it('still saves when the stored credentials cannot be read back', async () => {
    getSyncCredentials.mockRejectedValue(new Error('read failed'));
    const { container } = render(SettingsPanel, { initialCategory: 'advanced' });
    await openAdvancedTab(container);
    await fireEvent.input(container.querySelector('input[placeholder="offlog"]')!, { target: { value: 'newuser' } });
    await fireEvent.click(saveButton(container));

    expect(setSyncUrl).toHaveBeenCalled();
    expect(setSyncCredentials).toHaveBeenCalled();
    expect(clearPairedHost).not.toHaveBeenCalled();
  });

  // A paired tablet that only fixes its password keeps its pairing and key.
  it('a credentials-only change keeps the pairing', async () => {
    const { container } = render(SettingsPanel, { initialCategory: 'advanced' });
    await openAdvancedTab(container);
    await fireEvent.input(container.querySelector('input[placeholder="offlog"]')!, { target: { value: 'newuser' } });
    await fireEvent.click(saveButton(container));
    expect(setSyncCredentials).toHaveBeenCalledWith('newuser', 'oldpass');
    expect(clearPairedHost).not.toHaveBeenCalled();
  });
});

// Escape has a growing list of in-panel sub-flows it must back out of
// instead of closing the whole modal (the connect/conflicts/maintenance
// modals, the import preview) -- the PIN entry form was missing from that
// list, so Escape fell through to the final `else requestClose()` and
// closed all of Settings mid-PIN-entry instead of just dismissing the form.
describe('SettingsPanel your own server', () => {
  it('shows nothing nobody typed while the built-in server is used, and asks before replacing it', async () => {
    server.builtIn = true;
    const { container } = render(SettingsPanel, { initialCategory: 'advanced' });
    await openAdvancedTab(container);
    expect(urlInput(container).value).toBe('');
    expect((container.querySelector('input[placeholder="offlog"]') as HTMLInputElement).value).toBe('');
    await fireEvent.input(urlInput(container), { target: { value: 'nonsense' } });
    await fireEvent.click(saveButton(container));
    expect(showError).toHaveBeenCalledWith(expect.stringContaining('http://'));
    await fireEvent.input(urlInput(container), { target: { value: 'http://mine:5984/offlog' } });
    const { confirmRequest } = await import('../src/lib/confirm');
    const answer = async (yes: boolean) => { await waitFor(() => expect(get(confirmRequest)).toBeTruthy()); get(confirmRequest)!.resolve(yes); await new Promise(r => setTimeout(r, 10)); confirmRequest.set(null); };
    await fireEvent.click(saveButton(container));
    await answer(false);
    expect(setSyncUrl).not.toHaveBeenCalled();
    await fireEvent.click(saveButton(container));
    await answer(true);
    await waitFor(() => expect(setSyncUrl).toHaveBeenCalledWith('http://mine:5984/offlog'));
  });

  it('an edit left behind on Advanced is dropped, not saved by Done elsewhere', async () => {
    const { container, getByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    await openAdvancedTab(container);
    await fireEvent.input(urlInput(container), { target: { value: 'http://new.local:5984/offlog' } });
    await fireEvent.click([...container.querySelectorAll('.settings-panel button')].find(b => /Back|All settings/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))!);
    await waitFor(() => getByRole('button', { name: 'Done' }));
    await fireEvent.click(getByRole('button', { name: 'Done' }));
    expect(setSyncUrl).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('SettingsPanel Done', () => {
  it('tabs that apply live say Done, not Save', () => {
    const { getByText, queryByText } = render(SettingsPanel, { initialCategory: 'appearance' });
    expect(getByText('Done')).toBeTruthy();
    expect(queryByText('Save')).toBeNull();
  });
});

describe('SettingsPanel in a wide window', () => {
  const wide = () => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(min-width: 641px)' }));
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('opens on Appearance with the topics beside it, and switches without a Back step', async () => {
    wide();
    const { container } = render(SettingsPanel);
    await tick();
    expect(container.querySelector('.detail-title')!.textContent).toBe('Appearance');
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const privacy = [...container.querySelectorAll('.nav-item')].find(b => b.textContent!.includes('Privacy'))!;
    await fireEvent.click(privacy);
    expect(container.querySelector('.detail-title')!.textContent).toBe('Privacy');
    expect(privacy.getAttribute('aria-current')).toBe('page');
    // No topic is a layer of its own: Escape closes Settings at once.
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(back).toHaveBeenCalledTimes(1);
    await new Promise(r => setTimeout(r, 450));
  });
});

describe('SettingsPanel Escape key', () => {
  // A manager or confirm dialog opened over Settings is its own layer; one
  // Escape must close that layer only, not Settings underneath it too.
  it('does not close while another layer sits on top of it', async () => {
    // closeOnBack's 400ms fallback from an earlier test's close must not
    // unwind this test's layer mid-test.
    await new Promise(r => setTimeout(r, 450));
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    render(SettingsPanel);
    const stateBeforeTop = history.state;
    closeOnBack(vi.fn());

    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(back).not.toHaveBeenCalled();

    window.dispatchEvent(new PopStateEvent('popstate', { state: stateBeforeTop }));
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(back).toHaveBeenCalledTimes(1);
    await new Promise(r => setTimeout(r, 450));
    back.mockRestore();
  });

  // The lock screen can clear the PIN (Forgot PIN?) while this page is open.
  it('the App lock page follows a PIN cleared or set elsewhere', async () => {
    appLock.on = true;
    const { findByText, queryByText } = render(SettingsPanel, { initialCategory: 'security' });
    await findByText('PIN is set');
    appLock.on = false;
    window.dispatchEvent(new Event('offlog:app-lock-changed'));
    await findByText('Set a PIN');
    expect(queryByText('PIN is set')).toBeNull();
  });

  it('backs out of the PIN entry form without closing the whole panel', async () => {
    const { container, getByText, queryByText, getByLabelText } =
      render(SettingsPanel, { initialCategory: 'security' });

    await fireEvent.click(getByText('Set a PIN'));
    expect(getByLabelText(/New PIN/i)).toBeTruthy();

    await fireEvent.keyDown(window, { key: 'Escape' });

    expect(queryByText(/New PIN/i)).toBeNull();
    // Settings itself is still open -- its nav (e.g. the Security tab
    // button) is still in the document, not torn down by a close.
    expect(container.querySelector('.nav-item')).toBeTruthy();
  });
});

// doBackup() is the Back up button's handler. Its options are the whole
// reason a backup is restorable: without `attachments: true, binary: false`
// each attachment serialises as a {stub:true} placeholder with no bytes, and
// PouchDB then rejects the entire restore batch on missing_stub — taking
// every unrelated space, project and task down with one attached file.
describe('SettingsPanel backup export', () => {
  it('exports with attachment bytes inlined, not as stubs', async () => {
    const { container } = render(SettingsPanel, { initialCategory: 'data' });
    const nav = [...container.querySelectorAll('.nav-item')]
      .find(b => /Backup/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
    await fireEvent.click(nav);

    const backup = [...container.querySelectorAll('button')]
      .find(b => b.textContent!.trim() === 'Back up') as HTMLButtonElement;
    expect(backup).toBeTruthy();
    await fireEvent.click(backup);

    expect(vi.mocked(dbDefault.allDocs)).toHaveBeenCalledWith(
      expect.objectContaining({ include_docs: true, attachments: true, binary: false }),
    );
  });
});

// allDocs rows are not guaranteed to carry a doc — a deletion tombstone
// arrives as a row with none. Reading _id off it threw mid-backup, so one
// tombstone could take the whole Back up action down.
describe('SettingsPanel backup with a docless row', () => {
  it('skips a row that carries no doc instead of failing the backup', async () => {
    vi.mocked(dbDefault.allDocs).mockResolvedValueOnce({
      rows: [
        { id: 'task:1', key: 'task:1', value: { rev: '1-a' }, doc: { _id: 'task:1', type: 'task' } },
        { id: 'task:gone', key: 'task:gone', value: { rev: '2-b', deleted: true } }, // no doc
        { id: '_design/x', key: '_design/x', value: { rev: '1-c' }, doc: { _id: '_design/x' } },
      ],
    } as never);

    const { container } = render(SettingsPanel, { initialCategory: 'data' });
    const nav = [...container.querySelectorAll('.nav-item')]
      .find(b => /Backup/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
    await fireEvent.click(nav);
    const backup = [...container.querySelectorAll('button')]
      .find(b => b.textContent!.trim() === 'Back up') as HTMLButtonElement;

    await fireEvent.click(backup);

    // the failure mode was a thrown TypeError surfacing as this toast
    expect(showError).not.toHaveBeenCalled();
  });
});

// handleImport() builds its own <input type=file> and reads the picked file.
// The catch has to report a parse failure rather than let it escape — a
// thrown rejection here would leave the panel silently stuck.
describe('SettingsPanel restore failure', () => {
  it('surfaces a failed import through showError, not only the inline status', async () => {
    vi.mocked(importJSON).mockRejectedValueOnce(new Error('quota exceeded'));
    const real = document.createElement.bind(document);
    let picked: HTMLInputElement | null = null;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = real(tag) as HTMLElement;
      if (tag === 'input') { picked = el as HTMLInputElement; (el as HTMLInputElement).click = () => {}; }
      return el;
    }) as never);

    const { container, findByText } = render(SettingsPanel, { initialCategory: 'data' });
    const nav = [...container.querySelectorAll('.nav-item')]
      .find(b => /Backup/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
    await fireEvent.click(nav);
    const choose = [...container.querySelectorAll('button')]
      .find(b => /Choose backup file/i.test(b.textContent!)) as HTMLButtonElement;
    await fireEvent.click(choose);
    spy.mockRestore();

    const { analyzeImport } = await import('../src/lib/db');
    vi.mocked(analyzeImport).mockReturnValue({ toCreate: 1, toSkip: 0, byType: { space: 0, project: 0, task: 1 } } as never);
    const file = new File(['[{"_id":"task:1","type":"task"}]'], 'ok.json', { type: 'application/json' });
    Object.defineProperty(picked!, 'files', { value: [file], configurable: true });
    await (picked!.onchange as () => Promise<void>)();

    await fireEvent.click(await findByText(/^Restore 1 item$/));
    await new Promise(r => setTimeout(r, 0));

    expect(showError).toHaveBeenCalledWith('Could not restore. Please try again.');
  });

  it('a daily copy opens in the restore preview', async () => {
    autoCopies.list = [{ name: 'offlog-autobackup-2026-10-13T09-00-00-000Z.json', at: '2026-10-13T09:00:00.000Z', bytes: 2048 }];
    autoCopies.read.mockResolvedValueOnce('[{"_id":"task:1","type":"task","project_id":"p"}]');
    const { analyzeImport } = await import('../src/lib/db');
    vi.mocked(analyzeImport).mockReturnValue({ toCreate: 1, toSkip: 0, byType: { space: 0, project: 0, task: 1 } } as never);
    tauri = true;
    try {
      const { container, findByRole, findByText } = render(SettingsPanel, { initialCategory: 'data' });
      const nav = [...container.querySelectorAll('.nav-item')].find(b => /Backup/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
      await fireEvent.click(nav);
      await fireEvent.click(await findByRole('button', { name: /^Restore the copy from / }));
      expect(autoCopies.read).toHaveBeenCalledWith('offlog-autobackup-2026-10-13T09-00-00-000Z.json');
      expect(await findByText(/^Restore 1 item$/)).toBeTruthy();
      // History is never part of a restore, and the preview says so.
      expect(container.ownerDocument.body.textContent).toContain('History is not restored.');
    } finally { autoCopies.list = []; }
  });

  it('a finished restore says how much it restored, and the line stays', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(importJSON).mockResolvedValueOnce({ ok: 3, skipped: 1 });
    const real = document.createElement.bind(document);
    let picked: HTMLInputElement | null = null;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = real(tag) as HTMLElement;
      if (tag === 'input') { picked = el as HTMLInputElement; (el as HTMLInputElement).click = () => {}; }
      return el;
    }) as never);
    try {
      const { container, findByText, getByText } = render(SettingsPanel, { initialCategory: 'data' });
      const nav = [...container.querySelectorAll('.nav-item')]
        .find(b => /Backup/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
      await fireEvent.click(nav);
      const choose = [...container.querySelectorAll('button')]
        .find(b => /Choose backup file/i.test(b.textContent!)) as HTMLButtonElement;
      await fireEvent.click(choose);
      const { analyzeImport } = await import('../src/lib/db');
      vi.mocked(analyzeImport).mockReturnValue({ toCreate: 4, toSkip: 0, byType: { space: 0, project: 0, task: 4 } } as never);
      Object.defineProperty(picked!, 'files', { value: [new File(['[{"_id":"task:1","type":"task"}]'], 'ok.json')], configurable: true });
      await (picked!.onchange as () => Promise<void>)();
      await fireEvent.click(await findByText(/^Restore 4 items$/));
      await findByText('Restored 3 items, 1 skipped');
      await vi.advanceTimersByTimeAsync(10000);
      expect(getByText('Restored 3 items, 1 skipped')).toBeTruthy();
    } finally { spy.mockRestore(); vi.useRealTimers(); }
  });
});

describe('SettingsPanel restore file errors', () => {
  it('reports an unparseable file instead of throwing', async () => {
    const real = document.createElement.bind(document);
    let picked: HTMLInputElement | null = null;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = real(tag) as HTMLElement;
      if (tag === 'input') { picked = el as HTMLInputElement; (el as HTMLInputElement).click = () => {}; }
      return el;
    }) as never);

    const { container } = render(SettingsPanel, { initialCategory: 'data' });
    const nav = [...container.querySelectorAll('.nav-item')]
      .find(b => /Backup/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
    await fireEvent.click(nav);
    const choose = [...container.querySelectorAll('button')]
      .find(b => /Choose backup file/i.test(b.textContent!)) as HTMLButtonElement;
    await fireEvent.click(choose);
    spy.mockRestore();

    expect(picked).toBeTruthy();
    const file = new File(['not json at all'], 'bad.json', { type: 'application/json' });
    Object.defineProperty(picked!, 'files', { value: [file], configurable: true });

    await (picked!.onchange as () => Promise<void>)();
    await new Promise(r => setTimeout(r, 0));

    // Plain language, not a raw JSON.parse SyntaxError -- "Unexpected token"
    // means nothing to someone who just picked the wrong file.
    expect(container.textContent).toContain("doesn't look like an Offlog backup file");
  });
});

// Both loadDeviceLastSeen() and loadConflicts() fire from a bare reactive
// statement the moment the Sync tab is shown, with nothing awaiting or
// catching them -- a real query failure there became an unhandled
// rejection (main.ts's crash net: a generic "Something went wrong" toast,
// with no specific error and no path back to a working state).
describe('SettingsPanel sync tab load failures', () => {
  it('surfaces a specific error instead of an unhandled rejection when the device list fails to load', async () => {
    getDeviceLastSeen.mockRejectedValueOnce(new Error('IDB transaction failed'));
    render(SettingsPanel, { initialCategory: 'sync' });

    await new Promise(r => setTimeout(r, 0));

    expect(showError).toHaveBeenCalledWith('Could not load recent devices. Please try again.');
  });

  it('says when the PC started its sync data fresh, and where the old data is kept', async () => {
    const { syncDataSetAside } = await import('../src/config');
    syncDataSetAside.set('C:/Users/me/AppData/Roaming/com.offlog.app/nyxdb-data.damaged-1791888347');
    const { getByText } = render(SettingsPanel, { initialCategory: 'sync' });
    expect(getByText(/couldn.t open its sync data, so it started it fresh/)).toBeTruthy();
    expect(getByText(/nyxdb-data.damaged-1791888347/)).toBeTruthy();
    syncDataSetAside.set(null);
  });

  it('says how many items from the server were refused', async () => {
    const { syncState } = await import('../src/lib/db');
    (syncState as { rejected: number }).rejected = 2;
    const { getByText } = render(SettingsPanel, { initialCategory: 'sync' });
    expect(getByText(/Refused 2 items from the sync server/)).toBeTruthy();
    (syncState as { rejected: number }).rejected = 0;
  });

  it('resolving the last conflict closes the Resolve conflicts dialog', async () => {
    const { syncState } = await import('../src/lib/db');
    const { confirmRequest } = await import('../src/lib/confirm');
    const doc = { _id: 'task:a', _rev: '2-a', title: 'A', updated_at: '' };
    getConflicts.mockResolvedValueOnce([{ docId: 'task:a', label: 'A', type: 'task', differing: [], versions: [{ rev: '', isCurrent: true, isNewest: true, doc }] }]);
    getConflicts.mockResolvedValue([]);
    (syncState as { conflictCount: number }).conflictCount = 1;
    // setup.ts's animate() stub never finishes, so a closing dialog would stay
    // in the DOM; this one finishes at once.
    const animate = Element.prototype.animate;
    Element.prototype.animate = function () {
      const a = { finished: Promise.resolve(), cancel() {}, finish() {}, play() {}, pause() {}, currentTime: 0, set onfinish(fn: () => void) { queueMicrotask(fn); } };
      return a as unknown as Animation;
    };
    try {
      const { findByText, queryByRole } = render(SettingsPanel, { initialCategory: 'sync' });
      await fireEvent.click(await findByText('Resolve conflicts'));
      await fireEvent.click(await findByText('Keep this'));
      await waitFor(() => expect(get(confirmRequest)).toBeTruthy());
      get(confirmRequest)!.resolve(true);
      await waitFor(() => expect(queryByRole('dialog', { name: 'Resolve conflicts' })).toBeNull());
    } finally { Element.prototype.animate = animate; (syncState as { conflictCount: number }).conflictCount = 0; getConflicts.mockResolvedValue([]); }
  });

  // The name ran into its kind, and every choice was read as just "Keep this".
  it('names each version to keep, and keeps a space before the kind', async () => {
    const { syncState } = await import('../src/lib/db');
    const doc = (source: string) => ({ _id: 'task:a', _rev: '2-a', title: 'Fix roof', source, updated_at: '' });
    getConflicts.mockResolvedValueOnce([{ docId: 'task:a', label: 'Fix roof', type: 'task', differing: [], versions: [
      { rev: '', isCurrent: true, isNewest: true, doc: doc('PC') }, { rev: '2-b', isCurrent: false, isNewest: false, doc: doc('Phone') },
    ] }]);
    (syncState as { conflictCount: number }).conflictCount = 1;
    try {
      const r = render(SettingsPanel, { initialCategory: 'sync' });
      await fireEvent.click(await r.findByText('Resolve conflicts'));
      await r.findByRole('button', { name: 'Keep this: the version from Phone, of Fix roof' });
      r.getByRole('button', { name: 'Keep this: the version from PC, shown now, of Fix roof' });
      const title = r.container.ownerDocument.querySelector('.conflict-item-title')!.textContent!;
      expect(title).toMatch(/^Fix roof \(/);
    } finally { (syncState as { conflictCount: number }).conflictCount = 0; getConflicts.mockResolvedValue([]); }
  });

  it('surfaces a specific error instead of an unhandled rejection when conflicts fail to load', async () => {
    getConflicts.mockRejectedValueOnce(new Error('IDB transaction failed'));
    // loadConflicts() only fires when conflictCount > 0 -- syncState is a
    // plain mutable object read at component init, not a store, so it has
    // to be set before render.
    const { syncState } = await import('../src/lib/db');
    (syncState as { conflictCount: number }).conflictCount = 1;
    render(SettingsPanel, { initialCategory: 'sync' });

    await new Promise(r => setTimeout(r, 0));

    expect(showError).toHaveBeenCalledWith('Could not load sync conflicts. Please try again.');
    (syncState as { conflictCount: number }).conflictCount = 0;
  });

  // loadBreakdown() fires unawaited from onMount on EVERY category, not
  // just Sync -- and again on every single subscribeDb() change event
  // while the panel is open, so this one is the most likely of the four to
  // have been the actual repeat crash.
  it('surfaces a specific error instead of an unhandled rejection when storage breakdown fails to load', async () => {
    getStorageBreakdown.mockRejectedValueOnce(new Error('allDocs failed'));
    render(SettingsPanel, { initialCategory: 'appearance' });

    await new Promise(r => setTimeout(r, 0));

    expect(showError).toHaveBeenCalledWith('Could not load storage usage. Please try again.');
  });

  it('surfaces a specific error instead of an unhandled rejection when auto-backup usage fails to load', async () => {
    getAutoBackupUsage.mockRejectedValueOnce(new Error('readdir failed'));
    render(SettingsPanel, { initialCategory: 'appearance' });

    await new Promise(r => setTimeout(r, 0));

    expect(showError).toHaveBeenCalledWith('Could not load storage usage. Please try again.');
  });

  it('falls back to "Not available" instead of an unhandled rejection when navigator.storage.estimate() rejects', async () => {
    // Object.defineProperty on the real navigator, not vi.stubGlobal -- this
    // component (and jsdom itself) reads other navigator properties too, so
    // replacing the whole global would be a much bigger change than the one
    // property this test actually needs to control.
    const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn().mockRejectedValue(new Error('estimate blocked')) },
      configurable: true,
    });

    const { container } = render(SettingsPanel, { initialCategory: 'data' });
    await new Promise(r => setTimeout(r, 0));

    expect(container.textContent).toContain('Storage info not available');
    expect(showError).not.toHaveBeenCalledWith(expect.stringContaining('storage'));

    if (original) Object.defineProperty(navigator, 'storage', original);
    else delete (navigator as { storage?: unknown }).storage;
  });
});

describe('SettingsPanel Windows shortcut switch', () => {
  const answer = (failSet = false) => invokeTauri.mockImplementation(async (cmd: string) => {
    if (cmd === 'get_global_shortcut_enabled') return true;
    if (cmd === 'set_global_shortcut_enabled' && failSet) throw new Error('registry');
    return undefined;
  });

  it('turns Ctrl+Alt+O off from Advanced', async () => {
    tauri = true;
    answer();
    const { findByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    const toggle = await findByRole('switch', { name: 'Open Offlog with Ctrl+Alt+O from any app' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await fireEvent.click(toggle);
    expect(invokeTauri).toHaveBeenCalledWith('set_global_shortcut_enabled', { quick: false, enabled: false });
    await vi.waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
    const quick = await findByRole('switch', { name: 'Add a task with Ctrl+Alt+N from any app' });
    expect(quick.getAttribute('aria-checked')).toBe('true'); // each on its own
    await fireEvent.click(quick);
    expect(invokeTauri).toHaveBeenCalledWith('set_global_shortcut_enabled', { quick: true, enabled: false });
  });

  it('says so and keeps the switch on when it could not be changed', async () => {
    tauri = true;
    answer(true);
    const { findByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    const toggle = await findByRole('switch', { name: 'Open Offlog with Ctrl+Alt+O from any app' });
    await fireEvent.click(toggle);
    await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('Could not turn the shortcut off. Please try again.'));
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });
});

describe('SettingsPanel Start with Windows', () => {
  const answer = (on: boolean, failSet = false) => invokeTauri.mockImplementation(async (cmd: string) => {
    if (cmd === 'get_start_with_windows') return on;
    if (cmd === 'set_start_with_windows' && failSet) throw new Error('registry');
    return undefined;
  });

  it('shows the login entry as it is and turns it on', async () => {
    tauri = true;
    answer(false);
    const { findByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    const sw = await findByRole('switch', { name: 'Start Offlog with Windows' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    await fireEvent.click(sw);
    expect(invokeTauri).toHaveBeenCalledWith('set_start_with_windows', { enabled: true });
    await vi.waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'));
  });

  it('says so and keeps the switch as it was when it could not be changed', async () => {
    tauri = true;
    answer(true, true);
    const { findByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    const sw = await findByRole('switch', { name: 'Start Offlog with Windows' });
    await vi.waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'));
    await fireEvent.click(sw);
    await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('Could not turn off Start with Windows. Please try again.'));
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });
});

describe('SettingsPanel reduce transparency', () => {
  it('switches glass off and back on', async () => {
    const { getByLabelText } = render(SettingsPanel, { initialCategory: 'appearance' });
    const sw = getByLabelText('Toggle reduce transparency');
    await fireEvent.click(sw);
    expect(setReduceTransparency).toHaveBeenLastCalledWith(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await fireEvent.click(sw);
    expect(setReduceTransparency).toHaveBeenLastCalledWith(false);
  });
});

describe('SettingsPanel Privacy', () => {
  it('lists every limit and copies the full policy address', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { getByText } = render(SettingsPanel, { initialCategory: 'privacy' });
    for (const p of LIMITS) expect(getByText(p.title)).toBeTruthy();
    await fireEvent.click(getByText('Copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(PRIVACY_URL));
    await waitFor(() => getByText('Copied'));
    vi.unstubAllGlobals();
  });

  it('opens the full policy in the browser', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const { getByRole } = render(SettingsPanel, { initialCategory: 'privacy' });
    await fireEvent.click(getByRole('button', { name: 'Open' }));
    expect(open).toHaveBeenCalledWith(PRIVACY_URL, '_blank', 'noopener');
  });

  it('says so when the address cannot be copied', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const { getByText } = render(SettingsPanel, { initialCategory: 'privacy' });
    await fireEvent.click(getByText('Copy'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not copy the address. Please try again.'));
    vi.unstubAllGlobals();
  });
});

describe('SettingsPanel Feedback', () => {
  it('opens GitHub in Windows through the native link command, and the browser elsewhere', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const first = render(SettingsPanel, { initialCategory: 'advanced' });
    await fireEvent.click(first.getByRole('button', { name: 'Open' }));
    expect(open).toHaveBeenCalledWith('https://github.com/hrach-gevorgyan/offlog/issues/new/choose', '_blank', 'noopener');
    first.unmount();
    tauri = true;
    const { getByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    await fireEvent.click(getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(invokeTauri).toHaveBeenCalledWith('open_web_link', { url: 'https://github.com/hrach-gevorgyan/offlog/issues/new/choose' }));
  });

  it('copies the feedback address, and says so when it cannot', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { getByRole, getByText, unmount } = render(SettingsPanel, { initialCategory: 'advanced' });
    expect(getByText('feedback@offlog.io')).toBeTruthy();
    await fireEvent.click(getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('feedback@offlog.io'));
    await waitFor(() => getByRole('button', { name: 'Copied' }));
    unmount();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const second = render(SettingsPanel, { initialCategory: 'advanced' });
    await fireEvent.click(second.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not copy the address. Please try again.'));
  });
});

// The desktop home: one tile per topic with how it stands right now; a tile
// glows only when that topic needs the user.
// A narrow window: the list of topics is a home, and a topic opens over it.
describe('SettingsPanel home', () => {
  beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
  const tile = (c: HTMLElement, label: string) =>
    [...c.querySelectorAll('.nav-item')].find(b => b.querySelector('.tile-label')?.textContent === label) as HTMLButtonElement;
  const status = (c: HTMLElement, label: string) => tile(c, label).querySelector('.tile-status')!.textContent;

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    (syncState as { status: string }).status = 'idle';
    (syncState as { conflictCount?: number }).conflictCount = 0;
    backup.at = null; appLock.on = false;
    (spacesStore as unknown as { set: (v: unknown[]) => void }).set([]);
    (projectsStore as unknown as { set: (v: unknown[]) => void }).set([]);
  });

  it('opens on the tiles, each saying how its topic stands', () => {
    (spacesStore as unknown as { set: (v: unknown[]) => void }).set([{ _id: 'space:a' }, { _id: 'space:b' }]);
    (projectsStore as unknown as { set: (v: unknown[]) => void }).set([{ _id: 'project:a' }]);
    appLock.on = true;
    const { container, getByText } = render(SettingsPanel);
    getByText('Everything here is saved on this device.');
    expect(container.querySelector('.detail-title')).toBeNull();
    expect(status(container, 'Organize')).toBe('2 spaces · 1 project');
    expect(status(container, 'App lock')).toBe('On');
    expect(status(container, 'Appearance')).toBe('System · Monday · 24h');
  });

  // "On" showed while the browser or Windows blocked every reminder.
  it('the Notifications tile says Blocked when the system blocks them', async () => {
    const { permissionState } = await import('../src/lib/notifications');
    (permissionState as unknown as { set: (v: string) => void }).set('denied');
    const r = render(SettingsPanel);
    expect(status(r.container, 'Notifications')).toBe('Blocked');
    (permissionState as unknown as { set: (v: string) => void }).set('default');
  });

  // "Up to date" sat beside an orange count of conflicts, and before any sync.
  it('the Sync tile names waiting conflicts, and says when nothing has synced yet', () => {
    storedUrl = 'http://pc.local:5984/offlog';
    const s = syncState as { conflictCount: number; lastSynced: string | null };
    s.lastSynced = null;
    const first = render(SettingsPanel);
    expect(status(first.container, 'Sync')).toBe('Not synced yet');
    first.unmount();
    s.lastSynced = '2026-12-17T10:00:00.000Z';
    s.conflictCount = 4;
    const later = render(SettingsPanel);
    expect(status(later.container, 'Sync')).toBe('4 conflicts to resolve');
    s.lastSynced = null;
  });

  it('opens a topic with its own line, and Back and Escape return to the tiles', async () => {
    const close = vi.fn();
    const { container, getByText, getByLabelText } = render(SettingsPanel, { props: { onclose: close } } as any);
    await fireEvent.click(tile(container, 'Sync'));
    getByText('Keep your devices in step.');
    await fireEvent.click(getByLabelText('Back to categories'));
    await waitFor(() => expect(container.querySelector('.detail-title')).toBeNull(), { timeout: 3000 });
    await fireEvent.click(tile(container, 'Privacy'));
    getByText('What stays on this device, and what leaves it.');
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.detail-title')).toBeNull(), { timeout: 3000 });
    // Escape on a topic steps back to the tiles; it never closes Settings.
    await new Promise(r => setTimeout(r, 500));
    expect(close).not.toHaveBeenCalled();
  });

  it('a topic opened directly steps back to the tiles on Escape, not out of Settings', async () => {
    await new Promise(r => setTimeout(r, 450));
    const close = vi.fn();
    const { container, getByText } = render(SettingsPanel, { props: { initialCategory: 'sync', onclose: close } } as any);
    getByText('Keep your devices in step.');
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.detail-title')).toBeNull(), { timeout: 3000 });
    await new Promise(r => setTimeout(r, 500));
    expect(close).not.toHaveBeenCalled();
  });

  // Left open overnight, yesterday's time read as today's.
  it('the last backup time gains its day once the day changes', async () => {
    const now = new Date(); now.setHours(10, 0, 0, 0);
    backup.at = now.toISOString();
    const day = get(today);
    const { container } = render(SettingsPanel);
    const label = [...container.querySelectorAll('.tile-label')].find(l => /Backup/.test(l.textContent!))!.textContent!;
    const before = status(container, label);
    const nextDay = new Date(now); nextDay.setDate(now.getDate() + 1);
    (today as unknown as { set: (v: string) => void }).set(localDateStr(nextDay));
    await tick();
    expect(status(container, label)).not.toBe(before);
    expect(status(container, label)).toContain(fmtDay(now));
    (today as unknown as { set: (v: string) => void }).set(day);
  });

  it('glows nothing when every topic is fine', () => {
    backup.at = new Date().toISOString();
    const { container } = render(SettingsPanel);
    expect(container.querySelectorAll('.nav-item.needs')).toHaveLength(0);
  });

  it('glows Sync when it fails or has conflicts', () => {
    (syncState as { status: string }).status = 'error';
    const { container } = render(SettingsPanel);
    expect(tile(container, 'Sync').classList.contains('needs')).toBe(true);
    cleanup();
    (syncState as { status: string }).status = 'idle';
    (syncState as { conflictCount?: number }).conflictCount = 2;
    const second = render(SettingsPanel).container;
    expect(tile(second, 'Sync').classList.contains('needs')).toBe(true);
  });

  it('glows Backup & restore once the last automatic backup is over a week old', () => {
    backup.at = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const { container } = render(SettingsPanel);
    expect(tile(container, 'Backup & restore').classList.contains('needs')).toBe(true);
  });
});

describe('SettingsPanel Connect a phone', () => {
  const offer = { code: 'K7P29XQMR4', name: 'PC', port: 5000, addresses: ['192.168.1.20'] };
  const answer = (f: () => unknown) => invokeTauri.mockImplementation(async (cmd: string) => (cmd === 'generate_pairing_code' ? f() : undefined));
  const asked = () => invokeTauri.mock.calls.filter(c => c[0] === 'generate_pairing_code').length;
  const open = async () => {
    tauri = true;
    const r = render(SettingsPanel, { initialCategory: 'sync' });
    await fireEvent.click(r.getByRole('button', { name: 'Connect a phone' }));
    return r;
  };

  it('opening it shows the QR and the code at once; each opening makes a new one', async () => {
    answer(() => offer);
    const { findByText, findByRole, getByLabelText, getByRole } = await open();
    await findByText('K7P2-9XQM-R4');
    await findByRole('img', { name: 'Pairing QR code' });
    expect(asked()).toBe(1);
    await fireEvent.click(getByLabelText('Close'));
    await fireEvent.click(getByRole('button', { name: 'Connect a phone' }));
    await waitFor(() => expect(asked()).toBe(2));
  });

  it('closing it, or Settings, cancels the code', async () => {
    const canceled = () => invokeTauri.mock.calls.filter(c => c[0] === 'cancel_pairing_code').length;
    answer(() => offer);
    const r = await open();
    await r.findByText('K7P2-9XQM-R4');
    expect(canceled()).toBe(0);
    await fireEvent.click(r.getByLabelText('Close'));
    await waitFor(() => expect(canceled()).toBe(1));
    await fireEvent.click(r.getByRole('button', { name: 'Connect a phone' }));
    await waitFor(() => expect(asked()).toBe(2));
    r.unmount();
    expect(canceled()).toBe(2);
  });

  it('off the network there is only the code to type', async () => {
    answer(() => ({ ...offer, addresses: [] }));
    const { findByText, queryByRole } = await open();
    await findByText('K7P2-9XQM-R4');
    await new Promise(r => setTimeout(r, 30));
    expect(queryByRole('img', { name: 'Pairing QR code' })).toBeNull();
  });

  it('a code that can\'t be made says so, and Try again makes one', async () => {
    let ok = false;
    answer(() => { if (!ok) throw new Error('not ready'); return offer; });
    const { findByText } = await open();
    const again = await findByText('Try again');
    expect(showError).toHaveBeenCalledWith('Could not generate a pairing code. Please try again.');
    ok = true;
    await fireEvent.click(again);
    await findByText('K7P2-9XQM-R4');
  });
});

describe('SettingsPanel storage', () => {
  it('says how much is used and what for, in two short lines', async () => {
    getStorageBreakdown.mockResolvedValue({ activeTasks: 50, archivedTasks: 4, deletedTasks: 9, logEntries: 800, attachmentCount: 1, attachmentBytes: 10 });
    const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ usage: 12.3 * 1048576, quota: 1e12 }) } });
    try {
      const { container } = render(SettingsPanel, { initialCategory: 'data' });
      await vi.waitFor(() => expect([...container.querySelectorAll('.storage-summary span')].map(x => x.textContent)).toEqual(['Using 12.3 MB', '63 tasks · 1 file']));
    } finally {
      if (original) Object.defineProperty(navigator, 'storage', original);
      else delete (navigator as { storage?: unknown }).storage;
    }
  });
});

describe('SettingsPanel small windows and Back', () => {
  // Back with Check and repair open changed the page behind it instead.
  it('Back closes Check and repair, not the page behind it', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const r = render(SettingsPanel, { initialCategory: 'advanced' });
    const below = history.state;
    await fireEvent.click(r.getByText('Check and repair'));
    r.getByRole('dialog', { name: 'Check and repair' });
    await waitFor(() => expect(history.state).not.toEqual(below));
    window.dispatchEvent(new PopStateEvent('popstate', { state: below }));
    // Svelte marks a closing element inert while it fades out.
    const fading = (el: Element | null): boolean => !!el && ((el as HTMLElement).inert || fading(el.parentElement));
    await waitFor(() => expect(fading(r.getByRole('dialog', { name: 'Check and repair' }))).toBe(true));
    expect(r.getAllByText('Check and repair').length).toBeGreaterThan(0);
    back.mockRestore();
  });

  async function setPin(r: ReturnType<typeof render>) {
    await fireEvent.click(r.getByText('Set a PIN'));
    await fireEvent.input(r.getByLabelText('New PIN'), { target: { value: '2580' } });
    await fireEvent.input(r.getByLabelText('Confirm PIN'), { target: { value: '2580' } });
  }

  // The one-time code went for good on a second Back.
  it('Back leaves the new recovery code on screen', async () => {
    const { setAppLockPin } = await import('../src/config');
    vi.mocked(setAppLockPin).mockResolvedValueOnce({ recoveryCode: 'ABCDE-FGHIJ' } as never);
    const r = render(SettingsPanel, { initialCategory: 'security' });
    await setPin(r);
    const below = history.state;
    await fireEvent.click(r.getByText('Save PIN'));
    await r.findByText('ABCDE-FGHIJ');
    await waitFor(() => expect(history.state).not.toEqual(below));
    const depth = history.length;
    window.dispatchEvent(new PopStateEvent('popstate', { state: below }));
    await new Promise(res => setTimeout(res, 0));
    expect(r.getByText('ABCDE-FGHIJ')).toBeTruthy();
    // It stands in the way of the next Back too.
    expect(history.length).toBe(depth + 1);
  });

  it('Enter in the PIN form saves it', async () => {
    const { setAppLockPin } = await import('../src/config');
    vi.mocked(setAppLockPin).mockResolvedValueOnce({} as never);
    const r = render(SettingsPanel, { initialCategory: 'security' });
    await setPin(r);
    await fireEvent.keyDown(r.getByLabelText('Confirm PIN'), { key: 'Enter' });
    await waitFor(() => expect(setAppLockPin).toHaveBeenCalledWith('2580', ''));
  });

  // Typing the PIN twice and pressing Done left the lock off, silently.
  it('Done saves a filled PIN form, or shows its problem and stays open', async () => {
    const { setAppLockPin } = await import('../src/config');
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const r = render(SettingsPanel, { initialCategory: 'security' });
    await fireEvent.click(r.getByText('Set a PIN'));
    await fireEvent.input(r.getByLabelText('New PIN'), { target: { value: '2580' } });
    await fireEvent.input(r.getByLabelText('Confirm PIN'), { target: { value: '2581' } });
    await fireEvent.click(r.getByText('Done'));
    expect(setAppLockPin).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    await fireEvent.input(r.getByLabelText('Confirm PIN'), { target: { value: '2580' } });
    vi.mocked(setAppLockPin).mockResolvedValueOnce({} as never);
    await fireEvent.click(r.getByText('Done'));
    await waitFor(() => expect(setAppLockPin).toHaveBeenCalledWith('2580', ''));
    await waitFor(() => expect(back).toHaveBeenCalled());
    back.mockRestore();
  });
});

describe('SettingsPanel storage used', () => {
  // The phone counted Recycle bin tasks; the PC left them out.
  it('counts every stored task, Recycle bin included, as the phone does', async () => {
    getStorageBreakdown.mockResolvedValue({ activeTasks: 3, archivedTasks: 1, deletedTasks: 2, attachmentCount: 0, attachmentBytes: 0 });
    tauri = true;
    const r = render(SettingsPanel, { initialCategory: 'data' });
    await r.findByText('6 tasks');
    expect(r.getByLabelText('Daily backup')).toBeTruthy();
  });
});

describe('SettingsPanel stop using your own server', () => {
  // The PC had no visible way back; you had to guess to empty the address.
  it('asks, clears the server and its credentials, and restarts', async () => {
    const { confirmRequest } = await import('../src/lib/confirm');
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const r = render(SettingsPanel, { initialCategory: 'advanced' });
    await fireEvent.click(await r.findByText('Stop using it'));
    await waitFor(() => expect(get(confirmRequest)).toBeTruthy());
    get(confirmRequest)!.resolve(true);
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(setSyncCredentials).toHaveBeenCalledWith('', '');
    expect(setSyncUrl).toHaveBeenCalledWith('');
    confirmRequest.set(null);
    back.mockRestore();
  });

  it('is not offered for the built-in server', async () => {
    server.builtIn = true;
    const r = render(SettingsPanel, { initialCategory: 'advanced' });
    await new Promise(res => setTimeout(res, 10));
    expect(r.queryByText('Stop using it')).toBeNull();
  });

  it('a failed credential wipe changes nothing and says so', async () => {
    const { confirmRequest } = await import('../src/lib/confirm');
    setSyncCredentials.mockRejectedValueOnce(new Error('vault'));
    const r = render(SettingsPanel, { initialCategory: 'advanced' });
    await fireEvent.click(await r.findByText('Stop using it'));
    await waitFor(() => expect(get(confirmRequest)).toBeTruthy());
    get(confirmRequest)!.resolve(true);
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not remove the server. Please try again.'));
    expect(setSyncUrl).not.toHaveBeenCalled();
    confirmRequest.set(null);
  });
});

describe('SettingsPanel source code', () => {
  it('opens the source code on GitHub, as the phone does', async () => {
    tauri = true;
    const { getByRole } = render(SettingsPanel, { initialCategory: 'advanced' });
    await fireEvent.click(getByRole('button', { name: 'Open the source code' }));
    await waitFor(() => expect(invokeTauri).toHaveBeenCalledWith('open_web_link', { url: 'https://github.com/hrach-gevorgyan/offlog' }));
  });
});

// The PC said nothing after a backup or a CSV export.
describe('SettingsPanel says where a file went', () => {
  it('names the saved backup and CSV beside their buttons', async () => {
    // The download link's click would start a navigation jsdom leaves pending.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { container, findByText } = render(SettingsPanel, { initialCategory: 'data' });
    const nav = [...container.querySelectorAll('.nav-item')]
      .find(b => /Backup/i.test((b as HTMLElement).textContent!)) as HTMLButtonElement;
    await fireEvent.click(nav);
    const button = (name: string) => [...container.querySelectorAll('button')].find(b => b.textContent!.trim() === name) as HTMLButtonElement;
    await fireEvent.click(button('Back up'));
    expect((await findByText(/^Backup saved as offlog-.*\.json$/)).getAttribute('role')).toBe('status');
    await fireEvent.click(button('Export CSV'));
    expect((await findByText(/^Saved as offlog-tasks-.*\.csv$/)).getAttribute('role')).toBe('status');
    vi.mocked(HTMLAnchorElement.prototype.click).mockRestore();
  });
});
