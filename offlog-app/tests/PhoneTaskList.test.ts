import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/svelte';
import { get, type Writable } from 'svelte/store';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

const getAllTasksDue = vi.fn();
// The bulk actions re-read each task; by default it is as listed.
const getTaskById = vi.fn(async (id: string) => ((await getAllTasksDue()) as { _id: string }[]).find(t => t._id === id) ?? null);
const getDashboardData = vi.fn();
const getTasksForProject = vi.fn();
const updateTask = vi.fn();
vi.mock('../src/lib/db', () => ({
  getAllTasksDue: (...a: unknown[]) => getAllTasksDue(...a),
  getDashboardData: (...a: unknown[]) => getDashboardData(...a),
  getTasksForProject: (...a: unknown[]) => getTasksForProject(...a),
  updateTask: (...a: unknown[]) => updateTask(...a),
  getTaskById: (id: string) => getTaskById(id),
  duplicateTask: vi.fn(), archiveTask: vi.fn(), deleteTask: vi.fn(),
  computeDropPosition: () => 1024,
  subscribe: () => () => {},
}));
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return { showError: vi.fn(), reloadTasks: vi.fn().mockResolvedValue(undefined), modalOpen: w(false), projects: w([]), spaces: w([]) };
});
vi.mock('../src/lib/haptics', () => ({ haptic: vi.fn(), hapticFailed: vi.fn() }));

import TaskListScreen from '../src/lib/phone/TaskListScreen.svelte';
import { projects, showError } from '../src/lib/store';
import { stack, toast } from '../src/lib/phone/nav';
import { localDateStr } from '../src/lib/utils';
import { stubScrolling } from './scrollEnd';

const project = {
  _id: 'project:p', type: 'project', space_id: 'space:s', name: 'House', position: 0, default_view: 'kanban',
  columns: [{ id: 'col:todo', name: 'To do' }, { id: 'col:done', name: 'Done' }], updated_at: '', source: '',
} as ProjectDoc;
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDateStr(d); };
const task = (id: string, due: string | null, over: Partial<TaskDoc> = {}) => ({
  _id: id, type: 'task', project_id: 'project:p', space_id: 'space:s', column_id: 'col:todo', title: id.slice(5),
  body: '', priority: 1, due_date: due, reminder_at: null, tags: [], position: 0, deleted: false,
  created_at: '', updated_at: '', source: '', project_name: 'House', ...over,
}) as TaskDoc & { project_name: string };

// Overdue's bulk actions live in the header's ⋯ sheet.
async function pickAll(getByRole: (r: string, o: { name: string | RegExp }) => HTMLElement, name: string) {
  await fireEvent.click(getByRole('button', { name: 'Overdue actions' }));
  await fireEvent.click(getByRole('button', { name: new RegExp('^' + name) }));
}

