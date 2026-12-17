import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// store.ts against a fully mocked db/config: the error toast's timing, the
// change-feed debounce, and the rule that the last reload *started* wins over
// one that merely resolved last.
const m = vi.hoisted(() => ({
  getSpaces: vi.fn(), getProjects: vi.fn(), getTasksForProject: vi.fn(),
  putSyncHostRecord: vi.fn(), startSync: vi.fn(), syncNow: vi.fn(),
  subscribeCb: null as null | (() => void),
  order: [] as string[],
  sidecar: false,
  syncState: { rehomed: 0, listeners: new Set<() => void>() },
}));
vi.mock('../src/lib/db', () => ({
  getSpaces: () => m.getSpaces(),
  getProjects: () => m.getProjects(),
  getTasksForProject: (id: string) => m.getTasksForProject(id),
  seedIfEmpty: async () => { m.order.push('seed'); },
  // Never settles: startup must not wait for the History index.
  initIndexes: () => { m.order.push('indexes'); return new Promise<void>(() => {}); },
  startSync: () => { m.order.push('startSync'); return m.startSync(); },
  subscribe: (cb: () => void) => { m.subscribeCb = cb; },
  maybePruneOldLogs: () => {}, maybePruneOldDeletedTasks: () => {},
  scanAtStart: () => {},
  putSyncHostRecord: (id: string, name: string) => m.putSyncHostRecord(id, name),
  syncNow: () => m.syncNow(),
  syncState: m.syncState,
}));
vi.mock('../src/lib/notifications', () => ({
  rescheduleAll: async () => {}, initNotificationListeners: async () => {}, checkPermission: () => {},
}));
vi.mock('../src/config', () => ({
  initTauriSyncDefaults: async () => { m.order.push('tauriDefaults'); },
  initDeviceName: async () => { m.order.push('deviceName'); },
  checkForOtherHosts: async () => {}, watchSyncDataSetAside: async () => {},
  isNativePlatform: () => true, isTauri: () => false, isSyncEnabled: () => false,
  syncsWithOwnSidecar: () => m.sidecar,
  getDeviceId: () => 'dev-1', getDeviceName: () => 'Desk PC',
}));
vi.mock('../src/lib/discovery', () => ({ watchForHost: async () => {} }));
vi.mock('../src/lib/autoBackup', () => ({ runAutoBackupIfDue: async () => {} }));
vi.mock('../src/lib/todayWidget', () => ({ updateTodayWidget: async () => {} }));
vi.mock('../src/lib/focusSync', () => ({ startFocusSync: () => {} }));
vi.mock('../src/lib/focusCard', () => ({ startFocusCard: async () => {} }));
vi.mock('../src/lib/localNetwork', () => ({ offerLan: async () => {}, watchLan: () => {} }));

import * as store from '../src/lib/store';

function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const flush = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => {
  m.getSpaces.mockReset().mockResolvedValue([{ _id: 'space:a' }]);
  m.getProjects.mockReset().mockResolvedValue([{ _id: 'project:1', name: 'One' }]);
  m.getTasksForProject.mockReset().mockResolvedValue([]);
  m.putSyncHostRecord.mockReset().mockResolvedValue(undefined);
  m.startSync.mockReset().mockResolvedValue(undefined);
  m.order = [];
  m.sidecar = false;
});
afterEach(() => { vi.useRealTimers(); });

describe('showError', () => {
  it('shows the message for four seconds; a newer one restarts the clock', () => {
    vi.useFakeTimers();
    store.showError('Could not save. Please try again.');
    expect(get(store.errorToast)).toBe('Could not save. Please try again.');
    vi.advanceTimersByTime(3000);
    store.showError('Could not move. Please try again.');
    vi.advanceTimersByTime(3000);
    expect(get(store.errorToast)).toBe('Could not move. Please try again.');
    vi.advanceTimersByTime(1001);
    expect(get(store.errorToast)).toBe('');
  });

  // A two-sentence error was gone before it could be read.
  it('a long message stays long enough to read', () => {
    vi.useFakeTimers();
    const long = 'Could not save the note: the task was deleted on another device. The note is copied, so you can paste it elsewhere.';
    store.showError(long);
    vi.advanceTimersByTime(6000);
    expect(get(store.errorToast)).toBe(long);
    vi.advanceTimersByTime(6100);
    expect(get(store.errorToast)).toBe('');
  });
});

