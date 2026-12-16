import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { tick } from 'svelte';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

// KanbanBoard reaches db.ts/store.ts for every mutation — mocked so this
// stays a component test (menu wiring and the move's arguments), not a
// round-trip through the real database, which db.test.ts already covers.
const updateTask = vi.fn().mockResolvedValue(undefined);
const createTask = vi.fn().mockResolvedValue(undefined);
const unarchiveTask = vi.fn().mockResolvedValue(undefined);
const archiveColumnTasks = vi.fn().mockResolvedValue(['task:1']);
// The real one returns a fractional position between two neighbours; a
// board with no cards in the target column appends, so a constant is
// enough to assert the value is threaded through unchanged.
const computeDropPosition = vi.fn().mockReturnValue(4242);
const getTagColorOverrides = vi.fn().mockResolvedValue({});
const addColumn = vi.fn();
const reorderColumns = vi.fn();
const changeFeed = new Set<() => void>();
vi.mock('../src/lib/db', () => ({
  updateTask: (...args: unknown[]) => updateTask(...args),
  computeDropPosition: (...args: unknown[]) => computeDropPosition(...args),
  computeGroupDropPosition: (...args: unknown[]) => computeDropPosition(...args),
  createTask: (...args: unknown[]) => createTask(...args),
  ensureFreshTagColor: vi.fn().mockResolvedValue(undefined),
  addColumn: (...args: unknown[]) => addColumn(...args),
  renameColumn: vi.fn().mockResolvedValue(undefined),
  reorderColumns: (...args: unknown[]) => reorderColumns(...args),
  removeColumn: vi.fn().mockResolvedValue(undefined),
  archiveColumnTasks: (...args: unknown[]) => archiveColumnTasks(...args),
  archiveTask: vi.fn().mockResolvedValue(undefined),
  unarchiveTask: (...args: unknown[]) => unarchiveTask(...args),
  duplicateTask: vi.fn().mockResolvedValue(undefined),
  deleteTask: vi.fn().mockResolvedValue(undefined),
  getTaskById: vi.fn().mockResolvedValue(null),
  // both resolve to a Set, not an array — the board calls .has() on them
  getTaskIdsWithRelatedLinks: vi.fn().mockResolvedValue(new Set<string>()),
  getTaskIdsBlocked: vi.fn().mockResolvedValue(new Set<string>()),
  getTagColorOverrides: (...args: unknown[]) => getTagColorOverrides(...args),
  subscribe: (fn: () => void) => { changeFeed.add(fn); return () => { changeFeed.delete(fn); }; },
  // reached only when a card is opened into CardDetail
  getAllTags: vi.fn().mockResolvedValue([]),
  getCustomFieldDefs: vi.fn().mockResolvedValue([]),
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
}));

const reloadTasks = vi.fn().mockResolvedValue(undefined);
const showError = vi.fn();
vi.mock('../src/lib/store', () => ({
  reloadTasks: (...args: unknown[]) => reloadTasks(...args),
  showError: (...args: unknown[]) => showError(...args),
  modalOpen: writable(false),
  projects: writable([]),
}));

vi.mock('../src/lib/notifications', () => ({
  requestPermission: vi.fn(),
  permissionState: writable('default'),
}));

vi.mock('../src/lib/confirm', () => ({
  confirmAction: vi.fn().mockResolvedValue(true),
}));

import KanbanBoard from '../src/lib/desktop/KanbanBoard.svelte';
import { get } from 'svelte/store';
import { expectNoAxeViolations } from './axe';
import { undoToasts, runUndo, dismissUndo } from '../src/lib/undoToast';

const COLUMNS = [
  { id: 'col:idea', name: 'Idea' },
  { id: 'col:doing', name: 'In Process' },
  { id: 'col:done', name: 'Completed' },
];