describe('phone task lists', () => {
  beforeEach(() => {
    stack.set([{ k: 'today' }]);
    (projects as Writable<ProjectDoc[]>).set([project]);
    getAllTasksDue.mockReset().mockResolvedValue([task('task:Now', day(0)), task('task:Old', day(-3)), task('task:Older', day(-9))]);
    getTasksForProject.mockReset().mockResolvedValue([task('task:Now', day(0))]);
    updateTask.mockReset().mockResolvedValue(undefined);
    vi.mocked(showError).mockClear();
    toast.set(null);
  });

  it('Today: late tasks are one row at the top that opens Late; today rows drop the Today pill', async () => {
    const { findByText, getByLabelText, queryByText, container } = render(TaskListScreen, { kind: 'today' });
    await findByText('Now');
    expect(queryByText('Old')).toBeNull();
    expect(container.querySelector('.p-sec.late')).toBeNull();
    const row = getByLabelText('2 Overdue tasks');
    expect(row.compareDocumentPosition(container.querySelector('.card')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('.pill')).toBeNull();
    await fireEvent.click(row);
    expect(get(stack).at(-1)?.k).toBe('late');
  });

  it('Late: the count line is singular for one task', async () => {
    getAllTasksDue.mockResolvedValue([task('task:Old', day(-3))]);
    const { findByText } = render(TaskListScreen, { kind: 'late' });
    await findByText('1 past its date');
  });

  it('Late: Move all to today moves every late task to today; Undo puts each date back', async () => {
    const { findByText, getByRole } = render(TaskListScreen, { kind: 'late' });
    await findByText('Old');
    await pickAll(getByRole, 'Move all to today');
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(2));
    expect(updateTask).toHaveBeenCalledWith('task:Old', { due_date: day(0) });
    expect(updateTask).toHaveBeenCalledWith('task:Older', { due_date: day(0) });
    const t = get(toast);
    expect(t?.text).toBe('Moved 2 to today');
    updateTask.mockClear();
    await t!.undo!();
    expect(updateTask).toHaveBeenCalledWith('task:Old', { due_date: day(-3), reminder_at: null });
    expect(updateTask).toHaveBeenCalledWith('task:Older', { due_date: day(-9), reminder_at: null });
  });

  it('Late: repeating tasks stay where they are; with only those left the menu offers only Complete all', async () => {
    getAllTasksDue.mockResolvedValue([task('task:Old', day(-3)), task('task:Rep', day(-2), { recurrence: 'weekly' } as Partial<TaskDoc>)]);
    const { findByText, getByRole, unmount } = render(TaskListScreen, { kind: 'late' });
    await findByText('Rep');
    await pickAll(getByRole, 'Move all to today');
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
    expect(updateTask).toHaveBeenCalledWith('task:Old', { due_date: day(0) });
    unmount();
    getAllTasksDue.mockResolvedValue([task('task:Rep', day(-2), { recurrence: 'weekly' } as Partial<TaskDoc>)]);
    const r2 = render(TaskListScreen, { kind: 'late' });
    await r2.findAllByText('Rep');
    await fireEvent.click(r2.getByRole('button', { name: 'Overdue actions' }));
    expect(r2.queryByRole('button', { name: /^Move all to today/ })).toBeNull();
    expect(r2.getByRole('button', { name: /^Complete all/ })).toBeTruthy();
  });

  it('Late: a reminder that follows the due date moves with it; a failure surfaces an error', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 9, 2, 6, 0));
    getAllTasksDue.mockResolvedValue([task('task:Old', day(-3), { remindOnDue: true } as Partial<TaskDoc>)]);
    const { findByText, getByRole } = render(TaskListScreen, { kind: 'late' });
    await findByText('Old');
    await pickAll(getByRole, 'Move all to today');
    await waitFor(() => expect(updateTask).toHaveBeenCalled());
    expect(updateTask.mock.calls[0][1]).toMatchObject({ due_date: day(0), reminder_at: expect.any(String) });
    updateTask.mockRejectedValueOnce(new Error('x'));
    await pickAll(getByRole, 'Move all to today');
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not move every task. Please try again.'));
    vi.useRealTimers();
  });

  // At 15:00 a 09:00 reminder for today was set anyway: the PC rang it at once
  // and the phone never.
  it('Late: a reminder time already past today moves as no reminder', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 9, 2, 23, 0));
    getAllTasksDue.mockResolvedValue([task('task:Old', day(-3), { remindOnDue: true } as Partial<TaskDoc>)]);
    const { findByText, getByRole } = render(TaskListScreen, { kind: 'late' });
    await findByText('Old');
    await pickAll(getByRole, 'Move all to today');
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:Old', { due_date: day(0), reminder_at: null }));
    vi.useRealTimers();
  });

  it('Late: a move that fails part-way offers Undo for the moved ones; a failed Undo surfaces an error', async () => {
    updateTask.mockReset().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('x'));
    const { findByText, getByRole } = render(TaskListScreen, { kind: 'late' });
    await findByText('Old');
    await pickAll(getByRole, 'Move all to today');
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not move every task. Please try again.'));
    const t = get(toast);
    expect(t?.text).toBe('Moved 1 of 2 to today');
    updateTask.mockReset().mockRejectedValue(new Error('y'));
    await t!.undo!();
    expect(showError).toHaveBeenCalledWith('Could not undo the move. Please try again.');
  });

  it('Late: Complete all finishes every late task; Undo restores each one', async () => {
    getAllTasksDue.mockResolvedValue([task('task:Old', day(-3), { position: 5 }), task('task:Rep', day(-2), { recurrence: 'weekly', position: 7 } as Partial<TaskDoc>)]);
    const { findByText, getByRole } = render(TaskListScreen, { kind: 'late' });
    await findByText('Old');
    await pickAll(getByRole, 'Complete all');
    await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(2));
    expect(updateTask).toHaveBeenCalledWith('task:Old', { column_id: 'col:done' });
    expect(updateTask).toHaveBeenCalledWith('task:Rep', { column_id: 'col:done' });
    const t = get(toast);
    expect(t?.text).toBe('Completed 2 tasks');
    updateTask.mockClear();
    await t!.undo!();
    expect(updateTask).toHaveBeenCalledWith('task:Old', { column_id: 'col:todo', due_date: day(-3), reminder_at: null, checklist: undefined, position: 5 });
    expect(updateTask).toHaveBeenCalledWith('task:Rep', { column_id: 'col:todo', due_date: day(-2), reminder_at: null, checklist: undefined, position: 7 });
  });

  it('Late: Complete all skips a one-status project; a failure part-way offers Undo and an error', async () => {
    const solo = { ...project, _id: 'project:solo', columns: [{ id: 'col:only', name: 'Only' }] } as ProjectDoc;
    (projects as Writable<ProjectDoc[]>).set([project, solo]);
    getAllTasksDue.mockResolvedValue([task('task:Old', day(-3)), task('task:Older', day(-9)), task('task:Solo', day(-1), { project_id: 'project:solo', column_id: 'col:only' })]);
    updateTask.mockReset().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('x'));
    const { findByText, getByRole } = render(TaskListScreen, { kind: 'late' });
    await findByText('Solo');
    await pickAll(getByRole, 'Complete all');
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not complete every task. Please try again.'));
    expect(updateTask).not.toHaveBeenCalledWith('task:Solo', expect.anything());
    expect(get(toast)?.text).toBe('Completed 1 of 2 tasks');
  });

  it('Late: with nothing finishable there is no Complete all', async () => {
    const solo = { ...project, _id: 'project:solo', columns: [{ id: 'col:only', name: 'Only' }] } as ProjectDoc;
    (projects as Writable<ProjectDoc[]>).set([solo]);
    getAllTasksDue.mockResolvedValue([task('task:Solo', day(-1), { project_id: 'project:solo', column_id: 'col:only' })]);
    const { findByText, queryByRole, getByRole } = render(TaskListScreen, { kind: 'late' });
    await findByText('Solo');
    await fireEvent.click(getByRole('button', { name: 'Overdue actions' }));
    expect(queryByRole('button', { name: /^Complete all/ })).toBeNull();
    expect(queryByRole('button', { name: /^Move all to today/ })).toBeTruthy();
  });

  it('Late: a task that changed since the list was read is left alone', async () => {
    getAllTasksDue.mockResolvedValue([task('task:Old', day(-3)), task('task:Ticked', day(-2), { recurrence: 'weekly' } as Partial<TaskDoc>)]);
    getTaskById.mockImplementation(async (id: string) => id === 'task:Ticked'
      ? task('task:Ticked', day(5), { recurrence: 'weekly' } as Partial<TaskDoc>)
      : task(id, day(-3)));
    try {
      const { findByText, getByRole } = render(TaskListScreen, { kind: 'late' });
      await findByText('Old');
      await pickAll(getByRole, 'Complete all');
      await waitFor(() => expect(get(toast)?.text).toBe('Completed 1 task'));
      expect(updateTask).toHaveBeenCalledTimes(1);
      expect(updateTask).toHaveBeenCalledWith('task:Old', { column_id: 'col:done' });
    } finally {
      getTaskById.mockImplementation(async (id: string) => ((await getAllTasksDue()) as { _id: string }[]).find(t => t._id === id) ?? null);
    }
  });

  it('Today: no late row when nothing is late', async () => {
    getAllTasksDue.mockResolvedValue([task('task:Now', day(0))]);
    const { findByText, queryByLabelText } = render(TaskListScreen, { kind: 'today' });
    await findByText('Now');
    expect(queryByLabelText(/Open Late/)).toBeNull();
  });

  it('Late keeps its late pills', async () => {
    const { findByText, getByText } = render(TaskListScreen, { kind: 'late' });
    await findByText('Old');
    expect(getByText('3 days overdue')).toBeTruthy();
  });

  it('Today regroups at local midnight with no write and no wake', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(2026, 9, 2, 23, 59));
      getAllTasksDue.mockResolvedValue([task('task:Now', '2026-10-02'), task('task:Next', '2026-10-03')]);
      const { findByText, queryByText, findByLabelText, queryByLabelText } = render(TaskListScreen, { kind: 'today' });
      await findByText('Now');
      expect(queryByText('Next')).toBeNull();
      expect(queryByLabelText(/Overdue task/)).toBeNull();

      await vi.advanceTimersByTimeAsync(61_000);
      await findByText('Next');
      expect(await findByLabelText('1 Overdue tasks')).toBeTruthy();
      expect(queryByText('Now')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('Pinned, when empty, says how to pin', async () => {
    getDashboardData.mockResolvedValue({ pinnedAll: [], projCache: {} });
    const { findByText } = render(TaskListScreen, { kind: 'pinned' });
    expect(await findByText(/tap the pin on its page/)).toBeTruthy();
  });

  it('holding a row opens the card menu for it; Pin writes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { findByText, getByText } = render(TaskListScreen, { kind: 'today' });
      const body = (await findByText('Now')).closest('button')!;
      await fireEvent.pointerDown(body);
      vi.advanceTimersByTime(500);
      vi.useRealTimers();
      await waitFor(() => expect(getByText('Pin')).toBeTruthy());
      expect(getTasksForProject).toHaveBeenCalledWith('project:p');
      // The list mixes projects, so moving up or down would show nothing.
      expect(document.querySelector('.psheet')!.textContent).not.toMatch(/Move (up|down)/);
      const back = vi.spyOn(history, 'back');
      // Lifting the finger can land a click on the background: not a tap there.
      await fireEvent.click(document.querySelector('.psheet-scrim')!, { detail: 1 });
      expect(back).not.toHaveBeenCalled();
      back.mockRestore();
      await fireEvent.click(getByText('Pin'));
      await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:Now', { pinned: true }));
    } finally { vi.useRealTimers(); }
  });

  it('a menu that cannot load its project tasks surfaces an error', async () => {
    getTasksForProject.mockRejectedValue(new Error('boom'));
    const { findByText } = render(TaskListScreen, { kind: 'today' });
    const body = (await findByText('Now')).closest('button')!;
    await fireEvent.contextMenu(body);
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not load this task. Please try again.'));
  });
});

describe('phone task lists, a long one', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('Overdue draws 60 cards and more as the end comes into view; the count and Move all cover every task', async () => {
    const scroll = stubScrolling();
    stack.set([{ k: 'today' }, { k: 'late' }]);
    getAllTasksDue.mockResolvedValue(Array.from({ length: 150 }, (_, i) => task(`task:L${i}`, day(-1 - (i % 30)))));
    const { findByText, getByRole, container } = render(TaskListScreen, { kind: 'late' });
    await findByText('150 past their date');
    const cards = () => container.querySelectorAll('.card').length;
    expect(cards()).toBe(60);
    scroll.reachEnd();
    expect(cards()).toBe(120);
    scroll.reachEnd();
    expect([cards(), scroll.ends]).toEqual([150, 0]);
    await fireEvent.click(getByRole('button', { name: 'Overdue actions' }));
    expect(getByRole('button', { name: /^Move all to today/ }).textContent).toContain('150');
  });
});
