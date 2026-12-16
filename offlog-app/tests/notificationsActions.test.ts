import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// Reminder actions and permission reads on Android, against a mocked
// LocalNotifications plugin and a mocked db: each action button writes the
// exact update, and a failed write is surfaced instead of swallowed.
const ln = vi.hoisted(() => ({
  display: 'granted' as string,
  requestDisplay: 'granted' as string,
  exact: 'granted' as string,
  listeners: {} as Record<string, (a: unknown) => void>,
  requestThrows: false,
  changeThrows: false,
}));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkExactNotificationSetting: async () => ({ exact_alarm: ln.exact }),
    changeExactNotificationSetting: async () => { if (ln.changeThrows) throw new Error('x'); return { exact_alarm: ln.exact }; },
    checkPermissions: async () => ({ display: ln.display }),
    requestPermissions: async () => { if (ln.requestThrows) throw new Error('x'); return { display: ln.requestDisplay }; },
    createChannel: async () => {},
    registerActionTypes: async () => {},
    getPending: async () => ({ notifications: [] }),
    cancel: async () => {},
    schedule: async () => ({ notifications: [] }),
    addListener: (name: string, cb: (a: unknown) => void) => { ln.listeners[name] = cb; },
  },
}));
const dbm = vi.hoisted(() => ({
  get: vi.fn(),
  getTaskById: vi.fn(),
  updateTask: vi.fn(),
}));
const settings = vi.hoisted(() => ({ open: vi.fn(async () => {}), notShown: false }));
vi.mock('../src/lib/localNetwork', () => ({ openAppSettings: () => settings.open(), wasNotShown: () => settings.notShown }));
vi.mock('../src/lib/db', () => ({
  default: { get: (id: string) => dbm.get(id) },
  getAllActiveTasksWithReminders: async () => [],
  updateTask: (...a: unknown[]) => dbm.updateTask(...a),
  getTaskById: (id: string) => dbm.getTaskById(id),
  clearReminderIfUnchanged: vi.fn(),
}));

async function load() {
  vi.resetModules();
  return import('../src/lib/notifications');
}
const project = { _id: 'project:p', columns: [{ id: 'c1', name: 'To do' }, { id: 'c9', name: 'Done' }] };
const act = (actionId: string, extra: unknown) => ln.listeners.localNotificationActionPerformed({ actionId, notification: { extra } });

beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  ln.display = 'granted'; ln.requestDisplay = 'granted'; ln.exact = 'granted'; ln.listeners = {};
  ln.requestThrows = false; ln.changeThrows = false;
  dbm.get.mockReset().mockResolvedValue(project);
  dbm.getTaskById.mockReset();
  dbm.updateTask.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
});
afterEach(() => { delete (window as { Capacitor?: unknown }).Capacitor; });

