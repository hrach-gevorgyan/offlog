import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// Native reminder scheduling against a mocked LocalNotifications plugin: the
// plugin opens the system "Alarms & reminders" page by itself whenever an
// exact alarm is requested without the grant, so the request must follow it.
const ln = vi.hoisted(() => ({
  exact: 'denied' as 'granted' | 'denied',
  schedule: vi.fn(),
  cancel: vi.fn(),
  pending: [] as { id: number; extra: unknown }[],
}));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkExactNotificationSetting: async () => ({ exact_alarm: ln.exact }),
    changeExactNotificationSetting: async () => { ln.exact = 'granted'; return { exact_alarm: 'granted' }; },
    checkPermissions: async () => ({ display: 'granted' }),
    createChannel: async () => {},
    registerActionTypes: async () => {},
    getPending: async () => ({ notifications: ln.pending }),
    cancel: (...a: unknown[]) => ln.cancel(...a),
    schedule: (...a: unknown[]) => ln.schedule(...a),
  },
}));
const tasks = vi.hoisted(() => ({ list: [] as { _id: string; title: string; reminder_at: string }[] }));
vi.mock('../src/lib/localNetwork', () => ({ openAppSettings: vi.fn(), wasNotShown: () => false }));
vi.mock('../src/lib/db', () => ({
  default: {},
  getAllActiveTasksWithReminders: async () => tasks.list,
  updateTask: vi.fn(), getTaskById: vi.fn(),
}));

const soon = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();

async function load() {
  vi.resetModules();
  return import('../src/lib/notifications');
}

beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  ln.schedule.mockReset().mockResolvedValue({ notifications: [] });
  tasks.list = [{ _id: 'task:a', title: 'A', reminder_at: soon(2) }];
  localStorage.clear();
});
afterEach(() => { delete (window as { Capacitor?: unknown }).Capacitor; });

describe('native reminders and exact alarms', () => {
  it('without the grant: schedules inexact, so the plugin never opens the system page', async () => {
    ln.exact = 'denied';
    const n = await load();
    await n.rescheduleAll();
    const sent = ln.schedule.mock.calls[0][0].notifications;
    expect(sent).toHaveLength(1);
    expect(sent[0].isExactNotification).toBe(false);
    expect((sent[0] as { schedule?: { allowWhileIdle?: boolean } }).schedule?.allowWhileIdle).toBe(true); // else a sleeping phone stays silent
  });

  it('granting from Make exact re-arms the reminders already set as exact', async () => {
    ln.exact = 'denied';
    const n = await load();
    await n.rescheduleAll();
    ln.schedule.mockClear();
    await n.requestExactAlarmPermission();
    expect(ln.schedule).toHaveBeenCalled();
    expect(ln.schedule.mock.calls.at(-1)![0].notifications[0].isExactNotification).toBe(true);
  });

  it('with the grant: schedules exact', async () => {
    ln.exact = 'granted';
    const n = await load();
    await n.rescheduleAll();
    expect(ln.schedule.mock.calls[0][0].notifications[0].isExactNotification).toBe(true);
  });

  it('nudges once when a reminder is newly set without the grant; reminders present at launch do not', async () => {
    ln.exact = 'denied';
    const n = await load();
    await n.rescheduleAll(); // launch: task:a already had its reminder
    expect(get(n.exactAlarmNudge)).toBe(0);
    tasks.list = [...tasks.list, { _id: 'task:b', title: 'B', reminder_at: soon(3) }];
    await n.rescheduleAll();
    expect(get(n.exactAlarmNudge)).toBe(1);
    tasks.list = [...tasks.list, { _id: 'task:c', title: 'C', reminder_at: soon(4) }];
    await n.rescheduleAll();
    expect(get(n.exactAlarmNudge)).toBe(1);
  });

  it('no nudge when exact alarms are allowed', async () => {
    ln.exact = 'granted';
    const n = await load();
    await n.rescheduleAll();
    tasks.list = [...tasks.list, { _id: 'task:b', title: 'B', reminder_at: soon(3) }];
    await n.rescheduleAll();
    expect(get(n.exactAlarmNudge)).toBe(0);
  });

  it('a grant that changed while away re-arms every reminder', async () => {
    ln.exact = 'denied';
    const n = await load();
    await n.rescheduleAll();
    ln.schedule.mockClear();
    ln.exact = 'granted';
    await n.recheckGrants();
    expect(ln.schedule.mock.calls[0][0].notifications[0].isExactNotification).toBe(true);
    ln.schedule.mockClear();
    await n.recheckGrants(); // unchanged: nothing to redo
    expect(ln.schedule).not.toHaveBeenCalled();
  });
});

describe('a reminder that is due but has not rung', () => {
  afterEach(() => { vi.useRealTimers(); ln.pending = []; ln.cancel.mockReset(); });
  const at = (h: number, m = 0) => new Date(2026, 5, 10, h, m);

  it('held by quiet hours, it is armed again for their end', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: at(23, 30) });
    localStorage.setItem('offlog_quiet_hours', JSON.stringify({ enabled: true, start: '22:00', end: '07:00' }));
    tasks.list = [{ _id: 'task:a', title: 'A', reminder_at: at(23).toISOString() }];
    const n = await load();
    const { setQuietHours } = await import('../src/config');
    setQuietHours({ enabled: true, start: '22:00', end: '07:00' });
    await n.rescheduleAll();
    expect(ln.schedule.mock.calls[0][0].notifications[0].schedule.at).toEqual(new Date(2026, 5, 11, 7));
  });

  it('an alarm Android runs late with is neither cancelled nor armed twice; one rung long ago stays while its task waits', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: at(12) });
    tasks.list = [{ _id: 'task:a', title: 'A', reminder_at: at(12, 30).toISOString() }];
    const n = await load();
    await n.rescheduleAll();
    const armed = ln.schedule.mock.calls[0][0].notifications[0];
    ln.pending = [armed];
    ln.schedule.mockClear();
    vi.setSystemTime(at(12, 33));
    await n.rescheduleAll();
    expect(ln.cancel).not.toHaveBeenCalled();
    expect(ln.schedule).not.toHaveBeenCalled();
    // Cancelling a rung one keeps it listed while it is shown, so every pass
    // re-armed every alarm; it goes when its task is done (notificationsNativePass).
    vi.setSystemTime(at(14));
    await n.rescheduleAll();
    expect(ln.cancel).not.toHaveBeenCalled();
    expect(ln.schedule).not.toHaveBeenCalled();
  });
});
