import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import type { ProjectDoc } from '../src/lib/types';

// db/store/modalStack are mocked; nlpParse stays REAL on purpose — these
// tests cover the full type → parse → createTask pipeline, which is the
// path a Quick Add regression would actually break. nlpParse's own
// parsing edge cases live in nlpParse.test.ts; here it's the wiring.
const createTask = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/lib/db', () => ({
  createTask: (...args: unknown[]) => createTask(...args),
  findTasksByTitleInProject: vi.fn().mockResolvedValue([]),
  ensureFreshTagColor: vi.fn().mockResolvedValue(undefined),
}));

const reloadTasks = vi.fn().mockResolvedValue(undefined);
const showError = vi.fn();
// vi.mock factories are hoisted above top-level declarations, so the
// stores must be created inside vi.hoisted() to exist by then.
const { projects, spaces, activeProjectId } = vi.hoisted(() => {
  // Inlined minimal writable — importing svelte/store here would defeat
  // the point (hoisted code runs before the import statements).
  function hoistedWritable<T>(value: T) {
    const subs = new Set<(v: T) => void>();
    return {
      set(v: T) { value = v; subs.forEach(fn => fn(value)); },
      subscribe(fn: (v: T) => void) { fn(value); subs.add(fn); return () => subs.delete(fn); },
    };
  }
  return {
    projects: hoistedWritable<unknown[]>([]),
    spaces: hoistedWritable<unknown[]>([]),
    activeProjectId: hoistedWritable<string>(''),
  };
});
vi.mock('../src/lib/store', () => ({
  reloadTasks: (...args: unknown[]) => reloadTasks(...args),
  showError: (...args: unknown[]) => showError(...args),
  projects,
  spaces,
  activeProjectId,
}));

// closeOnBack registers a history-stack entry; in jsdom just hand the
// callback straight back so requestClose() === the close callback.
vi.mock('../src/lib/modalStack', () => ({
  closeOnBack: (cb: () => void) => cb,
  isTopLayer: () => topLayer,
}));
let topLayer = true;

import QuickAdd from '../src/lib/desktop/QuickAdd.svelte';
import { expectNoAxeViolations } from './axe';

function mkProject(id: string, name: string): ProjectDoc {
  return {
    _id: `project:${id}`, type: 'project', space_id: 'space:unsorted', name,
    position: 0,
    columns: [
      { id: `col:${id}-todo`, name: 'To do' },
      { id: `col:${id}-done`, name: 'Done' },
    ],
    default_view: 'kanban', updated_at: new Date().toISOString(), source: 'pc',
  };
}

function renderQuickAdd() {
  const close = vi.fn();
  const created = vi.fn();
  const utils = render(QuickAdd, { events: { close, created } } as any);
  return { close, created, ...utils };
}

beforeEach(() => {
  topLayer = true;
  createTask.mockClear();
  createTask.mockResolvedValue(undefined);
  reloadTasks.mockClear();
  showError.mockClear();
  projects.set([mkProject('1', 'Errands'), mkProject('2', 'Fitness')]);
  spaces.set([]);
  activeProjectId.set('');
});

afterEach(() => cleanup());

const titleInput = (utils: ReturnType<typeof render>) =>
  utils.container.querySelector('.title-input') as HTMLInputElement;

