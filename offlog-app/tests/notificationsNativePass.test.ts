import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Android's reminder pass runs after every local write and sync batch. It
// must do the channel setup once per session and leave the alarms alone when
// nothing about them changed, yet still re-arm on any real change. The mocked
// plugin keeps a pending list the way Android does: schedule adds, cancel removes.
const ln = vi.hoisted(() => ({
  pending: new Map<number, { id: number; extra?: { at?: number } }>(),
  display: 'granted',
  createChannel: vi.fn(), registerActionTypes: vi.fn(), getPending: vi.fn(),
  cancel: vi.fn(), schedule: vi.fn(), checkPermissions: vi.fn(),
  delivered: [] as { id: number; title: string; body: string }[],
  removeDelivered: vi.fn(),
}));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkExactNotificationSetting: async () => ({ exact_alarm: 'granted' }),
    createChannel: (...a: unknown[]) => ln.createChannel(...a),
    registerActionTypes: (...a: unknown[]) => ln.registerActionTypes(...a),
    getPending: () => ln.getPending(),
    cancel: (...a: unknown[]) => ln.cancel(...a),
    schedule: (...a: unknown[]) => ln.schedule(...a),
    checkPermissions: () => ln.checkPermissions(),
    getDeliveredNotifications: async () => ({ notifications: ln.delivered }),
    removeDeliveredNotifications: (...a: unknown[]) => ln.removeDelivered(...a),
    addListener: () => {},
  },
}));
const tasks = vi.hoisted(() => ({ list: [] as { _id: string; title: string; reminder_at: string; due_date?: string | null }[] }));
vi.mock('../src/lib/localNetwork', () => ({ openAppSettings: vi.fn(), wasNotShown: () => false }));
vi.mock('../src/lib/db', () => ({
  default: {},
  getAllActiveTasksWithReminders: async () => tasks.list,
  updateTask: vi.fn(), getTaskById: vi.fn(), clearReminderIfUnchanged: vi.fn(),
}));

const soon = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
type Sent = { id: number; extra: { taskId: string; at: number }; title: string };
const scheduled = (): Sent[] => ln.schedule.mock.calls.flatMap(c => (c[0] as { notifications: Sent[] }).notifications);

async function load() {
  vi.resetModules();
  return import('../src/lib/notifications');
}

beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  ln.pending.clear();
  ln.display = 'granted';
  ln.createChannel.mockReset().mockResolvedValue(undefined);
  ln.registerActionTypes.mockReset().mockResolvedValue(undefined);
  ln.getPending.mockReset().mockImplementation(async () => ({ notifications: [...ln.pending.values()] }));
  ln.cancel.mockReset().mockImplementation(async ({ notifications }: { notifications: { id: number }[] }) => {
    for (const n of notifications) ln.pending.delete(n.id);
  });
  ln.schedule.mockReset().mockImplementation(async ({ notifications }: { notifications: Sent[] }) => {
    for (const n of notifications) ln.pending.set(n.id, n);
    return { notifications: [] };
  });
  ln.checkPermissions.mockReset().mockImplementation(async () => ({ display: ln.display }));
  ln.delivered = [];
  ln.removeDelivered.mockReset().mockResolvedValue(undefined);
  tasks.list = [
    { _id: 'task:a', title: 'A', reminder_at: soon(2) },
    { _id: 'task:b', title: 'B', reminder_at: soon(3) },
  ];
  localStorage.clear();
});
afterEach(() => { delete (window as { Capacitor?: unknown }).Capacitor; vi.useRealTimers(); });

function clearCalls() {
  for (const f of [ln.createChannel, ln.registerActionTypes, ln.getPending, ln.cancel, ln.schedule, ln.checkPermissions]) f.mockClear();
}

