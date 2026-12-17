import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

// CardDetail talks to db.ts/store.ts/notifications.ts for everything —
// mocked here so this is a true component test (save/diff logic, not a
// round-trip through the real database, which db.test.ts already covers).
const updateTask = vi.fn().mockResolvedValue(undefined);
const deleteTask = vi.fn().mockResolvedValue(undefined);
const archiveTask = vi.fn().mockResolvedValue(undefined);
const unarchiveTask = vi.fn().mockResolvedValue(undefined);
const moveTaskToProject = vi.fn();
const duplicateTask = vi.fn().mockResolvedValue({ _id: 'task:copy' });
const getRelatedTasks = vi.fn().mockResolvedValue([]);
const searchTasksForLinking = vi.fn().mockResolvedValue([]);
const linkRelatedTask = vi.fn().mockResolvedValue(undefined);
const unlinkRelatedTask = vi.fn().mockResolvedValue(undefined);
const getBlockingTasks = vi.fn().mockResolvedValue([]);
const getAllTags = vi.fn().mockResolvedValue([]);
const linkBlockedBy = vi.fn().mockResolvedValue(undefined);
const unlinkBlockedBy = vi.fn().mockResolvedValue(undefined);
const stored = vi.hoisted(() => ({ task: null as object | null }));
const restoreTask = vi.fn().mockResolvedValue(undefined);
const skipRecurrence = vi.fn().mockResolvedValue(undefined);
const getAttachmentBlob = vi.fn().mockResolvedValue(null);
const deleteAttachment = vi.fn().mockResolvedValue({ attachments: [] });
vi.mock('../src/lib/db', () => ({
  getTaskById: async (id: string) => stored.task && { ...stored.task, _id: id },
  updateTask: (...args: unknown[]) => restoreTask(...args),
  // The merge with the stored task is db.test.ts's; here, what was edited.
  saveTaskEdits: (id: string, _base: unknown, edits: unknown) => updateTask(id, edits),
  deleteTask: (...args: unknown[]) => deleteTask(...args),
  archiveTask: (...args: unknown[]) => archiveTask(...args),
  unarchiveTask: (...args: unknown[]) => unarchiveTask(...args),
  moveTaskToProject: (...args: unknown[]) => moveTaskToProject(...args),
  duplicateTask: (...args: unknown[]) => duplicateTask(...args),
  getAllTags: (...args: unknown[]) => getAllTags(...args),
  getTagColorOverrides: vi.fn().mockResolvedValue({}),
  ensureFreshTagColor: vi.fn().mockResolvedValue(undefined),
  getCustomFieldDefs: () => getCustomFieldDefs(),
  findTasksByTitleInProject: vi.fn().mockResolvedValue([]),
  findSimilarNotes: vi.fn().mockResolvedValue([]),
  getRelatedTasks: (...args: unknown[]) => getRelatedTasks(...args),
  searchTasksForLinking: (...args: unknown[]) => searchTasksForLinking(...args),
  linkRelatedTask: (...args: unknown[]) => linkRelatedTask(...args),
  unlinkRelatedTask: (...args: unknown[]) => unlinkRelatedTask(...args),
  getBlockingTasks: (...args: unknown[]) => getBlockingTasks(...args),
  linkBlockedBy: (...args: unknown[]) => linkBlockedBy(...args),
  unlinkBlockedBy: (...args: unknown[]) => unlinkBlockedBy(...args),
  isBlockerResolved: vi.fn().mockReturnValue(false),
  addAttachment: (...args: unknown[]) => addAttachment(...args),
  deleteAttachment: (...args: unknown[]) => deleteAttachment(...args),
  getAttachmentBlob: (...args: unknown[]) => getAttachmentBlob(...args),
  skipRecurrence: (...args: unknown[]) => skipRecurrence(...args),
  // Real value, not undefined: `attachments.length >= undefined` is always
  // false, so a mock without it silently disables the per-task cap.
  ATTACHMENT_MAX_PER_TASK: 10,
}));

