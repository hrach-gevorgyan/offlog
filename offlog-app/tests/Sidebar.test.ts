import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import type { ProjectDoc, SpaceDoc } from '../src/lib/types';

// Sidebar owns project create/delete/pin plus the navigation stores and the
// per-device collapse/expand preferences. These cover what it writes, what
// it refuses to write, and the failure handling on each mutating path.
const createProject = vi.fn().mockResolvedValue(undefined);
const createProjectFromTemplate = vi.fn().mockResolvedValue(undefined);
const deleteProject = vi.fn().mockResolvedValue(undefined);
const updateProject = vi.fn().mockResolvedValue(undefined);
const findProjectsByName = vi.fn().mockResolvedValue([]);
vi.mock('../src/lib/db', () => ({
  default: {},
  createProject: (...a: unknown[]) => createProject(...a),
  createProjectFromTemplate: (...a: unknown[]) => createProjectFromTemplate(...a),
  deleteProject: (...a: unknown[]) => deleteProject(...a),
  updateProject: (...a: unknown[]) => updateProject(...a),
  findProjectsByName: (...a: unknown[]) => findProjectsByName(...a),
  getStorageBreakdown: vi.fn().mockResolvedValue(null),
  subscribe: vi.fn().mockReturnValue(() => {}),
  syncState: { status: 'idle', lastSynced: null, error: null, retryCount: 0, conflictCount: 0, listeners: new Set() },
}));

// The factory is hoisted above every const in this file, so the stores are
// created inside it and imported back below rather than closed over.
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return {
    spaces: w([]),
    projects: w([]),
    activeSpaceId: w(''),
    activeProjectId: w(''),
    reloadTasks: vi.fn().mockResolvedValue(undefined),
    showError: vi.fn(),
  };
});

vi.mock('../src/lib/discovery', async () => {
  const { writable: w } = await import('svelte/store');
  return { staleHostAlert: w(null) };
});

const cfg = vi.hoisted(() => ({ sync: true }));
vi.mock('../src/config', () => ({
  isNativePlatform: () => false,
  getSyncUrl: () => 'http://localhost:5984/offlog',
  isSyncEnabled: () => cfg.sync,
}));

const confirmAction = vi.fn();
vi.mock('../src/lib/confirm', () => ({
  confirmAction: (...a: unknown[]) => confirmAction(...a),
}));

import {
  spaces as spacesStore, projects as projectsStore,
  activeSpaceId, activeProjectId, showError,
} from '../src/lib/store';
import Sidebar from '../src/lib/desktop/Sidebar.svelte';
import { runUndo } from '../src/lib/undoToast';

function mkSpace(overrides: Partial<SpaceDoc> = {}): SpaceDoc {
  return {
    _id: 'space:work', type: 'space', name: 'Work', color: '#6366f1',
    position: 0, updated_at: '2026-03-01T00:00:00.000Z', source: 'PC',
    ...overrides,
  };
}

function mkProject(overrides: Partial<ProjectDoc> = {}): ProjectDoc {
  return {
    _id: 'project:1', type: 'project', space_id: 'space:work', name: 'Alpha',
    position: 0, columns: [{ id: 'col:todo', name: 'To do' }, { id: 'col:done', name: 'Done' }],
    default_view: 'kanban', updated_at: '2026-03-01T00:00:00.000Z', source: 'PC',
    ...overrides,
  };
}

beforeEach(() => {
  createProject.mockClear().mockResolvedValue(undefined);
  createProjectFromTemplate.mockClear().mockResolvedValue(undefined);
  deleteProject.mockClear().mockResolvedValue(undefined);
  updateProject.mockClear().mockResolvedValue(undefined);
  (showError as ReturnType<typeof vi.fn>).mockClear();
  confirmAction.mockReset().mockResolvedValue(true);
  localStorage.clear();
  spacesStore.set([]);
  projectsStore.set([]);
  activeSpaceId.set('');
  activeProjectId.set('');
});

afterEach(() => cleanup());

// The space tree only renders projects for an expanded space, and the
// active space is force-expanded on mount — so seeding activeSpaceId is
// what makes the project rows exist.
async function renderTree(projects: ProjectDoc[], activeProject = '') {
  spacesStore.set([mkSpace()]);
  projectsStore.set(projects);
  activeSpaceId.set('space:work');
  activeProjectId.set(activeProject);
  const utils = render(Sidebar);
  if (projects.length) await waitFor(() => utils.getByText(projects[0].name));
  return utils;
}

