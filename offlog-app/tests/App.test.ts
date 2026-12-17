import { describe, expect, it, vi, afterEach, afterAll } from 'vitest';
// Clears the minute and hour timers the app's start-up leaves running.
import './bootTimers';

// Each test boots the whole app (real database, lazily loaded desktop views),
// which under a full parallel run can take most of vitest's default 5 s.
vi.setConfig({ testTimeout: 20000 });
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';

// App.svelte against the real in-memory database (setup.ts), with only App
// Lock forced on or off. Covers the two places App itself decides what
// opens: the lock gate on overlay openers, and the Undo toast's target.
let lockOn = false;
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return { ...actual, isAppLockEnabled: () => lockOn, hasShownNamePrompt: () => true };
});

import App from '../src/App.svelte';
import db, { createTask, deleteTask, getTaskById, putProjectNote, addCustomFieldDef, cancelSync } from '../src/lib/db';
import { projects } from '../src/lib/store';
import { closeAll, openLayers } from '../src/lib/modalStack';
import { pendingOpenTaskId } from '../src/lib/notifications';
import { confirmAction } from '../src/lib/confirm';

// Every test here starts the whole app, which takes seconds on a busy computer.
vi.setConfig({ testTimeout: 30_000 });
async function renderReady(locked: boolean) {
  lockOn = locked;
  const r = render(App);
  await waitFor(() => { if (!r.container.querySelector('.layout')) throw new Error('not ready'); }, { timeout: 15000 });
  return r;
}

async function firstProjectTask(title: string) {
  const p = get(projects)[0];
  return createTask(p._id, p.space_id, p.columns[0].id, title);
}

afterEach(() => { cleanup(); lockOn = false; pendingOpenTaskId.set(null); });
// Booting starts a live sync (to an in-memory stand-in for the server); left
// running, it outlives the file and writes to Node's own localStorage.
afterAll(() => cancelSync());

// Nothing opens while locked, and every overlay sits in an inert wrapper:
// a task opened from Search was once reachable with Tab from the lock screen.
describe('App Lock keeps overlays shut', () => {
  it('opens search and Quick Add from the keyboard when unlocked', async () => {
    const { container } = await renderReady(false);
    await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(container.ownerDocument.querySelector('.search-panel')).toBeTruthy());
    await fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    await waitFor(() => expect(container.ownerDocument.querySelector('[role="dialog"][aria-label="Quick Add"]')).toBeTruthy());
  });

  it('opens search from Ctrl+F instead of the browser engine find bar', async () => {
    const { container } = await renderReady(false);
    const ev = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => expect(container.ownerDocument.querySelector('.search-panel')).toBeTruthy());
  });

  it('ignores Ctrl+K, Ctrl+N and ? while locked', async () => {
    const { container } = await renderReady(true);
    const doc = container.ownerDocument;
    await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    await fireEvent.keyDown(document.body, { key: '?' });
    await new Promise(r => setTimeout(r, 50));
    expect(doc.querySelector('.search-panel')).toBeNull();
    expect(doc.querySelector('[role="dialog"][aria-label="Quick Add"]')).toBeNull();
    expect(doc.querySelector('.shortcuts-panel')).toBeNull();
  });

  it('puts every overlay and message behind the lock', async () => {
    const { container } = await renderReady(true);
    const gates = [...container.ownerDocument.querySelectorAll('.lock-gate')];
    expect(gates.length).toBe(2);
    for (const g of gates) expect((g as HTMLElement).inert).toBe(true);
    for (const sel of ['.toasts', '.announce']) {
      const el = container.ownerDocument.querySelector(sel);
      if (el) expect(gates.some(g => g.contains(el))).toBe(true);
    }
  });

  it('opens nothing over a waiting question', async () => {
    const { container } = await renderReady(false);
    const answer = confirmAction('Delete project?', { danger: true });
    await waitFor(() => expect(container.ownerDocument.querySelector('.confirm-panel')).toBeTruthy());
    await fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await new Promise(r => setTimeout(r, 50));
    expect(container.ownerDocument.querySelector('.search-panel')).toBeNull();
    expect(container.ownerDocument.querySelector('[role="dialog"][aria-label="Quick Add"]')).toBeNull();
    await fireEvent.keyDown(window, { key: 'Escape' });
    await expect(answer).resolves.toBe(false);
  });

  it('holds a notification tap while locked instead of opening the task', async () => {
    const { container } = await renderReady(true);
    const task = await firstProjectTask('From a reminder');
    pendingOpenTaskId.set(task._id!);
    await new Promise(r => setTimeout(r, 100));
    expect(container.ownerDocument.querySelector('.title-input')).toBeNull();
    expect(get(pendingOpenTaskId)).toBe(task._id);
  });
});

