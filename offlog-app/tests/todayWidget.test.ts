import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceDoc } from '../src/lib/types';

const h = vi.hoisted(() => ({ due: [] as unknown[], locked: false, native: true, update: vi.fn() }));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ update: h.update }) }));
vi.mock('../src/lib/db', () => ({ getAllTasksDue: async () => h.due }));
vi.mock('../src/config', () => ({ isAppLockEnabled: () => h.locked, isNativePlatform: () => h.native, APP_LOCK_CHANGED: 'lock-changed', getTimeFormat24h: () => true }));
import { updateTodayWidget, widgetData } from '../src/lib/todayWidget';
import { fmtTime } from '../src/lib/utils';

const now = new Date(2030, 4, 10, 12);
const spaces = [{ _id: 'space:h', color: '#f59e0b' }] as SpaceDoc[];
const task = (id: string, due_date: string, priority = 1) => ({ _id: 'task:' + id, title: 'T' + id, due_date, priority, space_id: 'space:h' });
beforeEach(() => { h.due = []; h.locked = false; h.native = true; h.update.mockReset().mockResolvedValue(undefined); });

describe('widgetData', () => {
  it('names what is due from today on, high priority first; an overdue task is only a date', async () => {
    h.due = [task('late', '2030-05-09'), task('low', '2030-05-10'), task('high', '2030-05-10', 3), task('next', '2030-05-11')];
    expect(JSON.parse(await widgetData(spaces, now))).toEqual({ locked: false, items: [
      { d: '2030-05-09' },
      { d: '2030-05-10', id: 'task:high', t: 'Thigh', c: '#f59e0b' },
      { d: '2030-05-10', id: 'task:low', t: 'Tlow', c: '#f59e0b' },
      { d: '2030-05-11', id: 'task:next', t: 'Tnext', c: '#f59e0b' },
    ] });
  });

  it('gives the time of a reminder on the day itself, not one for another day', async () => {
    h.due = [
      { ...task('a', '2030-05-10', 2), reminder_at: new Date(2030, 4, 10, 15, 0).toISOString() },
      { ...task('b', '2030-05-10'), reminder_at: new Date(2030, 4, 9, 20, 0).toISOString() },
    ];
    const [a, b] = JSON.parse(await widgetData(spaces, now)).items;
    expect(a.r).toBe(fmtTime(new Date(2030, 4, 10, 15, 0)));
    expect(b).not.toHaveProperty('r');
  });

  it('with App Lock on, no task name or id leaves the app', async () => {
    h.locked = true;
    h.due = [task('secret', '2030-05-10')];
    expect(JSON.parse(await widgetData(spaces, now))).toEqual({ locked: true, items: [{ d: '2030-05-10' }] });
  });

  it('stops a month ahead', async () => {
    h.due = [task('in', '2030-06-10'), task('out', '2030-06-11')];
    expect(JSON.parse(await widgetData(spaces, now)).items.map((i: { d: string }) => i.d)).toEqual(['2030-06-10']);
  });
});

describe('updateTodayWidget', () => {
  it('sends only what changed, and tries again after a failure', async () => {
    h.due = [task('a', '2099-01-01')];
    h.update.mockRejectedValueOnce(new Error('boom'));
    await expect(updateTodayWidget(spaces)).rejects.toThrow();
    await updateTodayWidget(spaces);
    await updateTodayWidget(spaces);
    expect(h.update).toHaveBeenCalledTimes(2);
  });

  it('turning App Lock on clears the names at once', async () => {
    h.locked = true;
    window.dispatchEvent(new Event('lock-changed'));
    await vi.waitFor(() => expect(JSON.parse(h.update.mock.calls[0][0].data).locked).toBe(true));
  });

  it('does nothing off Android', async () => {
    h.native = false;
    h.due = [task('new', '2000-01-01')];
    await updateTodayWidget(spaces);
    expect(h.update).not.toHaveBeenCalled();
  });
});