function mkProject(columns = COLUMNS): ProjectDoc {
  return {
    _id: 'project:1', type: 'project', space_id: 'space:unsorted', name: 'Test Project',
    position: 0, columns, default_view: 'kanban',
    updated_at: '2026-01-01T00:00:00.000Z', source: 'PC',
  };
}

function mkTask(): TaskDoc {
  return {
    _id: 'task:1', type: 'task', project_id: 'project:1', space_id: 'space:unsorted',
    column_id: 'col:idea', title: 'Movable task', body: '', priority: 2,
    due_date: null, reminder_at: null, tags: [], position: 100, deleted: false,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', source: 'PC',
  };
}

async function openCardMenu(container: HTMLElement) {
  const trigger = container.querySelector('.card-menu-trigger') as HTMLButtonElement;
  await fireEvent.click(trigger);
  return container.querySelector('.card-menu') as HTMLElement;
}

const itemsIn = (menu: HTMLElement) =>
  [...menu.querySelectorAll('.card-menu-item')].map(b => (b as HTMLElement).textContent!.trim());

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

// The card menu is the only keyboard/touch route to a column change —
// drag-and-drop cannot be driven without a pointer.
describe('KanbanBoard tag colors', () => {
  it('a tag recolored elsewhere repaints its dot on the next change', async () => {
    getTagColorOverrides.mockResolvedValue({});
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [{ ...mkTask(), tags: ['home'] }] });
    const dot = () => (container.querySelector('.card-tag-dot') as HTMLElement).style.background;
    await waitFor(() => expect(dot()).not.toBe(''));
    const before = dot();
    getTagColorOverrides.mockResolvedValue({ home: '#3b82f6' });
    changeFeed.forEach(fn => fn());
    await waitFor(() => expect(dot()).not.toBe(before));
  });
});

// Another device removed the status this task moved into: it shows under the
// first status instead of vanishing until someone runs Repair.
describe('KanbanBoard accessibility', () => {
  it('passes the automatic accessibility checks', async () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask(), { ...mkTask(), _id: 'task:2', title: 'Pinned one', pinned: true, column_id: 'col:doing' }] });
    await expectNoAxeViolations(container);
  });
});

describe('KanbanBoard task on a removed status', () => {
  it('shows under the first status', () => {
    const { getByText } = render(KanbanBoard, { project: mkProject(), tasks: [{ ...mkTask(), column_id: 'col:gone', title: 'Stranded' }] });
    const column = getByText('Stranded').closest('.column') as HTMLElement;
    expect(column).not.toBeNull();
    expect(column.textContent).toContain('Idea');
  });
});

describe('KanbanBoard pinned card', () => {
  it('shows a pushpin in the footer only when pinned; the title stays plain', () => {
    const { getByLabelText } = render(KanbanBoard, { project: mkProject(), tasks: [{ ...mkTask(), pinned: true }] });
    expect(getByLabelText('Pinned').closest('.card-foot')).not.toBeNull();
    cleanup();
    const plain = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    expect(plain.queryByLabelText('Pinned')).toBeNull();
  });
});

describe('KanbanBoard card menu keyboard', () => {
  it('Escape closes the open menu, from the page or from inside it', async () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const menu = await openCardMenu(container);
    await fireEvent.keyDown(menu.querySelector('.card-menu-item')!, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.card-menu-trigger')!.getAttribute('aria-expanded')).toBe('false'));
    await openCardMenu(container);
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.card-menu-trigger')!.getAttribute('aria-expanded')).toBe('false'));
  });
});