describe('QuickAdd create pipeline', () => {
  it('passes the automatic accessibility checks', async () => {
    const { container } = render(QuickAdd);
    await expectNoAxeViolations(container);
  });

  it('is announced as a dialog named Quick add task', () => {
    const { getByRole } = render(QuickAdd);
    expect(getByRole('dialog', { name: 'Quick add task' })).toBeTruthy();
  });

  it('creates a task in the first column of the default project', async () => {
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: 'Buy milk' } });
    await fireEvent.click(q.getByRole('button', { name: 'Add task' }));

    expect(createTask).toHaveBeenCalledTimes(1);
    const [projectId, spaceId, columnId, title] = createTask.mock.calls[0];
    expect(projectId).toBe('project:1');
    expect(spaceId).toBe('space:unsorted');
    expect(columnId).toBe('col:1-todo');
    expect(title).toBe('Buy milk');
    expect(reloadTasks).toHaveBeenCalledTimes(1);
    expect(q.created).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(q.close).toHaveBeenCalledTimes(1));
  });

  it('defaults to the open project, not the first one', async () => {
    activeProjectId.set('project:2');
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: 'Run' } });
    await fireEvent.click(q.getByRole('button', { name: 'Add task' }));
    expect(createTask.mock.calls[0][0]).toBe('project:2');
  });

  it('a second Enter while the first add is still saving adds nothing', async () => {
    let release!: () => void;
    createTask.mockImplementationOnce(() => new Promise<void>(r => { release = r; }));
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: 'Buy milk' } });
    await fireEvent.keyDown(titleInput(q), { key: 'Enter' });
    await fireEvent.keyDown(titleInput(q), { key: 'Enter' });
    release();
    await waitFor(() => expect(q.close).toHaveBeenCalled());
    expect(createTask).toHaveBeenCalledTimes(1);
  });

  it('parses priority/tags out of the typed title (real nlpParse)', async () => {
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: 'Call plumber !high #home' } });
    await fireEvent.click(q.getByRole('button', { name: 'Add task' }));

    const [, , , title, extras] = createTask.mock.calls[0];
    expect(title).toBe('Call plumber');
    expect(extras.priority).toBe(3);
    expect(extras.tags).toEqual(['home']);
    expect(showError).not.toHaveBeenCalled();
  });

  it('routes @project mentions to the matched project', async () => {
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: 'Log workout @fitness' } });
    await fireEvent.click(q.getByRole('button', { name: 'Add task' }));

    const [projectId, , columnId, title] = createTask.mock.calls[0];
    expect(projectId).toBe('project:2');
    expect(columnId).toBe('col:2-todo');
    expect(title).toBe('Log workout');
  });

  it('a fully quoted title turns parsing off', async () => {
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: '"Call mom tomorrow !high"' } });
    await fireEvent.click(q.getByRole('button', { name: 'Add task' }));

    const [, , , title, extras] = createTask.mock.calls[0];
    expect(title).toBe('Call mom tomorrow !high');
    expect(extras.priority).toBeUndefined();
    expect(extras.due_date).toBeNull();
  });

  it('an empty title cannot create: button disabled, Enter is a no-op', async () => {
    const q = renderQuickAdd();
    expect((q.getByRole('button', { name: 'Add task' }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.keyDown(titleInput(q), { key: 'Enter' });
    expect(createTask).not.toHaveBeenCalled();
  });

  it('a failed create shows an error and keeps the panel open', async () => {
    createTask.mockRejectedValueOnce(new Error('storage full'));
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: 'Doomed task' } });
    await fireEvent.click(q.getByRole('button', { name: 'Add task' }));

    expect(showError).toHaveBeenCalledTimes(1);
    expect(q.close).not.toHaveBeenCalled();
    expect(q.created).not.toHaveBeenCalled();
  });

  // proj.columns[0].id threw a TypeError for a project with no statuses:
  // an unhandled rejection with `saving` stuck true and no message.
  it('explains instead of throwing when the project has no statuses', async () => {
    projects.set([{ ...mkProject('1', 'Errands'), columns: [] }]);
    const q = renderQuickAdd();
    await fireEvent.input(titleInput(q), { target: { value: 'Buy milk' } });
    await fireEvent.click(q.getByRole('button', { name: 'Add task' }));

    expect(createTask).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledWith(expect.stringMatching(/no statuses/));
    expect((q.getByRole('button', { name: 'Add task' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('QuickAdd Escape', () => {
  it('closes the panel when focus is outside the title input', async () => {
    const q = renderQuickAdd();
    await fireEvent.keyDown(document.body, { key: 'Escape' });

    await waitFor(() => expect(q.close).toHaveBeenCalledTimes(1));
  });

  it('closes the help popover first, then the panel', async () => {
    const q = renderQuickAdd();
    await fireEvent.click(q.container.querySelector('.help-btn') as HTMLButtonElement);
    await fireEvent.keyDown(titleInput(q), { key: 'Escape' });
    await new Promise(r => setTimeout(r, 400));
    expect(q.close).not.toHaveBeenCalled();

    await fireEvent.keyDown(titleInput(q), { key: 'Escape' });
    await waitFor(() => expect(q.close).toHaveBeenCalledTimes(1));
  });

  it('leaves the panel open while another layer sits on top of it', async () => {
    topLayer = false;
    const q = renderQuickAdd();
    await fireEvent.keyDown(titleInput(q), { key: 'Escape' });
    await new Promise(r => setTimeout(r, 400));

    expect(q.close).not.toHaveBeenCalled();
  });
});