describe('Sidebar project delete', () => {
  it('deletes a project after a danger confirmation naming it', async () => {
    const { getByTitle } = await renderTree([mkProject({ name: 'Doomed' })]);

    await fireEvent.click(getByTitle('Delete project'));

    await waitFor(() => expect(deleteProject).toHaveBeenCalledWith('project:1'));
    const [message, opts] = confirmAction.mock.calls[0];
    expect(message).toContain('Doomed');
    expect(opts.danger).toBe(true);
  });

  it('clears the active project when the deleted one was open', async () => {
    const { getByTitle } = await renderTree([mkProject()], 'project:1');

    await fireEvent.click(getByTitle('Delete project'));

    await waitFor(() => expect(get(activeProjectId)).toBe(''));
  });

  it('leaves a different open project selected', async () => {
    const { getAllByTitle } = await renderTree(
      [mkProject(), mkProject({ _id: 'project:2', name: 'Beta' })],
      'project:2',
    );

    await fireEvent.click(getAllByTitle('Delete project')[0]);

    await waitFor(() => expect(deleteProject).toHaveBeenCalledWith('project:1'));
    expect(get(activeProjectId)).toBe('project:2');
  });

  it('does not delete when the confirmation is cancelled', async () => {
    confirmAction.mockResolvedValue(false);
    const { getByTitle } = await renderTree([mkProject()], 'project:1');

    await fireEvent.click(getByTitle('Delete project'));

    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(deleteProject).not.toHaveBeenCalled();
    expect(get(activeProjectId)).toBe('project:1');
  });

  it('shows an error and keeps the project selected when the delete fails', async () => {
    deleteProject.mockRejectedValueOnce(new Error('conflict'));
    const { getByTitle } = await renderTree([mkProject()], 'project:1');

    await fireEvent.click(getByTitle('Delete project'));

    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1));
    expect(get(activeProjectId)).toBe('project:1');
  });
});

describe('Sidebar project rename and move', () => {
  it('renames in place: Enter saves the trimmed name, Escape leaves it alone', async () => {
    const { getByTitle, getByLabelText, queryByLabelText } = await renderTree([mkProject()]);
    await fireEvent.click(getByTitle('Rename or move project'));
    const input = getByLabelText('Project name') as HTMLInputElement;
    expect(input.value).toBe('Alpha');
    await fireEvent.keyDown(input, { key: 'Escape' });
    expect(queryByLabelText('Project name')).toBeNull();
    expect(updateProject).not.toHaveBeenCalled();
    await fireEvent.click(getByTitle('Rename or move project'));
    await fireEvent.input(getByLabelText('Project name'), { target: { value: '  Beta ' } });
    await fireEvent.keyDown(getByLabelText('Project name'), { key: 'Enter' });
    await waitFor(() => expect(updateProject).toHaveBeenCalledWith('project:1', { name: 'Beta' }));
  });

  it('moves to another space, last there, and follows it when it is the open project', async () => {
    spacesStore.set([mkSpace(), mkSpace({ _id: 'space:home', name: 'Home', position: 1 })]);
    projectsStore.set([mkProject(), mkProject({ _id: 'project:2', name: 'Garden', space_id: 'space:home', position: 4 })]);
    activeSpaceId.set('space:work');
    activeProjectId.set('project:1');
    const { getByText, getAllByTitle } = render(Sidebar);
    await waitFor(() => getByText('Alpha'));
    await fireEvent.click(getAllByTitle('Rename or move project')[0]);
    await fireEvent.click(document.querySelector('.edit-project-form .cs-trigger')!);
    await fireEvent.click([...document.querySelectorAll('.edit-project-form .cs-option')].find(o => o.textContent === 'Home')!);
    await fireEvent.click(getByText('Save'));
    await waitFor(() => expect(updateProject).toHaveBeenCalledWith('project:1', { space_id: 'space:home', position: 5 }));
    expect(get(activeSpaceId)).toBe('space:home');
    await waitFor(async () => {
      await runUndo('project:project:1');
      expect(updateProject).toHaveBeenLastCalledWith('project:1', expect.objectContaining({ name: 'Alpha', space_id: 'space:work' }));
    });
    expect(get(activeSpaceId)).toBe('space:work');
  });

  it('a failed edit surfaces an error', async () => {
    updateProject.mockRejectedValueOnce(new Error('offline'));
    const { getByTitle, getByLabelText, getByText } = await renderTree([mkProject()]);
    await fireEvent.click(getByTitle('Rename or move project'));
    await fireEvent.input(getByLabelText('Project name'), { target: { value: 'Beta' } });
    await fireEvent.click(getByText('Save'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not update project. Please try again.'));
  });
});

describe('Sidebar project pin', () => {
  it('toggles the pinned flag to the opposite of its current value', async () => {
    const { getByTitle } = await renderTree([mkProject({ pinned: true })]);

    await fireEvent.click(getByTitle('Unpin project'));

    await waitFor(() => expect(updateProject).toHaveBeenCalledWith('project:1', { pinned: false }));
  });

  it('shows an error when the pin toggle fails', async () => {
    updateProject.mockRejectedValueOnce(new Error('offline'));
    const { getByTitle } = await renderTree([mkProject()]);

    await fireEvent.click(getByTitle('Pin project'));

    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1));
  });

  it('floats pinned projects above unpinned ones', async () => {
    const { getAllByTitle } = await renderTree([
      mkProject({ _id: 'project:1', name: 'Alpha' }),
      mkProject({ _id: 'project:2', name: 'Beta', pinned: true }),
    ]);

    await waitFor(() => expect(getAllByTitle('Unpin project')).toHaveLength(1));
    const names = [...document.querySelectorAll('.project-btn')].map(el => el.textContent?.trim());
    expect(names).toEqual(['Beta', 'Alpha']);
  });
});

