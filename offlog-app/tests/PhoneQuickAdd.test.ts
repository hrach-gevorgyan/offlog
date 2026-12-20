import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/svelte';
import type { ProjectDoc } from '../src/lib/types';

const createTask = vi.fn();
const findTasksByTitleInProject = vi.fn();
const ensureFreshTagColor = vi.fn();
const deleteTask = vi.fn();
const getAllTags = vi.fn();
const getTagColorOverrides = vi.fn();
vi.mock('../src/lib/db', () => ({
  createTask: (...a: unknown[]) => createTask(...a),
  findTasksByTitleInProject: (...a: unknown[]) => findTasksByTitleInProject(...a),
  ensureFreshTagColor: (...a: unknown[]) => ensureFreshTagColor(...a),
  deleteTask: (...a: unknown[]) => deleteTask(...a),
  getAllTags: (...a: unknown[]) => getAllTags(...a),
  getTagColorOverrides: (...a: unknown[]) => getTagColorOverrides(...a),
}));
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return {
    showError: vi.fn(), reloadTasks: vi.fn(), modalOpen: w(false),
    spaces: w([{ _id: 'space:w', name: 'Work', color: '#3b82f6', position: 0 }, { _id: 'space:h', name: 'Home', color: '#22c55e', position: 1 }]),
    projects: w([]),
  };
});

import QuickAddSheet from '../src/lib/phone/QuickAddSheet.svelte';
import { projects, showError, reloadTasks } from '../src/lib/store';
import { localDateStr } from '../src/lib/utils';
import { dateFromToday } from '../src/lib/shared/taskHelpers';
import { shortDate } from '../src/lib/phone/format';
import { get, type Writable } from 'svelte/store';
import { toast, actions } from '../src/lib/phone/nav';

const proj = (id: string, name: string, space: string, cols: string[]) => ({
  _id: id, type: 'project', space_id: space, name, position: 0, default_view: 'kanban',
  columns: cols.map(c => ({ id: c, name: c })), updated_at: '', source: '',
}) as ProjectDoc;
const Q = proj('project:q', 'Q4 Sprint', 'space:w', ['col:q1', 'col:q2', 'col:q3']);
const F = proj('project:f', 'Fitness Tracker', 'space:h', ['col:f1', 'col:f2']);
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return localDateStr(d); };

// The sheet's outro never finishes in jsdom; Svelte sets `inert` on an outroing element.
const sheetClosing = () => (document.querySelector('.psheet') as HTMLElement | null)?.inert === true;

async function type(getByLabelText: (s: string) => HTMLElement, text: string) {
  const input = getByLabelText('Task title') as HTMLTextAreaElement;
  await fireEvent.input(input, { target: { value: text } });
  return input;
}

