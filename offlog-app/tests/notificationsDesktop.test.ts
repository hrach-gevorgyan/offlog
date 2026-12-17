import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The Windows reminder path, against the real in-memory database with the
// Tauri bridge faked: config's isTauri() is forced on and invokeTauri is a mock.
const invoke = vi.hoisted(() => vi.fn());
vi.mock('../src/config', async (orig) => ({
  ...(await orig<typeof import('../src/config')>()),
  isTauri: () => true,
  invokeTauri: (cmd: string, args?: unknown) => invoke(cmd, args),
}));

import db, { createProject, createTask, updateTask, getTaskById, invalidateTaskCache } from '../src/lib/db';
const feed = vi.hoisted(() => ({ fire: (_: [string, string]) => {} }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async (_n: string, cb: (e: { payload: [string, string] }) => void) => { feed.fire = p => cb({ payload: p }); return () => {}; } }));
import { rescheduleAll, permissionState, initNotificationListeners, pendingOpenTaskId } from '../src/lib/notifications';
import type { SpaceDoc } from '../src/lib/types';

beforeEach(async () => {
  localStorage.clear();
  invoke.mockReset();
  const all = await db.allDocs({ include_docs: true });
  const dels = all.rows.map(r => ({ ...(r.doc as any), _deleted: true }));
  if (dels.length) await db.bulkDocs(dels);
  invalidateTaskCache();
  const space: SpaceDoc = { _id: 'space:unsorted', type: 'space', name: 'Unsorted', color: '#6B7280', position: 0, updated_at: new Date().toISOString(), source: 'pc' };
  await db.put(space);
});

// A reminder ten minutes in the past: the catch-up path fires it at once.
async function dueReminder(title: string) {
  const project = await createProject('space:unsorted', 'P');
  const task = await createTask(project._id, 'space:unsorted', project.columns[0].id, title);
  const at = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  await updateTask(task._id!, { reminder_at: at, due_date: '2026-10-07' });
  return { id: task._id!, at };
}

const sends = () => invoke.mock.calls.filter(c => c[0] === 'send_task_notification');

describe('desktop reminders', () => {
  it('fires a toast with the app-style date once, keeping the reminder for the phone', async () => {
    invoke.mockImplementation(async (cmd: string) => cmd === 'check_desktop_notification_setting' ? true : undefined);
    const { id, at } = await dueReminder('Call plumber');
    await rescheduleAll();
    await vi.waitFor(() => expect(sends()).toHaveLength(1));
    await rescheduleAll();
    await new Promise(r => setTimeout(r, 50));
    expect(sends()).toHaveLength(1);
    expect((await getTaskById(id))!.reminder_at).toBe(at);
    expect(sends()[0][1]).toMatchObject({ title: 'Call plumber', taskId: id });
    expect(sends()[0][1].body).toMatch(/^Due Wed 7 Oct( \d{4})?$/);
  });

  it('keeps the reminder when Windows has Offlog notifications switched off', async () => {
    invoke.mockImplementation(async (cmd: string) => cmd === 'check_desktop_notification_setting' ? false : undefined);
    const { id, at } = await dueReminder('Blocked');
    await rescheduleAll();
    await vi.waitFor(() => expect(get(permissionState)).toBe('denied'));
    expect(sends()).toHaveLength(0);
    expect((await getTaskById(id))!.reminder_at).toBe(at);
  });

  it('keeps the reminder when the toast could not be sent', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'check_desktop_notification_setting') return true;
      if (cmd === 'send_task_notification') throw new Error('toast failed');
    });
    const { id, at } = await dueReminder('Send fails');
    await rescheduleAll();
    await vi.waitFor(() => expect(sends()).toHaveLength(1));
    await new Promise(r => setTimeout(r, 50));
    expect((await getTaskById(id))!.reminder_at).toBe(at);
  });

  it('a toast that could not be sent is tried again by the next pass', async () => {
    let fail = true;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'check_desktop_notification_setting') return true;
      if (cmd === 'send_task_notification' && fail) throw new Error('toast failed');
    });
    await dueReminder('Retry');
    await rescheduleAll();
    await vi.waitFor(() => expect(sends()).toHaveLength(1));
    await new Promise(r => setTimeout(r, 20));
    fail = false;
    await rescheduleAll();
    await vi.waitFor(() => expect(sends()).toHaveLength(2));
  });

  // The PC is often off overnight: a reminder up to a day old still rings.
  it('a reminder missed by most of a day still rings at start', async () => {
    invoke.mockImplementation(async (cmd: string) => cmd === 'check_desktop_notification_setting' ? true : undefined);
    const { id } = await dueReminder('Overnight');
    const at = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
    await updateTask(id, { reminder_at: at });
    await rescheduleAll();
    await vi.waitFor(() => expect(sends()).toHaveLength(1));
    expect((await getTaskById(id))!.reminder_at).toBe(at);
  });

  it('a click on a toast brings the window forward and opens the task', async () => {
    invoke.mockResolvedValue(true);
    await initNotificationListeners();
    pendingOpenTaskId.set(null);
    (feed.fire as (p: string[]) => void)(['', 'task:clicked', '']);
    expect(invoke).toHaveBeenCalledWith('show_main_window', undefined);
    expect(get(pendingOpenTaskId)).toBe('task:clicked');
    pendingOpenTaskId.set(null);
  });

  it('two re-arm passes during the settings check send one toast', async () => {
    invoke.mockImplementation((cmd: string) => cmd === 'check_desktop_notification_setting'
      ? new Promise(r => setTimeout(() => r(true), 30)) : Promise.resolve());
    await dueReminder('Once');
    await rescheduleAll();
    await rescheduleAll();
    await new Promise(r => setTimeout(r, 120));
    expect(sends()).toHaveLength(1);
  });

  it('fires once notifications are switched back on', async () => {
    let allowed = false;
    invoke.mockImplementation(async (cmd: string) => cmd === 'check_desktop_notification_setting' ? allowed : undefined);
    await dueReminder('Later');
    await rescheduleAll();
    await vi.waitFor(() => expect(get(permissionState)).toBe('denied'));
    allowed = true;
    await rescheduleAll();
    await vi.waitFor(() => expect(sends()).toHaveLength(1));
  });
});

