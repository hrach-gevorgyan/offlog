import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

// ListView writes through db.ts/store.ts — mocked so this tests the
// mark-done/undo decision logic and the arguments it writes, not a real
// database round-trip (db.test.ts covers that).
const updateTask = vi.fn().mockResolvedValue(undefined);
const addTaskTag = vi.fn().mockResolvedValue(undefined);
const removeTaskTag = vi.fn().mockResolvedValue(undefined);
const getCustomFieldDefs = vi.fn().mockResolvedValue([]);
const getTagColorOverrides = vi.fn().mockResolvedValue({});
const archiveTask = vi.fn().mockResolvedValue(undefined);
const unarchiveTask = vi.fn().mockResolvedValue(undefined);
const undoDelete = vi.fn().mockResolvedValue(undefined);
const changeFeed = new Set<() => void>();
vi.mock('../src/lib/db', () => ({
  subscribe: (fn: () => void) => { changeFeed.add(fn); return () => { changeFeed.delete(fn); }; },
  updateTask: (...args: unknown[]) => updateTask(...args),
  addTaskTag: (...args: unknown[]) => addTaskTag(...args),
  removeTaskTag: (...args: unknown[]) => removeTaskTag(...args),
  unarchiveTask: (...args: unknown[]) => unarchiveTask(...args),
  undoDelete: (...args: unknown[]) => undoDelete(...args),
  getArchivedTasksForProject: vi.fn().mockResolvedValue([]),
  getCustomFieldDefs: (...args: unknown[]) => getCustomFieldDefs(...args),
  getTaskById: vi.fn().mockResolvedValue(null),
  getTagColorOverrides: (...args: unknown[]) => getTagColorOverrides(...args),
  // reached only when a row is opened into CardDetail
  getAllTags: vi.fn().mockResolvedValue([]),
  findTasksByTitleInProject: vi.fn().mockResolvedValue([]),
  findSimilarNotes: vi.fn().mockResolvedValue([]),
  getRelatedTasks: vi.fn().mockResolvedValue([]),
  searchTasksForLinking: vi.fn().mockResolvedValue([]),
  linkRelatedTask: vi.fn().mockResolvedValue(undefined),
  unlinkRelatedTask: vi.fn().mockResolvedValue(undefined),
  getBlockingTasks: vi.fn().mockResolvedValue([]),
  linkBlockedBy: vi.fn().mockResolvedValue(undefined),
  unlinkBlockedBy: vi.fn().mockResolvedValue(undefined),
  isBlockerResolved: vi.fn().mockReturnValue(false),
  archiveTask: (...args: unknown[]) => archiveTask(...args),
  duplicateTask: vi.fn().mockResolvedValue(undefined),
  deleteTask: vi.fn().mockResolvedValue(undefined),
}));

const reloadTasks = vi.fn().mockResolvedValue(undefined);
const showError = vi.fn();
vi.mock('../src/lib/store', () => ({
  reloadTasks: (...args: unknown[]) => reloadTasks(...args),
  showError: (...args: unknown[]) => showError(...args),
  projects: writable([]),
  modalOpen: writable(false),
}));

vi.mock('../src/lib/notifications', () => ({
  requestPermission: vi.fn(),
  permissionState: writable('default'),
}));

vi.mock('../src/lib/confirm', () => ({
  confirmAction: vi.fn().mockResolvedValue(true),
}));

import { get } from 'svelte/store';
import { undoToasts, runUndo, dismissUndo } from '../src/lib/undoToast';
import { confirmAction } from '../src/lib/confirm';
import ListView from '../src/lib/desktop/ListView.svelte';
import { menusOpen } from '../src/lib/desktop/openPanels';
import { fmtDay, dayOf } from '../src/lib/utils';

const COLUMNS = [
  { id: 'col:todo', name: 'To do' },
  { id: 'col:doing', name: 'Doing' },
  { id: 'col:done', name: 'Done' },
];

function mkProject(columns = COLUMNS): ProjectDoc {
  return {
    _id: 'project:1', type: 'project', space_id: 'space:unsorted', name: 'Test Project',
    position: 0, columns, default_view: 'list',
    updated_at: '2026-01-01T00:00:00.000Z', source: 'PC',
  };
}