describe('phone Quick add', () => {
  beforeEach(async () => {
    // A closed sheet's history.back() lands as an async popstate; let it
    // settle so it cannot pop the next test's sheet.
    await new Promise(r => setTimeout(r, 20));
    (projects as Writable<ProjectDoc[]>).set([Q, F]);
    createTask.mockReset().mockResolvedValue({ _id: 'task:new', title: 'x' });
    findTasksByTitleInProject.mockReset().mockResolvedValue([]);
    ensureFreshTagColor.mockReset().mockResolvedValue(undefined);
    deleteTask.mockReset().mockResolvedValue(undefined);
    getAllTags.mockReset().mockResolvedValue(['errand', 'gym']);
    getTagColorOverrides.mockReset().mockResolvedValue({});
    toast.set(null);
    localStorage.removeItem('offlog_quickadd_last_project');
    vi.mocked(showError).mockClear();
    vi.mocked(reloadTasks).mockReset().mockResolvedValue(undefined);
  });

  it('parses date, priority, tags and @project, and creates in that project\'s first status', async () => {
    const created = vi.fn();
    const { getByLabelText, queryByText } = render(QuickAddSheet, { props: { oncreated: created } } as any);
    const input = await type(getByLabelText, 'Log workout tomorrow !high #gym #legs @fitness');
    expect(getByLabelText('Project: Fitness Tracker').classList.contains('on')).toBe(true);
    expect(getByLabelText('Due: Tomorrow').classList.contains('on')).toBe(true);
    expect(getByLabelText('Priority: High').classList.contains('on')).toBe(true);
    expect(queryByText(/Adds to/)).toBeNull();
    await fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    expect(ensureFreshTagColor.mock.calls).toEqual([['gym', ['legs']], ['legs', ['gym']]]);
    expect(createTask).toHaveBeenCalledWith('project:f', 'space:h', 'col:f1', 'Log workout', {
      priority: 3, due_date: tomorrow(), reminder_at: null, tags: ['gym', 'legs'],
    });
    await waitFor(() => expect(created).toHaveBeenCalled());
    expect(created.mock.calls[0][0]).toEqual({ _id: 'task:new', title: 'x' });
    expect(reloadTasks).toHaveBeenCalled();
  });

  it('More details adds the task and then opens it, with no toast', async () => {
    const open = vi.spyOn(actions, 'openTask');
    const { getByLabelText, getByRole } = render(QuickAddSheet, { props: {} } as any);
    expect((getByRole('button', { name: 'More details' }) as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    await type(getByLabelText, 'Plan the trip');
    await fireEvent.click(getByRole('button', { name: 'More details' }));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Plan the trip', expect.anything()));
    await waitFor(() => expect(sheetClosing()).toBe(true));
    // Opened only once the sheet has gone, so the task screen is not closed with it.
    expect(open).not.toHaveBeenCalled();
    document.querySelector('.psheet')!.dispatchEvent(new CustomEvent('outroend'));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ _id: 'task:new', title: 'x' }));
    expect(get(toast)).toBeNull();
    open.mockRestore();
  });

  it('a created task is not reported as failed when only the reload fails', async () => {
    vi.mocked(reloadTasks).mockRejectedValue(new Error('reload'));
    const created = vi.fn();
    const { getByLabelText } = render(QuickAddSheet, { props: { oncreated: created } } as any);
    await type(getByLabelText, 'Only once');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(created).toHaveBeenCalled());
    expect(showError).not.toHaveBeenCalled();
    expect(get(toast)?.text).toBe('Added to Q4 Sprint');
    // The title is cleared, so Add cannot create it a second time.
    expect((getByLabelText('Task title') as HTMLInputElement).value).toBe('');
    expect(createTask).toHaveBeenCalledTimes(1);
  });

  it('a slow duplicate check never overwrites the hint for a newer title', async () => {
    let answerOld: (v: unknown[]) => void = () => {};
    findTasksByTitleInProject.mockImplementation((_p: string, t: string) =>
      t === 'Old' ? new Promise(r => { answerOld = r; }) : Promise.resolve([]));
    const { getByLabelText, queryByText } = render(QuickAddSheet);
    await type(getByLabelText, 'Old');
    await waitFor(() => expect(findTasksByTitleInProject).toHaveBeenCalledWith('project:q', 'Old'));
    await type(getByLabelText, 'New');
    await waitFor(() => expect(findTasksByTitleInProject).toHaveBeenCalledWith('project:q', 'New'));
    answerOld([{ _id: 'task:old' }]);
    await new Promise(r => setTimeout(r, 0));
    expect(queryByText(/already has a task with this name/)).toBeNull();
  });

  it('confirms with a plain toast: no Undo, never a delete', async () => {
    const { getByLabelText } = render(QuickAddSheet);
    expect(getByLabelText('Project: Q4 Sprint').classList.contains('on')).toBe(false);
    await type(getByLabelText, 'Undo me');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(get(toast)?.text).toBe('Added to Q4 Sprint'));
    expect(get(toast)!.undo).toBeUndefined();
    expect(deleteTask).not.toHaveBeenCalled();
  });

  it('defaults to the first project with createTask\'s own defaults', async () => {
    const { getByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Plain task');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Plain task', {
      priority: undefined, due_date: null, reminder_at: null, tags: undefined,
    }));
  });

  it('opened from a project status adds there, with a prefilled due date', async () => {
    const { getByLabelText } = render(QuickAddSheet, { props: { projectId: 'project:f', columnId: 'col:f2', dueDate: '2026-10-05' } });
    await type(getByLabelText, 'Stretch');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:f', 'space:h', 'col:f2', 'Stretch', {
      priority: undefined, due_date: '2026-10-05', reminder_at: null, tags: undefined,
    }));
    await waitFor(() => expect(get(toast)?.text).toBe('Added to col:f2'));
  });

  it('a time sets a reminder; a typed date beats the prefilled one', async () => {
    const { getByLabelText } = render(QuickAddSheet, { props: { dueDate: '2026-10-05' } });
    await type(getByLabelText, 'Call mum tomorrow at 6pm');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    const [, , , title, o] = createTask.mock.calls[0];
    expect(title).toBe('Call mum');
    expect(o.due_date).toBe(tomorrow());
    const r = new Date(o.reminder_at);
    expect([localDateStr(r), r.getHours(), r.getMinutes()]).toEqual([tomorrow(), 18, 0]);
  });

  it('a project picked in its panel wins over @mention; the list is grouped by space', async () => {
    const { getByLabelText, getByRole, getByText, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Squats @fitness');
    await fireEvent.click(getByLabelText('Project: Fitness Tracker'));
    expect(getByText('Work')).toBeTruthy();
    expect(getByText('Home')).toBeTruthy();
    expect(getByRole('button', { name: 'Fitness Tracker' }).getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(getByRole('button', { name: 'Q4 Sprint' }));
    expect((await findByLabelText('Project: Q4 Sprint')).classList.contains('on')).toBe(true);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Squats', {
      priority: undefined, due_date: null, reminder_at: null, tags: undefined,
    }));
  });

  it('a date picked in its panel beats the typed one', async () => {
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet, { props: { dueDate: '2026-10-05' } });
    await type(getByLabelText, 'Pay rent tomorrow');
    await fireEvent.click(getByLabelText('Due: Tomorrow'));
    // On a Monday "In a week" is next Monday, listed once under that name.
    await fireEvent.click(getByRole('button', { name: new Date().getDay() === 1 ? /^Next Monday/ : /^In a week/ }));
    await findByLabelText(`Due: ${shortDate(dateFromToday(7))}`);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Pay rent', {
      priority: undefined, due_date: dateFromToday(7), reminder_at: null, tags: undefined,
    }));
  });

  it('a typed time goes with the date picked in its panel', async () => {
    const { getByLabelText, container } = render(QuickAddSheet, {});
    const input = await type(getByLabelText, 'Call mom 5pm');
    await fireEvent.click(getByLabelText(/^(Due|Date)/));
    await fireEvent.click([...document.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith('Tomorrow'))!);
    await fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    const opts = createTask.mock.calls[0][4] as { due_date: string; reminder_at: string };
    const at = new Date(opts.reminder_at);
    expect([opts.due_date, localDateStr(at), at.getHours()]).toEqual([tomorrow(), tomorrow(), 17]);
  });

  it('"No date" beats a prefilled date', async () => {
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet, { props: { dueDate: '2026-10-05' } });
    await type(getByLabelText, 'Someday');
    await fireEvent.click(getByLabelText(/^Due: /));
    await fireEvent.click(getByRole('button', { name: 'No date' }));
    await findByLabelText('Due: No date');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Someday', {
      priority: undefined, due_date: null, reminder_at: null, tags: undefined,
    }));
  });

  it('the date panel opens with today in view, below its presets', async () => {
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON() {} });
      if (this.classList.contains('body')) return box(0, 200);
      if (this.classList.contains('today')) return box(300 - (this.closest('.body') as HTMLElement).scrollTop, 340 - (this.closest('.body') as HTMLElement).scrollTop);
      return rect.call(this);
    };
    try {
      const { getByLabelText } = render(QuickAddSheet);
      await type(getByLabelText, 'Plan');
      await fireEvent.click(getByLabelText('Due: No date'));
      await waitFor(() => expect(document.querySelector<HTMLElement>('.pick .body')!.scrollTop).toBe(148));
    } finally { Element.prototype.getBoundingClientRect = rect; }
  });

  it('the date panel offers Next Monday and a month to pick any day from', async () => {
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Plan');
    await fireEvent.click(getByLabelText('Due: No date'));
    const dow = new Date().getDay();
    if (dow !== 0 && dow !== 1) expect(getByRole('button', { name: 'Next Monday' })).toBeTruthy();
    const d = new Date(); d.setDate(28);
    await fireEvent.click(getByRole('button', { name: shortDate(localDateStr(d)) }));
    await findByLabelText(/^Due: (?!No date)/);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    expect(createTask.mock.calls[0][4].due_date).toBe(localDateStr(d));
  });

  it('a priority picked in its panel beats the typed one', async () => {
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Taxes !low');
    await fireEvent.click(getByLabelText('Priority: Low'));
    expect(getByRole('button', { name: 'Low' }).getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(getByRole('button', { name: 'High' }));
    await findByLabelText('Priority: High');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Taxes', {
      priority: 3, due_date: null, reminder_at: null, tags: undefined,
    }));
  });

  it('Low in the priority panel overrides a typed priority; there is no None', async () => {
    const { getByLabelText, getByRole, queryByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Taxes !high');
    await fireEvent.click(getByLabelText('Priority: High'));
    expect(queryByRole('button', { name: 'None' })).toBeNull();
    await fireEvent.click(getByRole('button', { name: /^Low/ }));
    await findByLabelText('Priority: Low');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    expect(createTask.mock.calls[0][4].priority).toBe(1);
  });

  it('tags toggle in their panel alongside typed ones; a new tag is normalised', async () => {
    const { getByLabelText, getByRole, findByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Buy milk #gym');
    await fireEvent.click(getByLabelText('gym. Tags: gym'));
    expect(getByRole('button', { name: 'gym' }).getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(getByRole('button', { name: 'gym' }));
    await fireEvent.click(await findByRole('button', { name: 'errand' }));
    const nt = getByLabelText('New tag') as HTMLInputElement;
    await fireEvent.input(nt, { target: { value: ' Big Shop ' } });
    await fireEvent.keyDown(nt, { key: 'Enter' });
    expect(nt.value).toBe('');
    expect(getByRole('button', { name: 'big-shop' }).getAttribute('aria-pressed')).toBe('true');
    expect(getByRole('button', { name: 'gym' }).getAttribute('aria-pressed')).toBe('false');
    expect(createTask).not.toHaveBeenCalled();
    await fireEvent.click(getByRole('button', { name: 'Done' }));
    await findByLabelText('errand +1. Tags: errand, big-shop');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Buy milk', {
      priority: undefined, due_date: null, reminder_at: null, tags: ['errand', 'big-shop'],
    }));
    expect(ensureFreshTagColor.mock.calls).toEqual([['errand', ['big-shop']], ['big-shop', ['errand']]]);
  });

  it('a reminder preset is sent as reminder_at', async () => {
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Call bank');
    await fireEvent.click(getByLabelText('Reminder: none'));
    await fireEvent.click(getByRole('button', { name: /^Tomorrow / }));
    await fireEvent.click(getByRole('button', { name: /^Remind me tomorrow, / }));
    await findByLabelText(/^Reminder: Tomorrow, /);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Call bank', {
      priority: undefined, due_date: null, reminder_at: new Date(`${tomorrow()}T10:00`).toISOString(), tags: undefined,
    }));
  });

  it('with a due date picked, the reminder starts on that day and offers "On the due date"', async () => {
    const due = dateFromToday(7);
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Renew passport in 7 days');
    await fireEvent.click(getByLabelText('Reminder: none'));
    expect(getByRole('group', { name: 'Shortcuts' }).querySelector('.p-chip')!.textContent).toBe('On the due date');
    // Untouched, the picker already sits on the due day at the default time.
    expect(getByRole('button', { name: /^Remind me / }).textContent).not.toMatch(/today|tomorrow/);
    await fireEvent.click(getByRole('button', { name: 'On the due date' }));
    await fireEvent.click(getByRole('button', { name: /^Remind me / }));
    await findByLabelText(/^Reminder: /);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask.mock.calls[0][4]).toMatchObject({ due_date: due, reminder_at: new Date(`${due}T10:00`).toISOString() }));
  });

  it('only recognised words: Add stays off and says a title is missing', async () => {
    const { getByLabelText, findByText } = render(QuickAddSheet);
    await type(getByLabelText, '#onlytag !high tomorrow');
    expect((getByLabelText('Add') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    expect(await findByText('Add a title: everything typed so far was read as details')).toBeTruthy();
  });

  it('"No reminder" beats a typed time', async () => {
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Call mum tomorrow at 6pm');
    await fireEvent.click(getByLabelText(/^Reminder: Tomorrow, /));
    await fireEvent.click(getByRole('button', { name: 'No reminder' }));
    await findByLabelText('Reminder: none');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    expect(createTask.mock.calls[0][4]).toEqual({ priority: undefined, due_date: tomorrow(), reminder_at: null, tags: undefined });
  });

  it('back and Escape close an open panel before the sheet', async () => {
    const { getByLabelText, getByRole, queryByRole, findByLabelText } = render(QuickAddSheet);
    const input = await type(getByLabelText, 'Stay');
    await fireEvent.click(getByLabelText('Priority: not set'));
    expect(getByRole('group', { name: 'Priority' })).toBeTruthy();
    history.back();
    await waitFor(() => expect(queryByRole('group', { name: 'Priority' })).toBeNull());
    await findByLabelText('Priority: not set');
    expect(sheetClosing()).toBe(false);
    await fireEvent.click(getByLabelText('Due: No date'));
    await fireEvent.keyDown(input, { key: 'Escape' });
    await findByLabelText('Due: No date');
    await new Promise(r => setTimeout(r, 30));
    expect(sheetClosing()).toBe(false);
    history.back();
    await waitFor(() => expect(sheetClosing()).toBe(true));
  });

  it('the scrim closes the panel, then the sheet', async () => {
    const { getByLabelText, queryByLabelText } = render(QuickAddSheet);
    await fireEvent.click(getByLabelText('Tag, none set'));
    await fireEvent.click(document.querySelector('.psheet-scrim')!);
    // Through history, not the sheet's 400ms no-popstate fallback.
    await waitFor(() => expect(sheetClosing()).toBe(true), { timeout: 250 });
    expect(queryByLabelText('Tags')).toBeNull();
  });

  it('Enter adds with a panel still open, then closes the panel and the sheet', async () => {
    const { getByLabelText, getByRole, queryByRole, findByLabelText } = render(QuickAddSheet);
    const input = await type(getByLabelText, 'Quick one');
    await fireEvent.click(getByLabelText('Priority: not set'));
    await fireEvent.click(getByRole('button', { name: 'Medium' }));
    // Closing goes through history.back() (400ms fallback): slow under a full parallel run.
    await waitFor(() => expect(queryByRole('group', { name: 'Priority' })).toBeNull(), { timeout: 3000 });
    await fireEvent.click(await findByLabelText('Priority: Medium'));
    expect(getByRole('group', { name: 'Priority' })).toBeTruthy();
    await fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Quick one', {
      priority: 2, due_date: null, reminder_at: null, tags: undefined,
    }));
    await waitFor(() => expect(sheetClosing()).toBe(true), { timeout: 3000 });
  });

  it('a quoted title turns parsing off', async () => {
    const { getByLabelText, getByText } = render(QuickAddSheet);
    await type(getByLabelText, '"Tomorrow Land #1 !high"');
    expect(getByText('Quoted, parsing off')).toBeTruthy();
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Tomorrow Land #1 !high', {
      priority: undefined, due_date: null, reminder_at: null, tags: undefined,
    }));
  });

  it('warns about a duplicate title in the target project without blocking', async () => {
    findTasksByTitleInProject.mockResolvedValue([{ _id: 'task:old' }]);
    const { getByLabelText, findByText } = render(QuickAddSheet);
    await type(getByLabelText, 'Standup notes');
    await waitFor(() => expect(findTasksByTitleInProject).toHaveBeenCalled());
    expect(await findByText('Q4 Sprint already has a task with this name.')).toBeTruthy();
    expect(findTasksByTitleInProject).toHaveBeenLastCalledWith('project:q', 'Standup notes');
    expect((getByLabelText('Add') as HTMLButtonElement).getAttribute('aria-disabled')).toBeNull();
  });

  it('an empty title cannot be added; the ? shows the syntax help', async () => {
    const { getByLabelText, getByText } = render(QuickAddSheet);
    expect((getByLabelText('Add') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    await fireEvent.click(getByLabelText('Quick Add syntax help'));
    expect(getByText(/turn parsing off/)).toBeTruthy();
  });

  describe('keyboard-up layout', () => {
    const panelOpen = (name: string) => !!document.querySelector(`.pick [role="group"][aria-label="${name}"]`);

    it('the project sits on top, then the title, then the chips with Add', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      const root = getByLabelText('Task title').closest('.qa-root')!;
      expect([...root.children].map(e => e.className.split(' ')[0])).toEqual(['top', 'field', 'bar']);
      expect(root.children[0].contains(getByLabelText(/^Project: /))).toBe(true);
      expect(root.children[2].contains(getByLabelText('Due: No date'))).toBe(true);
      expect(root.children[2].lastElementChild).toBe(getByLabelText('Add'));
    });

    it('pasted line breaks become spaces, and a keyboard line break adds the task', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      const input = await type(getByLabelText, 'Buy paint\nand tape');
      await waitFor(() => expect(input.value).toBe('Buy paint and tape'));
      await fireEvent(input, new InputEvent('beforeinput', { inputType: 'insertLineBreak', cancelable: true, bubbles: true }));
      await waitFor(() => expect(createTask).toHaveBeenCalled());
      expect(createTask.mock.calls[0][3]).toBe('Buy paint and tape');
    });

    it('a panel drops the keyboard and keeps the chips; a pick brings the title back', async () => {
      const { getByLabelText, getByRole } = render(QuickAddSheet);
      const input = await type(getByLabelText, 'Pay rent');
      await waitFor(() => expect(document.activeElement).toBe(input));
      const chip = getByLabelText('Due: No date');
      await fireEvent.click(chip);
      expect(document.activeElement).not.toBe(input);
      expect(panelOpen('Date')).toBe(true);
      expect(chip.getAttribute('aria-expanded')).toBe('true');
      expect(getByLabelText('Priority: not set').getAttribute('aria-expanded')).toBe('false');
      // The panel follows the chips, inside the same column.
      expect(document.querySelector('.qa-root > .pick')).toBeTruthy();
      await fireEvent.click(getByRole('button', { name: /^Tomorrow/ }));
      expect(document.activeElement).toBe(input);
      await waitFor(() => expect(panelOpen('Date')).toBe(false));
    });

    it('tapping the title closes the panel', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      const input = getByLabelText('Task title') as HTMLInputElement;
      await fireEvent.click(getByLabelText('Project: Q4 Sprint'));
      expect(panelOpen('Project')).toBe(true);
      input.focus();
      await waitFor(() => expect(panelOpen('Project')).toBe(false));
      expect(sheetClosing()).toBe(false);
    });

    it('the open chip closes its panel; another chip switches without the keyboard', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      const input = getByLabelText('Task title');
      await fireEvent.click(getByLabelText('Priority: not set'));
      await fireEvent.click(getByLabelText('Reminder: none'));
      await waitFor(() => expect(panelOpen('Reminder')).toBe(true));
      expect(panelOpen('Priority')).toBe(false);
      expect(document.activeElement).not.toBe(input);
      await fireEvent.click(getByLabelText('Reminder: none'));
      expect(document.activeElement).toBe(input);
      await waitFor(() => expect(panelOpen('Reminder')).toBe(false));
      expect(sheetClosing()).toBe(false);
    });

    it('tags stay open while toggling; Done returns to the title', async () => {
      const { getByLabelText, getByRole, findByRole } = render(QuickAddSheet);
      const input = getByLabelText('Task title');
      await fireEvent.click(getByLabelText('Tag, none set'));
      await fireEvent.click(await findByRole('button', { name: 'gym' }));
      await new Promise(r => setTimeout(r, 30));
      expect(panelOpen('Tags')).toBe(true);
      expect(document.activeElement).not.toBe(input);
      await fireEvent.click(getByRole('button', { name: 'Done' }));
      expect(document.activeElement).toBe(input);
      await waitFor(() => expect(panelOpen('Tags')).toBe(false));
    });

    it('Add and ? keep the title focused on press', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      await type(getByLabelText, 'x');
      for (const l of ['Add', 'Quick Add syntax help']) {
        const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        getByLabelText(l).dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
      }
    });
  });

  describe('defaults to the last project added to', () => {
    it('remembers the project of a successful add', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      await type(getByLabelText, 'Squats @fitness');
      await fireEvent.click(getByLabelText('Add'));
      await waitFor(() => expect(createTask).toHaveBeenCalled());
      await waitFor(() => expect(localStorage.getItem('offlog_quickadd_last_project')).toBe('project:f'));
    });

    it('uses it when nothing else names a project, unhighlighted', async () => {
      localStorage.setItem('offlog_quickadd_last_project', 'project:f');
      const { getByLabelText } = render(QuickAddSheet);
      expect(getByLabelText('Project: Fitness Tracker').classList.contains('on')).toBe(false);
      await type(getByLabelText, 'Stretch');
      await fireEvent.click(getByLabelText('Add'));
      await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:f', 'space:h', 'col:f1', 'Stretch', expect.anything()));
    });

    it('an opening project context still wins; a deleted one falls back to the first', async () => {
      localStorage.setItem('offlog_quickadd_last_project', 'project:f');
      const a = render(QuickAddSheet, { props: { projectId: 'project:q' } });
      expect(a.getByLabelText('Project: Q4 Sprint')).toBeTruthy();
      a.unmount();
      localStorage.setItem('offlog_quickadd_last_project', 'project:gone');
      const b = render(QuickAddSheet);
      expect(b.getByLabelText('Project: Q4 Sprint')).toBeTruthy();
    });

    it('a failed add does not change it', async () => {
      createTask.mockRejectedValue(new Error('boom'));
      const { getByLabelText } = render(QuickAddSheet);
      await type(getByLabelText, 'Squats @fitness');
      await fireEvent.click(getByLabelText('Add'));
      await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not create task. Please try again.'));
      expect(localStorage.getItem('offlog_quickadd_last_project')).toBeNull();
    });
  });

  describe('parse feedback', () => {
    const chipLabels = () => [...document.querySelectorAll('.p-chips .p-chip')].map(c => c.getAttribute('aria-label')!.split(':')[0]);
    const marks = () => [...document.querySelectorAll('.mirror mark')].map(m => m.textContent);

    it('the mirror draws the typed text with recognised tokens marked', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      await type(getByLabelText, 'Call dentist tomorrow 11:59pm #health');
      expect(marks()).toEqual(['tomorrow', '11:59pm', '#health']);
      expect(document.querySelector('.mirror')!.textContent).toBe('Call dentist tomorrow 11:59pm #health ');
      await type(getByLabelText, '"Call dentist tomorrow"');
      expect(marks()).toEqual([]);
    });

    it('set chips come first, Reminder right after Date', async () => {
      const { getByLabelText } = render(QuickAddSheet);
      expect(chipLabels()).toEqual(['Due', 'Reminder', 'Priority', 'Tag, none set']);
      await type(getByLabelText, 'Stretch #gym !low');
      expect(chipLabels()).toEqual(['Priority', 'gym. Tags', 'Due', 'Reminder']);
      await type(getByLabelText, 'Stretch #gym tomorrow 11:59pm');
      expect(chipLabels()).toEqual(['Due', 'Reminder', 'gym. Tags', 'Priority']);
    });

    it('tapping a recognised word offers to keep it as text, which escapes it in place', async () => {
      const { getByLabelText, queryByLabelText, getByRole } = render(QuickAddSheet);
      const input = await type(getByLabelText, 'Friday team lunch #food');
      expect(getByLabelText(/^Due: (?!No date)/)).toBeTruthy();
      input.setSelectionRange(3, 3);
      await fireEvent.click(input);
      const keep = getByRole('button', { name: 'Keep “Friday” as text' });
      // Typing elsewhere withdraws the offer.
      await fireEvent.input(input, { target: { value: 'Friday team lunch #food ' } });
      expect(queryByLabelText('Keep “Friday” as text')).toBeNull();
      input.setSelectionRange(6, 6);
      await fireEvent.click(input);
      await fireEvent.click(getByRole('button', { name: 'Keep “Friday” as text' }));
      expect(keep.isConnected).toBe(false);
      expect(input.value).toBe('\\Friday team lunch #food ');
      expect(getByLabelText('Due: No date')).toBeTruthy();
      expect(marks()).toEqual(['#food']);
      await fireEvent.click(getByLabelText('Add'));
      await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Friday team lunch', {
        priority: undefined, due_date: null, reminder_at: null, tags: ['food'],
      }));
    });

    it('a tap on plain text offers nothing', async () => {
      const { getByLabelText, queryByRole } = render(QuickAddSheet);
      const input = await type(getByLabelText, 'Lunch friday');
      input.setSelectionRange(2, 2);
      await fireEvent.click(input);
      expect(queryByRole('button', { name: /^Keep/ })).toBeNull();
    });
  });

  it('a failed create surfaces an error and keeps the text', async () => {
    createTask.mockRejectedValue(new Error('boom'));
    const created = vi.fn();
    const { getByLabelText } = render(QuickAddSheet, { props: { oncreated: created } } as any);
    const input = await type(getByLabelText, 'Will fail');
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not create task. Please try again.'));
    expect(created).not.toHaveBeenCalled();
    expect(input.value).toBe('Will fail');
  });

  // Last: the measured keyboard height is module state that outlives a sheet.
  it('a panel takes the last keyboard height, so the title row does not move', async () => {
    const tall = window.innerHeight;
    const setHeight = (h: number) => { Object.defineProperty(window, 'innerHeight', { value: h, configurable: true }); window.dispatchEvent(new Event('resize')); };
    try {
      const { getByLabelText } = render(QuickAddSheet);
      await fireEvent.click(getByLabelText('Priority: not set'));
      expect((document.querySelector('.pick') as HTMLElement).style.height).toBe('270px');
      await fireEvent.click(getByLabelText('Priority: not set'));
      setHeight(tall - 60);
      setHeight(tall - 340);
      setHeight(tall);
      await fireEvent.click(getByLabelText('Due: No date'));
      expect((document.querySelector('.pick') as HTMLElement).style.height).toBe('330px');
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: tall, configurable: true });
    }
  });
});