describe('reminder action buttons (Android)', () => {
  it('Done moves the task to the last status and clears its reminder', async () => {
    const n = await load();
    await n.initNotificationListeners();
    dbm.getTaskById.mockResolvedValue({ _id: 'task:1', project_id: 'project:p', reminder_at: '2026-01-01T09:00:00.000Z' });
    act('done', { taskId: 'task:1' });
    await vi.waitFor(() => expect(dbm.updateTask).toHaveBeenCalled());
    expect(dbm.get).toHaveBeenCalledWith('project:p');
    expect(dbm.updateTask).toHaveBeenCalledWith('task:1', { column_id: 'c9', reminder_at: null });
  });

  it.each(['done', 'snooze', 'tomorrow'])('%s on an old reminder of a repeating task leaves the next turn alone', async action => {
    const n = await load();
    await n.initNotificationListeners();
    dbm.getTaskById.mockResolvedValue({ _id: 'task:1', project_id: 'project:p', recurrence: 'daily', due_date: '2026-12-15' });
    act(action, { taskId: 'task:1', due: '2026-12-14' });
    await new Promise(r => setTimeout(r, 20));
    expect(dbm.updateTask).not.toHaveBeenCalled();
    act(action, { taskId: 'task:1', due: '2026-12-15' });
    await vi.waitFor(() => expect(dbm.updateTask).toHaveBeenCalledTimes(1));
  });

  it('Done on a repeating task keeps its reminder, so the next one derives from it', async () => {
    const n = await load();
    await n.initNotificationListeners();
    dbm.getTaskById.mockResolvedValue({ _id: 'task:1', project_id: 'project:p', recurrence: 'weekly' });
    act('done', { taskId: 'task:1' });
    await vi.waitFor(() => expect(dbm.updateTask).toHaveBeenCalled());
    expect(dbm.updateTask).toHaveBeenCalledWith('task:1', { column_id: 'c9' });
  });

  it('Done on a task that no longer exists writes nothing', async () => {
    const n = await load();
    await n.initNotificationListeners();
    dbm.getTaskById.mockResolvedValue(null);
    act('done', { taskId: 'task:gone' });
    await vi.waitFor(() => expect(dbm.getTaskById).toHaveBeenCalledWith('task:gone'));
    await new Promise(r => setTimeout(r, 0));
    expect(dbm.updateTask).not.toHaveBeenCalled();
    expect(get(n.notificationActionError)).toBe('');
  });

  it('a failed Done write is surfaced', async () => {
    const n = await load();
    await n.initNotificationListeners();
    dbm.getTaskById.mockResolvedValue({ _id: 'task:1', project_id: 'project:p' });
    dbm.updateTask.mockRejectedValue(new Error('conflict'));
    act('done', { taskId: 'task:1' });
    await vi.waitFor(() => expect(get(n.notificationActionError)).toBe('Could not mark that task done. Please try again.'));
  });

  it('Snooze 1h rings an hour from now and remembers the time it was first set for', async () => {
    const n = await load();
    await n.initNotificationListeners();
    dbm.getTaskById.mockResolvedValue({ _id: 'task:1', project_id: 'project:p', reminder_at: '2026-01-01T09:00:00.000Z' });
    const before = Date.now();
    act('snooze', { taskId: 'task:1' });
    await vi.waitFor(() => expect(dbm.updateTask).toHaveBeenCalled());
    const [id, patch] = dbm.updateTask.mock.calls[0];
    expect(id).toBe('task:1');
    expect(patch.snoozed_from).toBe('2026-01-01T09:00:00.000Z');
    const delta = new Date(patch.reminder_at).getTime() - before;
    expect(delta).toBeGreaterThanOrEqual(3600e3 - 1000);
    expect(delta).toBeLessThan(3600e3 + 5000);
  });

  it('a failed Snooze write is surfaced', async () => {
    const n = await load();
    await n.initNotificationListeners();
    dbm.getTaskById.mockResolvedValue({ _id: 'task:1', project_id: 'project:p', reminder_at: '2026-01-01T09:00:00.000Z' });
    dbm.updateTask.mockRejectedValue(new Error('x'));
    act('tomorrow', { taskId: 'task:1' });
    await vi.waitFor(() => expect(get(n.notificationActionError)).toBe('Could not snooze that reminder. Please try again.'));
  });

  it('a plain tap opens the task; a notification without a task id does nothing', async () => {
    const n = await load();
    await n.initNotificationListeners();
    act('tap', {});
    act('tap', undefined);
    expect(get(n.pendingOpenTaskId)).toBe(null);
    act('tap', { taskId: 'task:7' });
    expect(get(n.pendingOpenTaskId)).toBe('task:7');
    expect(dbm.getTaskById).not.toHaveBeenCalled();
  });
});

describe('permission reads (Android)', () => {
  it('maps the plugin display state; "prompt" reads as not asked, never Blocked', async () => {
    for (const [display, want] of [['granted', 'granted'], ['denied', 'denied'], ['prompt', 'default'], ['prompt-with-rationale', 'default']]) {
      ln.requestDisplay = display;
      const n = await load();
      expect(await n.requestPermission()).toBe(want);
      expect(get(n.permissionState)).toBe(want);
    }
  });

  it('a question Android no longer shows opens its settings; a fresh refusal does not', async () => {
    const n = await load();
    settings.open.mockClear();
    for (const [display, notShown, opens] of [['denied', false, 0], ['granted', true, 0], ['denied', true, 1]] as const) {
      ln.requestDisplay = display; settings.notShown = notShown;
      await n.requestPermission();
      expect(settings.open, `${display} ${notShown}`).toHaveBeenCalledTimes(opens);
    }
  });

  it('a plugin error while asking reads as denied', async () => {
    ln.requestThrows = true;
    const n = await load();
    expect(await n.requestPermission()).toBe('denied');
    expect(get(n.permissionState)).toBe('denied');
  });

  it('a plugin error while opening the exact-alarm page reads as denied', async () => {
    ln.changeThrows = true;
    const n = await load();
    n.exactAlarmState.set('granted');
    await n.requestExactAlarmPermission();
    expect(get(n.exactAlarmState)).toBe('denied');
  });

  it('listeners setup reads both grants', async () => {
    ln.display = 'denied'; ln.exact = 'denied';
    const n = await load();
    await n.initNotificationListeners();
    expect(get(n.permissionState)).toBe('denied');
    expect(get(n.exactAlarmState)).toBe('denied');
  });

  it('checkPermission leaves native to the listeners setup', async () => {
    const n = await load();
    n.permissionState.set('default');
    n.checkPermission();
    expect(get(n.permissionState)).toBe('default');
  });
});