// blobToBase64() reads through a real FileReader, which jsdom emulates with
// genuine (if usually fast) async I/O timing -- unreliable under this whole
// suite's full parallel load. Every other helper here is real; only the
// actual file read is swapped for a synchronous stand-in.
vi.mock('../src/lib/shared/taskHelpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/shared/taskHelpers')>();
  return { ...actual, blobToBase64: vi.fn().mockResolvedValue('eA=='), // "x" in base64
    openAttachmentFile: (...a: unknown[]) => fileSpies.open(...a), saveAttachmentFile: (...a: unknown[]) => fileSpies.save(...a) };
});
const fileSpies = vi.hoisted(() => ({ open: vi.fn(), save: vi.fn(), ask: vi.fn(), tauri: { on: false } }));
vi.mock('../src/lib/desktop/openNotice', () => ({ askOpenFile: (...a: unknown[]) => fileSpies.ask(...a) }));
vi.mock('../src/config', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/config')>()), isTauri: () => fileSpies.tauri.on }));

const getCustomFieldDefs = vi.fn().mockResolvedValue([]);
const addAttachment = vi.fn().mockResolvedValue({ attachments: [{ key: 'att:1', filename: 'notes.txt', size: 12, content_type: 'text/plain', added_at: '2026-08-26T00:00:00.000Z' }] });
const reloadTasks = vi.fn().mockResolvedValue(undefined);
const showError = vi.fn();
vi.mock('../src/lib/store', () => ({
  reloadTasks: (...args: unknown[]) => reloadTasks(...args),
  showError: (...args: unknown[]) => showError(...args),
  modalOpen: writable(false),
  projects: writable([]),
  spaces: writable([]),
}));

vi.mock('../src/lib/notifications', () => ({
  requestPermission: vi.fn(),
  permissionState: writable('default'),
}));

// The real confirmAction resolves via <ConfirmDialog/> mounted in
// App.svelte's root — not present here, so its promise would hang
// forever. Mocked per-test to simulate the user's confirm/cancel click.
const confirmAction = vi.fn();
vi.mock('../src/lib/confirm', () => ({
  confirmAction: (...args: unknown[]) => confirmAction(...args),
}));

import { projects, spaces } from '../src/lib/store';
import CardDetail from '../src/lib/desktop/CardDetail.svelte';
import { get } from 'svelte/store';
import { closeAll, openLayers } from '../src/lib/modalStack';
import { saveOpenEdits } from '../src/lib/openEdits';
import { undoToasts, runUndo } from '../src/lib/undoToast';

function mkProject(): ProjectDoc {
  return {
    _id: 'project:1', type: 'project', space_id: 'space:unsorted', name: 'Test Project',
    position: 0,
    columns: [
      { id: 'col:idea', name: 'Idea' },
      { id: 'col:task', name: 'Task' },
      { id: 'col:done', name: 'Completed' },
    ],
    default_view: 'kanban', updated_at: new Date().toISOString(), source: 'pc',
  };
}

function mkTask(overrides: Partial<TaskDoc> = {}): TaskDoc {
  return {
    _id: 'task:1', type: 'task', project_id: 'project:1', space_id: 'space:unsorted',
    column_id: 'col:idea', title: 'Original title', body: '', priority: 1,
    due_date: null, reminder_at: null, tags: [], position: 1024,
    deleted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    source: 'pc',
    ...overrides,
  };
}

beforeEach(() => {
  updateTask.mockClear();
  deleteTask.mockClear();
  archiveTask.mockClear();
  duplicateTask.mockClear();
  reloadTasks.mockClear();
  showError.mockClear();
  confirmAction.mockReset();
  getAllTags.mockReset().mockResolvedValue([]);
  getRelatedTasks.mockReset().mockResolvedValue([]);
  searchTasksForLinking.mockReset().mockResolvedValue([]);
  linkRelatedTask.mockReset().mockResolvedValue(undefined);
  unlinkRelatedTask.mockReset().mockResolvedValue(undefined);
  getBlockingTasks.mockReset().mockResolvedValue([]);
  linkBlockedBy.mockReset().mockResolvedValue(undefined);
  unlinkBlockedBy.mockReset().mockResolvedValue(undefined);
  deleteAttachment.mockReset().mockResolvedValue({ attachments: [] });
  addAttachment.mockReset().mockResolvedValue({ attachments: [{ key: 'att:1', filename: 'notes.txt', size: 12, content_type: 'text/plain', added_at: '2026-08-26T00:00:00.000Z' }] });
});

afterEach(() => cleanup());

describe('CardDetail save logic', () => {
  it('names the tag input for screen readers', () => {
    const { getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    expect(getByLabelText('Add a tag').tagName).toBe('INPUT');
  });

  it('the status pills move the task, the current one marked', async () => {
    const { getByRole, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    const bar = getByRole('group', { name: 'Status' });
    expect(bar.querySelector('[aria-pressed="true"]')?.textContent).toBe('Idea');
    await fireEvent.click(getByRole('button', { name: 'Task' }));
    expect(bar.querySelector('[aria-pressed="true"]')?.textContent).toBe('Task');
    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(updateTask).toHaveBeenCalled());
    expect(updateTask.mock.calls[0][1]).toMatchObject({ column_id: 'col:task' });
  });

  it('saves an edited title', async () => {
    const task = mkTask();
    const { getByPlaceholderText, getByText, getByLabelText } = render(CardDetail, { props: { task, project: mkProject() } });

    const titleInput = getByPlaceholderText('Task title') as HTMLTextAreaElement;
    await fireEvent.input(titleInput, { target: { value: 'Updated title' } });
    await fireEvent.click(getByLabelText('Close'));

    // save() now flushes attachments/related/blocked-by before the main
    // updateTask call (all batched into Save, not immediate-write anymore),
    // so a real Save takes a few more microtask hops than fireEvent.click's
    // own implicit tick() covers.
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
    const [id, changes] = updateTask.mock.calls[0];
    expect(id).toBe('task:1');
    expect(changes.title).toBe('Updated title');
  });

  it('a cleared title keeps the old one', async () => {
    const { getByPlaceholderText, getByText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(getByPlaceholderText('Task title') as HTMLTextAreaElement, { target: { value: '   ' } });
    await fireEvent.click(getByLabelText('Close'));
    await new Promise(r => setTimeout(r, 50));
    for (const [, changes] of updateTask.mock.calls) expect(changes).not.toHaveProperty('title');
  });

  it('writes only what was edited here, so changes made meanwhile elsewhere survive', async () => {
    const task = mkTask({ reminder_at: new Date(2030, 0, 1, 9, 0).toISOString(), column_id: 'col:idea' });
    const { getByPlaceholderText, getByText, getByLabelText } = render(CardDetail, { props: { task, project: mkProject() } });
    await fireEvent.input(getByPlaceholderText('Task title') as HTMLTextAreaElement, { target: { value: 'Renamed' } });
    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
    const [, changes] = updateTask.mock.calls[0];
    expect(Object.keys(changes)).toEqual(['title']);
  });

  it('reloads tasks after a successful save', async () => {
    const { getByText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(reloadTasks).toHaveBeenCalledTimes(1));
  });

  it('shows an error and keeps the card open if the save fails', async () => {
    updateTask.mockRejectedValueOnce(new Error('network down'));
    const { getByText, getByPlaceholderText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(getByPlaceholderText('Task title') as HTMLTextAreaElement, { target: { value: 'Edited' } });
    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1));
    // Still open: a failed save must not close, so the user can retry
    // without losing whatever else they'd typed.
    expect(getByPlaceholderText('Task title')).toBeTruthy();
  });

  it('shows an error instead of crashing if loading tags/fields/related tasks fails on open', async () => {
    getAllTags.mockRejectedValueOnce(new Error('db unreachable'));
    render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1));
    expect(String(showError.mock.calls[0][0])).toMatch(/load/i);
  });

  it('sets due_date via the "Today" quick-shortcut and saves it as a bare date string', async () => {
    const task = mkTask();
    const { getByText, container, getByLabelText } = render(CardDetail, { props: { task, project: mkProject() } });

    // option C: Due date is a mandatory, always-visible field now (no
    // toggle) -- no need to open anything first to reach the shortcut.
    const todayShortcut = container.querySelector('.due-shortcut') as HTMLButtonElement;
    expect(todayShortcut?.textContent).toBe('Today');
    await fireEvent.click(todayShortcut);
    await fireEvent.click(getByLabelText('Close'));

    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
    const [, changes] = updateTask.mock.calls[0];
    const expected = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const expectedStr = `${expected.getFullYear()}-${pad(expected.getMonth() + 1)}-${pad(expected.getDate())}`;
    expect(changes.due_date).toBe(expectedStr);
  });

  it('reports every rejected file in a batch, not just the last one', async () => {
    // The rejection message used to live in one shared variable that each
    // file overwrote, so only the final file's outcome survived -- and a
    // success after a failure cleared it outright, attaching some files and
    // saying nothing. Both files here are rejected on extension alone, which
    // keeps the test off the FileReader and so deterministic under load.
    const task = mkTask();
    const { container } = render(CardDetail, { props: { task, project: mkProject() } });

    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    const attachToggle = [...container.querySelectorAll('.extra-block-toggle')]
      .find(b => (b.textContent ?? '').includes('Attachments')) as HTMLButtonElement;
    expect(attachToggle).toBeTruthy();
    await fireEvent.click(attachToggle);

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    Object.defineProperty(input, 'files', {
      value: [
        new File(['x'], 'holiday.heic', { type: 'image/heic' }),
        new File(['y'], 'clip.heif', { type: 'image/heif' }),
      ],
      configurable: true,
    });
    await fireEvent.change(input);

    await waitFor(() => {
      const text = container.textContent ?? '';
      // Both named, not just whichever came last.
      expect(text).toContain('holiday.heic');
      expect(text).toContain('clip.heif');
      // And the count makes a partial outcome impossible to misread.
      expect(text).toContain('0 of 2');
    });
  });

  it('toggling a checklist item\'s "done" state persists on save (Extras opened manually)', async () => {
    const task = mkTask({ checklist: [{ text: 'Step 1', done: false }] });
    const { getByText, container, getByLabelText } = render(CardDetail, { props: { task, project: mkProject() } });

    // Owner feedback, 2026-07-30: neither Extras nor any of its five
    // nested blocks auto-open just because they already have content --
    // opening each is always a manual action now. Checklist is the
    // second .extra-block-toggle (Repeat & reminder is the first).
    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    await fireEvent.click(container.querySelectorAll('.extra-block-toggle')[1] as HTMLButtonElement);

    const checkbox = container.querySelector('.checklist-check') as HTMLButtonElement;
    expect(checkbox).toBeTruthy();
    await fireEvent.click(checkbox);
    await fireEvent.click(getByLabelText('Close'));

    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
    const [, changes] = updateTask.mock.calls[0];
    expect(changes.checklist?.[0].done).toBe(true);
  });
});