describe('Android reminder pass', () => {
  it('sets up the channel and action types once per session', async () => {
    const n = await load();
    await n.initNotificationListeners();
    await n.rescheduleAll();
    await n.rescheduleAll();
    expect(ln.createChannel).toHaveBeenCalledTimes(1);
    expect(ln.registerActionTypes).toHaveBeenCalledTimes(1);
  });

  it('a failed setup is tried again on the next pass', async () => {
    ln.createChannel.mockRejectedValueOnce(new Error('bridge'));
    const n = await load();
    await expect(n.rescheduleAll()).rejects.toThrow('bridge');
    expect(ln.schedule).not.toHaveBeenCalled();
    await n.rescheduleAll();
    expect(ln.createChannel).toHaveBeenCalledTimes(2);
    expect(ln.registerActionTypes).toHaveBeenCalledTimes(1);
    expect(scheduled()).toHaveLength(2);
  });

  it('an unchanged set of reminders cancels and schedules nothing', async () => {
    const n = await load();
    await n.rescheduleAll();
    expect(scheduled()).toHaveLength(2);
    clearCalls();
    await n.rescheduleAll();
    expect(ln.getPending).toHaveBeenCalledTimes(1);
    expect(ln.cancel).not.toHaveBeenCalled();
    expect(ln.schedule).not.toHaveBeenCalled();
    expect(ln.checkPermissions).not.toHaveBeenCalled();
  });

  // A rung reminder of a task finished since stayed listed and in the shade,
  // and every later pass re-armed every alarm because of it.
  it('a rung reminder of a finished task leaves the shade once, then passes are quiet', async () => {
    const n = await load();
    await n.rescheduleAll();
    const rung = { id: 424242, extra: { at: Date.now() - 6 * 3600e3 } };
    ln.pending.set(rung.id, rung);
    ln.delivered = [{ id: rung.id, title: 'Old', body: '' }];
    clearCalls();
    await n.rescheduleAll();
    expect(ln.removeDelivered).toHaveBeenCalledWith({ notifications: [{ id: rung.id, title: 'Old', body: '' }] });
    expect(ln.pending.has(rung.id)).toBe(false);
    expect(ln.schedule).not.toHaveBeenCalled();
    clearCalls();
    await n.rescheduleAll();
    expect(ln.cancel).not.toHaveBeenCalled();
    expect(ln.schedule).not.toHaveBeenCalled();
  });

  it('a changed reminder time re-arms, with the new time', async () => {
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    const later = soon(5);
    tasks.list = [tasks.list[0], { ...tasks.list[1], reminder_at: later }];
    await n.rescheduleAll();
    const b = scheduled().find(s => s.extra.taskId === 'task:b')!;
    expect(b.extra.at).toBe(new Date(later).getTime());
    expect([...ln.pending.values()].map(p => p.extra?.at).sort()).toEqual(
      [new Date(tasks.list[0].reminder_at).getTime(), new Date(later).getTime()].sort());
  });

  it('a renamed task re-arms, so the alarm shows the new title', async () => {
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    tasks.list = [{ ...tasks.list[0], title: 'A renamed' }, tasks.list[1]];
    await n.rescheduleAll();
    expect(scheduled().map(s => s.title)).toContain('A renamed');
  });

  it('with App Lock on, the alarms carry no task name', async () => {
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    localStorage.setItem('offlog_app_lock_hash', 'x');
    try {
      await n.rescheduleAll();
      expect(scheduled().map(s => s.title)).toEqual(['Task reminder', 'Task reminder']);
    } finally { localStorage.removeItem('offlog_app_lock_hash'); }
  });

  it('a completed or deleted task drops out: its alarm is cancelled', async () => {
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    tasks.list = [tasks.list[0]];
    await n.rescheduleAll();
    expect(ln.cancel).toHaveBeenCalled();
    expect([...ln.pending.values()].map(p => p.extra?.at)).toEqual([new Date(tasks.list[0].reminder_at).getTime()]);
  });

  it('a reminder time passing changes the plan and runs a full pass', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 10, 12) });
    tasks.list = [
      { _id: 'task:a', title: 'A', reminder_at: new Date(2026, 5, 10, 12, 30).toISOString() },
      { _id: 'task:b', title: 'B', reminder_at: new Date(2026, 5, 10, 18).toISOString() },
    ];
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    vi.setSystemTime(new Date(2026, 5, 10, 14));
    await n.rescheduleAll();
    expect(ln.cancel).toHaveBeenCalled();
    expect(scheduled().map(s => s.extra.taskId)).toEqual(['task:b']);
  });

  it('turning reminders off in Settings forces a pass that cancels everything', async () => {
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    const { setNotificationsEnabled } = await import('../src/config');
    setNotificationsEnabled(false);
    await n.rescheduleAll();
    expect(ln.cancel).toHaveBeenCalled();
    expect(ln.pending.size).toBe(0);
  });

  it('quiet hours that now cover a reminder move it to their end', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 10, 20) });
    tasks.list = [{ _id: 'task:a', title: 'A', reminder_at: new Date(2026, 5, 10, 23).toISOString() }];
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    const { setQuietHours } = await import('../src/config');
    setQuietHours({ enabled: true, start: '22:00', end: '07:00' });
    await n.rescheduleAll();
    expect(scheduled()[0].extra.at).toBe(new Date(2026, 5, 11, 7).getTime());
  });

  it('an alarm Android lost is armed again even though the plan is the same', async () => {
    const n = await load();
    await n.rescheduleAll();
    clearCalls();
    ln.pending.clear(); // e.g. a force-stop wipes the app's alarms
    await n.rescheduleAll();
    expect(scheduled()).toHaveLength(2);
  });

  it('a failed schedule is retried by the next pass', async () => {
    const n = await load();
    // Android took the alarms but the call still failed: the pending list
    // alone looks right, so only the failure tells the next pass to redo it.
    ln.schedule.mockImplementationOnce(async ({ notifications }: { notifications: Sent[] }) => {
      for (const s of notifications) ln.pending.set(s.id, s);
      throw new Error('bridge');
    });
    await expect(n.rescheduleAll()).rejects.toThrow('bridge');
    clearCalls();
    await n.rescheduleAll();
    expect(scheduled()).toHaveLength(2);
  });

  it('without notification permission nothing is armed, and the grant arms them', async () => {
    ln.display = 'prompt';
    const n = await load();
    await n.rescheduleAll();
    expect(ln.schedule).not.toHaveBeenCalled();
    ln.display = 'granted';
    await n.recheckGrants();
    await vi.waitFor(() => expect(scheduled()).toHaveLength(2));
  });
});