describe('Sidebar project create', () => {
  it('creates a project in the space whose add button was used', async () => {
    const { getByText, getByPlaceholderText } = await renderTree([]);

    await fireEvent.click(getByText('+ New project'));
    const input = getByPlaceholderText('Project name…') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: '  Gamma  ' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(createProject).toHaveBeenCalledWith('space:work', 'Gamma'));
  });

  it('creates nothing when Escape cancels, even though blur submits too', async () => {
    const { getByText, getByPlaceholderText } = await renderTree([]);

    await fireEvent.click(getByText('+ New project'));
    const input = getByPlaceholderText('Project name…') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'Gamma' } });
    await fireEvent.keyDown(input, { key: 'Escape' });
    await fireEvent.blur(input);

    await waitFor(() => getByText('+ New project'));
    expect(createProject).not.toHaveBeenCalled();
  });

  it('shows an error when the create fails', async () => {
    createProject.mockRejectedValueOnce(new Error('offline'));
    const { getByText, getByPlaceholderText } = await renderTree([]);

    await fireEvent.click(getByText('+ New project'));
    const input = getByPlaceholderText('Project name…') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'Gamma' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1));
  });
});

describe('Sidebar navigation and preferences', () => {
  it('selects a project into both the space and project stores', async () => {
    const { getByText } = await renderTree([mkProject({ space_id: 'space:work' })]);

    activeSpaceId.set('');
    await fireEvent.click(getByText('Alpha'));

    expect(get(activeSpaceId)).toBe('space:work');
    expect(get(activeProjectId)).toBe('project:1');
  });

  it('persists the collapsed state per device', async () => {
    const { getByLabelText, findByLabelText } = await renderTree([]);

    await fireEvent.click(getByLabelText('Collapse sidebar'));

    // Written on the click; the rail itself only swaps in once the content
    // crossfade has hidden it, so the toggle's label lags the preference.
    expect(localStorage.getItem('offlog_sidebar_collapsed')).toBe('true');
    await fireEvent.click(await findByLabelText('Expand sidebar'));
    expect(localStorage.getItem('offlog_sidebar_collapsed')).toBe('false');
  });

  it('returns to expanded when the collapse toggle is double-clicked', async () => {
    // The content swap is deferred, so a second click can land before the
    // first one's state update has run. Reading the pre-swap value there
    // computes the same target twice and the toggle sticks collapsed.
    const { getByLabelText } = await renderTree([]);

    await fireEvent.click(getByLabelText('Collapse sidebar'));
    await fireEvent.click(getByLabelText('Collapse sidebar'));

    expect(localStorage.getItem('offlog_sidebar_collapsed')).toBe('false');
  });

  // Starts calm: only the active space is open; moving on closes the space
  // navigation opened, never one the user opened by hand.
  it('opens only the active space, and follows navigation without closing hand-opened spaces', async () => {
    spacesStore.set([mkSpace(), mkSpace({ _id: 'space:home', name: 'Home', position: 1 }), mkSpace({ _id: 'space:fun', name: 'Fun', position: 2 })]);
    projectsStore.set([
      mkProject(),
      mkProject({ _id: 'project:2', space_id: 'space:home', name: 'Kitchen' }),
      mkProject({ _id: 'project:3', space_id: 'space:fun', name: 'Guitar' }),
    ]);
    activeSpaceId.set('space:work');
    const { getByText, queryByText } = render(Sidebar);

    await waitFor(() => getByText('Alpha'));
    expect(queryByText('Kitchen')).toBeNull();
    expect(queryByText('Guitar')).toBeNull();

    await fireEvent.click(getByText('Fun'));
    await waitFor(() => getByText('Guitar'));

    activeSpaceId.set('space:home');
    await waitFor(() => getByText('Kitchen'));
    expect(queryByText('Alpha')).toBeNull();
    expect(getByText('Guitar')).toBeTruthy();
  });
});

