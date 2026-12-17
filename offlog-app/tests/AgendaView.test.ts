import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

// Agenda buckets tasks by due date relative to "today", so the clock is
// pinned: without it the Overdue/Today/This week/Later split would depend
// on the day the suite happens to run.
const NOW = new Date('2026-03-11T10:00:00');   // a Wednesday, local time

const updateTask = vi.fn().mockResolvedValue(undefined);
const getAllTasksDue = vi.fn().mockResolvedValue([]);
// The bulk actions re-read each task; by default it is as listed.
const getTaskById = vi.fn(async (id: string) => ((await getAllTasksDue()) as { _id: string }[]).find(t => t._id === id) ?? null);
vi.mock('../src/lib/db', () => ({
  getAllTasksDue: (...a: unknown[]) => getAllTasksDue(...a),
  updateTask: (...a: unknown[]) => updateTask(...a),
  subscribe: vi.fn().mockReturnValue(() => {}),
  getTaskById: (id: string) => getTaskById(id),
  // reached only when a row is opened into CardDetail
  getAllTags: vi.fn().mockResolvedValue([]),
  getTagColorOverrides: vi.fn().mockResolvedValue({}),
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
  archiveTask: vi.fn().mockResolvedValue(undefined),
  duplicateTask: vi.fn().mockResolvedValue(undefined),
  deleteTask: vi.fn().mockResolvedValue(undefined),
}));

// The factory is hoisted above every const in this file, so the store is
// created inside it and imported back below rather than closed over.
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return {
    showError: vi.fn(),
    projects: w([]),
    spaces: w([]),
    reloadTasks: vi.fn().mockResolvedValue(undefined),
    modalOpen: w(false),
  };
});

const week = vi.hoisted(() => ({ monday: true }));
vi.mock('../src/config', () => ({
  getWeekStartsMonday: () => week.monday,
  WEEK_START_CHANGED: 'offlog:week-start-changed',
  getCalendarDots: () => (localStorage.getItem('offlog_calendar_dots') === 'space' ? 'space' : 'priority'),
  CALENDAR_DOTS_CHANGED: 'offlog:calendar-dots-changed',
  getDefaultReminderTime: () => '09:00',
  getTimeFormat24h: () => true,
  isNativePlatform: () => false,
  isTauri: () => false,
}));

vi.mock('../src/lib/notifications', () => ({
  requestPermission: vi.fn(),
  permissionState: writable('default'),
}));

vi.mock('../src/lib/confirm', () => ({
  confirmAction: vi.fn().mockResolvedValue(true),
}));

import { projects as projectsStore, spaces as spacesStore, showError } from '../src/lib/store';
import AgendaView from '../src/lib/desktop/AgendaView.svelte';

const COLUMNS = [
  { id: 'col:todo', name: 'To do' },
  { id: 'col:done', name: 'Done' },
];

function mkProject(): ProjectDoc {
  return {
    _id: 'project:1', type: 'project', space_id: 'space:unsorted', name: 'Test Project',
    position: 0, columns: COLUMNS, default_view: 'list',
    updated_at: '2026-01-01T00:00:00.000Z', source: 'PC',
  };
}

function mkTask(id: string, due: string, extra: Partial<TaskDoc> = {}): TaskDoc {
  return {
    _id: id, type: 'task', project_id: 'project:1', space_id: 'space:unsorted',
    column_id: 'col:todo', title: 'Task ' + id, body: '', priority: 2,
    due_date: due, reminder_at: null, tags: [], position: 100, deleted: false,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    source: 'PC', ...extra,
  };
}