describe('KanbanBoard "Move to" status', () => {
  it('offers every status except the one the task is already in', async () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const menu = await openCardMenu(container);

    const labels = itemsIn(menu);
    expect(labels).toContain('In Process');
    expect(labels).toContain('Completed');
    expect(labels).not.toContain('Idea'); // the task's current status
  });

  it('moves the task to the chosen status and reloads', async () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const menu = await openCardMenu(container);

    const target = [...menu.querySelectorAll('.card-menu-item')]
      .find(b => b.textContent!.trim() === 'Completed') as HTMLButtonElement;
    await fireEvent.click(target);

    expect(updateTask).toHaveBeenCalledWith('task:1', {
      column_id: 'col:done',
      position: 4242,
    });
    expect(reloadTasks).toHaveBeenCalled();
    expect(showError).not.toHaveBeenCalled();
  });

  it('surfaces an error and does not swallow a failed move', async () => {
    updateTask.mockRejectedValueOnce(new Error('write failed'));
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const menu = await openCardMenu(container);

    const target = [...menu.querySelectorAll('.card-menu-item')]
      .find(b => b.textContent!.trim() === 'In Process') as HTMLButtonElement;
    await fireEvent.click(target);

    expect(showError).toHaveBeenCalled();
  });

  it('omits the move section when the project has a single status', async () => {
    const oneCol = mkProject([{ id: 'col:only', name: 'Only' }]);
    // the task has to live in that column: a card whose column_id matches
    // no column renders nowhere, so the board would come up empty
    const task = { ...mkTask(), column_id: 'col:only' };
    const { container } = render(KanbanBoard, { project: oneCol, tasks: [task] });
    const menu = await openCardMenu(container);

    expect(menu.querySelector('.card-menu-label')).toBeNull();
    expect(itemsIn(menu)).toEqual(['Pin to top', 'Archive', 'Duplicate', 'Delete']);
  });
});

// Submitting either form empty used to close it as if Cancel had been
// clicked -- silently discarding the "+ Add card"/"+ Status" affordance the
// user had just opened. Both now just stay open and do nothing.
//
// Under jsdom, Element.animate() is stubbed with a finish callback that
// never fires (tests/setup.ts), so the quick-add-form/add-col-form's own
// {#if} branch never actually unmounts once its outro starts -- checking
// its continued presence would pass whether or not the fix is really there
// (see docs/motion.md's own note on this). The {:else} branch's button is
// NOT gated on that outro finishing, so checking it reappear is the
// reliable signal instead.
describe('KanbanBoard empty-submit forms', () => {
  // Single column: with the default 3-column project, the other columns'
  // own untouched "+ Add card" buttons stay visible the whole time, making
  // container-wide presence checks pass regardless of this column's state.
  const oneCol = mkProject([{ id: 'col:only', name: 'Only' }]);

  it('does not fall back to the "+ Add card" button when "Add" is clicked with no title typed', async () => {
    const { container, getByPlaceholderText } = render(KanbanBoard, { project: oneCol, tasks: [] });

    await fireEvent.click(container.querySelector('.add-card-btn') as HTMLButtonElement);
    expect(getByPlaceholderText('Task title…')).toBeTruthy();

    const addBtn = [...container.querySelectorAll('.quick-add-actions .add-btn')][0] as HTMLButtonElement;
    await fireEvent.click(addBtn);

    expect(container.querySelector('.add-card-btn')).toBeNull();
  });

  it('does not fall back to the "+ Status" button when "Add" is clicked with no status name typed', async () => {
    const { container, getByPlaceholderText } = render(KanbanBoard, { project: oneCol, tasks: [] });

    await fireEvent.click(container.querySelector('.add-col-btn') as HTMLButtonElement);
    expect(getByPlaceholderText('Status name…')).toBeTruthy();

    await fireEvent.click(container.querySelector('.add-col-form .add-btn') as HTMLButtonElement);

    expect(container.querySelector('.add-col-btn')).toBeNull();
  });
});