// A finished repeating task takes no second click for a moment (finishOnce),
// so tests that finish one give it an id of its own.
// A recurring task: completing it rewrites due_date/reminder_at/checklist
// in the same write, which is what makes undo more than a column revert.
function mkTask(extra: Partial<TaskDoc> = {}): TaskDoc {
  return {
    _id: 'task:1', type: 'task', project_id: 'project:1', space_id: 'space:unsorted',
    column_id: 'col:todo', title: 'Water the plants', body: '', priority: 2,
    due_date: '2026-03-01', reminder_at: '2026-03-01T09:00:00.000Z',
    checklist: [{ text: 'fill can', done: true }],
    recurrence: 'weekly',
    tags: [], position: 100, deleted: false,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    source: 'PC', ...extra,
  };
}

const doneCircle = (container: HTMLElement) =>
  container.querySelector('button.circle') as HTMLButtonElement;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('ListView tag colors', () => {
  it('a tag recolored elsewhere repaints its dot on the next change', async () => {
    getTagColorOverrides.mockResolvedValue({});
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ tags: ['home'] })] });
    const dot = () => (container.querySelector('.tag i') as HTMLElement).style.background;
    await waitFor(() => expect(dot()).not.toBe(''));
    const before = dot();
    getTagColorOverrides.mockResolvedValue({ home: '#3b82f6' });
    changeFeed.forEach(fn => fn());
    await waitFor(() => expect(dot()).not.toBe(before));
  });
});

describe('ListView mark done', () => {
  it('moves the task into the project\'s last status', async () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask()] });

    await fireEvent.click(doneCircle(container));

    expect(updateTask).toHaveBeenCalledWith('task:1', { column_id: 'col:done' });
    expect(reloadTasks).toHaveBeenCalled();
    expect(showError).not.toHaveBeenCalled();
  });

  // Writing lastColId()'s '' fallback would orphan the task into a column
  // that does not exist, which checkIntegrity later flags as invalid_column.
  it('refuses to mark done when the project has no statuses', async () => {
    const noCols = mkProject([]);
    const { container } = render(ListView, { project: noCols, tasks: [mkTask({ _id: 'task:none' })] });

    await fireEvent.click(doneCircle(container));

    expect(updateTask).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalled();
  });

  it('surfaces an error and offers no undo when the write fails', async () => {
    updateTask.mockRejectedValueOnce(new Error('write failed'));
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ _id: 'task:fails' })] });

    await fireEvent.click(doneCircle(container));

    expect(showError).toHaveBeenCalled();
    expect(get(undoToasts).some(t => t.key === 'done:task:fails')).toBe(false);
  });
});

// One try around the whole loop stopped at the first failing task, leaving
// every task after it unwritten while the message said only "some" failed.
describe('ListView View menu', () => {
  // The floating + sat on the menu's last rows.
  it('holds the + button aside while open', async () => {
    const { getByLabelText } = render(ListView, { project: mkProject(), tasks: [mkTask()] });
    await fireEvent.click(getByLabelText('View: select rows, order, columns'));
    expect(get(menusOpen)).toBe(1);
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(get(menusOpen)).toBe(0));
  });

  it('Escape closes it', async () => {
    const { getByLabelText } = render(ListView, { project: mkProject(), tasks: [mkTask()] });
    const btn = getByLabelText('View: select rows, order, columns');
    await fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });
  it('a column checkbox shows and hides that column, and is remembered', async () => {
    localStorage.removeItem('offlog_list_columns');
    const { container, getByLabelText } = render(ListView, { project: mkProject(), tasks: [mkTask()] });
    await fireEvent.click(getByLabelText('View: select rows, order, columns'));
    const box = [...container.querySelectorAll<HTMLLabelElement>('.col-menu-item')]
      .find(l => l.textContent!.trim() === 'Status')!.querySelector('input') as HTMLInputElement;
    const heads = () => [...container.querySelectorAll('.grid-head > *')].map(h => h.textContent!.replace('↕', '').trim());
    expect(box.checked).toBe(true);
    expect(heads()).toContain('Status');
    await fireEvent.click(box);
    expect(box.checked).toBe(false);
    expect(heads()).not.toContain('Status');
    expect(JSON.parse(localStorage.getItem('offlog_list_columns')!).status).toBe(false);
  });
});

