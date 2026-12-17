import { beforeAll, describe, expect, it, vi } from 'vitest';

// Everything init() starts, each named: removing one start-up call (reminders,
// finding the PC, the hourly backup, the wake watch, the widget) is invisible
// in daily use until the day it was needed.
const m = vi.hoisted(() => {
  const f = () => vi.fn(async () => {});
  return {
    seedIfEmpty: f(), startSync: f(), subscribe: vi.fn(), scanAtStart: vi.fn(), putSyncHostRecord: f(),
    syncNow: f(), maybePruneOldLogs: vi.fn(), maybePruneOldDeletedTasks: vi.fn(),
    rescheduleAll: f(), initNotificationListeners: f(), checkPermission: vi.fn(),
    initTauriSyncDefaults: f(), initDeviceName: f(), checkForOtherHosts: f(), watchSyncDataSetAside: f(),
    watchForHost: f(), offerLan: f(), watchLan: vi.fn(), runAutoBackupIfDue: f(), updateTodayWidget: f(),
    startFocusSync: vi.fn(), startFocusCard: f(),
    syncState: { rehomed: 0, listeners: new Set<() => void>() },
  };
});
vi.mock('../src/lib/db', () => ({
  getSpaces: async () => [{ _id: 'space:a' }], getProjects: async () => [], getTasksForProject: async () => [],
  initIndexes: async () => {},
  seedIfEmpty: m.seedIfEmpty, startSync: m.startSync, subscribe: m.subscribe, scanAtStart: m.scanAtStart,
  putSyncHostRecord: m.putSyncHostRecord, syncNow: m.syncNow, syncState: m.syncState,
  maybePruneOldLogs: m.maybePruneOldLogs, maybePruneOldDeletedTasks: m.maybePruneOldDeletedTasks,
}));
vi.mock('../src/lib/notifications', () => ({
  rescheduleAll: m.rescheduleAll, initNotificationListeners: m.initNotificationListeners, checkPermission: m.checkPermission,
}));
vi.mock('../src/config', () => ({
  initTauriSyncDefaults: m.initTauriSyncDefaults, initDeviceName: m.initDeviceName,
  checkForOtherHosts: m.checkForOtherHosts, watchSyncDataSetAside: m.watchSyncDataSetAside,
  isNativePlatform: () => false, isTauri: () => false, isSyncEnabled: () => true,
  syncsWithOwnSidecar: () => true, getDeviceId: () => 'dev-1', getDeviceName: () => 'Desk PC',
}));
vi.mock('../src/lib/discovery', () => ({ watchForHost: m.watchForHost }));
vi.mock('../src/lib/localNetwork', () => ({ offerLan: m.offerLan, watchLan: m.watchLan }));
vi.mock('../src/lib/autoBackup', () => ({ runAutoBackupIfDue: m.runAutoBackupIfDue }));
vi.mock('../src/lib/todayWidget', () => ({ updateTodayWidget: m.updateTodayWidget }));
vi.mock('../src/lib/focusSync', () => ({ startFocusSync: m.startFocusSync }));
vi.mock('../src/lib/focusCard', () => ({ startFocusCard: m.startFocusCard }));

import { init } from '../src/lib/store';

const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  vi.useFakeTimers();
  await init();
  await vi.advanceTimersByTimeAsync(0);
  for (const [k, v] of Object.entries(m)) if (vi.isMockFunction(v)) atStart[k] = v.mock.calls.slice();
});
// Vitest clears mock calls before each test, so the start-up calls are kept here.
const atStart: Record<string, unknown[][]> = {};
const started = (k: keyof typeof m) => atStart[k] ?? [];
const ran = (k: keyof typeof m) => expect(started(k).length, k).toBeGreaterThan(0);

describe('init starts everything once', () => {
  it('data, name and sync', () => {
    ran('seedIfEmpty');
    ran('initTauriSyncDefaults');
    ran('initDeviceName');
    expect(started('putSyncHostRecord')).toContainEqual(['dev-1', 'Desk PC']);
    ran('scanAtStart');
    ran('startSync');
    expect(started('subscribe')).toContainEqual([expect.any(Function)]);
    ran('watchSyncDataSetAside');
    expect(m.syncState.listeners.size).toBe(1);
  });

  it('finding the PC and the home network', () => {
    ran('watchForHost');
    ran('watchLan');
    ran('offerLan');
  });

  it('reminders, the widget and Focus', () => {
    ran('rescheduleAll');
    expect(started('updateTodayWidget')).toContainEqual([[{ _id: 'space:a' }]]);
    ran('checkPermission');
    ran('initNotificationListeners');
    expect(started('startFocusSync')).toContainEqual([expect.any(Function)]);
    ran('startFocusCard');
  });

  it('housekeeping at start', () => {
    ran('maybePruneOldLogs');
    ran('maybePruneOldDeletedTasks');
    ran('runAutoBackupIfDue');
  });
});

describe('after start', () => {
  it('a synced change re-arms reminders and refreshes the widget', async () => {
    const onChange = started('subscribe')[0][0] as () => void;
    onChange();
    await vi.advanceTimersByTimeAsync(200);
    expect(m.rescheduleAll).toHaveBeenCalledTimes(1);
    expect(m.updateTodayWidget).toHaveBeenCalledTimes(1);
  });

  it('looks for other sync hosts at 4 and 10 seconds', async () => {
    await vi.advanceTimersByTimeAsync(10_000);
    expect(m.checkForOtherHosts).toHaveBeenCalledTimes(2);
  });

  it('runs housekeeping every hour', async () => {
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(m.runAutoBackupIfDue).toHaveBeenCalledTimes(1);
    expect(m.maybePruneOldLogs).toHaveBeenCalledTimes(1);
    expect(m.maybePruneOldDeletedTasks).toHaveBeenCalledTimes(1);
  });

  it('after a sleep, re-arms reminders and syncs', async () => {
    vi.setSystemTime(Date.now() + 3 * HOUR);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(m.syncNow).toHaveBeenCalledTimes(1);
    ran('rescheduleAll');
  });
});
