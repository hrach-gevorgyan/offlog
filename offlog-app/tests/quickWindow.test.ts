import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

// Both ends of Quick Add's small window, joined by a fake event bus in place
// of Tauri's: what each says to the other is the feature.
const bus = vi.hoisted(() => {
  type Fn = (e: { payload: unknown }) => unknown;
  const on = new Map<string, Set<Fn>>();
  return {
    on, sent: [] as [string, string, unknown][],
    listen: async (name: string, fn: Fn) => { if (!on.has(name)) on.set(name, new Set()); on.get(name)!.add(fn); return () => { on.get(name)!.delete(fn); }; },
    emitTo: async (to: string, name: string, payload: unknown) => { bus.sent.push([to, name, payload]); for (const f of on.get(name) ?? []) f({ payload }); },
    fire: async (name: string, payload?: unknown) => { for (const f of [...(on.get(name) ?? [])]) await f({ payload }); },
  };
});
vi.mock('@tauri-apps/api/event', () => ({ listen: bus.listen, emitTo: bus.emitTo }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock('../src/config', async (orig) => ({ ...(await orig<object>()), invokeTauri: (...a: unknown[]) => invoke(...a) }));
const createTask = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/db', () => ({ createTask: (...a: unknown[]) => createTask(...a), ensureFreshTagColor: vi.fn() }));
vi.mock('../src/lib/store', async () => {
  const { writable } = await import('svelte/store');
  return {
    projects: writable([{ _id: 'project:1', space_id: 'space:1', name: 'House', columns: [{ id: 'col:1', name: 'To do' }, { id: 'col:2', name: 'Done' }] }]),
    spaces: writable([]), activeProjectId: writable(''), reloadTasks: vi.fn(async () => {}),
  };
});

import { listenForQuickWindow } from '../src/lib/desktop/quickWindow';
import QuickAddWindow from '../src/lib/desktop/QuickAddWindow.svelte';

let blocked = false;
const inApp = vi.fn();
const calls = () => invoke.mock.calls.map(c => c[0]);

beforeEach(async () => {
  blocked = false;
  bus.on.clear(); bus.sent.length = 0;
  inApp.mockReset(); createTask.mockReset();
  invoke.mockReset().mockImplementation(async (cmd: string) => cmd === 'open_quick_add' ? true : undefined);
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  await listenForQuickWindow({ blocked: () => blocked, inApp });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function open() {
  const u = render(QuickAddWindow);
  const input = () => u.container.querySelector<HTMLInputElement>('.title-input')!;
  await waitFor(() => expect(input()).toBeTruthy()); // it asked, and got the projects
  await waitFor(() => expect(calls()).toContain('show_quick_add'));
  return { ...u, input };
}

describe('the shortcut', () => {
  it('opens the window', async () => {
    await bus.fire('quick-add');
    expect(calls()).toEqual(['open_quick_add']);
    expect(bus.sent[0].slice(0, 2)).toEqual(['quickadd', 'quick-data']);
  });

  it('with Offlog in front, opens its own Quick Add', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    await bus.fire('quick-add');
    expect(inApp).toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('locked, brings up the lock screen and tells the window nothing', async () => {
    blocked = true;
    await bus.fire('quick-add');
    await bus.fire('quick-ready');
    expect(calls()).toEqual(['show_main_window']);
    expect(bus.sent).toEqual([]);
  });
});

describe('the window', () => {
  it('adds the task, then goes away empty', async () => {
    const u = await open();
    await fireEvent.input(u.input(), { target: { value: 'Buy paint !high #home' } });
    await fireEvent.keyDown(u.input(), { key: 'Enter' });
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:1', 'space:1', 'col:1', 'Buy paint', expect.objectContaining({ priority: 3, tags: ['home'] })));
    await waitFor(() => expect(calls()).toContain('hide_quick_add'));
    expect(u.input().value).toBe('');
  });

  it('a task that could not be added stays, with the reason', async () => {
    createTask.mockRejectedValue(new Error('full'));
    const u = await open();
    await fireEvent.input(u.input(), { target: { value: 'Buy paint' } });
    await fireEvent.keyDown(u.input(), { key: 'Enter' });
    await u.findByText('Could not add the task. Please try again.');
    expect(u.input().value).toBe('Buy paint');
    expect(calls()).not.toContain('hide_quick_add');
  });

  it('locked meanwhile, it refuses', async () => {
    const u = await open();
    blocked = true;
    await fireEvent.input(u.input(), { target: { value: 'Buy paint' } });
    await fireEvent.keyDown(u.input(), { key: 'Enter' });
    await u.findByText('Offlog is locked. Unlock it first.');
    expect(createTask).not.toHaveBeenCalled();
  });

  it('a click elsewhere keeps what was typed; Escape clears it', async () => {
    const u = await open();
    await fireEvent.input(u.input(), { target: { value: 'Half typed' } });
    await fireEvent.blur(window);
    expect(calls()).toContain('hide_quick_add');
    await bus.fire('quick-add');
    expect(u.input().value).toBe('Half typed');
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(u.input().value).toBe(''));
  });

  it('a slow main window: the late answer still closes it, and a retry meanwhile adds the task once', async () => {
    let finish: () => void = () => {};
    createTask.mockImplementation(() => new Promise(r => { finish = () => r({ _id: 'task:1' }); }));
    const u = await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await fireEvent.input(u.input(), { target: { value: 'Buy paint' } });
      await fireEvent.keyDown(u.input(), { key: 'Enter' });
      vi.advanceTimersByTime(8000);
      await tick();
      expect(u.getByText('Could not add the task. Please try again.')).toBeTruthy();
      await fireEvent.keyDown(u.input(), { key: 'Enter' });
      finish();
      await vi.waitFor(() => expect(calls()).toContain('hide_quick_add'));
      expect(createTask).toHaveBeenCalledTimes(1);
      expect(bus.sent.filter(m => m[1] === 'quick-save').length).toBe(2);
      await vi.waitFor(() => expect(u.input().value).toBe(''));
      expect(u.queryByText('Could not add the task. Please try again.')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an answer after the wait ran out, with no retry, still closes it', async () => {
    let finish: () => void = () => {};
    createTask.mockImplementation(() => new Promise(r => { finish = () => r({ _id: 'task:1' }); }));
    const u = await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await fireEvent.input(u.input(), { target: { value: 'Buy paint' } });
      await fireEvent.keyDown(u.input(), { key: 'Enter' });
      vi.advanceTimersByTime(8000);
      await tick();
      finish();
      await vi.waitFor(() => expect(calls()).toContain('hide_quick_add'));
      await vi.waitFor(() => expect(u.input().value).toBe(''));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a changed task after no answer is a new request', async () => {
    createTask.mockImplementation(() => new Promise(() => {}));
    const u = await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await fireEvent.input(u.input(), { target: { value: 'Buy paint' } });
      await fireEvent.keyDown(u.input(), { key: 'Enter' });
      vi.advanceTimersByTime(8000);
      await tick();
      await fireEvent.input(u.input(), { target: { value: 'Buy brushes' } });
      await fireEvent.keyDown(u.input(), { key: 'Enter' });
      await vi.waitFor(() => expect(createTask).toHaveBeenCalledTimes(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps Ctrl+F, Ctrl+P and the main window\'s other shortcuts from the browser engine', async () => {
    await open();
    for (const key of ['f', 'p', 'k', 'n']) expect(await fireEvent.keyDown(window, { key, ctrlKey: true }), key).toBe(false);
    expect(await fireEvent.keyDown(window, { key: 'f', ctrlKey: true, altKey: true })).toBe(true);
  });
});