describe('ListView bulk actions', () => {
  async function selectAll(container: HTMLElement, getByLabelText: (l: string) => HTMLElement) {
    await fireEvent.click(getByLabelText('View: select rows, order, columns'));
    await fireEvent.click(getByLabelText('Toggle row selection'));
    await fireEvent.click(getByLabelText('Select all visible tasks'));
    expect(container.querySelector('.bulk-count')?.textContent).toBe('3 selected');
  }
  afterEach(() => updateTask.mockReset().mockResolvedValue(undefined));
  const three = () => [
    mkTask({ _id: 'task:1', title: 'One', position: 100 }),
    mkTask({ _id: 'task:2', title: 'Two', position: 200 }),
    mkTask({ _id: 'task:3', title: 'Three', position: 300 }),
  ];

  it('writes every selected task even when one fails, and reports the count', async () => {
    updateTask.mockImplementation(async (id: string) => { if (id === 'task:2') throw new Error('conflict'); });
    const { container, getByLabelText } = render(ListView, { project: mkProject(), tasks: three() });
    await selectAll(container, getByLabelText);

    const prioTrigger = container.querySelectorAll('.bulk-bar .cs-trigger')[1] as HTMLButtonElement;
    await fireEvent.click(prioTrigger);
    const high = [...container.querySelectorAll('.bulk-bar .cs-option')].find(o => o.textContent === 'High') as HTMLButtonElement;
    await fireEvent.click(high);

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not update 1 of 3 tasks. Please try again.'));
    expect(updateTask.mock.calls.map(c => c[0]).sort()).toEqual(['task:1', 'task:2', 'task:3']);
    expect(reloadTasks).toHaveBeenCalled();
    // only the one that failed stays selected, ready for a retry
    expect(container.querySelector('.bulk-count')?.textContent).toBe('1 selected');
    // Undo puts back exactly the two that were written.
    updateTask.mockReset().mockResolvedValue(undefined);
    expect(get(undoToasts).find(t => t.key === 'bulk-edit')?.msg).toBe('Updated 2 tasks');
    await runUndo('bulk-edit');
    expect(updateTask.mock.calls).toEqual([['task:1', { priority: 2 }], ['task:3', { priority: 2 }]]);
  });

  it('Undo of a bulk status puts back the whole turn of a repeating task', async () => {
    const { container, getByLabelText } = render(ListView, { project: mkProject(), tasks: three() });
    await selectAll(container, getByLabelText);
    await fireEvent.click(container.querySelectorAll('.bulk-bar .cs-trigger')[0]);
    await fireEvent.click([...container.querySelectorAll('.bulk-bar .cs-option')].find(o => o.textContent === 'Done')!);
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(get(undoToasts).some(t => t.key === 'bulk-edit')).toBe(true));
    updateTask.mockClear();
    await runUndo('bulk-edit');
    expect(updateTask).toHaveBeenCalledWith('task:1', expect.objectContaining({ column_id: 'col:todo', due_date: '2026-03-01', checklist: [{ text: 'fill can', done: true }], last_done: undefined }));
  });

  it('adding a tag skips tasks that have it, and Undo leaves those alone', async () => {
    const tasks = three(); tasks[1].tags = ['home'];
    const { container, getByLabelText, getByPlaceholderText } = render(ListView, { project: mkProject(), tasks });
    await selectAll(container, getByLabelText);
    await fireEvent.input(getByPlaceholderText('Add tag…'), { target: { value: 'Home' } });
    await fireEvent.keyDown(getByPlaceholderText('Add tag…'), { key: 'Enter' });
    await waitFor(() => expect(get(undoToasts).find(t => t.key === 'bulk-edit')?.msg).toBe('Updated 2 tasks'));
    // One tag on the stored task, never the whole list read before.
    expect(addTaskTag.mock.calls).toEqual([['task:1', 'home'], ['task:3', 'home']]);
    expect(updateTask).not.toHaveBeenCalled();
    await runUndo('bulk-edit');
    expect(removeTaskTag.mock.calls).toEqual([['task:1', 'home'], ['task:3', 'home']]);
  });

  it('a column can be moved from the View menu, without dragging', async () => {
    localStorage.clear();
    const { container, getByLabelText } = render(ListView, { project: mkProject(), tasks: three() });
    const heads = () => [...container.querySelectorAll('.grid-head .th-btn')].map(b => b.firstChild!.textContent!.trim());
    const was = heads();
    await fireEvent.click(getByLabelText('View: select rows, order, columns'));
    expect((getByLabelText('Move Status column earlier') as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(getByLabelText('Move Status column later'));
    expect(heads()).toEqual([was[0], was[2], was[1], ...was.slice(3)]);
    await waitFor(() => expect(document.activeElement).toBe(getByLabelText('Move Status column later')));
    await fireEvent.click(getByLabelText('Move Status column earlier'));
    expect(heads()).toEqual(was);
  });

  it('clears the selection and reports nothing when every write succeeds', async () => {
    const { container, getByLabelText } = render(ListView, { project: mkProject(), tasks: three() });
    await selectAll(container, getByLabelText);

    const statusTrigger = container.querySelectorAll('.bulk-bar .cs-trigger')[0] as HTMLButtonElement;
    await fireEvent.click(statusTrigger);
    const doing = [...container.querySelectorAll('.bulk-bar .cs-option')].find(o => o.textContent === 'Doing') as HTMLButtonElement;
    await fireEvent.click(doing);

    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(container.querySelector('.bulk-count')?.textContent).toBe('0 selected'));
    expect(showError).not.toHaveBeenCalled();
  });
});

