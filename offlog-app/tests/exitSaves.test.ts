import { describe, expect, it, vi, afterEach, afterAll } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';
// Clears the minute and hour timers the app's start-up leaves running.
import './bootTimers';

// Every way out of the window saves what an open editor holds: Windows can end
// the app any time after its window is left, and the page is told nothing.
// App.svelte boots against the real in-memory database; an editor is stood in
// for by a save registered with keepOnLeave, as CardDetail and ProjectNote do.
vi.setConfig({ testTimeout: 30_000 });

const m = vi.hoisted(() => ({
  tauri: false,
  invoked: [] as string[],
  handlers: new Map<string, (e: { payload: unknown }) => void>(),
}));
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return {
    ...actual, hasShownNamePrompt: () => true, isAppLockEnabled: () => false,
    isTauri: () => m.tauri,
    invokeTauri: async (cmd: string) => { m.invoked.push(cmd); return undefined; },
  };
});
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: (e: { payload: unknown }) => void) => { m.handlers.set(name, fn); return () => {}; },
  emit: async () => {},
}));
vi.mock('../src/lib/desktop/updateChecker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/desktop/updateChecker')>();
  return { ...actual, startBackgroundUpdateChecks: () => {} };
});
vi.mock('../src/lib/desktop/quickWindow', () => ({ listenForQuickWindow: async () => {} }));

import App from '../src/App.svelte';
import { cancelSync } from '../src/lib/db';
import { keepOnLeave, saveOpenEdits } from '../src/lib/openEdits';

async function renderReady() {
  const r = render(App);
  await waitFor(() => { if (!r.container.querySelector('.layout')) throw new Error('not ready'); }, { timeout: 15000 });
  return r;
}

let release: (() => void) | null = null;
function openEditor(save: (quitting: boolean) => unknown = () => {}) {
  const spy = vi.fn(save);
  release = keepOnLeave(spy);
  return spy;
}

afterEach(() => {
  release?.(); release = null;
  cleanup();
  m.tauri = false; m.invoked = []; m.handlers.clear();
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
});
afterAll(() => cancelSync());

describe('openEdits', () => {
  it('runs every open save with the quitting flag, waits for slow ones, and survives a failing one', async () => {
    let finish!: () => void;
    const slow = openEditor(() => new Promise<void>(r => { finish = r; }));
    const failing = vi.fn(() => { throw new Error('disk full'); });
    const releaseFailing = keepOnLeave(failing);
    let settled = false;
    const done = saveOpenEdits(true).then(() => { settled = true; });
    await new Promise(r => setTimeout(r, 10));
    expect(slow).toHaveBeenCalledWith(true);
    expect(failing).toHaveBeenCalledWith(true);
    expect(settled).toBe(false);
    finish();
    await done;
    expect(settled).toBe(true);
    releaseFailing();
  });

  it('a released editor is no longer saved, and a plain leave is not quitting', async () => {
    const save = openEditor();
    await saveOpenEdits();
    expect(save).toHaveBeenCalledWith(false);
    release!(); release = null;
    save.mockClear();
    await saveOpenEdits();
    expect(save).not.toHaveBeenCalled();
  });
});

describe('leaving the window saves the open editor', () => {
  it('on window blur', async () => {
    await renderReady();
    const save = openEditor();
    window.dispatchEvent(new Event('blur'));
    expect(save).toHaveBeenCalledWith(false);
  });

  it('when the page is hidden, and not when it shows again', async () => {
    await renderReady();
    const save = openEditor();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(save).not.toHaveBeenCalled();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(save).toHaveBeenCalledWith(false);
  });
});

describe('the Windows tray saves the open editor', () => {
  it('when the window goes to the tray', async () => {
    m.tauri = true;
    await renderReady();
    await waitFor(() => expect(m.handlers.has('window-away')).toBe(true));
    const save = openEditor();
    m.handlers.get('window-away')!({ payload: true });
    expect(save).toHaveBeenCalledWith(false);
  });

  it('Quit saves as quitting and ends the app only after the save finishes', async () => {
    m.tauri = true;
    await renderReady();
    await waitFor(() => expect(m.handlers.has('quitting')).toBe(true));
    let finish!: () => void;
    const save = openEditor(() => new Promise<void>(r => { finish = r; }));
    m.handlers.get('quitting')!({ payload: null });
    await new Promise(r => setTimeout(r, 20));
    expect(save).toHaveBeenCalledWith(true);
    expect(m.invoked).not.toContain('quit_now');
    finish();
    await waitFor(() => expect(m.invoked).toContain('quit_now'));
  });
});