// Each group renders its count in a .badge-count next to its label.
function groupCount(container: HTMLElement, label: RegExp): number | null {
  const el = [...container.querySelectorAll('.group-label')]
    .find(e => label.test((e as HTMLElement).textContent!));
  if (!el) return null;
  return Number(el.querySelector('.badge-count')?.textContent ?? '0');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  (projectsStore as any).set([mkProject()]);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('AgendaView due-date grouping', () => {
  it('an open month follows a change of week start at once', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    try {
      const { container } = render(AgendaView);
      const first = () => container.querySelector('.month-dow')?.textContent;
      await waitFor(() => expect(first()).toBe('Mon'));
      week.monday = false;
      window.dispatchEvent(new Event('offlog:week-start-changed'));
      await waitFor(() => expect(first()).toBe('Sun'));
    } finally { week.monday = true; localStorage.removeItem('offlog_agenda_view'); }
  });

  it('month dots follow Calendar dots: priority by default, space colors when set', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    (spacesStore as any).set([{ _id: 'space:school', type: 'space', name: 'School', color: 'rgb(1, 2, 3)', position: 0, updated_at: '', source: 'PC' }]);
    getAllTasksDue.mockResolvedValue([mkTask('task:1', '2026-03-12', { priority: 3, space_id: 'space:school' })]);
    try {
      const { container } = render(AgendaView);
      const dot = () => container.querySelector('.month-dots .month-dot') as HTMLElement | null;
      await waitFor(() => expect(dot()?.style.background).toBe('var(--prio-high)'));
      expect(container.querySelector('.month-title-chip .month-dot')).toBeNull();

      localStorage.setItem('offlog_calendar_dots', 'space');
      window.dispatchEvent(new Event('offlog:calendar-dots-changed'));
      await waitFor(() => expect(dot()?.style.background).toContain('rgb(1 2 3)'));
      expect((container.querySelector('.month-title-chip .month-dot') as HTMLElement).style.background).toContain('rgb(1 2 3)');
    } finally {
      localStorage.removeItem('offlog_agenda_view'); localStorage.removeItem('offlog_calendar_dots');
      window.dispatchEvent(new Event('offlog:calendar-dots-changed'));
      (spacesStore as any).set([]); getAllTasksDue.mockResolvedValue([]);
    }
  });

  it('the month fills the view until a day is open', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    try {
      const { container } = render(AgendaView);
      const scroll = () => container.querySelector('.month-scroll')!;
      await waitFor(() => expect(scroll().classList.contains('fill')).toBe(true));
      await fireEvent.click(container.querySelectorAll('.month-cell')[10]);
      expect(scroll().classList.contains('fill')).toBe(false);
      await fireEvent.click(container.querySelectorAll('.month-cell')[10]);
      expect(scroll().classList.contains('fill')).toBe(true);
    } finally { localStorage.removeItem('offlog_agenda_view'); }
  });

  it('splits tasks into Overdue / Today / This week / Later', async () => {
    getAllTasksDue.mockResolvedValueOnce([
      mkTask('task:a', '2026-03-09'),   // Monday — past
      mkTask('task:b', '2026-03-10'),   // Tuesday — past
      mkTask('task:c', '2026-03-11'),   // today
      mkTask('task:d', '2026-03-13'),   // Friday — same week
      mkTask('task:e', '2026-03-20'),   // next week
    ]);
    const { container } = render(AgendaView);

    await waitFor(() => {
      if (groupCount(container, /Overdue/) === null) throw new Error('not loaded');
    });

    expect(groupCount(container, /Overdue/)).toBe(2);
    expect(groupCount(container, /Today/)).toBe(1);
    expect(groupCount(container, /This week/i)).toBe(1);
    expect(groupCount(container, /Later/)).toBe(1);
  });

  // The boundary that actually bites: a task due today must never count as
  // overdue, and one due on the last day of the week must not fall to Later.
  it('puts today on the Today boundary and the week\'s last day in This week', async () => {
    getAllTasksDue.mockResolvedValueOnce([
      mkTask('task:today', '2026-03-11'),      // today
      mkTask('task:sunday', '2026-03-15'),     // week ends Sunday (Monday start)
      mkTask('task:monday', '2026-03-16'),     // next week
    ]);
    const { container } = render(AgendaView);

    await waitFor(() => {
      if (groupCount(container, /Today/) === null) throw new Error('not loaded');
    });

    expect(groupCount(container, /Overdue/)).toBeNull(); // no overdue group at all
    expect(groupCount(container, /Today/)).toBe(1);
    expect(groupCount(container, /This week/i)).toBe(1);
    expect(groupCount(container, /Later/)).toBe(1);
  });

  it('tomorrow has its own group, the last day of the week included', async () => {
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:tom', '2026-03-12'), mkTask('task:fri', '2026-03-13')]);
    const { container } = render(AgendaView);
    await waitFor(() => expect(groupCount(container, /Tomorrow/)).toBe(1));
    expect(groupCount(container, /This week/i)).toBe(1);
    cleanup();
    vi.setSystemTime(new Date('2026-03-15T10:00:00')); // Sunday: tomorrow is next week
    window.dispatchEvent(new Event('focus'));
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:mon', '2026-03-16'), mkTask('task:tue', '2026-03-17')]);
    const sunday = render(AgendaView).container;
    await waitFor(() => expect(groupCount(sunday, /Tomorrow/)).toBe(1));
    expect(groupCount(sunday, /Later/)).toBe(1);
  });

  // The app sits in the tray past Sunday night: next week becomes this week.
  it('a view left open into a new week moves This week on with it', async () => {
    getAllTasksDue.mockResolvedValue([mkTask('task:fri', '2026-03-20')]);
    const { container } = render(AgendaView);
    await waitFor(() => expect(groupCount(container, /Later/)).toBe(1));

    vi.setSystemTime(new Date('2026-03-16T10:00:00'));
    window.dispatchEvent(new Event('focus'));

    await waitFor(() => expect(groupCount(container, /This week/i)).toBe(1));
    expect(groupCount(container, /Later/)).toBeNull();
  });
});