describe('a reminder put off from its toast', () => {
  const clock = (iso: string) => { const d = new Date(iso); return [d.getHours(), d.getMinutes()]; };
  const days = (iso: string) => Math.round((new Date(new Date(iso).toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 864e5);
  async function press(id: string, action: string) {
    const was = (await getTaskById(id))!.reminder_at;
    feed.fire([action, id]);
    await vi.waitFor(async () => expect((await getTaskById(id))!.reminder_at).not.toBe(was));
    return (await getTaskById(id))!;
  }

  it('Tomorrow rings the next day at the same time, also after a Snooze; the due date stays', async () => {
    invoke.mockResolvedValue(true);
    await initNotificationListeners();
    const { id, at } = await dueReminder('Call plumber');
    const snoozed = await press(id, 'snooze');
    expect(new Date(snoozed.reminder_at!).getTime() - Date.now()).toBeGreaterThan(59 * 60e3);
    const t = await press(id, 'tomorrow');
    expect(days(t.reminder_at!)).toBe(1);
    expect(clock(t.reminder_at!)).toEqual(clock(at));
    expect(t.due_date).toBe('2026-10-07');
  });

  it('is from today, however long ago it rang', async () => {
    invoke.mockResolvedValue(true);
    await initNotificationListeners();
    const { id } = await dueReminder('Old');
    await updateTask(id, { reminder_at: new Date(2026, 0, 5, 9, 30).toISOString() });
    const t = await press(id, 'tomorrow');
    expect([days(t.reminder_at!), ...clock(t.reminder_at!)]).toEqual([1, 9, 30]);
  });

  it('the next reminder of a repeating task keeps its own time', async () => {
    invoke.mockResolvedValue(true);
    await initNotificationListeners();
    const { id, at } = await dueReminder('Weekly');
    await updateTask(id, { recurrence: 'weekly' });
    await press(id, 'tomorrow');
    const p = await db.get((await getTaskById(id))!.project_id) as any;
    await updateTask(id, { column_id: p.columns.at(-1).id });
    const next = (await getTaskById(id))!;
    expect(clock(next.reminder_at!)).toEqual(clock(at));
    expect(Math.round((new Date(next.reminder_at!).getTime() - new Date(at).getTime()) / 864e5)).toBe(7);
  });
});

describe('a reminder further off than a timer can count', () => {
  it('is not shown at once', async () => {
    invoke.mockImplementation(async (cmd: string) => cmd === 'check_desktop_notification_setting' ? true : undefined);
    const p = await createProject('space:unsorted', 'P');
    const t = await createTask(p._id, 'space:unsorted', p.columns[0].id, 'In two months');
    await updateTask(t._id!, { reminder_at: new Date(Date.now() + 60 * 864e5).toISOString() });
    await rescheduleAll();
    await new Promise(r => setTimeout(r, 50));
    expect(sends()).toHaveLength(0);
  });
});
