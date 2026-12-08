import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const h = vi.hoisted(() => ({
  locked: false, tasks: {} as Record<string, unknown>, on: false, done: [] as { id: string; date: string }[],
  show: vi.fn(), hide: vi.fn(), saved: vi.fn(), complete: vi.fn(), permit: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({
  state: async () => ({ on: h.on, done: h.done }), show: h.show, hide: h.hide, saved: h.saved, addListener: vi.fn(),
}) }));
vi.mock('../src/lib/db', () => ({
  getProjects: async () => [{ _id: 'project:p', columns: [{ id: 'col:a' }, { id: 'col:z' }] }],
  getTaskById: async (id: string) => h.tasks[id] ?? null, subscribe: vi.fn(),
}));
vi.mock('../src/config', () => ({ isAppLockEnabled: () => h.locked, isNativePlatform: () => true, APP_LOCK_CHANGED: 'lock' }));
vi.mock('../src/lib/notifications', async () => {
  const { writable } = await import('svelte/store');
  return { completeTaskFromNotification: h.complete, requestPermission: h.permit, notificationActionError: writable('') };
});
import { focusCardOn, hideFocusCard, refreshFocusCard, showFocusCard } from '../src/lib/focusCard';
import { notificationActionError } from '../src/lib/notifications';
import { saveFocusLock, today } from '../src/lib/focusLock';

const task = (id: string, over = {}) => ({ _id: id, title: id.slice(5), project_id: 'project:p', column_id: 'col:a', ...over });
const shown = () => JSON.parse(h.show.mock.calls.at(-1)![0].data);
beforeEach(async () => {
  await hideFocusCard();
  for (const f of [h.show, h.hide, h.saved, h.complete]) f.mockReset().mockResolvedValue(undefined);
  h.permit.mockReset().mockResolvedValue('granted');
  Object.assign(h, { locked: false, on: false, done: [], tasks: { 'task:A': task('task:A', { column_id: 'col:z' }), 'task:B': task('task:B') } });
  notificationActionError.set('');
  saveFocusLock({ date: today(), taskIds: ['task:A', 'task:B'] });
});

describe('showFocusCard', () => {
  it('hands over the day’s tasks with what is done', async () => {
    expect(await showFocusCard()).toBe(true);
    expect(h.show.mock.calls[0][0].start).toBe(true);
    expect(shown()).toEqual({ date: today(), locked: false, tasks: [{ id: 'task:A', t: 'A', done: true }, { id: 'task:B', t: 'B', done: false }] });
    expect(get(focusCardOn)).toBe(true);
  });

  it('shows nothing when notifications are refused', async () => {
    h.permit.mockResolvedValue('denied');
    expect(await showFocusCard()).toBe(false);
    expect(h.show).not.toHaveBeenCalled();
  });

  it('with App Lock on, no task name or id leaves the app', async () => {
    h.locked = true;
    await showFocusCard();
    expect(shown().tasks).toEqual([{ done: true }, { done: false }]);
  });
});

describe('refreshFocusCard', () => {
  it('never starts a card by itself', async () => {
    await refreshFocusCard();
    expect(h.show).not.toHaveBeenCalled();
  });

  it('redraws only on a change, never as a fresh start', async () => {
    h.on = true;
    await refreshFocusCard(); await refreshFocusCard();
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(h.show.mock.calls[0][0].start).toBe(false);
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