describe('ListView bulk archive and delete', () => {
  const two = () => [mkTask({ _id: 'task:1', title: 'One' }), mkTask({ _id: 'task:2', title: 'Two' })];
  async function pick(label: string, fail?: string) {
    archiveTask.mockReset().mockImplementation(async (id: string) => { if (id === fail) throw new Error('conflict'); });
    updateTask.mockReset().mockResolvedValue(undefined);
    get(undoToasts).forEach(t => dismissUndo(t.key));
    const u = render(ListView, { project: mkProject(), tasks: two() });
    await fireEvent.click(u.getByLabelText('View: select rows, order, columns'));
    await fireEvent.click(u.getByLabelText('Toggle row selection'));
    await fireEvent.click(u.getByLabelText('Select all visible tasks'));
    await fireEvent.click([...u.container.querySelectorAll<HTMLButtonElement>('.bulk-btn')].find(b => b.textContent === label)!);
    return u;
  }

  it('archives them all, with one Undo', async () => {
    await pick('Archive');
    await waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Archived 2 tasks']));
    expect(archiveTask.mock.calls.map(c => c[0])).toEqual(['task:1', 'task:2']);
    await runUndo(get(undoToasts)[0].key);
    expect(unarchiveTask.mock.calls.map(c => c[0])).toEqual(['task:1', 'task:2']);
  });

  it('asks, then deletes them softly, with one Undo', async () => {
    await pick('Delete');
    await waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Deleted 2 tasks']));
    expect(updateTask.mock.calls).toEqual([['task:1', { deleted: true }], ['task:2', { deleted: true }]]);
    await runUndo(get(undoToasts)[0].key);
    expect(undoDelete.mock.calls.map(c => c[0])).toEqual(['task:1', 'task:2']);
  });

  it('Cancel deletes nothing', async () => {
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    await pick('Delete');
    await new Promise(r => setTimeout(r, 20));
    expect(updateTask).not.toHaveBeenCalled();
  });

  it('one that fails is reported and stays selected; the rest can be undone', async () => {
    const u = await pick('Archive', 'task:2');
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not archive 1 of 2 tasks. Please try again.'));
    expect(u.container.querySelector('.bulk-count')?.textContent).toBe('1 selected');
    expect(get(undoToasts).map(t => t.msg)).toEqual(['Archived 1 task']);
  });
});

