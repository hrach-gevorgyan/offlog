import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_LOCK_CHANGED } from '../src/config';

// Android reminders and what re-arms them: the channel that makes them pop up,
// App Lock switching (the alarms carry titles), and coming back from the
// system settings with either grant changed.
const ln = vi.hoisted(() => ({
  display: 'granted', exact: 'granted',
  pending: new Map<number, { id: number }>(),
  createChannel: vi.fn(), schedule: vi.fn(),
}));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkExactNotificationSetting: async () => ({ exact_alarm: ln.exact }),
    checkPermissions: async () => ({ display: ln.display }),
    createChannel: (...a: unknown[]) => ln.createChannel(...a),
    registerActionTypes: async () => {},
    getPending: async () => ({ notifications: [...ln.pending.values()] }),
    cancel: async ({ notifications }: { notifications: { id: number }[] }) => { for (const n of notifications) ln.pending.delete(n.id); },
    schedule: (...a: unknown[]) => ln.schedule(...a),
    addListener: () => {},
  },
}));
const passes = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/localNetwork', () => ({ openAppSettings: vi.fn(), wasNotShown: () => false }));
vi.mock('../src/lib/db', () => ({
  default: {},
  getAllActiveTasksWithReminders: async () => { passes(); return [{ _id: 'task:a', title: 'A', reminder_at: new Date(Date.now() + 2 * 3600e3).toISOString() }]; },
  updateTask: vi.fn(), getTaskById: vi.fn(), clearReminderIfUnchanged: vi.fn(),
}));

async function load() {
  vi.resetModules();
  return import('../src/lib/notifications');
}

// Each test loads a fresh module; the listeners an earlier one added must not
// answer for it.
const added: [EventTarget, string, EventListenerOrEventListenerObject][] = [];
const realWindowAdd = window.addEventListener.bind(window), realDocAdd = document.addEventListener.bind(document);
beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  ln.display = 'granted'; ln.exact = 'granted'; ln.pending.clear();
  ln.createChannel.mockReset().mockResolvedValue(undefined);
  ln.schedule.mockReset().mockImplementation(async ({ notifications }: { notifications: { id: number }[] }) => {
    for (const n of notifications) ln.pending.set(n.id, n);
    return { notifications: [] };
  });
  vi.spyOn(window, 'addEventListener').mockImplementation((t, l, o) => { added.push([window, t, l]); realWindowAdd(t, l, o); });
  vi.spyOn(document, 'addEventListener').mockImplementation((t, l, o) => { added.push([document, t, l]); realDocAdd(t, l, o); });
  localStorage.clear();
});
afterEach(() => {
  for (const [target, type, fn] of added.splice(0)) target.removeEventListener(type, fn);
  vi.restoreAllMocks();
  delete (window as { Capacitor?: unknown }).Capacitor;
});

const backToApp = () => document.dispatchEvent(new Event('visibilitychange'));

describe('Android reminders', () => {
  it('use a channel that sounds and pops up, with the content shown on the lock screen', async () => {
    const n = await load();
    await n.rescheduleAll();
    expect(ln.createChannel).toHaveBeenCalledWith(expect.objectContaining({ importance: 5, visibility: 1 }));
  });

  it('are re-armed when App Lock is switched, so the titles follow it', async () => {
    const n = await load();
    await n.initNotificationListeners();
    await n.rescheduleAll();
    passes.mockClear();
    window.dispatchEvent(new Event(APP_LOCK_CHANGED));
    await vi.waitFor(() => expect(passes).toHaveBeenCalled());
  });

  it('are armed on coming back with notifications newly allowed', async () => {
    ln.display = 'prompt';
    const n = await load();
    await n.initNotificationListeners();
    await n.rescheduleAll();
    expect(ln.schedule).not.toHaveBeenCalled();
    ln.display = 'granted';
    backToApp();
    await vi.waitFor(() => expect(ln.schedule).toHaveBeenCalled());
  });

  it('are re-armed in full when only the exact-alarm grant changed', async () => {
    ln.exact = 'denied';
    const n = await load();
    await n.initNotificationListeners();
    await n.rescheduleAll();
    expect(ln.schedule).toHaveBeenCalledTimes(1);
    ln.exact = 'granted';
    await n.recheckGrants();
    expect(ln.schedule).toHaveBeenCalledTimes(2);
  });
});
