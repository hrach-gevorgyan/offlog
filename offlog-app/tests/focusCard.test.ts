import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const h = vi.hoisted(() => ({
  locked: false, enabled: true, stopped: false, tasks: {} as Record<string, unknown>, on: false, blocked: false, done: [] as { id: string; date: string }[],
  show: vi.fn(), hide: vi.fn(), stop: vi.fn(), saved: vi.fn(), complete: vi.fn(), permit: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({
  state: async () => ({ on: h.on, blocked: h.blocked, stopped: h.stopped, done: h.done }), show: h.show, hide: h.hide, stop: h.stop, saved: h.saved, addListener: vi.fn(),
}) }));
vi.mock('../src/lib/db', () => ({
  getProjects: async () => [{ _id: 'project:p', columns: [{ id: 'col:a' }, { id: 'col:z' }] }],
  getTaskById: async (id: string) => h.tasks[id] ?? null, subscribe: vi.fn(),
}));
vi.mock('../src/config', () => ({ isAppLockEnabled: () => h.locked, isNativePlatform: () => true, isFocusCardEnabled: () => h.enabled, setFocusCardEnabled: (v: boolean) => { h.enabled = v; }, APP_LOCK_CHANGED: 'lock' }));
vi.mock('../src/lib/notifications', async () => {
  const { writable } = await import('svelte/store');
  return { completeTaskFromNotification: h.complete, requestPermission: h.permit, notificationActionError: writable('') };
});
import { focusCardBlocked, focusCardOn, refreshFocusCard, showFocusCard, stopFocusCard, switchFocusCard } from '../src/lib/focusCard';
import { notificationActionError } from '../src/lib/notifications';
import { saveFocusLock, today } from '../src/lib/focusLock';

const task = (id: string, over = {}) => ({ _id: id, title: id.slice(5), project_id: 'project:p', column_id: 'col:a', ...over });
const shown = () => JSON.parse(h.show.mock.calls.at(-1)![0].data);
beforeEach(async () => {
  await stopFocusCard();
  for (const f of [h.show, h.hide, h.stop, h.saved, h.complete]) f.mockReset().mockResolvedValue(undefined);
  h.permit.mockReset().mockResolvedValue('granted');
  Object.assign(h, { locked: false, enabled: true, stopped: false, on: false, blocked: false, done: [], tasks: { 'task:A': task('task:A', { column_id: 'col:z' }), 'task:B': task('task:B') } });
  notificationActionError.set('');
  saveFocusLock({ date: today(), taskIds: ['task:A', 'task:B'] });
});

describe('showFocusCard', () => {
  it('hands over the day’s tasks with what is done', async () => {
    await showFocusCard();
    expect(h.show.mock.calls[0][0].force).toBe(true);
    expect(shown()).toEqual({ date: today(), locked: false, tasks: [{ id: 'task:A', t: 'A', done: true }, { id: 'task:B', t: 'B', done: false }] });
    expect(get(focusCardOn)).toBe(true);
  });

  it('knows when Android keeps it off the screen', async () => {
    h.blocked = true;
    await showFocusCard();
    expect(get(focusCardBlocked)).toBe(true);
    h.blocked = false;
    await refreshFocusCard();
    expect(get(focusCardBlocked)).toBe(false);
  });

  it('with App Lock on, no task name or id leaves the app', async () => {
    h.locked = true;
    await showFocusCard();
    expect(shown().tasks).toEqual([{ done: true }, { done: false }]);
  });
});

describe('refreshFocusCard', () => {
  it('comes up by itself with the day’s picks, and redraws only on a change', async () => {
    await refreshFocusCard();
    h.on = true;
    await refreshFocusCard();
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(h.show.mock.calls[0][0].force).toBe(false);
  });

  it('stays away once stopped for the day', async () => {
    h.stopped = true;
    await refreshFocusCard();
    expect(h.show).not.toHaveBeenCalled();
  });

  it('shows nothing with the setting off', async () => {
    h.enabled = false;
    await refreshFocusCard();
    expect(h.show).not.toHaveBeenCalled();
  });

  it('goes away once all are done', async () => {
    h.on = true;
    h.tasks['task:B'] = task('task:B', { column_id: 'col:z' });
    await refreshFocusCard();
    expect(h.hide).toHaveBeenCalled();
    expect(get(focusCardOn)).toBe(false);
  });

  it('finishes what Done left, even after the card is gone', async () => {
    h.done = [{ id: 'task:B', date: today() }];
    await refreshFocusCard();
    expect(h.complete.mock.calls).toEqual([['task:B']]);
    expect(h.saved).toHaveBeenCalledWith({ id: 'task:B' });
  });

  it('leaves alone a task already done, deleted, or repeated since', async () => {
    h.tasks['task:R'] = task('task:R', { recurrence: 'daily', last_done: today() });
    h.done = ['task:A', 'task:gone', 'task:R'].map(id => ({ id, date: '2020-01-01' }));
    await refreshFocusCard();
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.saved).toHaveBeenCalledTimes(3);
  });

  it('keeps it for the next try, and says so, when saving fails', async () => {
    h.complete.mockRejectedValue(new Error('x'));
    h.done = [{ id: 'task:B', date: today() }];
    await refreshFocusCard();
    expect(h.saved).not.toHaveBeenCalled();
    expect(get(notificationActionError)).toMatch(/^Could not/);
  });
});

describe('switchFocusCard', () => {
  it('stays off when notifications are refused', async () => {
    h.enabled = false;
    h.permit.mockResolvedValue('denied');
    expect(await switchFocusCard(true)).toBe(false);
    expect(h.enabled).toBe(false);
    expect(h.show).not.toHaveBeenCalled();
  });

  it('on shows today’s at once, even after Stop', async () => {
    h.enabled = false; h.stopped = true;
    expect(await switchFocusCard(true)).toBe(true);
    expect(h.show.mock.calls[0][0].force).toBe(true);
  });

  it('off takes it away', async () => {
    h.on = true;
    await switchFocusCard(false);
    expect(h.hide).toHaveBeenCalled();
    expect(get(focusCardOn)).toBe(false);
  });
});