describe('AgendaView header and overdue rows', () => {
  it('sums the groups up in words, leaving out the empty ones', async () => {
    getAllTasksDue.mockResolvedValueOnce([
      mkTask('task:a', '2026-03-09'), mkTask('task:b', '2026-03-10'),
      mkTask('task:d', '2026-03-13'), mkTask('task:e', '2026-03-20'),
    ]);
    const { container } = render(AgendaView);
    await waitFor(() => expect(container.querySelector('.agenda-count')!.textContent).toBe('2 overdue, 2 coming up'));
  });

  it('says nothing is due when there is nothing', async () => {
    getAllTasksDue.mockResolvedValueOnce([]);
    const { container } = render(AgendaView);
    await waitFor(() => expect(container.querySelector('.agenda-count')!.textContent).toBe('Nothing due'));
  });

  it('colours only how late a task is, not its date', async () => {
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-09')]);
    const { container } = render(AgendaView);
    await waitFor(() => expect(container.querySelector('.due-chip.overdue')).not.toBeNull());
    const chip = container.querySelector('.due-chip.overdue')!;
    expect(chip.firstChild!.textContent).toBe('2 days overdue');
    expect(chip.querySelector('.due-date')!.textContent).toBe(' · Mon 9 Mar');
  });
});

describe('AgendaView mark done', () => {
  // Enter on the circle belongs to the circle: the row's own Enter (open the
  // task) must not catch it and cancel the button's click.
  it('Mark done and the title are two buttons side by side, never one inside the other', async () => {
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-11')]);
    const { container } = render(AgendaView);
    const circle = await waitFor(() => {
      const b = container.querySelector('button.circle') as HTMLButtonElement;
      if (!b) throw new Error('no task rendered');
      return b;
    });
    expect(container.querySelectorAll(':is(button, [role=button]) :is(button, [role=button])')).toHaveLength(0);
    expect(circle.getAttribute('aria-label')).toMatch(/^Mark done: ./);
    await fireEvent.click(container.querySelector('.task-row .task-title')!);
    await waitFor(() => expect(document.querySelector('[role=dialog]')).not.toBeNull());
  });

  it('moves the task into its own project\'s last status', async () => {
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-11')]);
    const { container } = render(AgendaView);

    const circle = await waitFor(() => {
      const b = container.querySelector('button.circle') as HTMLButtonElement;
      if (!b) throw new Error('no task rendered');
      return b;
    });
    await fireEvent.click(circle);

    expect(updateTask).toHaveBeenCalledWith('task:a', { column_id: 'col:done' });
    expect(vi.mocked(showError)).not.toHaveBeenCalled();
  });

  it('offers Undo, which restores the status, date, reminder and steps', async () => {
    const { undoToasts, runUndo } = await import('../src/lib/undoToast');
    const t = { ...mkTask('task:u', '2026-03-11'), reminder_at: null, checklist: [{ text: 's', done: true }] };
    getAllTasksDue.mockResolvedValueOnce([t]);
    const { container } = render(AgendaView);
    const circle = await waitFor(() => {
      const b = container.querySelector('button.circle') as HTMLButtonElement;
      if (!b) throw new Error('no task rendered');
      return b;
    });
    await fireEvent.click(circle);
    let list: { key: string }[] = [];
    await waitFor(() => { undoToasts.subscribe(v => (list = v))(); expect(list.map(x => x.key)).toContain('done:task:u'); });
    await runUndo('done:task:u');
    expect(updateTask).toHaveBeenLastCalledWith('task:u', { column_id: t.column_id, due_date: '2026-03-11', reminder_at: null, checklist: [{ text: 's', done: true }] });
  });

  // Agenda spans every project, so a task whose project is missing from the
  // store has no last column to resolve — it must not guess one.
  it('writes nothing when the task\'s project is unknown', async () => {
    (projectsStore as any).set([]);
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-11')]);
    const { container } = render(AgendaView);

    const circle = await waitFor(() => {
      const b = container.querySelector('button.circle') as HTMLButtonElement;
      if (!b) throw new Error('no task rendered');
      return b;
    });
    await fireEvent.click(circle);

    expect(updateTask).not.toHaveBeenCalled();
  });

  it('Overdue: Complete all finishes every overdue task and offers one Undo', async () => {
    const { undoToasts, runUndo } = await import('../src/lib/undoToast');
    getAllTasksDue.mockResolvedValue([mkTask('task:o1', '2026-03-09', { position: 3 }), mkTask('task:o2', '2026-03-10'), mkTask('task:t', '2026-03-11')]);
    try {
      const { findByRole } = render(AgendaView);
      await fireEvent.click(await findByRole('button', { name: 'Complete all' }));
      await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(2));
      expect(updateTask).toHaveBeenCalledWith('task:o1', { column_id: 'col:done' });
      expect(updateTask).toHaveBeenCalledWith('task:o2', { column_id: 'col:done' });
      expect(updateTask).not.toHaveBeenCalledWith('task:t', expect.anything());
      let list: { key: string; msg: string }[] = [];
      const bulk = () => list.find(x => x.key.startsWith('overdue-all:'));
      await waitFor(() => { undoToasts.subscribe(v => (list = v as typeof list))(); expect(bulk()).toBeTruthy(); });
      const toastItem = bulk()!;
      expect(toastItem.msg).toBe('Completed 2 tasks');
      updateTask.mockClear();
      await runUndo(toastItem.key);
      expect(updateTask).toHaveBeenCalledWith('task:o1', expect.objectContaining({ column_id: 'col:todo', due_date: '2026-03-09', position: 3 }));
    } finally { getAllTasksDue.mockResolvedValue([]); }
  });

  it('Overdue: Move all to today moves non-repeating overdue tasks to today', async () => {
    getAllTasksDue.mockResolvedValue([mkTask('task:o1', '2026-03-09'), mkTask('task:rep', '2026-03-08', { recurrence: 'weekly' } as Partial<TaskDoc>)]);
    try {
      const { findByRole } = render(AgendaView);
      await fireEvent.click(await findByRole('button', { name: 'Move all to today' }));
      await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:o1', { due_date: '2026-03-11' }));
      expect(updateTask).not.toHaveBeenCalledWith('task:rep', expect.anything());
    } finally { getAllTasksDue.mockResolvedValue([]); }
  });

  it('Overdue: a failed Complete all surfaces an error', async () => {
    updateTask.mockRejectedValueOnce(new Error('write failed'));
    getAllTasksDue.mockResolvedValue([mkTask('task:o1', '2026-03-09')]);
    try {
      const { findByRole } = render(AgendaView);
      await fireEvent.click(await findByRole('button', { name: 'Complete all' }));
      await waitFor(() => expect(vi.mocked(showError)).toHaveBeenCalledWith('Could not complete every task. Please try again.'));
    } finally { getAllTasksDue.mockResolvedValue([]); }
  });

  it('surfaces an error when the write fails', async () => {
    updateTask.mockRejectedValueOnce(new Error('write failed'));
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-11')]);
    const { container } = render(AgendaView);

    const circle = await waitFor(() => {
      const b = container.querySelector('button.circle') as HTMLButtonElement;
      if (!b) throw new Error('no task rendered');
      return b;
    });
    await fireEvent.click(circle);

    await waitFor(() => expect(vi.mocked(showError)).toHaveBeenCalled());
  });
});