function openExtraBlock(container: HTMLElement, label: string) {
  return fireEvent.click(
    [...container.querySelectorAll('.extra-block-toggle')].find(b => (b.textContent ?? '').includes(label)) as HTMLButtonElement,
  );
}

describe('CardDetail batches related/blocked-by/attachments into Save', () => {
  it('does not link a related task until Save, then links it', async () => {
    const other = mkTask({ _id: 'task:2', title: 'Other task' });
    searchTasksForLinking.mockResolvedValue([other]);
    const { container, getByText, getByPlaceholderText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    await openExtraBlock(container, 'Linked tasks');
    await fireEvent.input(getByPlaceholderText('Find a task to link…'), { target: { value: 'Other' } });
    await waitFor(() => expect(getByText('Other task')).toBeTruthy());
    await fireEvent.click(getByLabelText('Link Other task as related'));

    // Picking a suggestion only edits the local list -- no write yet.
    expect(linkRelatedTask).not.toHaveBeenCalled();

    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(linkRelatedTask).toHaveBeenCalledWith('task:1', 'task:2'));
  });

  it('does not unlink a related task until Save, then unlinks it', async () => {
    const other = mkTask({ _id: 'task:2', title: 'Other task' });
    getRelatedTasks.mockResolvedValue([other]);
    const { container, getByText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    await openExtraBlock(container, 'Linked tasks');
    await waitFor(() => expect(getByText('Other task')).toBeTruthy());
    await fireEvent.click(getByLabelText('Remove link to Other task, related'));

    expect(unlinkRelatedTask).not.toHaveBeenCalled();

    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(unlinkRelatedTask).toHaveBeenCalledWith('task:1', 'task:2'));
  });

  it('a task already related is still offered as a blocker, and each link is removed on its own', async () => {
    const other = mkTask({ _id: 'task:2', title: 'Other task' });
    getRelatedTasks.mockResolvedValue([other]);
    searchTasksForLinking.mockResolvedValue([other]);
    const { container, getByPlaceholderText, findByLabelText, queryByLabelText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    await openExtraBlock(container, 'Linked tasks');
    await findByLabelText('Remove link to Other task, related');
    await fireEvent.input(getByPlaceholderText('Find a task to link…'), { target: { value: 'Other' } });
    const add = await findByLabelText('Link Other task as blocked by');
    expect(queryByLabelText('Link Other task as related')).toBeNull();
    await fireEvent.click(add);
    await fireEvent.click(getByLabelText('Remove link to Other task, related'));
    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(linkBlockedBy).toHaveBeenCalledWith('task:1', 'task:2'));
    expect(unlinkRelatedTask).toHaveBeenCalledWith('task:1', 'task:2');
    expect(linkRelatedTask).not.toHaveBeenCalled();
  });

  it('rolls back a blocked-by link that turns out to be a cycle at Save time', async () => {
    const blocker = mkTask({ _id: 'task:2', title: 'Blocker task' });
    searchTasksForLinking.mockResolvedValue([blocker]);
    linkBlockedBy.mockRejectedValue(new Error('circular dependency'));
    const { container, getByText, getByPlaceholderText, queryByText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    await openExtraBlock(container, 'Linked tasks');
    await fireEvent.input(getByPlaceholderText('Find a task to link…'), { target: { value: 'Blocker' } });
    await waitFor(() => expect(getByText('Blocker task')).toBeTruthy());
    await fireEvent.click(getByLabelText('Link Blocker task as blocked by'));

    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(showError).toHaveBeenCalled());
    expect(String(showError.mock.calls[0][0])).toContain('already block each other');
    // The invalid link doesn't linger in the list looking like it worked.
    expect(queryByText('Blocker task')).toBeNull();
  });

  it('does not attach a picked file until Save, then attaches it', async () => {
    const { container, getByText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    await openExtraBlock(container, 'Attachments');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'notes.txt', { type: 'text/plain' })], configurable: true });
    await fireEvent.change(input);

    await waitFor(() => expect(container.textContent).toContain('notes.txt'));
    expect(addAttachment).not.toHaveBeenCalled();

    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(addAttachment).toHaveBeenCalledWith('task:1', expect.objectContaining({ filename: 'notes.txt' })));
  });

  it('closing with × writes a picked attachment and a removed link', async () => {
    const other = mkTask({ _id: 'task:2', title: 'Other task' });
    getRelatedTasks.mockResolvedValue([other]);
    searchTasksForLinking.mockResolvedValue([]);
    const { container, getByText, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await fireEvent.click(container.querySelector('.extras-toggle') as HTMLButtonElement);
    await openExtraBlock(container, 'Linked tasks');
    await waitFor(() => expect(getByText('Other task')).toBeTruthy());
    await fireEvent.click(getByLabelText('Remove link to Other task, related'));
    await openExtraBlock(container, 'Attachments');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'notes.txt', { type: 'text/plain' })], configurable: true });
    await fireEvent.change(input);
    await waitFor(() => expect(container.textContent).toContain('notes.txt'));

    await fireEvent.click(getByLabelText('Close'));

    await waitFor(() => expect(unlinkRelatedTask).toHaveBeenCalled());
    await waitFor(() => expect(addAttachment).toHaveBeenCalled());
  });
});

// The calendar is mounted after CardDetail, so CardDetail's window Escape
// listener runs first; the picker marks the Escape handled in the capture
// phase so only the popover closes.
describe('CardDetail Escape with a popover open', () => {
  it('closes only the open calendar, then the panel on a second Escape', async () => {
    // closeOnBack's 400ms fallback from an earlier test's close must not
    // unwind this test's layer mid-test.
    await new Promise(r => setTimeout(r, 450));
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const { container, getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    const trigger = container.querySelector('.cal-trigger') as HTMLButtonElement;
    await fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(back).not.toHaveBeenCalled();

    await fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(back).toHaveBeenCalledTimes(1));
    await new Promise(r => setTimeout(r, 450));
    back.mockRestore();
  });

  it('closes only the ⋯ menu, then the panel on a second Escape', async () => {
    await new Promise(r => setTimeout(r, 450));
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const { getByLabelText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    const trigger = getByLabelText('More actions');
    await fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(back).not.toHaveBeenCalled();

    await fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(back).toHaveBeenCalledTimes(1));
    await new Promise(r => setTimeout(r, 450));
    back.mockRestore();
  });
});

