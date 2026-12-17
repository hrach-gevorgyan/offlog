import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/svelte';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

const getAllTasksDue = vi.fn();
const updateTask = vi.fn();
let feed: (() => void) | null = null;
vi.mock('../src/lib/db', () => ({
  getAllTasksDue: (...a: unknown[]) => getAllTasksDue(...a),
  updateTask: (...a: unknown[]) => updateTask(...a),
  subscribe: (cb: () => void) => { feed = cb; return () => { feed = null; }; },
}));
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return { showError: vi.fn(), reloadTasks: vi.fn(), projects: w([]), spaces: w([]) };
});
const week = vi.hoisted(() => ({ monday: true }));
vi.mock('../src/config', async (orig) => ({ ...(await orig<object>()), getWeekStartsMonday: () => week.monday }));

import AgendaScreen from '../src/lib/phone/AgendaScreen.svelte';
import { actions, stack, toast, tab } from '../src/lib/phone/nav';
import { agendaDay } from '../src/lib/phone/agenda/month';
import { monthGrid, endOfWeek } from '../src/lib/phone/agenda/month';
import { shortDate } from '../src/lib/phone/format';
import { projects, spaces, showError } from '../src/lib/store';
import type { SpaceDoc } from '../src/lib/types';
import { setCalendarDots } from '../src/config';
import { localDateStr } from '../src/lib/utils';
import { get, type Writable } from 'svelte/store';
import { stubScrolling } from './scrollEnd';

const project = {
  _id: 'project:p', type: 'project', space_id: 'space:s', name: 'House', position: 0, default_view: 'kanban',
  columns: [{ id: 'col:todo', name: 'To do' }, { id: 'col:done', name: 'Done' }], updated_at: '', source: '',
} as ProjectDoc;
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDateStr(d); };
const task = (id: string, due: string, over: Partial<TaskDoc> = {}) => ({
  _id: id, type: 'task', project_id: 'project:p', space_id: 'space:s', column_id: 'col:todo', title: id.slice(5),
  body: '', priority: 1, due_date: due, reminder_at: null, tags: [], position: 0, deleted: false,
  created_at: '', updated_at: '', source: '', project_name: 'House', ...over,
}) as TaskDoc & { project_name: string };

const rows = () => [
  task('task:Late', day(-2)), task('task:Now', day(0)), task('task:Next', day(1)), task('task:Far', day(40)),
];