describe('KanbanBoard adding a status between two', () => {
  beforeEach(() => { addColumn.mockReset(); showError.mockReset(); });

  it('offers a "+" in every gap, never after the last status, and no "+ Status" button', () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [] });
    const labels = [...container.querySelectorAll('.gap-add')].map(b => b.getAttribute('aria-label'));
    expect(labels).toEqual(['Add status before In Process', 'Add status before Completed']);
    expect(container.querySelector('.add-col-btn')).toBeNull();
  });

  it('adds the new status exactly before the column whose gap was used', async () => {
    const added = mkProject([COLUMNS[0], { id: 'col:new', name: 'Waiting' }, ...COLUMNS.slice(1)]);
    addColumn.mockResolvedValue(added);
    const updated = vi.fn();
    const { container, getByPlaceholderText } = render(KanbanBoard, {
      props: { project: mkProject(), tasks: [], onprojectUpdated: updated },
    } as any);

    await fireEvent.click(container.querySelector('[aria-label="Add status before In Process"]')!);
    await fireEvent.input(getByPlaceholderText('Status name…'), { target: { value: 'Waiting' } });
    await fireEvent.click(container.querySelector('.gap-form .add-btn')!);

    expect(addColumn).toHaveBeenCalledWith('project:1', 'Waiting', 'col:doing');
    await waitFor(() => expect(updated).toHaveBeenCalledWith(added));
  });

  it('says so when the status could not be saved', async () => {
    addColumn.mockRejectedValue(new Error('disk full'));
    const { container, getByPlaceholderText } = render(KanbanBoard, { project: mkProject(), tasks: [] });

    await fireEvent.click(container.querySelector('[aria-label="Add status before Completed"]')!);
    await fireEvent.input(getByPlaceholderText('Status name…'), { target: { value: 'Waiting' } });
    await fireEvent.click(container.querySelector('.gap-form .add-btn')!);

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not add status. Please try again.'));
  });
});

describe('KanbanBoard empty last status', () => {
  it('hints where finished tasks go only while the last status is empty', () => {
    let r = render(KanbanBoard, { project: mkProject(), tasks: [] });
    expect(r.container.querySelectorAll('.col-empty-hint')).toHaveLength(1);
    expect(r.container.querySelector('.col-empty-hint')!.textContent).toBe('Finished tasks land here.');
    cleanup();

    r = render(KanbanBoard, { project: mkProject(), tasks: [{ ...mkTask(), column_id: 'col:done' }] });
    expect(r.container.querySelector('.col-empty-hint')).toBeNull();
  });
});

describe('KanbanBoard due badge', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-03-11T10:00:00'));
  });
  afterEach(() => vi.useRealTimers());

  const badge = (container: HTMLElement) => container.querySelector('.foot-due') as HTMLElement;
  const withDue = (column_id: string, due_date: string): TaskDoc => ({ ...mkTask(), column_id, due_date });

  it('flags an open task past its date as overdue', () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [withDue('col:idea', '2026-03-09')] });

    expect(badge(container).classList.contains('overdue')).toBe(true);
    expect(badge(container).textContent!.trim()).toBe('Overdue · 9 Mar');
    // Only the word carries the overdue color; the date is dimmed back.
    expect(badge(container).querySelector('.due-date')!.textContent).toBe(' · 9 Mar');
  });

  // A finished task has no deadline left. Flagging it red was a false
  // alarm on every completed card whose date had passed.
  it('never flags a task in the last status, however old its date', () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [withDue('col:done', '2026-03-09')] });

    expect(badge(container).classList.contains('overdue')).toBe(false);
    expect(badge(container).classList.contains('soon')).toBe(false);
    expect(badge(container).textContent!.trim()).toBe('9 Mar');
  });

  // Same wording as List view, not the raw stored "2026-03-11".
  it('shows a readable date, not the stored ISO string', () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [withDue('col:idea', '2026-03-11')] });

    expect(badge(container).textContent!.trim()).toBe('Today');
  });

  // The board can stay mounted across midnight with no write to re-render it.
  it('relabels at local midnight without any task change', async () => {
    vi.setSystemTime(new Date('2026-03-11T23:59:00'));
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [withDue('col:idea', '2026-03-12')] });
    expect(badge(container).textContent!.trim()).toBe('Tomorrow');

    await vi.advanceTimersByTimeAsync(61_000);
    await tick();
    expect(badge(container).textContent!.trim()).toBe('Today');
    expect(badge(container).classList.contains('soon')).toBe(true);

    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    await tick();
    expect(badge(container).textContent!.trim()).toBe('Overdue · 12 Mar');
    expect(badge(container).classList.contains('overdue')).toBe(true);
  });
});