describe('announceSyncHost', () => {
  it('writes the host record with this device id and name only when hosting sync', async () => {
    store.announceSyncHost();
    expect(m.putSyncHostRecord).not.toHaveBeenCalled();
    m.sidecar = true;
    store.announceSyncHost();
    expect(m.putSyncHostRecord).toHaveBeenCalledWith('dev-1', 'Desk PC');
  });

  it('a failed host record write shows nothing', async () => {
    m.sidecar = true;
    m.putSyncHostRecord.mockRejectedValue(new Error('x'));
    store.announceSyncHost();
    await flush();
    expect(get(store.errorToast)).toBe('');
  });
});

describe('the active project', () => {
  it('is persisted and its tasks are loaded on switch', async () => {
    m.getTasksForProject.mockResolvedValue([{ _id: 'task:1', project_id: 'project:2' }, { _id: 'task:x', project_id: 'project:other' }]);
    store.activeProjectId.set('project:2');
    expect(localStorage.getItem('activeProjectId')).toBe('project:2');
    await vi.waitFor(() => expect(get(store.projectTasks).map(t => t._id)).toEqual(['task:1']));
    expect(m.getTasksForProject).toHaveBeenCalledWith('project:2');
  });

  it('a failed load on switch is surfaced', async () => {
    m.getTasksForProject.mockRejectedValue(new Error('x'));
    store.activeProjectId.set('project:3');
    await vi.waitFor(() => expect(get(store.errorToast)).toBe('Could not load this project. Please try again.'));
  });

  it('a slow earlier reloadTasks never overwrites a newer one', async () => {
    store.activeProjectId.set('project:9');
    await flush();
    const slow = deferred<unknown[]>();
    m.getTasksForProject.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([{ _id: 'task:new', project_id: 'project:9' }]);
    const a = store.reloadTasks();
    await store.reloadTasks();
    slow.resolve([{ _id: 'task:stale', project_id: 'project:9' }]);
    await a;
    expect(get(store.projectTasks).map(t => t._id)).toEqual(['task:new']);
  });
});

describe('init and the change feed', () => {
  it('sync starts only after the Tauri defaults and device name are known, and after the first load', async () => {
    await store.init();
    const at = (s: string) => m.order.indexOf(s);
    expect(at('tauriDefaults')).toBeGreaterThan(-1);
    expect(at('tauriDefaults')).toBeLessThan(at('deviceName'));
    expect(at('deviceName')).toBeLessThan(at('startSync'));
    expect(get(store.projects)).toEqual([{ _id: 'project:1', name: 'One' }]);
    expect(get(store.spaces)).toEqual([{ _id: 'space:a' }]);
  });

  it('finishes without building the History index, which starts later when idle', async () => {
    await store.init();
    expect(m.order).not.toContain('indexes');
    expect(get(store.projects)).toEqual([{ _id: 'project:1', name: 'One' }]);
    vi.useFakeTimers();
    store.buildIndexesWhenIdle();
    expect(m.order).not.toContain('indexes');
    vi.advanceTimersByTime(1500);
    expect(m.order).toContain('indexes');
  });

  it('says once when tasks of a project deleted elsewhere were moved to Unsorted', async () => {
    if (!m.syncState.listeners.size) await store.init();
    m.syncState.rehomed += 2;
    m.syncState.listeners.forEach(f => f());
    expect(get(store.errorToast)).toBe('2 tasks from a project deleted on another device were moved to Unsorted.');
    store.errorToast.set('');
    m.syncState.listeners.forEach(f => f());
    expect(get(store.errorToast)).toBe('');
  });

  it('a burst of change events reloads once', async () => {
    if (!m.subscribeCb) await store.init();
    vi.useFakeTimers();
    const before = m.getSpaces.mock.calls.length;
    for (let i = 0; i < 50; i++) m.subscribeCb!();
    await vi.advanceTimersByTimeAsync(119);
    expect(m.getSpaces.mock.calls.length).toBe(before);
    await vi.advanceTimersByTimeAsync(5);
    expect(m.getSpaces.mock.calls.length).toBe(before + 1);
  });

  it('a reload superseded while in flight leaves the newer data in place', async () => {
    if (!m.subscribeCb) await store.init();
    vi.useFakeTimers();
    const slow = deferred<unknown[]>();
    m.getProjects.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([{ _id: 'project:fresh' }]);
    m.subscribeCb!();
    await vi.advanceTimersByTimeAsync(130);
    m.subscribeCb!();
    await vi.advanceTimersByTimeAsync(130);
    expect(get(store.projects)).toEqual([{ _id: 'project:fresh' }]);
    slow.resolve([{ _id: 'project:stale' }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(get(store.projects)).toEqual([{ _id: 'project:fresh' }]);
  });
});