describe('AgendaView month view details', () => {
  afterEach(() => localStorage.removeItem('offlog_agenda_view'));
  const label = (c: HTMLElement) => c.querySelector('.cal-label')!.textContent;

  it('a later month on show stays on show when the month turns', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    vi.setSystemTime(new Date('2026-03-31T10:00:00'));
    const { container, getByLabelText } = render(AgendaView);
    await waitFor(() => expect(label(container)).toBe('March 2026'));
    await fireEvent.click(getByLabelText('Next month'));
    expect(label(container)).toBe('April 2026');

    vi.setSystemTime(new Date('2026-04-01T10:00:00'));
    window.dispatchEvent(new Event('focus'));
    await new Promise(r => setTimeout(r, 30));
    expect(label(container)).toBe('April 2026');
    expect(container.querySelector('.month-today-btn')).toBeNull();
  });

  it('names each day in full with how many tasks are due, and the month as it changes', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-12'), mkTask('task:b', '2026-03-12')]);
    const { container } = render(AgendaView);
    const { fmtDay } = await import('../src/lib/utils');
    const name = `${fmtDay(new Date(2026, 2, 12), { long: true })}, 2 due`;
    await waitFor(() => expect(container.querySelector(`.month-cell[aria-label="${name}"]`)).not.toBeNull());
    expect(container.querySelector('.cal-label')!.getAttribute('aria-live')).toBe('polite');
  });

  it('brings a picked day\'s tasks into sight', async () => {
    localStorage.setItem('offlog_agenda_view', 'month');
    const seen = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { container } = render(AgendaView);
      await waitFor(() => expect(container.querySelectorAll('.month-cell').length).toBeGreaterThan(10));
      await fireEvent.click(container.querySelectorAll('.month-cell')[10]);
      await fireEvent.click(container.querySelectorAll('.month-cell')[11]);
      await waitFor(() => expect(seen.mock.contexts.some(el => (el as Element).classList.contains('month-day-panel'))).toBe(true));
    } finally { seen.mockRestore(); }
  });
});