// The toast used to restore "the most recently deleted task by updated_at",
// which is not the one just deleted when another deletion sorts later.
describe('App undo-delete toast', () => {
  it('names and restores the task that was just deleted', async () => {
    const { container, findByText } = await renderReady(false);
    const other = await firstProjectTask('Synced delete');
    // A deletion that sorts later than anything done now, as a synced delete
    // from a device with a fast clock would.
    const doc = await db.get(other._id!);
    await db.put({ ...doc, deleted: true, updated_at: '2999-01-01T00:00:00.000Z' });
    const mine = await firstProjectTask('Just deleted');

    await deleteTask(mine._id!);
    await findByText('Deleted "Just deleted"');
    await fireEvent.click(container.ownerDocument.querySelector('.toast-undo') as HTMLButtonElement);

    await waitFor(async () => expect((await getTaskById(mine._id!))?.deleted).toBe(false));
    expect((await getTaskById(other._id!))?.deleted).toBe(true);
  });
});

// App never remounts, so the Board's Filters menu once kept the field list it
// read at startup until the app was restarted.
describe('Board filters', () => {
  it('offer a field added after startup', async () => {
    const { container } = await renderReady(false);
    const doc = container.ownerDocument;
    const p = get(projects)[0];
    const projectLink = () => [...doc.querySelectorAll<HTMLElement>('.sidebar button, .sidebar [role="button"]')].find(e => e.textContent?.trim() === p.name);
    await waitFor(() => expect(projectLink()).toBeTruthy());
    await fireEvent.click(projectLink()!);
    await waitFor(() => expect(doc.querySelector('button[aria-label="Filters"]')).toBeTruthy());
    await fireEvent.click(doc.querySelector('button[aria-label="Filters"]') as HTMLButtonElement);
    expect(doc.querySelector('.add-field-filter-btn')).toBeNull();
    await addCustomFieldDef('Course', 'text');
    await waitFor(() => expect(doc.querySelector('.add-field-filter-btn')).toBeTruthy());
    (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations ??= () => []; // jsdom has none
    // One filter for Board and List: what is set on one is on in the other.
    await fireEvent.click([...doc.querySelectorAll<HTMLElement>('.prio-chip')].find(b => b.textContent?.trim() === 'High')!);
    await fireEvent.click(doc.querySelector('button[aria-label="List"]') as HTMLButtonElement);
    await waitFor(() => expect(doc.querySelector('.list-panel .filter-count')?.textContent).toBe('1'));
    await fireEvent.input(doc.querySelector('.list-panel .search-input')!, { target: { value: 'x' } });
    await fireEvent.click(doc.querySelector('button[aria-label="Board"]') as HTMLButtonElement);
    await waitFor(() => expect(doc.querySelector('.board-header .filter-count')?.textContent).toBe('2'));
  });
});

// While the PC sleeps the countdown timer stalls, and the first mouse move
// after waking used to restart it instead of noticing the hours that passed.
describe('App Lock after the PC sleeps', () => {
  it('locks on the first input once the timeout has passed on the wall clock', async () => {
    localStorage.setItem('offlog_app_lock_timeout_minutes', '5');
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
    try {
      const r = await renderReady(false);
      lockOn = true;
      window.dispatchEvent(new Event('mousemove'));
      offset = 2 * 60000;
      window.dispatchEvent(new Event('mousemove'));
      await new Promise(res => setTimeout(res, 50));
      expect(r.container.querySelector('.lock-screen')).toBeNull();
      offset += 6 * 60000;
      window.dispatchEvent(new Event('mousemove'));
      await waitFor(() => expect(r.container.querySelector('.lock-screen')).not.toBeNull());
    } finally {
      nowSpy.mockRestore();
      localStorage.removeItem('offlog_app_lock_timeout_minutes');
    }
  });
});

describe('Project notes panel', () => {
  it('opens from a search result or the header button, and closes on Escape', async () => {
    closeAll(); // layers the tests above left open
    const { container } = await renderReady(false);
    const p = get(projects)[0];
    await putProjectNote(p._id, 'wifi 1234');
    await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const doc = container.ownerDocument;
    await waitFor(() => expect(doc.querySelector('.search-input')).toBeTruthy());
    await fireEvent.input(doc.querySelector('.search-input')!, { target: { value: 'wifi 1234' } });
    await waitFor(() => expect(doc.querySelector('.result-match-hint')?.textContent).toContain('wifi 1234'));
    await fireEvent.click(doc.querySelector('.result-match-hint')!.closest('.result-row')!);
    await waitFor(() => expect(container.querySelector('.notes-panel .md-content')?.textContent).toContain('wifi 1234'));
    const btn = container.querySelector('.notes-btn') as HTMLElement;
    await waitFor(() => expect(btn.classList.contains('has')).toBe(true));
    await waitFor(() => expect(doc.querySelector('.search-panel')).toBeNull(), { timeout: 3000 });
    // Escape in something else that has focus is not for the panel.
    await fireEvent.keyDown(container.querySelector('.view-btn')!, { key: 'Escape' });
    expect(container.querySelector('.notes-panel')).toBeTruthy();
    await fireEvent.keyDown(container.querySelector('.notes-panel .md-content')!, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.notes-panel')).toBeNull());
    await fireEvent.click(btn);
    await waitFor(() => expect(container.querySelector('.notes-panel')).toBeTruthy());
    await fireEvent.click(btn);
    await waitFor(() => expect(container.querySelector('.notes-panel')).toBeNull());
  });
});

describe('App Lock "Immediately"', () => {
  it('never locks while in use, and locks on coming back to the app', async () => {
    localStorage.setItem('offlog_app_lock_timeout_minutes', '0');
    const hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    try {
      const r = await renderReady(false);
      lockOn = true;
      window.dispatchEvent(new Event('mousemove'));
      await new Promise(res => setTimeout(res, 50));
      expect(r.container.querySelector('.lock-screen')).toBeNull();
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => expect(r.container.querySelector('.lock-screen')).not.toBeNull());
    } finally {
      localStorage.removeItem('offlog_app_lock_timeout_minutes');
      delete (document as { hidden?: boolean }).hidden;
      if (hidden) Object.defineProperty(Document.prototype, 'hidden', hidden);
    }
  });
});

describe('keyboard shortcuts', () => {
  it('Ctrl+N again keeps what was typed in Quick Add', async () => {
    await renderReady(false);
    const box = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"][aria-label="Quick Add"] .title-input');
    await fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    await waitFor(() => expect(box()).toBeTruthy());
    await fireEvent.input(box()!, { target: { value: 'Half typed' } });
    await fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    await new Promise(r => setTimeout(r, 50));
    expect(box()!.value).toBe('Half typed');
    closeAll();
    await waitFor(() => expect(box()).toBeNull());
    await fireEvent.keyDown(window, { key: 'N', ctrlKey: true }); // Caps Lock
    await waitFor(() => expect(box()).toBeTruthy());
  });

  it('works on a Russian layout', async () => {
    const { container } = await renderReady(false);
    await fireEvent.keyDown(window, { key: 'л', code: 'KeyK', ctrlKey: true });
    await waitFor(() => expect(container.ownerDocument.querySelector('.search-panel')).toBeTruthy());
  });
});

// A task window swapped for another task's: the first saves itself, to itself.
describe('opening another task over an edited one', () => {
  it('keeps the edit, on the right task', async () => {
    closeAll(); // layers other tests left
    await renderReady(false);
    const a = await firstProjectTask('Task A'), b = await firstProjectTask('Task B');
    const title = () => document.querySelector<HTMLTextAreaElement>('.title-input');
    pendingOpenTaskId.set(a._id!);
    await waitFor(() => expect(title()?.value).toBe('Task A'));
    await fireEvent.input(title()!, { target: { value: 'A edited' } });
    pendingOpenTaskId.set(b._id!);
    await waitFor(() => expect(title()?.value).toBe('Task B'));
    await waitFor(async () => expect((await getTaskById(a._id!))?.title).toBe('A edited'));
    expect((await getTaskById(b._id!))?.title).toBe('Task B');
    expect(get(openLayers)).toBe(1);
    closeAll();
  });
});

// Opening a project from the Dashboard with the keyboard dropped the focus.
describe('opening a project from the Dashboard', () => {
  it('lands the keyboard on the project\'s name', async () => {
    const { container } = await renderReady(false);
    await fireEvent.click([...container.querySelectorAll<HTMLElement>('.nav-btn')].find(b => b.textContent!.includes('Dashboard'))!);
    const card = await waitFor(() => { const c = container.querySelector<HTMLElement>('.proj-card'); if (!c) throw new Error('no card'); return c; });
    card.focus();
    await fireEvent.keyDown(card, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement?.classList.contains('board-title')).toBe(true));
  });
});
