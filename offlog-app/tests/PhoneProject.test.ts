import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get, type Writable } from 'svelte/store';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

const updateTask = vi.fn();
const updateProject = vi.fn();
const deleteTask = vi.fn();
const archiveTask = vi.fn();
const duplicateTask = vi.fn();
const archiveProject = vi.fn();
const unarchiveProject = vi.fn();
const deleteProject = vi.fn();
const getArchivedTasksForProject = vi.fn();
const findProjectsByName = vi.fn();
const unarchiveTask = vi.fn();
const getBlockingTasks = vi.fn();
const getSavedFilterRecords = vi.fn().mockResolvedValue([]);
const putSavedFilterRecord = vi.fn();
const getProjectNote = vi.fn().mockResolvedValue('');
vi.mock('../src/lib/db', () => {
  const posBetween = (b: number | null, a: number | null) => (b === null && a === null ? 1024 : b === null ? a! / 2 : a === null ? b + 1024 : (a + b) / 2);
  return {
    updateTask: (...a: unknown[]) => updateTask(...a),
    updateProject: (...a: unknown[]) => updateProject(...a),
    deleteTask: (...a: unknown[]) => deleteTask(...a),
    archiveTask: (...a: unknown[]) => archiveTask(...a),
    duplicateTask: (...a: unknown[]) => duplicateTask(...a),
    archiveProject: (...a: unknown[]) => archiveProject(...a),
    unarchiveProject: (...a: unknown[]) => unarchiveProject(...a),
    deleteProject: (...a: unknown[]) => deleteProject(...a),
    getArchivedTasksForProject: (...a: unknown[]) => getArchivedTasksForProject(...a),
    unarchiveTask: (...a: unknown[]) => unarchiveTask(...a),
    findProjectsByName: (...a: unknown[]) => findProjectsByName(...a),
    getTaskIdsBlocked: vi.fn().mockResolvedValue(new Set(['task:b'])),
    getBlockingTasks: (...a: unknown[]) => getBlockingTasks(...a),
    getSavedFilterRecords: (...a: unknown[]) => getSavedFilterRecords(...a),
    putSavedFilterRecord: (...a: unknown[]) => putSavedFilterRecord(...a),
    isBlockerResolved: (b: { column_id: string; project_id: string }, last: Record<string, string>) => b.column_id === last[b.project_id],
    getTaskIdsWithRelatedLinks: vi.fn().mockResolvedValue(new Set()),
    getProjectNote: (...a: unknown[]) => getProjectNote(...a),
    getTagColorOverrides: vi.fn().mockResolvedValue({}),
    getCustomFieldDefs: vi.fn().mockResolvedValue([]),
    getAllTags: vi.fn().mockResolvedValue([]),
    subscribe: vi.fn().mockReturnValue(() => {}),
    computeDropPosition: (col: { position: number }[], i: number | null) => {
      if (i === null) { const l = col.at(-1); return l ? l.position + 1024 : 1024; }
      return posBetween(i > 0 ? col[i - 1]?.position ?? null : null, col[i]?.position ?? null);
    },
    positionFor: async (s: { group: { position: number }[]; index: number | null }) => {
      const { group: col, index: i } = s;
      if (i === null) { const l = col.at(-1); return l ? l.position + 1024 : 1024; }
      return posBetween(i > 0 ? col[i - 1]?.position ?? null : null, col[i]?.position ?? null);
    },
  };
});
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return {
    showError: vi.fn(),
    reloadTasks: vi.fn().mockResolvedValue(undefined),
    modalOpen: w(false),
    projects: w([]),
    spaces: w([{ _id: 'space:h', name: 'Home', color: '#3b82f6', position: 0 }]),
    activeProjectId: w(''),
    activeSpaceId: w(''),
    projectTasks: w([]),
  };
});

import ProjectScreen from '../src/lib/phone/ProjectScreen.svelte';
import { projects, projectTasks, activeProjectId, showError, reloadTasks, spaces } from '../src/lib/store';
import { actions, addContext, stack, switchTab, push, toast } from '../src/lib/phone/nav';
import { toggleDone } from '../src/lib/phone/project/actions';
import { leaves, returns } from '../src/lib/phone/rowMotion';
import { getCustomFieldDefs } from '../src/lib/db';
import { shortDate } from '../src/lib/phone/format';
import { stubScrolling } from './scrollEnd';

const project: ProjectDoc = {
  _id: 'project:p', type: 'project', space_id: 'space:h', name: 'House', position: 0, default_view: 'kanban',
  columns: [{ id: 'col:todo', name: 'To do' }, { id: 'col:doing', name: 'Doing' }, { id: 'col:done', name: 'Done' }],
  updated_at: '', source: '',
};
const task = (id: string, over: Partial<TaskDoc> = {}) => ({
  _id: id, type: 'task', project_id: 'project:p', space_id: 'space:h', column_id: 'col:todo', title: id.slice(5),
  body: '', priority: 2, due_date: null, reminder_at: null, tags: [], position: 1024, deleted: false,
  created_at: '', updated_at: '', source: '', ...over,
}) as TaskDoc;
const tasks = [
  task('task:a', { position: 1024 }),
  task('task:b', { position: 2048, tags: ['tiles'] }),
  task('task:c', { position: 3072, priority: 3 }),
  task('task:d', { column_id: 'col:doing', position: 500 }),
];