describe('KanbanBoard per-status Add task', () => {
  it('reads date, priority and tag words like Quick Add', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-11T10:00:00'));
    try {
      const r = render(KanbanBoard, { project: mkProject(), tasks: [] });
      await fireEvent.click(r.getAllByText('+ Add task')[0]);
      await fireEvent.input(r.getByPlaceholderText('Task title…'), { target: { value: 'Call Bob tomorrow #work !high' } });
      await fireEvent.click(r.getByText('Add'));
      expect(createTask).toHaveBeenCalledWith('project:1', 'space:unsorted', 'col:idea', 'Call Bob', expect.objectContaining({
        due_date: '2026-03-12', priority: 3, tags: ['work'],
      }));
    } finally { vi.useRealTimers(); }
  });

  it('is not offered on the done status', () => {
    const r = render(KanbanBoard, { project: mkProject(), tasks: [] });
    expect(r.getAllByText('+ Add task')).toHaveLength(COLUMNS.length - 1);
  });
});

describe('moving cards', () => {
  beforeEach(() => { for (const t of get(undoToasts)) dismissUndo(t.key); updateTask.mockClear(); });

  it('to another status offers Undo, which restores the whole turn and the place', async () => {
    const task = { ...mkTask(), due_date: '2026-03-01', recurrence: 'daily' as const, last_done: '2026-02-28' };
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [task] });
    const menu = await openCardMenu(container);
    await fireEvent.click([...menu.querySelectorAll<HTMLElement>('.card-menu-item')].find(b => b.textContent!.trim() === 'Completed')!);
    await vi.waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Finished "Movable task"']));
    await runUndo('move:task:1');
    expect(updateTask).toHaveBeenLastCalledWith('task:1', expect.objectContaining({ column_id: 'col:idea', position: 100, due_date: '2026-03-01', last_done: '2026-02-28', reminder_at: null }));
  });

  it('a failed move offers no Undo', async () => {
    updateTask.mockRejectedValueOnce(new Error('x'));
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const menu = await openCardMenu(container);
    await fireEvent.click([...menu.querySelectorAll<HTMLElement>('.card-menu-item')].find(b => b.textContent!.trim() === 'In Process')!);
    await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('Could not move task. Please try again.'));
    expect(get(undoToasts)).toEqual([]);
  });

  it('Move up and Move down step past a neighbour, are left out at an end, and hand the focus back', async () => {
    const tasks = [1, 2, 3].map(n => ({ ...mkTask(), _id: `task:${n}`, title: `T${n}`, position: n * 100 }));
    // A closed menu never leaves under jsdom's stubbed animations: one board each.
    const steps = async (i: number) => {
      cleanup();
      const { container } = render(KanbanBoard, { project: mkProject(), tasks });
      const trigger = container.querySelectorAll<HTMLElement>('.card-menu-trigger')[i];
      await fireEvent.click(trigger);
      const found = [...container.querySelectorAll<HTMLElement>('.card-menu-item')].filter(x => /^Move (up|down)$/.test(x.textContent!.trim()));
      return { trigger, items: Object.fromEntries(found.map(x => [x.textContent!.trim(), x])) };
    };
    expect(Object.keys((await steps(0)).items)).toEqual(['Move down']);
    expect(Object.keys((await steps(2)).items)).toEqual(['Move up']);
    computeDropPosition.mockClear();
    const { trigger, items } = await steps(1);
    
    await fireEvent.click(items['Move up']);
    // Before the first card, or after the third, among the other two.
    expect(new Set(computeDropPosition.mock.calls.map(c => c[1]))).toEqual(new Set([0, 2]));
    await vi.waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:2', { position: 4242 }));
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe('moving a status without dragging', () => {
  const edit = async (name: string) => {
    const r = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    await fireEvent.click(r.getByLabelText(`Rename or move ${name}`));
    return r;
  };
  it('an arrow moves it one place; the ends have no way on', async () => {
    reorderColumns.mockResolvedValue({ ...mkProject(), columns: [COLUMNS[1], COLUMNS[0], COLUMNS[2]] });
    const r = await edit('Idea');
    expect((r.getByLabelText('Move Idea left') as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(r.getByLabelText('Move Idea right'));
    await vi.waitFor(() => expect(reorderColumns).toHaveBeenCalledWith('project:1', [COLUMNS[1], COLUMNS[0], COLUMNS[2]]));
    await vi.waitFor(() => expect(document.activeElement).toBe(r.getByLabelText('Move Idea right')));
    expect(r.getByLabelText('Status name')).toBeTruthy();
  });
  it('focus lost to the move itself does not close the editor; leaving it does', async () => {
    let saved!: (p: ProjectDoc) => void;
    reorderColumns.mockReturnValueOnce(new Promise<ProjectDoc>(r => { saved = r; }));
    const r = await edit('Idea');
    await fireEvent.click(r.getByLabelText('Move Idea right'));
    await fireEvent.focusOut(r.getByLabelText('Move Idea right'), { relatedTarget: null });
    expect(r.queryByLabelText('Status name')).toBeTruthy();
    saved(mkProject());
    await vi.waitFor(() => expect(document.activeElement).toBe(r.getByLabelText('Move Idea right')));
    await fireEvent.focusOut(r.getByLabelText('Move Idea right'), { relatedTarget: null });
    await vi.waitFor(() => expect(r.queryByLabelText('Status name')).toBeNull());
  });

  it('changing which status is last asks first', async () => {
    const { confirmAction } = await import('../src/lib/confirm');
    vi.mocked(confirmAction).mockClear().mockResolvedValueOnce(false);
    reorderColumns.mockClear();
    const r = await edit('In Process');
    await fireEvent.click(r.getByLabelText('Move In Process right'));
    await vi.waitFor(() => expect(confirmAction).toHaveBeenCalledWith(expect.stringContaining('what counts as done'), expect.anything()));
    expect(reorderColumns).not.toHaveBeenCalled();
  });
  it('a move that fails says so', async () => {
    reorderColumns.mockRejectedValueOnce(new Error('x'));
    const r = await edit('Idea');
    await fireEvent.click(r.getByLabelText('Move Idea right'));
    await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('Could not reorder statuses. Please try again.'));
  });
});

describe('the keyboard keeps its place on the Board', () => {
  it('after renaming with Enter, on that status; a click elsewhere keeps its own', async () => {
    const r = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    await fireEvent.click(r.getByLabelText('Rename or move Idea'));
    const box = r.getByLabelText('Status name');
    box.focus();
    await fireEvent.keyDown(box, { key: 'Enter' });
    await vi.waitFor(() => expect(document.activeElement).toBe(r.getByLabelText('Rename or move Idea')));
  });
});

describe('KanbanBoard archive Undo', () => {
  afterEach(() => { for (const t of get(undoToasts)) dismissUndo(t.key); });

  it('archiving a card offers Undo, which restores it', async () => {
    for (const t of get(undoToasts)) dismissUndo(t.key);
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const menu = await openCardMenu(container);
    const archive = [...menu.querySelectorAll('.card-menu-item')].find(b => b.textContent!.trim() === 'Archive') as HTMLButtonElement;
    await fireEvent.click(archive);
    await vi.waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Archived "Movable task"']));
    await runUndo(get(undoToasts)[0].key);
    expect(unarchiveTask).toHaveBeenCalledWith('task:1');
  });

  it('Archive all offers Undo for exactly the tasks it archived', async () => {
    archiveColumnTasks.mockResolvedValueOnce(['task:1', 'task:9']);
    const { getByLabelText } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    await fireEvent.click(getByLabelText('Archive all tasks in Idea'));
    await vi.waitFor(() => expect(get(undoToasts).map(t => t.msg)).toEqual(['Archived 2 tasks from "Idea"']));
    await runUndo(get(undoToasts)[0].key);
    expect(unarchiveTask.mock.calls.map(c => c[0]).sort()).toEqual(['task:1', 'task:9']);
  });
});

describe('a filtered Board', () => {
  it('Archive all takes only the tasks shown', async () => {
    archiveColumnTasks.mockResolvedValueOnce(['task:1']);
    const { getByLabelText } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask(), { ...mkTask(), _id: 'task:2', title: 'Hidden' }], search: 'Movable' });
    await fireEvent.click(getByLabelText('Archive all tasks in Idea'));
    await vi.waitFor(() => expect(archiveColumnTasks).toHaveBeenCalledWith('project:1', 'col:idea', ['task:1']));
  });
});