describe('AgendaView for the keyboard and screen readers', () => {
  it('marks each group name as a level 2 heading', async () => {
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-11'), mkTask('task:o', '2026-03-01')]);
    const { findAllByRole } = render(AgendaView);
    const names = (await findAllByRole('heading', { level: 2 })).map(h => h.textContent!.replace(/\d+.*$/, '').trim());
    expect(names).toEqual(['Overdue', 'Today']);
  });

  it('says what to do when nothing has a date', async () => {
    const { findByText } = render(AgendaView);
    expect(await findByText('No tasks with due dates yet. Give a task a due date and it shows up here.')).toBeTruthy();
  });

  it('moves the keyboard to the next circle when a finished row leaves', async () => {
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:a', '2026-03-11', { title: 'A' }), mkTask('task:b', '2026-03-11', { title: 'B' })]);
    const { getByLabelText } = render(AgendaView);
    const a = await waitFor(() => getByLabelText('Mark done: A'));
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:b', '2026-03-11', { title: 'B' })]);
    a.focus();
    await fireEvent.click(a);
    await waitFor(() => expect(document.activeElement).toBe(getByLabelText('Mark done: B')));
  });
});

describe('AgendaView mark done when the Agenda cannot refresh', () => {
  it('the saved change offers Undo and reports no error', async () => {
    const { undoToasts, dismissUndo } = await import('../src/lib/undoToast');
    const { get } = await import('svelte/store');
    getAllTasksDue.mockResolvedValueOnce([mkTask('task:nr', '2026-03-11', { title: 'NR' })]);
    const { getByLabelText } = render(AgendaView);
    const c = await waitFor(() => getByLabelText('Mark done: NR'));
    getAllTasksDue.mockRejectedValueOnce(new Error('read failed'));
    await fireEvent.click(c);
    await waitFor(() => expect(get(undoToasts).some(t => t.key === 'done:task:nr')).toBe(true));
    expect(vi.mocked(showError)).not.toHaveBeenCalled();
    for (const t of get(undoToasts)) dismissUndo(t.key);
  });
});
