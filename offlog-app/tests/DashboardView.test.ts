import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import type { ProjectDoc, SpaceDoc, TaskDoc } from '../src/lib/types';
import { localDateStr, fmtDay, dayOf } from '../src/lib/utils';

// The Daily Brief reads Focus's lock, which is keyed by today's date, and
// the overdue rows render a date label — both pinned to a fixed clock.
const NOW = new Date('2026-03-11T10:00:00');
const TODAY = '2026-03-11';
const LOCK_KEY = 'offlog_focus_lock';

const getDashboardData = vi.fn();
const getTaskById = vi.fn().mockResolvedValue(null);
vi.mock('../src/lib/db', () => ({
  getDashboardData: (...a: unknown[]) => getDashboardData(...a),
  getTaskById: (...a: unknown[]) => getTaskById(...a),
  subscribe: vi.fn().mockReturnValue(() => {}),
  // reached only when a row is opened into CardDetail
  updateTask: vi.fn().mockResolvedValue(undefined),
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
    reloadTasks: vi.fn().mockResolvedValue(undefined),
    projects: w([]),
    modalOpen: w(false),
  };
});

vi.mock('../src/config', () => ({
  getWeekStartsMonday: () => true,
  getDefaultReminderTime: () => '09:00',
  getTimeFormat24h: () => true,
  isNativePlatform: () => false,
  isTauri: () => false,
  isHapticsEnabled: () => false,
}));

vi.mock('../src/lib/notifications', () => ({
  requestPermission: vi.fn(),
  permissionState: writable('default'),
}));

vi.mock('../src/lib/confirm', () => ({
  confirmAction: vi.fn().mockResolvedValue(true),
}));

import DashboardView from '../src/lib/desktop/DashboardView.svelte';

const COLUMNS = [
  { id: 'col:todo', name: 'To do' },
  { id: 'col:done', name: 'Done' },
];

function mkProject(extra: Partial<ProjectDoc> = {}): ProjectDoc {
  return {
    _id: 'project:1', type: 'project', space_id: 'space:unsorted', name: 'Test Project',
    position: 0, columns: COLUMNS, default_view: 'list',
    updated_at: '2026-01-01T00:00:00.000Z', source: 'PC', ...extra,
  };
}

function mkTask(id: string, extra: Partial<TaskDoc> = {}): TaskDoc {
  return {
    _id: id, type: 'task', project_id: 'project:1', space_id: 'space:unsorted',
    column_id: 'col:todo', title: 'Task ' + id, body: '', priority: 2,
    due_date: null, reminder_at: null, tags: [], position: 100, deleted: false,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    source: 'PC', ...extra,
  };
}

type Data = Awaited<ReturnType<typeof import('../src/lib/db')['getDashboardData']>>;

function mkData(extra: Partial<Data> = {}): Data {
  const allProjects = [mkProject()];
  return {
    allProjects, allSpaces: [] as SpaceDoc[],
    byProject: { 'project:1': { total: 0, pinned: 0, overdue: 0, lastColId: 'col:done' } },
    pinnedTasks: [], overdueTasks: [], todayTasks: [],
    projCache: { 'project:1': 'Test Project' },
    totalTasks: 0, completedLast7Days: 0, busiestProjectName: null,
    ...extra,
    pinnedAll: extra.pinnedAll ?? extra.pinnedTasks ?? [],
    todayOpenCount: extra.todayOpenCount ?? extra.todayTasks?.length ?? 0,
    overdueCount: extra.overdueCount ?? extra.overdueTasks?.length ?? 0,
  } as Data;
}

// A heading's own name, without the count beside it.
const headingName = (e: Element) => e.firstChild!.textContent!.trim();
const sectionTitles = (c: HTMLElement) =>
  [...c.querySelectorAll('.col-tasks .section-title')].map(headingName);
const sectionRows = (c: HTMLElement, name: string) => {
  const sec = [...c.querySelectorAll('.col-tasks .section')]
    .find(s => headingName(s.querySelector('.section-title')!) === name)!;
  return { sec, titles: [...sec.querySelectorAll('.task-title')].map(e => e.textContent) };
};