// Closing never throws an edit away, whichever way the editor is left, as on
// the phone. Delete, archive and skip are the exceptions; duplicate saves
// first, so the copy is what the editor shows.
describe('CardDetail closing keeps edits & delete', () => {
  it.each([
    ['×', (u: ReturnType<typeof render>) => fireEvent.click(u.getByLabelText('Close'))],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
    ['a click outside', (u: ReturnType<typeof render>) => fireEvent.click(u.container.querySelector('.overlay')!)],
    ['the back gesture', () => { window.dispatchEvent(new PopStateEvent('popstate')); return Promise.resolve(true); }],
  ])('closing with %s saves the edit', async (_how, close) => {
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Kept on close' } });
    await close(utils);
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:1', expect.objectContaining({ title: 'Kept on close' })));
  });

  it('a back gesture while × is still saving does not save a second time', async () => {
    let release!: () => void;
    updateTask.mockImplementationOnce(() => new Promise<void>(r => { release = r; }));
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Saved once' } });
    await fireEvent.click(utils.getByLabelText('Close'));
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new PopStateEvent('popstate'));
    await new Promise(r => setTimeout(r, 20));
    release();
    await new Promise(r => setTimeout(r, 50));
    expect(updateTask).toHaveBeenCalledTimes(1);
  });

  it('leaving the window saves the typing and keeps the task open, without its status', async () => {
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Typed' } });
    await fireEvent.click(utils.getByRole('button', { name: 'Completed' }));
    await saveOpenEdits();
    expect(updateTask).toHaveBeenCalledTimes(1);
    expect(updateTask).toHaveBeenCalledWith('task:1', { title: 'Typed' });
    await saveOpenEdits();
    expect(updateTask).toHaveBeenCalledTimes(1);
    // Back to the text it opened with is an edit of what was just saved.
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Original title' } });
    await saveOpenEdits(true);
    expect(updateTask).toHaveBeenLastCalledWith('task:1', { title: 'Original title', column_id: 'col:done' });
    utils.unmount();
    await saveOpenEdits(true);
    expect(updateTask).toHaveBeenCalledTimes(2);
  });

  it('a failed save on leaving the window says so, and closing tries again', async () => {
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Typed' } });
    updateTask.mockRejectedValueOnce(new Error('boom'));
    await saveOpenEdits();
    expect(showError).toHaveBeenCalledTimes(1);
    await fireEvent.click(utils.getByLabelText('Close'));
    await waitFor(() => expect(updateTask).toHaveBeenLastCalledWith('task:1', { title: 'Typed' }));
  });

  it.each([['Archive', archiveTask], ['Skip', skipRecurrence]] as const)('%s saves the edits first', async (name, act) => {
    act.mockClear();
    const utils = render(CardDetail, { props: { task: mkTask({ _id: 'task:r', recurrence: 'daily', due_date: '2026-07-15' }), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Typed' } });
    updateTask.mockImplementationOnce(async () => { expect(act).not.toHaveBeenCalled(); });
    if (name === 'Archive') await fireEvent.click(utils.getByLabelText('More actions'));
    else {
      await fireEvent.click(utils.container.querySelector('.extras-toggle')!);
      await fireEvent.click(utils.container.querySelectorAll('.extra-block-toggle')[0]);
    }
    await fireEvent.click(utils.getByText(name));
    await waitFor(() => expect(act).toHaveBeenCalledWith('task:r'));
    expect(updateTask).toHaveBeenCalledWith('task:r', expect.objectContaining({ title: 'Typed' }));
  });

  it('Skip offers Undo, which puts the turn back', async () => {
    const turn = { due_date: '2026-07-15', reminder_at: '2026-07-15T07:00:00.000Z', checklist: [{ text: 'a', done: true }], repeat_day: 31, snoozed_from: '2026-07-15T06:00:00.000Z' };
    stored.task = { ...turn, title: 'Not part of a turn' };
    skipRecurrence.mockResolvedValueOnce({ due_date: '2026-07-16' });
    const utils = render(CardDetail, { props: { task: mkTask({ _id: 'task:s', recurrence: 'daily', due_date: '2026-07-15' }), project: mkProject() } });
    await fireEvent.click(utils.container.querySelector('.extras-toggle')!);
    await fireEvent.click(utils.container.querySelectorAll('.extra-block-toggle')[0]);
    await fireEvent.click(utils.getByText('Skip'));
    await waitFor(() => expect(get(undoToasts).map(t => t.key)).toContain('skip:task:s'));
    await runUndo('skip:task:s');
    expect(restoreTask).toHaveBeenCalledWith('task:s', turn);
    stored.task = null;
  });

  it('says so when the task was deleted on another device meanwhile', async () => {
    updateTask.mockResolvedValueOnce({ deleted: true });
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Typed' } });
    await fireEvent.click(utils.getByLabelText('Close'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringContaining('deleted on another device')));
  });

  it('duplicating saves the edits first, then copies', async () => {
    const order: string[] = [];
    updateTask.mockImplementationOnce(async () => { order.push('save'); });
    duplicateTask.mockImplementationOnce(async () => { order.push('copy'); return { _id: 'task:copy' }; });
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'Edited then copied' } });
    await fireEvent.click(utils.getByLabelText('More actions'));
    await fireEvent.click(utils.getByText('Duplicate'));
    await waitFor(() => expect(duplicateTask).toHaveBeenCalledWith('task:1'));
    expect(updateTask).toHaveBeenCalledWith('task:1', expect.objectContaining({ title: 'Edited then copied' }));
    expect(order).toEqual(['save', 'copy']);
  });

  it('deleting does not save the edits made before it', async () => {
    confirmAction.mockResolvedValue(true);
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(utils.getByPlaceholderText('Task title'), { target: { value: 'About to be deleted' } });
    await openActionsMenuAndClickDelete(utils);
    await waitFor(() => expect(deleteTask).toHaveBeenCalledWith('task:1'));
    await new Promise(r => setTimeout(r, 50));
    expect(updateTask).not.toHaveBeenCalled();
  });

  async function openActionsMenuAndClickDelete(utils: ReturnType<typeof render>) {
    await fireEvent.click(utils.getByLabelText('More actions'));
    await fireEvent.click(utils.getByText('Delete'));
  }

  it('Delete asks for confirmation, then soft-deletes and reloads', async () => {
    confirmAction.mockResolvedValue(true);
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await openActionsMenuAndClickDelete(utils);

    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(deleteTask).toHaveBeenCalledWith('task:1');
    expect(reloadTasks).toHaveBeenCalledTimes(1);
  });

  it('declining the confirmation deletes nothing', async () => {
    confirmAction.mockResolvedValue(false);
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await openActionsMenuAndClickDelete(utils);

    expect(deleteTask).not.toHaveBeenCalled();
    expect(reloadTasks).not.toHaveBeenCalled();
  });

  it('a failed delete surfaces an error (audited no-silent-failure invariant)', async () => {
    confirmAction.mockResolvedValue(true);
    deleteTask.mockRejectedValueOnce(new Error('storage error'));
    const utils = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });

    await openActionsMenuAndClickDelete(utils);

    expect(showError).toHaveBeenCalledTimes(1);
    expect(reloadTasks).not.toHaveBeenCalled();
  });
});