it('a status dropped on another status\'s cards moves it', async () => {
  reorderColumns.mockClear().mockResolvedValueOnce(mkProject());
  const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
  const data = { effectAllowed: '', setData() {}, types: [] };
  await fireEvent.dragStart(container.querySelectorAll('.col-header')[0], { dataTransfer: data });
  await fireEvent.drop(container.querySelectorAll('.card-list')[1], { dataTransfer: data });
  await vi.waitFor(() => expect(reorderColumns).toHaveBeenCalled());
});

describe('dragging a card', () => {
  it('fades the card while it is dragged and clears the fade after the drop', async () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const data = { effectAllowed: '', setData() {}, types: [] };
    const card = () => container.querySelector('.card')!;
    await fireEvent.dragStart(card(), { dataTransfer: data });
    await tick();
    expect(card().classList.contains('dragging')).toBe(true);
    await fireEvent.drop(container.querySelectorAll('.card-list')[1], { dataTransfer: data });
    await vi.waitFor(() => expect(updateTask).toHaveBeenCalled());
    await tick();
    expect(card().classList.contains('dragging')).toBe(false);
  });

  it('a drop on another status offers Undo; a new place in the same one does not', async () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const data = { effectAllowed: '', setData() {}, types: [] };
    const drop = async (list: number) => {
      for (const t of get(undoToasts)) dismissUndo(t.key);
      updateTask.mockClear();
      await fireEvent.dragStart(container.querySelector('.card')!, { dataTransfer: data });
      await fireEvent.drop(container.querySelectorAll('.card-list')[list], { dataTransfer: data });
      await vi.waitFor(() => expect(updateTask).toHaveBeenCalled());
      await new Promise(r => setTimeout(r, 20));
      return get(undoToasts).map(t => t.msg);
    };
    expect(await drop(0)).toEqual([]);
    expect(await drop(1)).toEqual(['Moved "Movable task" to In Process']);
  });

  it('clears the fade when a drag is canceled', async () => {
    const { container } = render(KanbanBoard, { project: mkProject(), tasks: [mkTask()] });
    const data = { effectAllowed: '', setData() {}, types: [] };
    const card = () => container.querySelector('.card')!;
    await fireEvent.dragStart(card(), { dataTransfer: data });
    await fireEvent.dragEnd(card(), { dataTransfer: data });
    await tick();
    expect(card().classList.contains('dragging')).toBe(false);
  });
});

// jsdom applies no media queries, so this guards the source order instead:
// an equal-specificity (hover: none) rule only wins after opacity: 0.
it.each(['CardMenu', 'ColumnHeader'])('%s keeps its controls visible on touch screens', async (name) => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const css = readFileSync(resolve(__dirname, `../src/lib/desktop/kanban/${name}.svelte`), 'utf8').split('<style>')[1];
  expect(css.indexOf('@media (hover: none)')).toBeGreaterThan(css.lastIndexOf('opacity: 0;'));
});