describe('ListView mount', () => {
  it('shows an error instead of crashing if loading custom fields fails', async () => {
    getCustomFieldDefs.mockRejectedValueOnce(new Error('db unreachable'));
    render(ListView, { project: mkProject(), tasks: [mkTask()] });

    await waitFor(() => expect(showError).toHaveBeenCalled());
    expect(String(showError.mock.calls[0][0])).toMatch(/load fields/i);
  });
});

describe('ListView mark-done undo', () => {
  it('restores due_date, reminder_at and checklist, not just the status', async () => {
    const task = mkTask({ _id: 'task:undo' });
    const { container } = render(ListView, { project: mkProject(), tasks: [task] });

    await fireEvent.click(doneCircle(container));
    // The shared Undo message, as Agenda's: read aloud and held while in use.
    await waitFor(() => expect(get(undoToasts).find(t => t.key === 'done:task:undo')?.msg).toBe('Finished "Water the plants"'));

    updateTask.mockClear();
    await runUndo('done:task:undo');

    // A recurring completion rewrites all four fields in one write, so an
    // undo that only reverted column_id would leave the rest stuck.
    expect(updateTask).toHaveBeenCalledWith('task:undo', {
      column_id: 'col:todo',
      due_date: '2026-03-01',
      reminder_at: '2026-03-01T09:00:00.000Z',
      checklist: [{ text: 'fill can', done: true }],
    });
  });

  it('reports a failed undo instead of silently dropping it', async () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ _id: 'task:undo2' })] });

    await fireEvent.click(doneCircle(container));
    await waitFor(() => expect(get(undoToasts).some(t => t.key === 'done:task:undo2')).toBe(true));

    updateTask.mockRejectedValueOnce(new Error('undo failed'));
    showError.mockClear();
    await runUndo('done:task:undo2');

    expect(showError).toHaveBeenCalled();
  });
});

describe('ListView due cell', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-03-11T10:00:00'));
  });
  afterEach(() => vi.useRealTimers());

  const dueCell = (container: HTMLElement) => container.querySelector('.cell-due') as HTMLElement;

  it('says "Overdue" for an open task past its date', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ column_id: 'col:todo', due_date: '2026-03-01' })] });

    expect(dueCell(container).textContent).toBe('Overdue · 1 Mar');
    // Only the word carries the overdue ink; the date is dimmed back.
    expect(dueCell(container).querySelector('.due-date')!.textContent).toBe(' · 1 Mar');
  });

  // A checked-off task kept its red "Overdue" label -- a false alarm on
  // every finished row whose date had passed.
  it('shows only the date, in quiet ink, once the task is done', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ column_id: 'col:done', due_date: '2026-03-01' })] });

    expect(dueCell(container).textContent).toBe('1 Mar');
    expect(dueCell(container).style.color).toBe('var(--faint)');
  });

  it('keeps colour for Overdue only, not for Today', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [
      mkTask({ _id: 'task:late', column_id: 'col:todo', due_date: '2026-03-01' }),
      mkTask({ _id: 'task:today', column_id: 'col:todo', due_date: '2026-03-11' }),
    ] });
    const inks = [...container.querySelectorAll<HTMLElement>('.cell-due')].map(e => `${e.textContent}=${e.style.color}`);

    expect(inks).toContain('Overdue · 1 Mar=var(--overdue-ink)');
    expect(inks).toContain('Today=var(--muted)');
  });
});

describe('ListView row marks', () => {
  it('colours priority like the Board, leaving Low uncoloured', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [
      mkTask({ _id: 'task:h', title: 'H', priority: 3 }),
      mkTask({ _id: 'task:m', title: 'M', priority: 2 }),
      mkTask({ _id: 'task:l', title: 'L', priority: 1 }),
    ] });
    const inks = [...container.querySelectorAll<HTMLElement>('.cell-prio')].map(e => `${e.textContent}=${e.style.color}`);
    expect(inks).toEqual(['High=var(--prio-high)', 'Medium=var(--prio-medium)', 'Low=']);
  });

  it('puts the pin after the title, so every title starts at the same place', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ title: 'Pinned one', pinned: true })] });
    const title = container.querySelector('.cell-title')!;
    expect(title.firstChild!.textContent!.trim()).toBe('Pinned one');
    expect(title.querySelector('.pin-mark')).not.toBeNull();
  });
});