describe('phone Agenda', () => {
  // Mid-month, so day(-2)..day(2) always sit in the month grid on show.
  afterEach(() => { vi.useRealTimers(); });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 15, 12, 0));
    localStorage.clear();
    stack.set([{ k: 'agenda' }]);
    (projects as Writable<ProjectDoc[]>).set([project]);
    getAllTasksDue.mockReset().mockResolvedValue(rows());
    updateTask.mockReset().mockResolvedValue(undefined);
    vi.mocked(showError).mockClear();
  });

  it('opening Month goes back to the top, where the calendar is', async () => {
    const screen = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'screen' }));
    const { getByText } = render(AgendaScreen, { target: screen } as never);
    screen.scrollTop = 300;
    await fireEvent.click(getByText('Month'));
    expect(screen.scrollTop).toBe(0);
    screen.remove();
  });

  it('starts at Tomorrow; overdue and today are one row that opens the Today tab', async () => {
    const { container, findByText, queryByText } = render(AgendaScreen);
    await findByText('Next');
    const secs = [...container.querySelectorAll('.p-sec')].map(s => s.textContent!.replace(/\s+/g, ' ').trim());
    expect(secs).toEqual(['Tomorrow 1', 'Later 1']);
    expect(queryByText('Now')).toBeNull();
    expect(queryByText('Late')).toBeNull();
    const row = container.querySelector('.today-row') as HTMLButtonElement;
    expect(row.textContent!.replace(/\s+/g, ' ').trim()).toBe('1 Today · 1 overdue');
    await fireEvent.click(row);
    expect(get(tab)).toBe('today');
    expect(get(agendaDay)).toBe(null); // the + button only takes a day from Month
  });

  it('puts a task due later this week under This week', async () => {
    const end = endOfWeek(true);
    const mid = day(2) <= end ? day(2) : null;
    getAllTasksDue.mockResolvedValue(mid ? [task('task:Mid', mid)] : [task('task:Mid', day(9))]);
    const { container, findByText } = render(AgendaScreen);
    await findByText('Mid');
    expect(container.querySelector('.p-sec')!.textContent).toContain(mid ? 'This week' : 'Later');
  });

  it('tapping a task opens it; finishing moves it to the last status', async () => {
    const open = vi.spyOn(actions, 'openTask').mockImplementation(() => {});
    const { findByText, getByLabelText } = render(AgendaScreen);
    await fireEvent.click(await findByText('Next'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ _id: 'task:Next' }));
    await fireEvent.click(getByLabelText('Finish: Next'));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:Next', { column_id: 'col:done' }));
  });

  it('an open month follows a change of week start at once', async () => {
    const { getByText, container } = render(AgendaScreen);
    await fireEvent.click(getByText('Month'));
    const first = () => container.querySelector('.wds .wd')?.textContent;
    const monFirst = first();
    try {
      week.monday = false;
      window.dispatchEvent(new Event('offlog:week-start-changed'));
      await waitFor(() => expect(first()).not.toBe(monFirst));
    } finally { week.monday = true; }
  });

  it('a finished task collapses out of its group, and Undo brings the same row back', async () => {
    const { getByLabelText, findByText } = render(AgendaScreen);
    await findByText('Next');
    const row = getByLabelText('Finish: Next').closest('.card')!.parentElement!;
    getAllTasksDue.mockResolvedValue(rows().filter(t => t._id !== 'task:Next'));
    await fireEvent.click(getByLabelText('Finish: Next'));
    // The check fills before the write is back.
    expect(getByLabelText('Finish: Next').classList.contains('on')).toBe(true);
    // Gone from the data, but collapsing rather than cut: Svelte holds an
    // outroing element inert until its transition ends. Tomorrow had only this
    // task, so the whole group (heading too) is what collapses.
    const leaving = (n: HTMLElement | null) => { for (; n; n = n.parentElement) if (n.inert) return true; return false; };
    await waitFor(() => expect(leaving(row)).toBe(true));
    expect(row.isConnected).toBe(true);
    getAllTasksDue.mockResolvedValue(rows());
    await get(toast)!.undo!();
    expect(updateTask).toHaveBeenLastCalledWith('task:Next', expect.objectContaining({ column_id: 'col:todo' }));
    feed!(); // the Undo write comes back through the change feed
    await waitFor(() => expect(leaving(row)).toBe(false));
    expect(getByLabelText('Finish: Next').closest('.card')!.parentElement).toBe(row);
    expect(getByLabelText('Finish: Next').classList.contains('on')).toBe(false);
  });

  it('a group for one day drops that pill from its rows; Later keeps its own', async () => {
    const { findByText, container } = render(AgendaScreen);
    await findByText('Next');
    const pills = [...container.querySelectorAll('.pill')].map(p => p.textContent);
    expect(pills).toEqual([shortDate(day(40))]);
  });

  it('Month: up to three dots for a day, a count past that', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    getAllTasksDue.mockResolvedValue([
      ...['a', 'b', 'c'].map(x => task(`task:${x}`, day(1))),
      ...['d', 'e', 'f', 'g', 'h'].map(x => task(`task:${x}`, day(2))),
    ]);
    const { findByLabelText } = render(AgendaScreen);
    const three = await findByLabelText(`${shortDate(day(1))}, 3 due`);
    expect(three.querySelectorAll('.dots i').length).toBe(3);
    const five = await findByLabelText(`${shortDate(day(2))}, 5 due`);
    expect(five.querySelectorAll('.dots i').length).toBe(0);
    expect(five.querySelector('.dots b')?.textContent).toBe('5');
  });

  it('Month: dots show priority colors by default and space colors when set', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    (spaces as Writable<SpaceDoc[]>).set([{ _id: 'space:s', type: 'space', name: 'School', color: 'rgb(1, 2, 3)', position: 0, updated_at: '', source: '' } as SpaceDoc]);
    getAllTasksDue.mockResolvedValue([task('task:a', day(1), { priority: 2 })]);
    try {
      const { findByLabelText } = render(AgendaScreen);
      const cell = await findByLabelText(`${shortDate(day(1))}, 1 due`);
      expect((cell.querySelector('.dots i') as HTMLElement).style.background).toBe('var(--prio-medium)');
      setCalendarDots('space');
      await waitFor(() => expect((cell.querySelector('.dots i') as HTMLElement).style.background).toContain('rgb(1 2 3)'));
    } finally { setCalendarDots('priority'); (spaces as Writable<SpaceDoc[]>).set([]); }
  });

  it('refreshes from the change feed', async () => {
    const { findByText } = render(AgendaScreen);
    await findByText('Next');
    getAllTasksDue.mockResolvedValue([task('task:Fresh', day(1))]);
    feed!();
    expect(await findByText('Fresh')).toBeTruthy();
  });

  // Month opened yesterday with today picked came back with yesterday picked,
  // so a task added from it was dated yesterday.
  it('Month: today picked on an earlier day comes back as today', async () => {
    const first = render(AgendaScreen);
    await first.findByText('Next');
    await fireEvent.click(first.getByText('Month'));
    expect(get(agendaDay)).toBe(day(0));
    first.unmount();
    vi.setSystemTime(new Date(2026, 9, 16, 9, 0));
    const next = render(AgendaScreen);
    await waitFor(() => expect(get(agendaDay)).toBe('2026-10-16'));
    vi.setSystemTime(new Date(2026, 9, 15, 12, 0));
  });

  it('Month: remembers the mode, Monday-first grid, today selected, picks a day, adds on that day', async () => {
    const add = vi.spyOn(actions, 'quickAdd').mockImplementation(() => {});
    const { getByText, getByLabelText, container, findByText } = render(AgendaScreen);
    await findByText('Next');
    await fireEvent.click(getByText('Month'));
    expect(localStorage.getItem('offlog_agenda_view')).toBe('month');
    expect([...container.querySelectorAll('.wd')].map(x => x.textContent).join('')).toBe('MoTuWeThFrSaSu');
    expect(container.querySelectorAll('.days button').length).toBe(monthGrid(0, true).days.length);
    expect(container.querySelector('.days button.today')?.classList.contains('sel')).toBe(true);
    expect(get(agendaDay)).toBe(day(0));
    expect(getByText('Now')).toBeTruthy();

    const lateCell = getByLabelText(`${shortDate(day(-2))}, 1 due`);
    expect(lateCell.querySelector('.dots.late i')).toBeTruthy();

    await fireEvent.click(getByLabelText(`${shortDate(day(1))}, 1 due`));
    expect(getByText('Next')).toBeTruthy();
    expect(get(agendaDay)).toBe(day(1));
    expect(container.querySelector('.none')).toBeNull();
    const empty = [...container.querySelectorAll('.days button')].find(b => b.getAttribute('aria-label')!.endsWith(', 0 due'))!;
    await fireEvent.click(empty);
    expect(getByText('Nothing due.')).toBeTruthy();
    await fireEvent.click(getByText('Add task'));
    expect(add).toHaveBeenCalledWith(get(agendaDay));
    expect(get(agendaDay)).not.toBe(day(1));
  });

  it('Month: an empty day says so; next month selects its first day; Today returns', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    getAllTasksDue.mockResolvedValue([]);
    const { getByText, getByLabelText, container } = render(AgendaScreen);
    await waitFor(() => getByText('Nothing due.'));
    await fireEvent.click(getByLabelText('Next month'));
    const d = new Date(); const first = localDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 1, 12));
    expect(container.querySelector('.days button.sel')?.getAttribute('aria-label')).toBe(`${shortDate(first)}, 0 due`);
    await fireEvent.click(getByText('Today'));
    expect(container.querySelector('.days button.sel.today')).toBeTruthy();
  });

  it('Month: the month and day survive the screen being rebuilt', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    const first = render(AgendaScreen);
    await first.findByText('Now');
    await fireEvent.click(first.getByLabelText('Next month'));
    await fireEvent.click(first.getByLabelText('Next month'));
    const d = new Date();
    const pick = localDateStr(new Date(d.getFullYear(), d.getMonth() + 2, 10, 12));
    await fireEvent.click(first.getByLabelText(`${shortDate(pick)}, 0 due`));
    first.unmount();
    const again = render(AgendaScreen);
    await waitFor(() => expect(getAllTasksDue).toHaveBeenCalledTimes(2));
    expect(again.container.querySelector('.days button.sel')?.getAttribute('aria-label')).toBe(`${shortDate(pick)}, 0 due`);
    expect(again.container.querySelector('.ml')?.textContent).toBe(new Date(d.getFullYear(), d.getMonth() + 2, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    expect(get(agendaDay)).toBe(pick);
  });

  it('Month: a month on show stays on show when the month changes, open or rebuilt', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    vi.setSystemTime(new Date(2026, 11, 31, 22, 0));
    const a = render(AgendaScreen);
    await waitFor(() => expect(getAllTasksDue).toHaveBeenCalled());
    await fireEvent.click(a.getByLabelText('Next month'));
    await fireEvent.click(a.getByLabelText('Next month'));
    expect(a.container.querySelector('.ml')?.textContent).toBe('February 2027');
    vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(a.container.querySelector('.ml')?.textContent).toBe('February 2027'));
    a.unmount();
    vi.setSystemTime(new Date(2027, 1, 2, 8, 0));
    const b = render(AgendaScreen);
    await waitFor(() => expect(b.container.querySelector('.ml')?.textContent).toBe('February 2027'));
    expect(b.container.querySelector('.days button.sel')?.getAttribute('aria-label')).toBe(`${shortDate('2027-02-01')}, 0 due`);
  });

  it('Month: today tapped in the next month\'s grid keeps that month on show past midnight', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    vi.setSystemTime(new Date(2026, 11, 31, 22, 0));
    const a = render(AgendaScreen);
    await waitFor(() => expect(getAllTasksDue).toHaveBeenCalled());
    await fireEvent.click(a.getByLabelText('Next month'));
    await fireEvent.click(a.getByLabelText(`${shortDate('2026-12-31')}, 0 due`));
    expect(a.container.querySelector('.ml')?.textContent).toBe('January 2027');
    vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(a.container.querySelector('.days button.sel')?.getAttribute('aria-label')).toBe(`${shortDate('2027-01-01')}, 0 due`));
    expect(a.container.querySelector('.ml')?.textContent).toBe('January 2027');
  });

  it('leaving Agenda clears the shared day', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    const { unmount, findByText } = render(AgendaScreen);
    await findByText('Now');
    expect(get(agendaDay)).toBe(day(0));
    unmount();
    expect(get(agendaDay)).toBe(null);
  });

  it('a failed load surfaces an error', async () => {
    getAllTasksDue.mockRejectedValue(new Error('boom'));
    render(AgendaScreen);
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not load the agenda. Please try again.'));
  });
});

describe('phone Agenda, a long list', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('draws 60 cards across its groups and more as the end comes into view; headings count every task', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 15, 12, 0));
    localStorage.clear();
    stack.set([{ k: 'agenda' }]);
    const scroll = stubScrolling();
    getAllTasksDue.mockReset().mockResolvedValue([
      ...Array.from({ length: 50 }, (_, i) => task(`task:T${i}`, day(1))),
      ...Array.from({ length: 100 }, (_, i) => task(`task:F${i}`, day(40 + (i % 20)))),
    ]);
    const { findByText, container } = render(AgendaScreen);
    await findByText('T0');
    const heads = () => [...container.querySelectorAll('.p-sec')].map(h => h.textContent?.replace(/\s+/g, ' ').trim());
    const cards = () => container.querySelectorAll('.card').length;
    expect([cards(), heads()]).toEqual([60, ['Tomorrow 50', 'Later 100']]);
    scroll.reachEnd();
    expect(cards()).toBe(120);
    scroll.reachEnd();
    expect([cards(), scroll.ends]).toEqual([150, 0]);
  });
});