describe('CardDetail archive', () => {
  it('offers Undo, which restores the task', async () => {
    const { getByLabelText, getByText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.click(getByLabelText('More actions'));
    await fireEvent.click(getByText('Archive'));
    await waitFor(() => expect(get(undoToasts).map(t => t.msg)).toContain('Archived "Original title"'));
    await runUndo(get(undoToasts)[0].key);
    expect(unarchiveTask).toHaveBeenCalledWith('task:1');
  });

  it('an archived task offers Restore from archive instead; a failure says so', async () => {
    unarchiveTask.mockClear();
    const { getByLabelText, getByText, queryByText } = render(CardDetail, { props: { task: mkTask({ archived: true }), project: mkProject() } });
    await fireEvent.click(getByLabelText('More actions'));
    expect(queryByText('Archive')).toBeNull();
    await fireEvent.click(getByText('Restore from archive'));
    await waitFor(() => expect(unarchiveTask).toHaveBeenCalledWith('task:1'));
    expect(archiveTask).not.toHaveBeenCalled();
    unarchiveTask.mockRejectedValueOnce(new Error('boom'));
    const r2 = render(CardDetail, { props: { task: mkTask({ archived: true }), project: mkProject() } });
    await fireEvent.click(r2.getAllByLabelText('More actions').at(-1)!);
    await fireEvent.click(r2.getAllByText('Restore from archive').at(-1)!);
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not restore this task. Please try again.'));
  });
});

describe('CardDetail notes', () => {
  it('shows the notes editor without opening Extras', () => {
    const { getByText, container } = render(CardDetail, { props: { task: mkTask({ body: 'Tile delivery moved' }), project: mkProject() } });
    expect(getByText('Notes')).toBeTruthy();
    expect(container.querySelector('.notes-field .md-editor')).toBeTruthy();
    expect(container.querySelector('.extras-panel')).toBeNull();
  });
});

describe('CardDetail pin', () => {
  it('pins from the … menu and saves it on close', async () => {
    const { getByLabelText, getByText } = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.click(getByLabelText('More actions'));
    await fireEvent.click(getByText('Pin to top'));
    await fireEvent.click(getByLabelText('More actions'));
    expect(getByText('Unpin')).toBeTruthy();
    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:1', expect.objectContaining({ pinned: true })));
  });
});

describe('CardDetail attachment Open and Save (Windows)', () => {
  const att = { key: 'att:1', filename: 'budget.xlsx', size: 86, content_type: 'application/octet-stream', added_at: '2026-12-01T00:00:00.000Z' };
  const blob = new Blob(['x']);
  async function renderWithAttachment() {
    const r = render(CardDetail, { props: { task: mkTask({ attachments: [att] }), project: mkProject() } });
    await fireEvent.click(r.container.querySelector('.extras-toggle') as HTMLButtonElement);
    await openExtraBlock(r.container, 'Attachments');
    return r;
  }
  beforeEach(() => {
    localStorage.clear();
    fileSpies.open.mockReset().mockResolvedValue(undefined);
    fileSpies.save.mockReset().mockResolvedValue(undefined);
    fileSpies.tauri.on = true;
    getAttachmentBlob.mockReset().mockResolvedValue(blob);
    fileSpies.ask.mockReset();
  });
  afterEach(() => { fileSpies.tauri.on = false; });

  it('removing a stored file takes a second click, and only closing deletes it', async () => {
    const utils = render(CardDetail, { props: { task: mkTask({ attachments: [att] }), project: mkProject() } });
    await fireEvent.click(utils.container.querySelector('.extras-toggle')!);
    await fireEvent.click([...utils.container.querySelectorAll('.extra-block-toggle')].find(b => b.textContent!.includes('Attachments'))!);
    await fireEvent.click(utils.getByLabelText('Remove attachment budget.xlsx'));
    expect(utils.getByText('budget.xlsx')).toBeTruthy();
    await fireEvent.click(utils.getByLabelText('Remove budget.xlsx for good'));
    expect(utils.queryByText('budget.xlsx')).toBeNull();
    await saveOpenEdits();
    expect(deleteAttachment).not.toHaveBeenCalled();
    await fireEvent.click(utils.getByLabelText('Close'));
    await waitFor(() => expect(deleteAttachment).toHaveBeenCalledWith('task:1', 'att:1'));
  });

  it('the first Open asks, and ticking the box stops later asks', async () => {
    fileSpies.ask.mockResolvedValue({ open: true, dontAsk: true });
    const { getByLabelText } = await renderWithAttachment();
    await fireEvent.click(getByLabelText('Open budget.xlsx'));
    await waitFor(() => expect(fileSpies.open).toHaveBeenCalledWith(blob, 'budget.xlsx'));
    expect(fileSpies.ask).toHaveBeenCalledWith('budget.xlsx', 86, null);
    expect(getAttachmentBlob).toHaveBeenCalledWith('task:1', 'att:1');

    await fireEvent.click(getByLabelText('Open budget.xlsx'));
    await waitFor(() => expect(fileSpies.open).toHaveBeenCalledTimes(2));
    expect(fileSpies.ask).toHaveBeenCalledTimes(1);
  });

  it('without the tick it asks again, and Cancel opens nothing', async () => {
    fileSpies.ask.mockResolvedValueOnce({ open: true, dontAsk: false }).mockResolvedValueOnce({ open: false, dontAsk: false });
    const { getByLabelText } = await renderWithAttachment();
    await fireEvent.click(getByLabelText('Open budget.xlsx'));
    await waitFor(() => expect(fileSpies.open).toHaveBeenCalledTimes(1));
    await fireEvent.click(getByLabelText('Open budget.xlsx'));
    await waitFor(() => expect(fileSpies.ask).toHaveBeenCalledTimes(2));
    expect(fileSpies.open).toHaveBeenCalledTimes(1);
  });

  it('Save hands the file to the save dialog without asking', async () => {
    const { getByLabelText } = await renderWithAttachment();
    await fireEvent.click(getByLabelText('Save a copy of budget.xlsx'));
    await waitFor(() => expect(fileSpies.save).toHaveBeenCalledWith(blob, 'budget.xlsx'));
    expect(fileSpies.ask).not.toHaveBeenCalled();
    expect(fileSpies.open).not.toHaveBeenCalled();
  });

  it('a failed Open or Save shows an error', async () => {
    localStorage.setItem('offlog_attachment_open_notice_off', '1');
    fileSpies.open.mockRejectedValue(new Error('no app'));
    fileSpies.save.mockRejectedValue(new Error('disk full'));
    const { getByLabelText } = await renderWithAttachment();
    await fireEvent.click(getByLabelText('Open budget.xlsx'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not open that attachment. Please try again.'));
    await fireEvent.click(getByLabelText('Save a copy of budget.xlsx'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not save that attachment. Please try again.'));
  });
});

describe('CardDetail Move to project', () => {
  const other = () => ({ ...mkProject(), _id: 'project:2', name: 'Errands' });
  beforeEach(() => {
    projects.set([mkProject(), other()]);
    spaces.set([{ _id: 'space:unsorted', type: 'space', name: 'Unsorted', color: '#6b7280', icon: '', position: 0, updated_at: '', source: 'pc' } as never]);
    updateTask.mockReset().mockResolvedValue(undefined);
    moveTaskToProject.mockReset().mockResolvedValue({ project_id: 'project:1', column_id: 'col:idea', position: 1024 });
    undoToasts.set([]);
  });
  afterEach(() => { projects.set([]); spaces.set([]); });
  async function openList() {
    const u = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.click(u.getByLabelText('More actions'));
    await fireEvent.click(u.getByText('Move to project'));
    return u;
  }

  it('saves the edits, then moves, and Undo puts it back where it was', async () => {
    const u = await openList();
    await fireEvent.input(u.getByPlaceholderText('Task title'), { target: { value: 'Edited' } });
    await fireEvent.click(u.getByRole('button', { name: 'Errands' }));
    await waitFor(() => expect(moveTaskToProject).toHaveBeenCalledWith('task:1', 'project:2'));
    expect(updateTask).toHaveBeenCalledWith('task:1', { title: 'Edited' });
    expect(updateTask.mock.invocationCallOrder[0]).toBeLessThan(moveTaskToProject.mock.invocationCallOrder[0]);
    await waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Moved to Errands']));
    await runUndo(get(undoToasts)[0].key);
    expect(moveTaskToProject).toHaveBeenLastCalledWith('task:1', 'project:1', { project_id: 'project:1', column_id: 'col:idea', position: 1024 });
  });

  it('a failed move says so and offers no Undo', async () => {
    moveTaskToProject.mockRejectedValue(new Error('boom'));
    const u = await openList();
    await fireEvent.click(u.getByRole('button', { name: 'Errands' }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not move this task. Please try again.'));
    expect(get(undoToasts)).toEqual([]);
  });

  it('edits that fail to save keep the task where it is', async () => {
    updateTask.mockRejectedValue(new Error('boom'));
    const u = await openList();
    await fireEvent.input(u.getByPlaceholderText('Task title'), { target: { value: 'Edited' } });
    await fireEvent.click(u.getByRole('button', { name: 'Errands' }));
    await waitFor(() => expect(showError).toHaveBeenCalled());
    expect(moveTaskToProject).not.toHaveBeenCalled();
  });

  it('picking the current project moves nothing', async () => {
    const u = await openList();
    await fireEvent.click(u.getByRole('button', { name: 'Test Project' }));
    expect(moveTaskToProject).not.toHaveBeenCalled();
  });

  it('Escape closes the list before the menu', async () => {
    const u = await openList();
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(u.queryByRole('button', { name: 'Errands' })).toBeNull();
    expect(u.getByLabelText('More actions').getAttribute('aria-expanded')).toBe('true');
  });

  it('is not offered with nowhere to move', async () => {
    projects.set([mkProject()]);
    const u = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.click(u.getByLabelText('More actions'));
    expect(u.queryByText('Move to project')).toBeNull();
  });
});

describe('CardDetail dropped and pasted files', () => {
  const txt = (name = 'notes.txt') => new File(['x'], name, { type: 'text/plain' });
  const transfer = (files: File[], types = ['Files']) => ({ files, types, dropEffect: 'none', getData: (t: string) => (t === 'text/plain' && types.includes(t) ? 'Copied text' : '') });
  const open = () => render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
  // Each render's close leaves an async popstate behind; let it settle.
  beforeEach(() => new Promise<void>(r => setTimeout(r, 450)));

  it('a file dropped anywhere on the editor is attached, shown, and saved on close', async () => {
    const u = open();
    const overlay = u.container.querySelector('.overlay')!;
    await fireEvent.dragOver(overlay, { dataTransfer: transfer([txt()]) });
    u.getByText('Drop to attach');
    await fireEvent.drop(u.getByPlaceholderText('Task title'), { dataTransfer: transfer([txt(), txt('two.txt')]) });
    expect(u.queryByText('Drop to attach')).toBeNull();
    await waitFor(() => { u.getByLabelText('Open notes.txt'); u.getByLabelText('Open two.txt'); });
    expect(addAttachment).not.toHaveBeenCalled();
    await fireEvent.click(u.getByLabelText('Close'));
    await waitFor(() => expect(addAttachment.mock.calls.map(c => c[1].filename)).toEqual(['notes.txt', 'two.txt']));
  });

  it('closing at once still saves a file that is being read', async () => {
    const u = open();
    fireEvent.drop(u.container.querySelector('.overlay')!, { dataTransfer: transfer([txt()]) });
    fireEvent.click(u.getByLabelText('Close'));
    await waitFor(() => expect(addAttachment).toHaveBeenCalledWith('task:1', expect.objectContaining({ filename: 'notes.txt' })));
  });

  it('a file that is not allowed says why', async () => {
    const u = open();
    await fireEvent.drop(u.container.querySelector('.overlay')!, { dataTransfer: transfer([txt('photo.heic')]) });
    await waitFor(() => expect(u.container.textContent).toContain('HEIC/HEIF photos'));
  });

  it('dragged text is left alone', async () => {
    const u = open();
    await fireEvent.dragOver(u.container.querySelector('.overlay')!, { dataTransfer: transfer([], ['text/plain']) });
    expect(u.queryByText('Drop to attach')).toBeNull();
  });

  it('a pasted file is attached, even while typing', async () => {
    const u = open();
    await fireEvent.paste(u.getByPlaceholderText('Task title'), { clipboardData: transfer([txt()]) });
    await waitFor(() => u.getByLabelText('Open notes.txt'));
  });

  it('a pasted screenshot gets a name of its own', async () => {
    const u = open();
    await fireEvent.paste(document.body, { clipboardData: transfer([new File(['x'], 'image.txt')]) });
    await waitFor(() => u.getByLabelText(/^Open Screenshot \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.txt$/));
  });

  it('in a text field, text copied along with a picture of it pastes as text', async () => {
    const u = open();
    const clip = { clipboardData: transfer([txt()], ['text/plain', 'Files']) };
    expect(await fireEvent.paste(u.getByPlaceholderText('Task title'), clip)).toBe(true);
    await new Promise(r => setTimeout(r, 30));
    expect(u.queryByLabelText('Open notes.txt')).toBeNull();
  });

  // The notes editor is contenteditable="plaintext-only", which the old check missed.
  it('in the notes editor, text copied along with a picture of it pastes as text', async () => {
    const u = open();
    const notes = await waitFor(() => { const el = u.container.querySelector('[contenteditable="plaintext-only"], [contenteditable="true"].md-content'); if (!el) throw new Error('no editor'); return el; });
    await fireEvent.paste(notes.firstElementChild ?? notes, { clipboardData: transfer([txt()], ['text/plain', 'Files']) });
    await new Promise(r => setTimeout(r, 30));
    expect(u.queryByLabelText('Open notes.txt')).toBeNull();
  });
});

describe('CardDetail steps', () => {
  const steps = () => [{ text: 'One', done: true }, { text: 'Two', done: false }, { text: 'Three', done: false }];
  beforeEach(async () => { await new Promise(r => setTimeout(r, 450)); updateTask.mockReset().mockResolvedValue(undefined); });
  async function open() {
    const u = render(CardDetail, { props: { task: mkTask({ checklist: steps() }), project: mkProject() } });
    await fireEvent.click(u.container.querySelector('.extras-toggle')!);
    await fireEvent.click([...u.container.querySelectorAll('.extra-block-toggle')].find(b => b.textContent!.includes('Steps'))!);
    const texts = () => [...u.container.querySelectorAll('.checklist-text')].map(e => e.textContent);
    const saved = async () => {
      await fireEvent.click(u.getByLabelText('Close'));
      await waitFor(() => expect(updateTask).toHaveBeenCalled());
      return (updateTask.mock.calls[0][1] as TaskDoc).checklist;
    };
    return { ...u, texts, saved };
  }
  const layOut = (c: HTMLElement) => c.querySelectorAll<HTMLElement>('.checklist-row').forEach((r, i) => {
    r.getBoundingClientRect = () => ({ top: i * 30 }) as DOMRect;
    Object.defineProperty(r, 'offsetHeight', { value: 30, configurable: true });
  });
  const at = (clientY: number) => ({ clientX: 10, clientY, button: 0, pointerId: 1, pointerType: 'mouse' });

  it('clicking a step edits it; Enter keeps the change and its tick', async () => {
    const u = await open();
    await fireEvent.click(u.getByLabelText('Edit step: One'));
    await fireEvent.input(u.getByLabelText('Edit step'), { target: { value: ' First ' } });
    await fireEvent.keyDown(u.getByLabelText('Edit step'), { key: 'Enter' });
    expect(u.texts()).toEqual(['First', 'Two', 'Three']);
    expect((await u.saved())![0]).toEqual({ text: 'First', done: true });
  });

  // The keyboard landed on the page behind once the edit box went away.
  it('the keyboard stays on a step after its edit, and moves on after a remove', async () => {
    const u = await open();
    await fireEvent.click(u.getByLabelText('Edit step: Two'));
    await fireEvent.keyDown(u.getByLabelText('Edit step'), { key: 'Enter' });
    await waitFor(() => expect(document.activeElement).toBe(u.getByLabelText('Edit step: Two')));
    await fireEvent.click(u.getByLabelText('Edit step: Two'));
    await fireEvent.keyDown(u.getByLabelText('Edit step'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(u.getByLabelText('Edit step: Two')));
    await fireEvent.click(u.getByLabelText('Remove step: Two'));
    await waitFor(() => expect(document.activeElement).toBe(u.getByLabelText('Remove step: Three')));
    await fireEvent.click(u.getByLabelText('Remove step: Three'));
    await waitFor(() => expect(document.activeElement).toBe(u.getByLabelText('Remove step: One')));
  });

  it('Escape gives up the edit without closing the task; an emptied step keeps its text', async () => {
    const u = await open();
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    await fireEvent.click(u.getByLabelText('Edit step: One'));
    await fireEvent.input(u.getByLabelText('Edit step'), { target: { value: 'Nope' } });
    await fireEvent.keyDown(u.getByLabelText('Edit step'), { key: 'Escape' });
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
    await fireEvent.click(u.getByLabelText('Edit step: Two'));
    await fireEvent.input(u.getByLabelText('Edit step'), { target: { value: '  ' } });
    await fireEvent.blur(u.getByLabelText('Edit step'));
    expect(u.texts()).toEqual(['One', 'Two', 'Three']);
  });

  it('dragging a step moves it, is saved, and does not open the editor', async () => {
    const u = await open();
    layOut(u.container);
    const el = u.getByLabelText('Edit step: One');
    await fireEvent.pointerDown(el, at(10));
    await fireEvent.pointerMove(el, at(200));
    await fireEvent.pointerUp(el, at(200));
    await fireEvent.click(el);
    expect(u.texts()).toEqual(['Two', 'Three', 'One']);
    expect(u.queryByLabelText('Edit step')).toBeNull();
    expect((await u.saved())!.map(s => s.text)).toEqual(['Two', 'Three', 'One']);
  });

  it('a click that wobbles is still a click, and an interrupted drag moves nothing', async () => {
    const u = await open();
    layOut(u.container);
    const el = u.getByLabelText('Edit step: One');
    await fireEvent.pointerDown(el, at(10));
    await fireEvent.pointerMove(el, at(13));
    expect(u.container.querySelector('.lifted')).toBeNull();
    await fireEvent.pointerMove(el, at(200));
    expect(u.container.querySelector('.lifted')).toBeTruthy();
    await fireEvent.pointerCancel(el, at(200));
    expect(u.texts()).toEqual(['One', 'Two', 'Three']);
  });

  it('Escape during a drag puts the step back and keeps the task open', async () => {
    const u = await open();
    layOut(u.container);
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const el = u.getByLabelText('Edit step: One');
    await fireEvent.pointerDown(el, at(10));
    await fireEvent.pointerMove(el, at(200));
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
    expect(u.container.querySelector('.lifted')).toBeNull();
    await fireEvent.pointerUp(el, at(200));
    expect(u.texts()).toEqual(['One', 'Two', 'Three']);
  });

  it('Alt+arrows move a step', async () => {
    const u = await open();
    await fireEvent.keyDown(u.getByLabelText('Edit step: Three'), { key: 'ArrowUp', altKey: true });
    expect(u.texts()).toEqual(['One', 'Three', 'Two']);
    await fireEvent.keyDown(u.getByLabelText('Edit step: One'), { key: 'ArrowUp', altKey: true });
    expect(u.texts()).toEqual(['One', 'Three', 'Two']);
  });
});

describe('nothing typed is lost', () => {
  it('replaced by another view, it saves itself and frees its layer', async () => {
    closeAll();
    const u = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(u.getByPlaceholderText('Task title'), { target: { value: 'Kept' } });
    expect(get(openLayers)).toBe(1);
    u.unmount();
    expect(get(openLayers)).toBe(0);
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:1', { title: 'Kept' }));
  });

  it('a tag typed but not entered is saved on close', async () => {
    const u = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    const tag = u.container.querySelector('.tag-input, input[aria-label*="tag" i]') as HTMLInputElement;
    await fireEvent.input(tag, { target: { value: 'Home' } });
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:1', { tags: ['home'] }));
  });

  it('opening and closing a task with a snoozed reminder writes nothing', async () => {
    const u = render(CardDetail, { props: { task: mkTask({ reminder_at: '2026-07-15T10:23:45.123Z', due_date: '2026-07-15', remindOnDue: true }), project: mkProject() } });
    await fireEvent.click(u.getByLabelText('Close'));
    await waitFor(() => expect(reloadTasks).toHaveBeenCalled());
    expect(updateTask).not.toHaveBeenCalled();
  });
});

describe('CardDetail custom fields', () => {
  it('a typed value counts at once and is saved', async () => {
    getCustomFieldDefs.mockResolvedValueOnce([{ id: 'field:a', name: 'Client', type: 'text' }]);
    const { container, getByLabelText, findByText } = render(CardDetail, { props: { task: mkTask({ custom_values: { 'field:a': 'x' } }), project: mkProject() } });
    await fireEvent.click(container.querySelector('.extras-toggle')!);
    const block = (await findByText('Fields')).closest('.extra-block')!;
    const count = () => block.querySelector('.checklist-progress')?.textContent;
    await waitFor(() => expect(count()).toBe('1'));
    await fireEvent.click(block.querySelector('.extra-block-toggle')!);
    await fireEvent.input(getByLabelText('Client'), { target: { value: '' } });
    await waitFor(() => expect(count()).toBeUndefined());
    await fireEvent.input(getByLabelText('Client'), { target: { value: 'Acme' } });
    await waitFor(() => expect(count()).toBe('1'));
    await fireEvent.click(getByLabelText('Close'));
    await waitFor(() => expect(updateTask).toHaveBeenCalled());
    expect(updateTask.mock.calls[0][1].custom_values).toEqual({ 'field:a': 'Acme' });
  });
});

describe('due date naming', () => {
  // The date button said only the date, not what the date is.
  it('the date button is named Due date', () => {
    const u = render(CardDetail, { props: { task: mkTask({ due_date: '2026-07-15' }), project: mkProject() } });
    expect(u.getByRole('button', { name: /^Due date: / }).classList.contains('cal-trigger')).toBe(true);
  });
});

describe('repeat interval naming', () => {
  it('the interval box is named for what its number means', async () => {
    const u = render(CardDetail, { props: { task: mkTask({ recurrence: 'daily', due_date: '2026-07-15' }), project: mkProject() } });
    await fireEvent.click(u.container.querySelector('.extras-toggle')!);
    await fireEvent.click(u.container.querySelectorAll('.extra-block-toggle')[0]);
    await fireEvent.click(u.getByText('Customize'));
    expect(u.getByLabelText('Number of days between repeats')).toBeTruthy();
  });
});

// The PC task window offered no Undo where the phone does.
describe('CardDetail Undo', () => {
  beforeEach(() => { undoToasts.set([]); restoreTask.mockClear(); stored.task = null; });

  it('a new status is saved last, and Undo puts back what the move changed', async () => {
    const before = mkTask({ due_date: '2026-07-15' });
    stored.task = before;
    const u = render(CardDetail, { props: { task: before, project: mkProject() } });
    await fireEvent.click(u.getByRole('button', { name: 'Completed' }));
    await fireEvent.input(u.getByPlaceholderText('Task title'), { target: { value: 'Renamed' } });
    await fireEvent.click(u.getByLabelText('Close'));
    await waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Finished "Renamed"']));
    expect(updateTask.mock.calls.map(c => c[1])).toEqual([{ title: 'Renamed' }, { column_id: 'col:done' }]);
    await runUndo(get(undoToasts)[0].key);
    expect(restoreTask).toHaveBeenCalledWith('task:1', expect.objectContaining({ column_id: 'col:idea', due_date: '2026-07-15', position: 1024 }));
  });

  it('closing without a new status offers nothing', async () => {
    const u = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.input(u.getByPlaceholderText('Task title'), { target: { value: 'Renamed' } });
    await fireEvent.click(u.getByLabelText('Close'));
    await waitFor(() => expect(updateTask).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 20));
    expect(get(undoToasts)).toEqual([]);
  });

  it('a removed step comes back in place, in the open window or in the saved task', async () => {
    const steps = [{ text: 'One', done: true }, { text: 'Two', done: false }, { text: 'Three', done: false }];
    const u = render(CardDetail, { props: { task: mkTask({ checklist: steps }), project: mkProject() } });
    await fireEvent.click(u.container.querySelector('.extras-toggle')!);
    await fireEvent.click([...u.container.querySelectorAll('.extra-block-toggle')].find(b => b.textContent!.includes('Steps'))!);
    const texts = () => [...u.container.querySelectorAll('.checklist-text')].map(e => e.textContent);
    await fireEvent.click(u.getByLabelText('Remove step: Two'));
    expect(texts()).toEqual(['One', 'Three']);
    expect(get(undoToasts).map(t => t.msg)).toEqual(['Step removed']);
    await runUndo(get(undoToasts)[0].key);
    expect(texts()).toEqual(['One', 'Two', 'Three']);
    expect(restoreTask).not.toHaveBeenCalled();

    await fireEvent.click(u.getByLabelText('Remove step: Two'));
    stored.task = mkTask({ checklist: [steps[0], steps[2]] });
    u.unmount();
    await runUndo(get(undoToasts)[0].key);
    expect(restoreTask).toHaveBeenCalledWith('task:1', { checklist: steps });
  });

  it('a duplicate is confirmed, and Undo takes the copy back', async () => {
    const u = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
    await fireEvent.click(u.getByLabelText('More actions'));
    await fireEvent.click(u.getByText('Duplicate'));
    await waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Duplicated "Original title"']));
    await runUndo(get(undoToasts)[0].key);
    expect(restoreTask).toHaveBeenCalledWith('task:copy', { deleted: true });
  });

  // A list that could not refresh made a saved change read as failed.
  it('an archive that landed is not reported as failed when the list cannot refresh', async () => {
    reloadTasks.mockRejectedValue(new Error('x'));
    try {
      const u = render(CardDetail, { props: { task: mkTask(), project: mkProject() } });
      await fireEvent.click(u.getByLabelText('More actions'));
      await fireEvent.click(u.getByText('Archive'));
      await waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Archived "Original title"']));
      expect(showError).not.toHaveBeenCalled();
    } finally { reloadTasks.mockResolvedValue(undefined); }
  });
});