describe('ListView un-ticking', () => {
  it('a finished task\'s circle says Mark not done and sends it back to the first status', async () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ _id: 'task:fin', title: 'Fin', column_id: 'col:done', recurrence: null })] });
    expect(doneCircle(container).getAttribute('aria-label')).toBe('Mark not done: Fin');
    await fireEvent.click(doneCircle(container));
    expect(updateTask).toHaveBeenCalledWith('task:fin', { column_id: 'col:todo' });
    expect(showError).not.toHaveBeenCalled();
  });

  it('an open task\'s circle says Mark done', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ title: 'Open' })] });
    expect(doneCircle(container).getAttribute('aria-label')).toBe('Mark done: Open');
  });
});

describe('ListView cell words', () => {
  it('names a repeat as the task window does', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [
      mkTask({ _id: 'task:wd', title: 'WD', recurrence: 'daily', recurrenceWeekdaysOnly: true }),
      mkTask({ _id: 'task:2w', title: '2W', recurrence: 'weekly', recurrenceInterval: 2 }),
    ] });
    const titles = [...container.querySelectorAll('.recur-mark')].map(e => e.getAttribute('title'));
    expect(titles.sort()).toEqual(['Repeats every 2 weeks', 'Repeats weekdays']);
  });

  it('gives a long status its full name on hover', () => {
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask()] });
    expect(container.querySelector('.cell-status')!.getAttribute('title')).toBe('To do');
  });

  it('shows a date field as a date, not as 2026-12-23', async () => {
    localStorage.setItem('offlog_list_columns', JSON.stringify({ 'field:ship': true }));
    getCustomFieldDefs.mockResolvedValueOnce([{ id: 'field:ship', name: 'Ship', type: 'date' }]);
    try {
      const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ custom_values: { 'field:ship': '2026-12-23' } })] });
      await waitFor(() => expect(container.querySelectorAll('.cell-date').length).toBe(1));
      expect(container.querySelector('.cell-date')!.textContent).toBe(fmtDay(dayOf('2026-12-23'), { year: true }));
    } finally {
      localStorage.removeItem('offlog_list_columns');
    }
  });
});

describe('ListView View menu low in a short window', () => {
  it('ends above the floating + button and scrolls inside', async () => {
    const realH = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 500 });
    try {
      const { container, getByLabelText } = render(ListView, { project: mkProject(), tasks: [mkTask()] });
      const btn = getByLabelText('View: select rows, order, columns');
      btn.getBoundingClientRect = () => ({ top: 170, bottom: 200, left: 500, right: 560, width: 60, height: 30, x: 500, y: 170, toJSON() {} }) as DOMRect;
      await fireEvent.click(btn);
      const menu = container.querySelector('.col-menu') as HTMLElement;
      // 500 high, opening at 206: 84 kept for the + button.
      expect(menu.style.maxHeight).toContain('210px');
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: realH });
    }
  });
});

describe('ListView mark done when the list cannot refresh', () => {
  it('the saved change offers Undo and reports no error', async () => {
    reloadTasks.mockRejectedValueOnce(new Error('read failed'));
    const { container } = render(ListView, { project: mkProject(), tasks: [mkTask({ _id: 'task:norefresh', recurrence: null })] });
    await fireEvent.click(doneCircle(container));
    await waitFor(() => expect(get(undoToasts).some(t => t.key === 'done:task:norefresh')).toBe(true));
    expect(showError).not.toHaveBeenCalled();
    for (const t of get(undoToasts)) dismissUndo(t.key);
  });
});

describe('ListView Priority heading', () => {
  it('names the default High-first order descending', () => {
    const { getByLabelText } = render(ListView, { project: mkProject(), tasks: [mkTask()] });
    expect(getByLabelText('Priority, sorted descending')).toBeTruthy();
  });
});