describe('phone Quick add, shared from another app', () => {
  const shared = { title: 'Black Friday deals', body: 'https://shop.com/x' };
  beforeEach(async () => {
    await new Promise(r => setTimeout(r, 20));
    (projects as Writable<ProjectDoc[]>).set([Q, F]);
    createTask.mockReset().mockResolvedValue({ _id: 'task:new', title: 'x' });
    findTasksByTitleInProject.mockReset().mockResolvedValue([]);
    localStorage.removeItem('offlog_quickadd_last_project');
    vi.mocked(showError).mockClear();
  });

  it('fills in the title as plain words and saves the note', async () => {
    const { getByLabelText, getByText } = render(QuickAddSheet, { props: { shared } });
    getByText('https://shop.com/x');
    expect(createTask).not.toHaveBeenCalled();
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q1', 'Black Friday deals',
      { priority: undefined, due_date: null, reminder_at: null, tags: undefined, body: 'https://shop.com/x' }));
  });

  it('a removed note is not saved', async () => {
    const { getByLabelText, queryByText } = render(QuickAddSheet, { props: { shared } });
    await fireEvent.click(getByLabelText('Remove note'));
    expect(queryByText('https://shop.com/x')).toBeNull();
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    expect(createTask.mock.calls[0][4]).not.toHaveProperty('body');
  });

  it('a failed add keeps the draft', async () => {
    createTask.mockRejectedValue(new Error('boom'));
    const { getByLabelText, getByText } = render(QuickAddSheet, { props: { shared } });
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not create task. Please try again.'));
    getByText('https://shop.com/x');
  });
});
