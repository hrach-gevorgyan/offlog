import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The browser reminder path (setTimeout + the web Notification API), the
// master switch, the fired-reminder memory, and rescheduleAll's one-pass-at-
// a-time rule, against a mocked db.
const tasks = vi.hoisted(() => ({ list: [] as Record<string, unknown>[], fail: null as Error | null, calls: 0 }));
vi.mock('../src/lib/db', () => ({
  default: {},
  getAllActiveTasksWithReminders: async () => { tasks.calls++; if (tasks.fail) throw tasks.fail; return tasks.list; },
  updateTask: vi.fn(), getTaskById: vi.fn(),
  clearReminderIfUnchanged: vi.fn(async () => {}),
}));

const shown: { title: string; options: { body: string; tag: string }; n: { onclick: (() => void) | null; close: () => void } }[] = [];
class FakeNotification {
  static permission = 'granted';
  static requestPermission = vi.fn(async () => 'granted');
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(title: string, options: { body: string; tag: string }) { shown.push({ title, options, n: this }); }
}

async function load() {
  vi.resetModules();
  return import('../src/lib/notifications');
}
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();

beforeEach(() => {
  shown.length = 0;
  tasks.list = []; tasks.fail = null; tasks.calls = 0;
  FakeNotification.permission = 'granted';
  (globalThis as { Notification?: unknown }).Notification = FakeNotification;
  localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe('web reminders', () => {
  it('a future reminder fires once at its time, with its title, body and tag', async () => {
    vi.useFakeTimers();
    tasks.list = [{ _id: 'task:1', title: 'Pay rent', reminder_at: inMs(60_000) }];
    const n = await load();
    await n.rescheduleAll();
    expect(shown).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(shown).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(shown.map(s => [s.title, s.options])).toEqual([['Pay rent', { body: 'Reminder', tag: 'task:1' }]]);
  });

  it('clicking the notification opens its task and closes it', async () => {
    vi.useFakeTimers();
    tasks.list = [{ _id: 'task:1', title: 'T', reminder_at: inMs(1000) }];
    const n = await load();
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
    await n.rescheduleAll();
    await vi.advanceTimersByTimeAsync(1500);
    shown[0].n.onclick!();
    expect(get(n.pendingOpenTaskId)).toBe('task:1');
    expect(shown[0].n.close).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
    focus.mockRestore();
  });

  it('a later pass replaces the timer: a removed reminder never fires, a moved one fires at the new time', async () => {
    vi.useFakeTimers();
    tasks.list = [{ _id: 'task:1', title: 'Moved', reminder_at: inMs(10_000) }, { _id: 'task:2', title: 'Gone', reminder_at: inMs(10_000) }];
    const n = await load();
    await n.rescheduleAll();
    tasks.list = [{ _id: 'task:1', title: 'Moved', reminder_at: inMs(30_000) }];
    await n.rescheduleAll();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(shown.map(s => s.title)).toEqual(['Moved']);
  });

  it('a reminder beyond setTimeout\'s range is not armed (it would fire at once)', async () => {
    vi.useFakeTimers();
    tasks.list = [{ _id: 'task:1', title: 'Far', reminder_at: inMs(30 * 864e5) }];
    const n = await load();
    await n.rescheduleAll();
    await vi.advanceTimersByTimeAsync(10);
    expect(shown).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('with notifications switched off in the app, every armed reminder is cancelled', async () => {
    vi.useFakeTimers();
    tasks.list = [{ _id: 'task:1', title: 'T', reminder_at: inMs(5000) }];
    const n = await load();
    await n.rescheduleAll();
    const { setNotificationsEnabled } = await import('../src/config');
    setNotificationsEnabled(false);
    await n.rescheduleAll();
    const callsWhenOff = tasks.calls;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shown).toHaveLength(0);
    expect(callsWhenOff).toBe(1);
  });

  it('without the browser grant, a due reminder shows nothing but still counts as fired', async () => {
    FakeNotification.permission = 'denied';
    const at = inMs(-60_000);
    tasks.list = [{ _id: 'task:1', title: 'T', reminder_at: at }];
    const n = await load();
    await n.rescheduleAll();
    expect(shown).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('offlog_fired_reminders')!)).toEqual([`task:1:${at}`]);
  });

  it('a reminder already fired in an earlier session is not shown again', async () => {
    const at = inMs(-60_000);
    localStorage.setItem('offlog_fired_reminders', JSON.stringify([`task:1:${at}`]));
    tasks.list = [{ _id: 'task:1', title: 'T', reminder_at: at }];
    const n = await load();
    await n.rescheduleAll();
    expect(shown).toHaveLength(0);
  });

  it('an unreadable fired-reminder memory is treated as empty, not as a crash', async () => {
    for (const bad of ['{not json', '{"a":1}', '[1, null, "x"]']) {
      shown.length = 0;
      localStorage.setItem('offlog_fired_reminders', bad);
      tasks.list = [{ _id: 'task:1', title: 'T', reminder_at: inMs(-60_000) }];
      const n = await load();
      await n.rescheduleAll();
      expect(shown).toHaveLength(1);
    }
  });

  it('the fired-reminder memory keeps only the newest 500', async () => {
    const old = Array.from({ length: 500 }, (_, i) => `task:old${i}:x`);
    localStorage.setItem('offlog_fired_reminders', JSON.stringify(old));
    const at = inMs(-60_000);
    tasks.list = [{ _id: 'task:new', title: 'T', reminder_at: at }];
    const n = await load();
    await n.rescheduleAll();
    const kept = JSON.parse(localStorage.getItem('offlog_fired_reminders')!);
    expect(kept).toHaveLength(500);
    expect(kept[0]).toBe('task:old1:x');
    expect(kept.at(-1)).toBe(`task:new:${at}`);
  });
});

describe('web permission', () => {
  it('checkPermission mirrors the browser state, or unsupported without the API', async () => {
    const n = await load();
    FakeNotification.permission = 'denied';
    n.checkPermission();
    expect(get(n.permissionState)).toBe('denied');
    delete (globalThis as { Notification?: unknown }).Notification;
    n.checkPermission();
    expect(get(n.permissionState)).toBe('unsupported');
  });

  it('requestPermission asks the browser, or reports unsupported without the API', async () => {
    const n = await load();
    FakeNotification.requestPermission.mockResolvedValueOnce('denied');
    expect(await n.requestPermission()).toBe('denied');
    expect(FakeNotification.requestPermission).toHaveBeenCalled();
    delete (globalThis as { Notification?: unknown }).Notification;
    expect(await n.requestPermission()).toBe('unsupported');
    expect(get(n.permissionState)).toBe('unsupported');
  });

  it('the native-only exact-alarm calls do nothing on the web', async () => {
    const n = await load();
    await n.checkExactAlarmPermission();
    await n.requestExactAlarmPermission();
    await n.recheckGrants();
    expect(get(n.exactAlarmState)).toBe('unsupported');
  });
});

describe('rescheduleAll', () => {
  it('a call during a pass queues exactly one rerun, and all callers share the pass', async () => {
    const n = await load();
    const a = n.rescheduleAll();
    const b = n.rescheduleAll();
    const c = n.rescheduleAll();
    expect(b).toBe(a);
    expect(c).toBe(a);
    await a;
    expect(tasks.calls).toBe(2);
    await n.rescheduleAll();
    expect(tasks.calls).toBe(3);
  });

  it('a failed pass rejects, and the next call starts a fresh pass', async () => {
    const n = await load();
    tasks.fail = new Error('db down');
    await expect(n.rescheduleAll()).rejects.toThrow('db down');
    tasks.fail = null;
    await expect(n.rescheduleAll()).resolves.toBeUndefined();
  });

  it('a rerun that succeeds clears an earlier failure in the same pass', async () => {
    const n = await load();
    tasks.fail = new Error('first');
    const p = n.rescheduleAll();
    n.rescheduleAll();
    tasks.fail = null;
    await expect(p).resolves.toBeUndefined();
  });
});