describe('Sidebar project rename', () => {
  it('hints when the new name is already taken, excluding the project itself', async () => {
    const other = mkProject({ _id: 'project:2', name: 'Groceries' });
    findProjectsByName.mockImplementation(async (name: string, exclude?: string) =>
      name.toLowerCase() === 'groceries' && exclude !== 'project:2' ? [other] : []);
    const { getByLabelText, findByText } = await renderTree([mkProject({ name: 'Draft' }), other]);

    await fireEvent.click(getByLabelText('Rename or move Draft'));
    await fireEvent.input(getByLabelText('Project name'), { target: { value: 'Groceries' } });

    expect(await findByText('A project named "Groceries" already exists in Work.')).toBeTruthy();
    expect(findProjectsByName).toHaveBeenLastCalledWith('Groceries', 'project:1');
  });
});

describe('Sidebar sync icon', () => {
  it('with sync off says so, and never shows the green of a working sync', async () => {
    cfg.sync = false;
    try {
      const { getByLabelText } = await renderTree([mkProject()]);
      const b = getByLabelText('Sync. Sync is off');
      expect(b.classList.contains('sync-synced')).toBe(false);
      expect(b.classList.contains('sync-offline')).toBe(true);
    } finally { cfg.sync = true; }
  });
});

describe('Sidebar project row', () => {
  it('keeps a pinned project marked while its hover buttons are hidden', async () => {
    const { container } = await renderTree([mkProject({ name: 'Pinned one', pinned: true }), mkProject({ _id: 'project:2', name: 'Plain one', position: 1 })]);
    const rows = [...container.querySelectorAll('.project-row')];
    expect(rows[0].querySelector('.proj-pinned-mark')).toBeTruthy();
    expect(rows[1].querySelector('.proj-pinned-mark')).toBeNull();
    expect(rows[1].querySelector('.proj-actions [aria-label="Delete project Plain one"]')).toBeTruthy();
  });
});

describe('Sidebar current item', () => {
  it('marks the open project current only on its own page, never beside Dashboard', async () => {
    const { getByText, rerender } = await renderTree([mkProject()], 'project:1');
    expect(getByText('Alpha').getAttribute('aria-current')).toBe('page');
    expect(getByText('Alpha').closest('.project-row')?.classList.contains('is-selected')).toBe(true);
    await rerender({ showDashboard: true });
    await waitFor(() => expect(getByText('Alpha').getAttribute('aria-current')).toBeNull());
    expect(getByText('Alpha').closest('.project-row')?.classList.contains('is-selected')).toBe(false);
  });

  it("moves the logo row and footer buttons into the title bar, and back out", async () => {
    const left = document.createElement("div");
    const right = document.createElement("div");
    document.body.append(left, right);
    const { container, getByLabelText, rerender } = render(Sidebar, { titleBarLeft: left, titleBarRight: right });
    expect(left.textContent).toContain("Offlog");
    expect(left.contains(getByLabelText("Collapse sidebar"))).toBe(true);
    expect(right.contains(getByLabelText("History"))).toBe(true);
    expect(container.querySelector("aside")?.contains(getByLabelText("History"))).toBe(false);
    await rerender({ titleBarLeft: null, titleBarRight: null });
    await waitFor(() => expect(container.querySelector("aside")?.contains(getByLabelText("History"))).toBe(true));
    left.remove(); right.remove();
  });
});