async function renderDash(data: Data, props: Record<string, (detail: string) => void> = {}) {
  getDashboardData.mockResolvedValue(data);
  const r = render(DashboardView, { props } as any);
  await waitFor(() => { if (!r.container.querySelector('.dash-body')) throw new Error('not loaded'); });
  return r;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('DashboardView daily brief', () => {
  it('invites a pick when no commitment exists for today', async () => {
    const { container } = await renderDash(mkData());

    expect(container.querySelector('.brief-empty')!.textContent)
      .toContain('No tasks picked for today yet.');
    expect(getTaskById).not.toHaveBeenCalled();
  });

  // The positional rule: done means "sits in the project's LAST column",
  // there is no done flag to read.
  it('counts a locked task done only when it sits in the last status', async () => {
    localStorage.setItem(LOCK_KEY, JSON.stringify({ date: TODAY, taskIds: ['task:a', 'task:b'] }));
    getTaskById.mockImplementation(async (id: string) => ({
      'task:a': mkTask('task:a', { title: 'Finished', column_id: 'col:done' }),
      'task:b': mkTask('task:b', { title: 'Open', column_id: 'col:todo' }),
    }[id] ?? null));
    const { container } = await renderDash(mkData());

    await waitFor(() =>
      expect(container.querySelector('.brief-count')!.textContent).toBe('1 of 2 done'));
    const marked = [...container.querySelectorAll('.brief-task')]
      .filter(e => e.classList.contains('done')).map(e => e.textContent);
    expect(marked).toEqual(['Finished']);
  });

  it('does not count a task done when its project is missing', async () => {
    localStorage.setItem(LOCK_KEY, JSON.stringify({ date: TODAY, taskIds: ['task:a'] }));
    getTaskById.mockResolvedValue(mkTask('task:a', { project_id: 'project:gone', column_id: 'col:done' }));
    const { container } = await renderDash(mkData());

    await waitFor(() =>
      expect(container.querySelector('.brief-count')!.textContent).toBe('0 of 1 done'));
  });

  it('drops locked tasks deleted or archived elsewhere', async () => {
    localStorage.setItem(LOCK_KEY, JSON.stringify({
      date: TODAY, taskIds: ['task:a', 'task:b', 'task:c'],
    }));
    getTaskById.mockImplementation(async (id: string) => ({
      'task:a': mkTask('task:a', { title: 'Alive' }),
      'task:b': mkTask('task:b', { title: 'Gone', deleted: true }),
      'task:c': mkTask('task:c', { title: 'Filed', archived: true }),
    }[id] ?? null));
    const { container } = await renderDash(mkData());

    await waitFor(() =>
      expect(container.querySelector('.brief-count')!.textContent).toBe('0 of 1 done'));
    expect([...container.querySelectorAll('.brief-task')].map(e => e.textContent))
      .toEqual(['Alive']);
  });

  it('ignores a commitment left over from a previous day', async () => {
    localStorage.setItem(LOCK_KEY, JSON.stringify({ date: '2026-03-10', taskIds: ['task:a'] }));
    const { container } = await renderDash(mkData());

    expect(container.querySelector('.brief-empty')).toBeTruthy();
    expect(getTaskById).not.toHaveBeenCalled();
  });

  it('opens Focus when the brief is clicked', async () => {
    const focus = vi.fn();
    const { container } = await renderDash(mkData(), { onfocus: focus });

    await fireEvent.click(container.querySelector('.brief') as HTMLElement);

    expect(focus).toHaveBeenCalledTimes(1);
  });
});

describe('DashboardView task sections', () => {
  it('says nothing is due, pinned or overdue when all three are empty', async () => {
    const { container } = await renderDash(mkData());

    expect(container.querySelector('.all-good')!.textContent).toContain('All caught up');
    expect(sectionTitles(container)).toEqual([]);
  });

  it('renders Today (pinned tasks included) and Overdue with their project names', async () => {
    const { container } = await renderDash(mkData({
      todayTasks: [mkTask('task:t', { title: 'Due now', due_date: TODAY })],
      pinnedTasks: [mkTask('task:p', { title: 'Stuck up', pinned: true })],
      overdueTasks: [mkTask('task:o', { title: 'Late', due_date: '2026-03-01' })],
    }));

    expect(sectionTitles(container)).toEqual(['Today', 'Overdue']);
    const today = sectionRows(container, 'Today');
    expect(today.titles).toEqual(['Due now', 'Stuck up']);
    expect(today.sec.querySelectorAll('.pin-mark')).toHaveLength(1);
    // The heading counts only what is due today; pinned rows carry their own.
    expect(today.sec.querySelector('.section-title .section-count')!.textContent).toBe('1');
    expect(today.sec.querySelector('.list-divider')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Pinned 1');
    expect(sectionRows(container, 'Overdue').titles).toEqual(['Late']);
    expect(container.querySelector('.all-good')).toBeNull();
    expect(container.querySelector('.task-proj')!.textContent).toContain('Test Project');
  });

  it('colors only the overdue amount on an overdue row, never its date', async () => {
    const { container } = await renderDash(mkData({
      overdueTasks: [mkTask('task:o', { title: 'Late', due_date: '2026-03-01' })],
    }));
    const due = sectionRows(container, 'Overdue').sec.querySelector('.task-due')!;
    expect(due.querySelector('.overdue')!.textContent).toBe('10 days overdue');
    expect(due.textContent!.replace(/\s+/g, ' ').trim())
      .toBe(`· 10 days overdue · ${fmtDay(dayOf('2026-03-01'), { weekday: true })}`);
  });

  it('lists a pinned task once: in Today or Overdue when due, else after Today\'s tasks', async () => {
    const dueNow = mkTask('task:t', { title: 'Pinned and due', due_date: TODAY, pinned: true });
    const late = mkTask('task:o', { title: 'Pinned and late', due_date: '2026-03-01', pinned: true });
    const plain = mkTask('task:p', { title: 'Just pinned', pinned: true });
    const { container } = await renderDash(mkData({
      todayTasks: [dueNow], overdueTasks: [late], pinnedTasks: [dueNow, late, plain],
    }));

    expect(sectionRows(container, 'Today').titles).toEqual(['Pinned and due', 'Just pinned']);
    expect(sectionRows(container, 'Overdue').titles).toEqual(['Pinned and late']);
  });

  it('shows the real totals, not the length of the lists cut to ten', async () => {
    const ten = (due: string) => Array.from({ length: 10 }, (_, i) => mkTask(`task:${due}${i}`, { due_date: due }));
    const { container } = await renderDash(mkData({ todayTasks: ten(TODAY), overdueTasks: ten('2026-03-01'), todayOpenCount: 14, overdueCount: 67 }), {});
    expect(container.querySelector('.dash-day')!.textContent).toBe('14 tasks due today and 67 overdue.');
    expect([...container.querySelectorAll('.col-tasks .section-count')].map(e => e.textContent)).toEqual(['14', '67']);
    expect([...container.querySelectorAll('.view-all')].map(e => e.textContent)).toEqual(['View all 14 in Agenda', 'View all 67 in Agenda']);
  });

  it('caps Today at six rows and links the rest to Agenda', async () => {
    const todayTasks = Array.from({ length: 8 }, (_, i) =>
      mkTask('task:' + i, { title: 'T' + i, due_date: TODAY }));
    const agenda = vi.fn();
    const { container } = await renderDash(mkData({ todayTasks }), { onagenda: agenda });

    const { sec, titles } = sectionRows(container, 'Today');
    expect(titles).toEqual(['T0', 'T1', 'T2', 'T3', 'T4', 'T5']);
    const viewAll = sec.querySelector('.view-all') as HTMLButtonElement;
    expect(viewAll.textContent).toContain('View all 8 in Agenda');

    await fireEvent.click(viewAll);
    expect(agenda).toHaveBeenCalledTimes(1);
  });

  it('shows no View all link when a section fits under the cap', async () => {
    const { container } = await renderDash(mkData({
      todayTasks: Array.from({ length: 6 }, (_, i) => mkTask('task:' + i, { due_date: TODAY })),
    }));

    expect(sectionRows(container, 'Today').sec.querySelector('.view-all')).toBeNull();
  });

  // Pinned tasks have no cross-project view to link out to, so their View
  // all expands in place instead of dispatching.
  it('expands and collapses the pinned rows in place', async () => {
    const pinnedTasks = Array.from({ length: 8 }, (_, i) =>
      mkTask('task:' + i, { title: 'P' + i, pinned: true }));
    const agenda = vi.fn();
    const { container } = await renderDash(mkData({ pinnedTasks }), { onagenda: agenda });

    const viewAll = () => sectionRows(container, 'Today').sec.querySelector('.view-all') as HTMLButtonElement;
    expect(sectionRows(container, 'Today').titles).toHaveLength(6);
    expect(viewAll().textContent).toContain('View all 8 pinned');

    await fireEvent.click(viewAll());
    expect(sectionRows(container, 'Today').titles).toHaveLength(8);
    expect(viewAll().textContent).toContain('Show fewer pinned');
    expect(agenda).not.toHaveBeenCalled();

    await fireEvent.click(viewAll());
    expect(sectionRows(container, 'Today').titles).toHaveLength(6);
  });
});

describe('DashboardView project cards', () => {
  it('shows each project\'s progress and opens it on click', async () => {
    const openProject = vi.fn();
    const { container } = await renderDash(mkData({
      byProject: { 'project:1': { total: 7, open: 4, pinned: 2, overdue: 3, nextDue: localDateStr(new Date()), lastColId: 'col:done' } },
    }), { onopenProject: openProject });

    const card = container.querySelector('.proj-card') as HTMLElement;
    // Overdue takes the due date's place on the one text line; the count
    // lives on the bar's label.
    expect(card.querySelector('.proj-meta')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('3 overdue');
    expect(card.querySelector('.progress')!.getAttribute('aria-label')).toBe('3 of 7 done');
    expect((card.querySelector('.progress span') as HTMLElement).style.width).toBe('43%');
    // Pinned tasks have their own section; the card carries no pin counter.
    expect(card.querySelector('.pinned-stat')).toBeNull();
    expect(card.querySelector('.overdue-stat')!.textContent).toBe('3 overdue');

    await fireEvent.click(card);
    expect(openProject).toHaveBeenCalledWith('project:1');
  });

  it('names a later due date by its day, and an empty project as such', async () => {
    const later = new Date(); later.setDate(later.getDate() + 5);
    const { container } = await renderDash(mkData({
      byProject: { 'project:1': { total: 2, open: 2, pinned: 0, overdue: 0, nextDue: localDateStr(later), lastColId: 'col:done' } },
    }));
    expect(container.querySelector('.proj-meta')!.textContent).toContain('Next due ' + fmtDay(later, { weekday: true }));

    cleanup();
    const empty = await renderDash(mkData({ byProject: { 'project:1': { total: 0, open: 0, pinned: 0, overdue: 0, nextDue: null, lastColId: 'col:done' } } }));
    expect(empty.container.querySelector('.proj-meta')!.textContent).toBe('No tasks yet');
  });

  it('leaves the text line empty when nothing is due, the bar still showing progress', async () => {
    const { container } = await renderDash(mkData({
      byProject: { 'project:1': { total: 3, open: 3, pinned: 0, overdue: 0, nextDue: null, lastColId: 'col:done' } },
    }));
    expect(container.querySelector('.proj-meta')!.textContent!.trim()).toBe('');
    expect(container.querySelector('.progress')!.getAttribute('aria-label')).toBe('0 of 3 done');
  });

  it('omits the overdue stat when it is zero', async () => {
    const { container } = await renderDash(mkData());

    expect(container.querySelector('.overdue-stat')).toBeNull();
  });

  it('prompts for a first project when there are none', async () => {
    const { container } = await renderDash(mkData({ allProjects: [], byProject: {} }));

    expect(container.querySelector('.no-projects')!.textContent).toContain('No projects yet');
    expect(container.querySelector('.proj-card')).toBeNull();
  });
});

describe('DashboardView projects that need attention', () => {
  const names = (c: HTMLElement) => [...c.querySelectorAll('.proj-name')].map(e => e.textContent);
  const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDateStr(d); };
  const stats = (o: Record<string, unknown>) => ({ total: 2, open: 2, pinned: 0, overdue: 0, nextDue: null, lastColId: 'col:done', ...o });

  it('shows only projects overdue, pinned or due within a week, with a way to see all', async () => {
    const { container, getByText } = await renderDash(mkData({
      allProjects: [
        mkProject({ _id: 'project:1', name: 'Late' }),
        mkProject({ _id: 'project:2', name: 'Pinned' }),
        mkProject({ _id: 'project:3', name: 'Soon' }),
        mkProject({ _id: 'project:4', name: 'Later' }),
        mkProject({ _id: 'project:5', name: 'Quiet' }),
      ],
      byProject: {
        'project:1': stats({ overdue: 1 }),
        'project:2': stats({ pinned: 1 }),
        'project:3': stats({ nextDue: inDays(7) }),
        'project:4': stats({ nextDue: inDays(8) }),
        'project:5': stats({}),
      },
    }));

    expect(names(container)).toEqual(['Late', 'Pinned', 'Soon']);
    expect(container.querySelector('.proj-head')!.textContent).toContain('Needs attention');

    await fireEvent.click(getByText('All 5 projects ›'));
    expect(names(container)).toEqual(['Late', 'Pinned', 'Soon', 'Later', 'Quiet']);
    expect(container.querySelector('.proj-head')!.textContent).toContain('Projects');

    await fireEvent.click(getByText('Show fewer'));
    expect(names(container)).toHaveLength(3);
  });

  it('shows every project, with no toggle, when none needs attention', async () => {
    const { container } = await renderDash(mkData({
      allProjects: [mkProject({ _id: 'project:1', name: 'A' }), mkProject({ _id: 'project:2', name: 'B' })],
      byProject: { 'project:1': stats({}), 'project:2': stats({}) },
    }));
    expect(names(container)).toEqual(['A', 'B']);
    expect(container.querySelector('.proj-toggle')).toBeNull();
  });
});

describe('DashboardView summary', () => {
  const text = (c: HTMLElement, sel: string) => c.querySelector(sel)!.textContent!.replace(/\s+/g, ' ').trim();

  it('says what today holds in plain words', async () => {
    const t = (id: string) => mkTask(id, { due_date: TODAY });
    const o = (id: string) => mkTask(id, { due_date: '2026-03-01' });
    let r = await renderDash(mkData({ todayTasks: [t('task:1'), t('task:2')], overdueTasks: [o('task:3')] }));
    expect(text(r.container, '.dash-day')).toBe('2 tasks due today and 1 overdue.');
    cleanup();
    r = await renderDash(mkData({ todayTasks: [t('task:1')] }));
    expect(text(r.container, '.dash-day')).toBe('1 task due today.');
    cleanup();
    r = await renderDash(mkData({ overdueTasks: [o('task:3')] }));
    expect(text(r.container, '.dash-day')).toBe('Nothing due today, but 1 overdue.');
    cleanup();
    r = await renderDash(mkData());
    expect(text(r.container, '.dash-day')).toBe('Nothing due today.');
  });

  it('names the busiest project alongside the week\'s finished count', async () => {
    const { container } = await renderDash(mkData({
      completedLast7Days: 5, busiestProjectName: 'Test Project',
    }));

    expect(text(container, '.dash-week')).toBe('5 tasks finished in the past 7 days, mostly in Test Project.');
  });

  it('says so when nothing was finished this week', async () => {
    const { container } = await renderDash(mkData({ completedLast7Days: 0 }));

    expect(text(container, '.dash-week')).toBe('Nothing finished in the past 7 days.');
  });
});

describe('DashboardView for a screen reader', () => {
  it('marks the projects and task sections as level 2 headings', async () => {
    const { findAllByRole } = await renderDash(mkData({
      todayTasks: [mkTask('task:t', { title: 'Due now', due_date: TODAY })],
      overdueTasks: [mkTask('task:o', { title: 'Late', due_date: '2026-03-01' })],
    }));
    const names = (await findAllByRole('heading', { level: 2 })).map(h => h.textContent!.replace(/\d+/g, '').trim());
    expect(names).toEqual(['Projects', 'Today', 'Overdue']);
  });
});