function setup(p: Partial<ProjectDoc> = {}, ts: TaskDoc[] = tasks) {
  (projects as Writable<ProjectDoc[]>).set([{ ...project, ...p }]);
  (projectTasks as Writable<TaskDoc[]>).set(ts);
  return render(ProjectScreen, { id: 'project:p' });
}
// Opens the project's ⋯ menu and picks a row by its label.
async function menu(r: ReturnType<typeof setup>, label: string | RegExp) {
  await fireEvent.click(r.getByLabelText('More'));
  await fireEvent.click(await r.findByLabelText(label));
}
// Sheets finish closing only once their outro ends; with reduced motion
// transitions take no time, so the close lands at once.
let turned = false;
window.matchMedia = ((q: string) => ({
  matches: q.includes('reduce') || (turned && q.includes('landscape')), media: q, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

// A title as seen: the screen-reader-only priority note left out.
const seen = (e: Element) => [...e.childNodes].filter(n => !(n as Element).classList?.contains('p-sr')).map(n => n.textContent).join('').trim();
const titles = (c: HTMLElement) => [...c.querySelectorAll('.card .t')].map(seen);
// A filter sheet chip by its label, its count left out.
const chip = (r: { getByText: (m: (c: string, e: Element | null) => boolean) => HTMLElement }, label: string) =>
  r.getByText((_, e) => !!e?.matches('.psheet .p-chip') && e.firstChild?.textContent === label);

beforeEach(async () => {
  // A closed sheet's history.back() lands as an async popstate; let it
  // settle so it cannot pop the next test's sheet.
  await new Promise(r => setTimeout(r, 20));
  vi.clearAllMocks();
  toast.set(null);
  for (const f of [updateTask, updateProject, deleteTask, archiveTask, duplicateTask, archiveProject, deleteProject, unarchiveTask])
    f.mockReset().mockResolvedValue(undefined);
  duplicateTask.mockResolvedValue({ _id: 'task:copy' });
  getArchivedTasksForProject.mockReset().mockResolvedValue([]);
  activeProjectId.set('');
  localStorage.removeItem('offlog_phone_view_project:p');
  switchTab('home');
});
afterEach(cleanup);

describe('phone Project screen — notes', () => {
  it('the ⋯ menu says whether the note is empty and opens it once the sheet has closed', async () => {
    getProjectNote.mockResolvedValueOnce('wifi');
    const a = setup();
    await fireEvent.click(a.getByLabelText('More'));
    await waitFor(() => expect(a.getByRole('button', { name: 'Notes' }).classList.contains('pale')).toBe(false));
    a.unmount();
    await new Promise(r => setTimeout(r, 20));
    const b = setup();
    await fireEvent.click(b.getByLabelText('More'));
    const btn = b.getByRole('button', { name: 'Notes, empty' });
    expect(btn.classList.contains('pale')).toBe(true);
    await fireEvent.click(btn);
    await waitFor(() => expect(get(stack).at(-1)).toMatchObject({ k: 'notes', id: 'project:p' }));
  });
});

describe('phone Project screen — board', () => {
  it('claims the active project and shows the first status with counts in every pill', async () => {
    const { getByRole, container, getByText } = setup();
    expect(get(activeProjectId)).toBe('project:p');
    expect(getByRole('tab', { name: 'To do 3' }).getAttribute('aria-selected')).toBe('true');
    expect(getByRole('tab', { name: 'Doing 1' })).toBeTruthy();
    expect(titles(container)).toEqual(['a', 'b', 'c']);
    expect([...container.querySelectorAll('.card .p-sr')].map(e => e.textContent)).toContain(', high priority');
    // Priority tints the finish ring instead of a colour-only side bar.
    expect(container.querySelector('.chk.prio')?.getAttribute('style')).toContain('--prio');
    expect(getByText('Home · 4 open')).toBeTruthy();
    await waitFor(() => expect(getByText('Blocked')).toBeTruthy());
  });

  it('a pill or a sideways swipe changes the status shown; a vertical drag does not', async () => {
    const { getByRole, container, getByText } = setup();
    await fireEvent.click(getByRole('tab', { name: 'Doing 1' }));
    expect(titles(container)).toEqual(['d']);
    const body = container.querySelector('[role="tabpanel"]')!;
    await fireEvent.touchStart(body, { touches: [{ clientX: 300, clientY: 100 }] });
    await fireEvent.touchEnd(body, { changedTouches: [{ clientX: 150, clientY: 110 }] });
    expect(getByText('Tick a task to finish it.')).toBeTruthy();
    await fireEvent.touchStart(body, { touches: [{ clientX: 100, clientY: 100 }] });
    await fireEvent.touchEnd(body, { changedTouches: [{ clientX: 180, clientY: 300 }] });
    expect(getByText('Tick a task to finish it.')).toBeTruthy();
    await fireEvent.touchStart(body, { touches: [{ clientX: 100, clientY: 100 }] });
    await fireEvent.touchEnd(body, { changedTouches: [{ clientX: 250, clientY: 110 }] });
    expect(titles(container)).toEqual(['d']);
  });

  it('the pane follows a sideways drag, gives at the ends, and springs back when let go short', async () => {
    const { container } = setup();
    const body = container.querySelector('[role="tabpanel"]')!;
    const pane = () => container.querySelector('.pane') as HTMLElement;
    await fireEvent.touchStart(body, { touches: [{ clientX: 300, clientY: 100 }] });
    await fireEvent.touchMove(body, { touches: [{ clientX: 260, clientY: 102 }] });
    expect(pane().style.transform).toBe('translateX(-40px)');
    expect(pane().classList.contains('dragging')).toBe(true);
    // Back past the first status: a third of the finger's travel.
    await fireEvent.touchMove(body, { touches: [{ clientX: 390, clientY: 102 }] });
    expect(pane().style.transform).toBe('translateX(30px)');
    await fireEvent.touchEnd(body, { changedTouches: [{ clientX: 390, clientY: 102 }] });
    expect(pane().style.transform).toBe('');
    expect(titles(container)).toEqual(['a', 'b', 'c']);
  });

  it('a vertical drag never moves the pane; a drag from the screen edge is left to the system', async () => {
    const { container, getByRole } = setup();
    const body = container.querySelector('[role="tabpanel"]')!;
    const pane = () => container.querySelector('.pane') as HTMLElement;
    await fireEvent.touchStart(body, { touches: [{ clientX: 200, clientY: 100 }] });
    await fireEvent.touchMove(body, { touches: [{ clientX: 205, clientY: 140 }] });
    await fireEvent.touchMove(body, { touches: [{ clientX: 300, clientY: 150 }] });
    expect(pane().style.transform).toBe('');
    await fireEvent.touchEnd(body, { changedTouches: [{ clientX: 300, clientY: 150 }] });
    await fireEvent.touchStart(body, { touches: [{ clientX: window.innerWidth - 10, clientY: 100 }] });
    await fireEvent.touchMove(body, { touches: [{ clientX: window.innerWidth - 200, clientY: 100 }] });
    await fireEvent.touchEnd(body, { changedTouches: [{ clientX: window.innerWidth - 200, clientY: 100 }] });
    expect(pane().style.transform).toBe('');
    expect(getByRole('tab', { name: 'To do 3' }).getAttribute('aria-selected')).toBe('true');
  });

  it('an empty status offers Add a task; the empty last status offers a hint instead', async () => {
    const spy = vi.spyOn(actions, 'quickAdd').mockImplementation(() => {});
    const { getByRole, getByText, queryByText } = setup({}, tasks.slice(0, 3));
    await fireEvent.click(getByRole('tab', { name: 'Doing 0' }));
    await fireEvent.click(getByText('Add task'));
    expect(spy).toHaveBeenCalled();
    await fireEvent.click(getByRole('tab', { name: 'Done 0' }));
    expect(getByText('Tick a task to finish it.')).toBeTruthy();
    expect(queryByText('Add task')).toBeNull();
  });

  it('+ adds to the status on show, but never to the last one: a task added there would be born finished', async () => {
    const { getByRole } = setup();
    await fireEvent.click(getByRole('tab', { name: 'Doing 1' }));
    expect(get(addContext)).toEqual({ projectId: 'project:p', columnId: 'col:doing' });
    await fireEvent.click(getByRole('tab', { name: /^Done/ }));
    expect(get(addContext)).toEqual({ projectId: 'project:p', columnId: null });
  });

  it('a one-status project still offers Add a task when empty', () => {
    const r = setup({ columns: [{ id: 'col:todo', name: 'To do' }] }, []);
    expect(r.getByText('Add task')).toBeTruthy();
  });

  it('the status pills are all alike, as on desktop; there are no page dots', () => {
    const { container } = setup();
    expect(container.querySelector('.pills .last')).toBeNull();
    expect(container.querySelector('.dots')).toBeNull();
  });

  it('the header is a glass panel', () => {
    const { container } = setup();
    const stage = container.querySelector('.stage') as HTMLElement;
    expect(stage.querySelector('.glass h1')?.textContent).toBe('House');
  });

  it('the Board/List switch sits beside More on the title row, not under it, so one is not tapped for the other', () => {
    const { container } = setup();
    const acts = container.querySelector('.stage .acts') as HTMLElement;
    expect([...acts.children].map(e => e.getAttribute('aria-label'))).toEqual(['View', 'More']);
    expect(container.querySelector('.stage .sub .vs')).toBeNull();
  });

  it('sideways, every status shows at once with its own tasks, and + adds to the first', async () => {
    turned = true;
    try {
      const r = setup();
      const cols = [...r.container.querySelectorAll('.cols section')];
      expect(cols.map(c => c.getAttribute('aria-label'))).toEqual(project.columns.map(c => c.name));
      expect(cols.map(c => [...c.querySelectorAll('.card .t')].map(seen))).toEqual([['a', 'b', 'c'], ['d'], []]);
      expect(r.container.querySelector('[role=tablist]')).toBeNull();
      expect(get(addContext)).toEqual({ projectId: 'project:p', columnId: null });
      const open = vi.spyOn(actions, 'openTask').mockImplementation(() => {});
      await fireEvent.click(r.getByText('d'));
      expect(open).toHaveBeenCalled();
    } finally { turned = false; }
  });

  it('turning the phone mid-swipe leaves the Board pane in place', async () => {
    const real = window.matchMedia;
    const heard: (() => void)[] = [];
    window.matchMedia = ((q: string) => ({ ...real(q), get matches() { return real(q).matches; }, addEventListener: (_: string, fn: () => void) => { heard.push(fn); } })) as typeof window.matchMedia;
    try {
      const r = setup();
      const body = r.container.querySelector('.body') as HTMLElement;
      await fireEvent.touchStart(body, { touches: [{ clientX: 300, clientY: 100 }] });
      await fireEvent.touchMove(body, { touches: [{ clientX: 200, clientY: 104 }] });
      expect((r.container.querySelector('.pane') as HTMLElement).style.transform).toBe('translateX(-100px)');
      turned = true; heard.forEach(fn => fn()); await tick();
      expect(r.container.querySelector('.cols')).toBeTruthy();
      turned = false; heard.forEach(fn => fn()); await tick();
      expect((r.container.querySelector('.pane') as HTMLElement).style.transform).toBe('');
    } finally { turned = false; window.matchMedia = real; }
  });

  it('the title may wrap to two lines', () => {
    const { container } = setup();
    expect(container.querySelector('h1')?.classList.contains('wrap')).toBe(true);
  });

  it('tapping a card opens it; the checkbox finishes it and offers Undo', async () => {
    const open = vi.spyOn(actions, 'openTask').mockImplementation(() => {});
    const { getByText, getByLabelText } = setup();
    await fireEvent.click(getByText('a'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ _id: 'task:a' }));
    await fireEvent.click(getByLabelText('Finish: a'));
    expect(updateTask).toHaveBeenCalledWith('task:a', { column_id: 'col:done' });
    await waitFor(() => expect(get(toast)?.text).toBe('Finished "a"'));
    await get(toast)!.undo!();
    expect(updateTask).toHaveBeenLastCalledWith('task:a', expect.objectContaining({ column_id: 'col:todo', position: 1024 }));
  });

  it('a failed finish surfaces an error', async () => {
    updateTask.mockRejectedValue(new Error('boom'));
    const { getByLabelText } = setup();
    await fireEvent.click(getByLabelText('Finish: a'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not update this task. Please try again.'));
    // The check filled on the tap; it empties again.
    await waitFor(() => expect(getByLabelText('Finish: a').classList.contains('on')).toBe(false));
  });

  it('finishing marks the card to collapse out of its status; Undo marks it to grow back', async () => {
    await toggleDone(tasks[0], project);
    expect(leaves('task:a')).toBe(true);
    await get(toast)!.undo!();
    expect(returns('task:a')).toBe(true);
  });

  it('a finish that landed still counts as done when only the reload fails', async () => {
    vi.mocked(reloadTasks).mockRejectedValueOnce(new Error('reload'));
    expect(await toggleDone(tasks[0], project)).toBe(true);
    expect(showError).not.toHaveBeenCalled();
    expect(get(toast)?.text).toBe('Finished "a"');
  });

  it('finishing a task with open blockers still finishes it and says so', async () => {
    getBlockingTasks.mockResolvedValue([task('task:x'), task('task:y', { column_id: 'col:done' }), task('task:z', { column_id: 'col:doing' })]);
    expect(await toggleDone({ ...tasks[0], blocked_by: ['task:x', 'task:y', 'task:z'] }, project)).toBe(true);
    expect(updateTask).toHaveBeenCalledWith('task:a', { column_id: 'col:done' });
    expect(get(toast)?.text).toBe('Finished "a", though 2 blockers are still open');
  });

  it('a one-status project has no finish checkbox', () => {
    const r = setup({ columns: [{ id: 'col:todo', name: 'To do' }] });
    // 'd' sits on a status this project doesn't have, so it shows under the
    // first (shownColumnId) rather than vanishing.
    expect(titles(r.container)).toEqual(['d', 'a', 'b', 'c']);
    expect(r.container.querySelector('.chk')).toBeNull();
  });

  it('finishing does nothing in a one-status project', async () => {
    await toggleDone(tasks[0], { ...project, columns: [{ id: 'col:todo', name: 'To do' }] });
    expect(updateTask).not.toHaveBeenCalled();
    expect(get(toast)).toBeNull();
  });

  it('Board or List is kept on this device, never written to the synced project', async () => {
    const r = setup();
    expect(r.getByRole('button', { name: 'Board' }).getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(r.getByRole('button', { name: 'List' }));
    expect(r.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
    expect(r.container.querySelector('.rows')).toBeTruthy();
    expect(localStorage.getItem('offlog_phone_view_project:p')).toBe('list');
    expect(updateProject).not.toHaveBeenCalled();
    cleanup();
    // The desktop's default_view no longer decides once this device chose.
    const again = setup({ default_view: 'kanban' });
    expect(again.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(again.getByRole('button', { name: 'Board' }));
    expect(localStorage.getItem('offlog_phone_view_project:p')).toBe('board');
    expect(again.getByRole('button', { name: 'Board' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('without a choice on this device, the first open follows default_view', () => {
    const r = setup({ default_view: 'list' });
    expect(r.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('status and filter survive leaving the screen and coming back', async () => {
    push({ k: 'project', id: 'project:p' });
    const r = setup();
    await fireEvent.click(r.getByRole('tab', { name: 'Doing 1' }));
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, 'Medium'));
    await fireEvent.click(r.getByText('Show 3 tasks'));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    cleanup();
    const back = render(ProjectScreen, { id: 'project:p' });
    expect(back.getByRole('tab', { name: 'Doing 1' }).getAttribute('aria-selected')).toBe('true');
    expect(back.getByLabelText('More').classList.contains('on')).toBe(true);
    expect(titles(back.container)).toEqual(['d']);
  });
});

describe('phone Project screen — card menu', () => {
  async function openMenu(r: ReturnType<typeof setup>, title: string) {
    await fireEvent.contextMenu(r.getByText(title));
    await waitFor(() => r.getByRole('dialog'));
  }

  it('holding a card opens its menu', async () => {
    vi.useFakeTimers();
    const r = setup();
    await fireEvent.pointerDown(r.getByText('b'), { clientX: 10, clientY: 10 });
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    await waitFor(() => expect(r.getByRole('dialog', { name: 'b' })).toBeTruthy());
  });

  it('Move to status appends after every card there, filtered-out ones included', async () => {
    const r = setup();
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, 'High'));
    await fireEvent.click(r.getByText('Show 1 task'));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    await openMenu(r, 'c');
    await fireEvent.click(r.getByRole('button', { name: 'Doing' }));
    // d, hidden by the filter, sits at 500 in Doing.
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:c', { column_id: 'col:doing', position: 1524 }));
  });

  it('Move up steps past the visible neighbour without jumping a hidden card', async () => {
    const r = setup({}, [
      task('task:x', { position: 500 }),
      task('task:a', { position: 1024, priority: 3 }),
      task('task:c', { position: 3072, priority: 3 }),
    ]);
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, 'High'));
    await fireEvent.click(r.getByText('Show 2 tasks'));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    await openMenu(r, 'c');
    await fireEvent.click(r.getByText('Move up'));
    // Between hidden x (500) and a (1024), not before x.
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:c', { position: 762 }));
  });

  it('the status pills move a task in one tap: appended to the end, with Undo', async () => {
    const r = setup();
    await openMenu(r, 'a');
    expect(r.getByRole('button', { name: 'To do' }).getAttribute('aria-pressed')).toBe('true');
    expect(r.queryByText('Move to status…')).toBeNull();
    await fireEvent.click(r.getByRole('button', { name: 'Doing' }));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:a', { column_id: 'col:doing', position: 1524 }));
    expect(reloadTasks).toHaveBeenCalled();
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    expect(get(toast)?.text).toBe('Moved to Doing');
    await get(toast)!.undo!();
    expect(updateTask).toHaveBeenLastCalledWith('task:a', expect.objectContaining({ column_id: 'col:todo', position: 1024 }));
  });

  it('the last status pill finishes the task, as the checkbox does; a failure surfaces an error', async () => {
    const r = setup();
    await openMenu(r, 'a');
    await fireEvent.click(r.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:a', { column_id: 'col:done' }));
    await waitFor(() => expect(get(toast)?.text).toBe('Finished "a"'));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    updateTask.mockRejectedValue(new Error('boom'));
    await openMenu(r, 'b');
    await fireEvent.click(r.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not update this task. Please try again.'));
  });

  it('a failed status move surfaces an error', async () => {
    updateTask.mockRejectedValue(new Error('boom'));
    const r = setup();
    await openMenu(r, 'a');
    await fireEvent.click(r.getByRole('button', { name: 'Doing' }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not move this task. Please try again.'));
  });

  it('a one-status project has no status pills in the card menu', async () => {
    const r = setup({ columns: [{ id: 'col:todo', name: 'To do' }] });
    await openMenu(r, 'a');
    expect(r.container.ownerDocument.querySelector('.psheet [aria-label="Status"]')).toBeNull();
  });

  it('Move up / Move down step between neighbours', async () => {
    const r = setup();
    await openMenu(r, 'b');
    await fireEvent.click(r.getByText('Move up'));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:b', { position: 512 }));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    await openMenu(r, 'b');
    await fireEvent.click(r.getByText('Move down'));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:b', { position: 4096 }));
  });

  it('Pin, Archive and Delete write and reload; Undo puts them back; failures surface errors', async () => {
    const r = setup();
    await openMenu(r, 'a');
    await fireEvent.click(r.getByText('Pin'));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task:a', { pinned: true }));
    await waitFor(() => expect(get(toast)?.text).toBe('Pinned'));
    // As the snackbar does: tapping Undo takes the bar down first.
    { const u = get(toast)!.undo!; toast.set(null); await u(); }
    expect(updateTask).toHaveBeenLastCalledWith('task:a', { pinned: false });
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    await openMenu(r, 'a');
    await fireEvent.click(r.getByText('Archive'));
    await waitFor(() => expect(archiveTask).toHaveBeenCalledWith('task:a'));
    await waitFor(() => expect(get(toast)?.text).toBe('Archived "a"'));
    // As the snackbar does: tapping Undo takes the bar down first.
    { const u = get(toast)!.undo!; toast.set(null); await u(); }
    expect(unarchiveTask).toHaveBeenCalledWith('task:a');
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    deleteTask.mockRejectedValue(new Error('boom'));
    await openMenu(r, 'a');
    await fireEvent.click(r.getByText('Delete'));
    await waitFor(() => expect(deleteTask).toHaveBeenCalledWith('task:a'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not delete this task. Please try again.'));
  });

  it('a failed Undo of Archive surfaces an error', async () => {
    unarchiveTask.mockRejectedValue(new Error('boom'));
    const r = setup();
    await openMenu(r, 'a');
    await fireEvent.click(r.getByText('Archive'));
    await waitFor(() => expect(get(toast)?.text).toBe('Archived "a"'));
    await get(toast)!.undo!();
    expect(showError).toHaveBeenCalledWith('Could not undo. Please try again.');
  });

  it('a write that landed is not reported as failed when only the reload fails', async () => {
    vi.mocked(reloadTasks).mockRejectedValueOnce(new Error('reload'));
    const r = setup();
    await openMenu(r, 'b');
    await fireEvent.click(r.getByText('Duplicate'));
    await waitFor(() => expect(duplicateTask).toHaveBeenCalledWith('task:b'));
    await waitFor(() => expect(reloadTasks).toHaveBeenCalled());
    await new Promise(res => setTimeout(res, 0));
    expect(showError).not.toHaveBeenCalled();
  });

  it('Duplicate duplicates the task; a failure surfaces an error', async () => {
    const r = setup();
    await openMenu(r, 'b');
    await fireEvent.click(r.getByText('Duplicate'));
    await waitFor(() => expect(duplicateTask).toHaveBeenCalledWith('task:b'));
    expect(reloadTasks).toHaveBeenCalled();
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(get(toast)?.text).toBe('Duplicated'));
    await get(toast)!.undo!();
    expect(updateTask).toHaveBeenCalledWith('task:copy', { deleted: true });
    expect(deleteTask).not.toHaveBeenCalled();
    duplicateTask.mockRejectedValue(new Error('boom'));
    await openMenu(r, 'b');
    await fireEvent.click(r.getByText('Duplicate'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not duplicate this task. Please try again.'));
  });
});

describe('phone Project screen — filter', () => {
  it('filters the board by priority and tag, and Clear restores it', async () => {
    const r = setup();
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, 'High'));
    await fireEvent.click(r.getByText('Show 1 task'));
    await waitFor(() => expect(titles(r.container)).toEqual(['c']));
    expect(r.getByLabelText('More').classList.contains('on')).toBe(true);
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    await fireEvent.click(r.getByText('Clear'));
    expect(titles(r.container)).toEqual(['a', 'b', 'c']);
  });

  it('a filter whose matches are all in another status moves the board there', async () => {
    const r = setup({}, [task('task:a'), task('task:x', { column_id: 'col:doing', priority: 3 })]);
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, 'High'));
    await fireEvent.click(r.getByText('Show 1 task'));
    await waitFor(() => expect(titles(r.container)).toEqual(['x']));
  });

  it('a filter with no match anywhere says so on the board', async () => {
    const r = setup({}, [task('task:a')]);
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, 'High'));
    await fireEvent.click(r.getByText('Show 0 tasks'));
    await waitFor(() => expect(r.getByText('No tasks match the filter.')).toBeTruthy());
  });

  it('a search left over from List counts as a filter on the Board', async () => {
    const r = setup({ default_view: 'list' });
    await menu(r, 'Search this project');
    await waitFor(() => r.getByLabelText('Search tasks'));
    await fireEvent.input(r.getByLabelText('Search tasks'), { target: { value: 'zzz' } });
    await fireEvent.click(r.getByRole('button', { name: 'Board' }));
    await waitFor(() => expect(r.getByText('No tasks match the filter.')).toBeTruthy());
    expect(r.queryByText('Nothing in To do.')).toBeNull();
  });

  it('a date field chip reads as a date, not 2026-12-23', async () => {
    vi.mocked(getCustomFieldDefs).mockResolvedValueOnce([{ id: 'field:d', name: 'Start', type: 'date' }]);
    const r = setup({}, [task('task:a', { custom_values: { 'field:d': '2026-12-23' } } as Partial<TaskDoc>)]);
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(await waitFor(() => chip(r, shortDate('2026-12-23'))));
    await fireEvent.click(r.getByText('Show 1 task'));
    await waitFor(() => expect(r.container.querySelector('.fbar')?.textContent).toContain(`Start: ${shortDate('2026-12-23')}`));
  });

  it("the sheet's Clear keeps List's search text", async () => {
    const r = setup({ default_view: 'list' });
    await menu(r, 'Search this project');
    await waitFor(() => r.getByLabelText('Search tasks'));
    await fireEvent.input(r.getByLabelText('Search tasks'), { target: { value: 'a' } });
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, 'High'));
    await fireEvent.click(r.getByText('Clear', { selector: '.psheet .p-tbtn' }));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    expect((r.getByLabelText('Search tasks') as HTMLInputElement).value).toBe('a');
    expect([...r.container.querySelectorAll('.rows .tt')].map(seen)).toEqual(['a']);
  });

  it('each chip counts what it would show with the rest of the draft; a chip that would show nothing is dimmed', async () => {
    const r = setup();
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    const k = (l: string) => chip(r, l).querySelector('i')?.textContent;
    expect([k('To do'), k('Doing'), k('Done'), k('High'), k('Medium'), k('Low')]).toEqual(['3', '1', '0', '1', '3', '0']);
    expect(chip(r, 'Done').classList.contains('none')).toBe(true);
    await fireEvent.click(chip(r, 'High'));
    expect([k('To do'), k('Doing'), k('#tiles')]).toEqual(['1', '0', '0']);
    expect(chip(r, 'Doing').classList.contains('none')).toBe(true);
    expect(chip(r, 'High').classList.contains('none')).toBe(false);
  });

  it('a filter that could not be saved says so', async () => {
    putSavedFilterRecord.mockRejectedValueOnce(new Error('boom'));
    const r = setup();
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    await fireEvent.click(chip(r, '#tiles'));
    await fireEvent.input(r.getByLabelText('Filter name'), { target: { value: 'Tiles' } });
    await fireEvent.click(r.getByText('Save'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not save the filter. Please try again.'));
  });

  it('saves a filter as its own record, in the desktop shape, and applies it later', async () => {
    const recs = new Map<string, { name: string; deleted: boolean; filter: unknown }>();
    getSavedFilterRecords.mockImplementation(async () => [...recs.values()]);
    putSavedFilterRecord.mockImplementation(async (_id: string, f: { name: string }, deleted = false) => { recs.set(f.name, { name: f.name, deleted, filter: f }); });
    const r = setup();
    await menu(r, 'Filter');
    await waitFor(() => r.getByRole('dialog', { name: 'Filter' }));
    // Nothing to save until a chip is chosen.
    expect(r.queryByLabelText('Filter name')).toBeNull();
    await fireEvent.click(chip(r, '#tiles'));
    await fireEvent.input(r.getByLabelText('Filter name'), { target: { value: 'Tiles' } });
    await fireEvent.click(r.getByText('Save'));
    await waitFor(() => expect([...recs.values()].map(x => x.filter)).toEqual([
      { name: 'Tiles', search: '', filterCol: '', filterPrio: 0, filterTag: 'tiles', customFieldFilters: [] },
    ]));
    expect(updateProject).not.toHaveBeenCalled();
    await fireEvent.click(await r.findByText('Tiles'));
    await waitFor(() => expect(titles(r.container)).toEqual(['b']));
  });

  it('deleting a saved filter offers Undo, which brings it back as it was', async () => {
    const tiles = { name: 'Tiles', search: '', filterCol: '', filterPrio: 0, filterTag: 'tiles', customFieldFilters: [] };
    const recs = new Map<string, { name: string; deleted: boolean; filter: unknown }>([['Tiles', { name: 'Tiles', deleted: false, filter: tiles }]]);
    getSavedFilterRecords.mockImplementation(async () => [...recs.values()]);
    putSavedFilterRecord.mockImplementation(async (_id: string, f: { name: string }, deleted = false) => { recs.set(f.name, { name: f.name, deleted, filter: f }); });
    const r = setup();
    await menu(r, 'Filter');
    await fireEvent.click(await r.findByLabelText('Delete filter Tiles'));
    await waitFor(() => expect(recs.get('Tiles')?.deleted).toBe(true));
    await waitFor(() => expect(get(toast)?.text).toBe('Filter deleted'));
    await get(toast)!.undo!();
    expect(recs.get('Tiles')).toEqual({ name: 'Tiles', deleted: false, filter: tiles });
  });
});

describe('phone Project screen — project menu', () => {
  async function openMore(r: ReturnType<typeof setup>) {
    await fireEvent.click(r.getByLabelText('More'));
    await waitFor(() => r.getByRole('dialog', { name: 'House' }));
  }

  it('Edit statuses pushes the statuses screen once the sheet has closed', async () => {
    push({ k: 'project', id: 'project:p' });
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Edit statuses'));
    await waitFor(() => expect(get(stack).at(-1)).toMatchObject({ k: 'statuses', id: 'project:p' }));
  });

  it('Rename writes the new name and offers Undo; a name in use elsewhere is pointed out', async () => {
    findProjectsByName.mockResolvedValue([{ _id: 'project:x', name: 'Garden', space_id: 'space:h' }]);
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Rename project'));
    const field = await r.findByLabelText('Project name') as HTMLInputElement;
    expect(field.value).toBe('House');
    await fireEvent.input(field, { target: { value: ' Garden ' } });
    await waitFor(() => r.getByText('“Garden” already exists in Home.'));
    expect(findProjectsByName).toHaveBeenLastCalledWith('Garden', 'project:p');
    await fireEvent.click(r.getByText('Save'));
    await waitFor(() => expect(updateProject).toHaveBeenCalledWith('project:p', { name: 'Garden' }));
    await waitFor(() => expect(get(toast)?.text).toBe('Renamed to "Garden"'));
    expect(get(projects)[0].name).toBe('Garden');
    await get(toast)!.undo!();
    expect(updateProject).toHaveBeenLastCalledWith('project:p', { name: 'House' });
  });

  it('Rename, Move and Archived tasks each step back to the menu without writing', async () => {
    findProjectsByName.mockResolvedValue([]);
    const r = setup();
    await openMore(r);
    for (const [item, back] of [['Rename project', 'Cancel'], ['Move to another space', 'Cancel'], ['Archived tasks, 0', 'Back']]) {
      await fireEvent.click(r.getByLabelText(item));
      await fireEvent.click(await r.findByText(back));
      await waitFor(() => r.getByLabelText('Edit statuses'));
    }
    expect(updateProject).not.toHaveBeenCalled();
  });

  it('a failed rename surfaces an error and keeps the old name', async () => {
    findProjectsByName.mockResolvedValue([]);
    updateProject.mockRejectedValue(new Error('boom'));
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Rename project'));
    await fireEvent.input(await r.findByLabelText('Project name'), { target: { value: 'Garden' } });
    await fireEvent.click(r.getByText('Save'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not rename this project. Please try again.'));
    expect(get(projects)[0].name).toBe('House');
  });

  it('Move to another space puts it last there and offers Undo; with one space the row is off', async () => {
    let r = setup();
    await openMore(r);
    expect((r.getByLabelText('Move to another space') as HTMLButtonElement).disabled).toBe(true);
    r.unmount();
    (spaces as unknown as Writable<unknown[]>).set([
      { _id: 'space:h', name: 'Home', color: '#3b82f6', position: 0 },
      { _id: 'space:w', name: 'Work', color: '#ef4444', position: 1 },
    ]);
    try {
      r = setup();
      (projects as Writable<ProjectDoc[]>).update(ps => [...ps, { ...ps[0], _id: 'project:o', name: 'Office', space_id: 'space:w', position: 7 }]);
      await openMore(r);
      await fireEvent.click(r.getByLabelText('Move to another space'));
      await waitFor(() => r.getByRole('dialog', { name: 'Move to another space' }));
      await fireEvent.click(r.getByRole('button', { name: 'Work' }));
      await waitFor(() => expect(updateProject).toHaveBeenCalledWith('project:p', { space_id: 'space:w', position: 8 }));
      await waitFor(() => expect(get(toast)?.text).toBe('Moved "House" to Work'));
      const before = get(projects).find(p => p._id === 'project:p')!;
      expect(before.space_id).toBe('space:w');
      await get(toast)!.undo!();
      expect(updateProject).toHaveBeenLastCalledWith('project:p', { space_id: 'space:h', position: expect.any(Number) });
    } finally {
      (spaces as unknown as Writable<unknown[]>).set([{ _id: 'space:h', name: 'Home', color: '#3b82f6', position: 0 }]);
    }
  });

  it('Pin project writes pinned and offers Undo', async () => {
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Pin project'));
    await waitFor(() => expect(updateProject).toHaveBeenCalledWith('project:p', { pinned: true }));
    await waitFor(() => expect(get(toast)?.text).toBe('Project pinned'));
    await get(toast)!.undo!();
    expect(updateProject).toHaveBeenLastCalledWith('project:p', { pinned: false });
    expect(get(projects)[0].pinned).toBe(false);
  });

  it('a failed pin surfaces an error, puts pinned back and offers no Undo', async () => {
    updateProject.mockRejectedValue(new Error('boom'));
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Pin project'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not update this project. Please try again.'));
    expect(get(projects)[0].pinned).toBeFalsy();
    expect(get(toast)).toBeNull();
  });

  it('has no Opens as row; Board or List lives in the header', async () => {
    const r = setup();
    await openMore(r);
    expect(r.queryByText('Opens as')).toBeNull();
  });

  it('Archived tasks lists them with Restore', async () => {
    getArchivedTasksForProject.mockResolvedValue([task('task:old', { archived: true })]);
    const r = setup();
    await openMore(r);
    await fireEvent.click(await r.findByLabelText('Archived tasks, 1'));
    await fireEvent.click(await r.findByText('Restore'));
    await waitFor(() => expect(unarchiveTask).toHaveBeenCalledWith('task:old'));
    expect(reloadTasks).toHaveBeenCalled();
  });

  it('a long Archived tasks list draws 60 rows and more as the end comes into view', async () => {
    const scroll = stubScrolling();
    try {
      getArchivedTasksForProject.mockResolvedValue(Array.from({ length: 150 }, (_, i) => task(`task:A${i}`, { archived: true })));
      const r = setup();
      await openMore(r);
      await fireEvent.click(await r.findByLabelText('Archived tasks, 150'));
      const rows = () => r.getAllByText('Restore').length;
      expect(rows()).toBe(60);
      scroll.reachEnd();
      expect(rows()).toBe(120);
      scroll.reachEnd();
      expect([rows(), scroll.ends]).toEqual([150, 0]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('a failed Restore surfaces an error and keeps the task listed', async () => {
    getArchivedTasksForProject.mockResolvedValue([task('task:old', { archived: true })]);
    unarchiveTask.mockRejectedValue(new Error('boom'));
    const r = setup();
    await openMore(r);
    await fireEvent.click(await r.findByLabelText('Archived tasks, 1'));
    await fireEvent.click(await r.findByText('Restore'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not restore this task. Please try again.'));
    expect(r.getByText('old')).toBeTruthy();
  });

  it('a failed Archive project surfaces an error and stays on the screen', async () => {
    push({ k: 'project', id: 'project:p' });
    archiveProject.mockRejectedValue(new Error('boom'));
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Archive project'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not archive this project. Please try again.'));
    expect(get(stack).map(s => s.k)).toEqual(['home', 'project']);
    expect(get(activeProjectId)).toBe('project:p');
    expect(get(toast)).toBeNull();
  });

  it('Archive project acts at once, leaves the screen and offers Undo', async () => {
    push({ k: 'project', id: 'project:p' });
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Archive project'));
    await waitFor(() => expect(archiveProject).toHaveBeenCalledWith('project:p'));
    await waitFor(() => expect(get(stack).map(s => s.k)).toEqual(['home']));
    expect(get(activeProjectId)).toBe('');
    await get(toast)!.undo!();
    expect(unarchiveProject).toHaveBeenCalledWith('project:p');
  });

  it('Archive and Delete project still leave and offer Undo when the change feed drops the project first', async () => {
    for (const [fn, item] of [[archiveProject, 'Archive project'], [deleteProject, 'Delete project']] as const) {
      push({ k: 'project', id: 'project:p' });
      fn.mockImplementation(async () => { (projects as Writable<ProjectDoc[]>).set([]); await tick(); });
      const r = setup();
      await openMore(r);
      await fireEvent.click(r.getByLabelText(item));
      if (item === 'Delete project') await fireEvent.click(r.getByText('Delete project', { selector: '.p-go' }));
      await waitFor(() => expect(get(stack).map(s => s.k)).toEqual(['home']));
      if (item === 'Archive project') expect(get(toast)?.text).toBe('Archived project "House"');
      r.unmount();
      await new Promise(res => setTimeout(res, 20));
    }
  });

  it('a failed Undo of Archive project surfaces an error', async () => {
    push({ k: 'project', id: 'project:p' });
    unarchiveProject.mockRejectedValue(new Error('boom'));
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Archive project'));
    await waitFor(() => expect(get(toast)?.text).toBe('Archived project "House"'));
    await get(toast)!.undo!();
    expect(unarchiveProject).toHaveBeenCalledWith('project:p');
    expect(showError).toHaveBeenCalledWith('Could not undo. Please try again.');
  });

  it('Delete project asks first, then deletes and leaves the screen; a failure surfaces an error', async () => {
    push({ k: 'project', id: 'project:p' });
    deleteProject.mockRejectedValueOnce(new Error('boom'));
    const r = setup();
    await openMore(r);
    await fireEvent.click(r.getByLabelText('Delete project'));
    expect(deleteProject).not.toHaveBeenCalled();
    expect(r.container.ownerDocument.querySelector('.psheet .p-say')?.textContent?.replace(/\s+/g, ' ').trim())
      .toBe("Deletes House and its 4 tasks. Can't be undone.");
    await fireEvent.click(r.getByText('Delete project', { selector: '.p-go' }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not delete this project. Please try again.'));
    expect(get(stack).map(s => s.k)).toEqual(['home', 'project']);
    await fireEvent.click(r.getByText('Delete project', { selector: '.p-go' }));
    await waitFor(() => expect(deleteProject).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(get(stack).map(s => s.k)).toEqual(['home']));
    expect(get(activeProjectId)).toBe('');
    expect(get(projects)).toEqual([]);
  });

  it('the delete confirmation counts archived tasks too', async () => {
    getArchivedTasksForProject.mockResolvedValue([task('task:old', { archived: true })]);
    const r = setup({}, [tasks[0]]);
    await openMore(r);
    await waitFor(() => expect(getArchivedTasksForProject).toHaveBeenCalled());
    await fireEvent.click(r.getByLabelText('Delete project'));
    await waitFor(() => expect(r.container.ownerDocument.querySelector('.psheet .p-say')?.textContent?.replace(/\s+/g, ' ').trim())
      .toBe("Deletes House and its 2 tasks, archived ones included. Can't be undone."));
  });
});
