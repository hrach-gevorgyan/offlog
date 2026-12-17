import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { projectCommands, type Command } from '../src/lib/desktop/commands';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

const searchAllTasks = vi.fn().mockResolvedValue([]);
const searchProjectNotes = vi.fn().mockResolvedValue([]);
vi.mock('../src/lib/db', () => ({
  searchAllTasks: (...a: unknown[]) => searchAllTasks(...a),
  searchProjectNotes: (...a: unknown[]) => searchProjectNotes(...a),
}));

// The factory is hoisted above every const in this file, so the store is
// created inside it and imported back below rather than closed over.
vi.mock('../src/lib/store', async () => {
  const { writable } = await import('svelte/store');
  return { projects: writable([] as ProjectDoc[]), showError: vi.fn() };
});

// discardTop() vs the closeOnBack() close: which one a row uses decides
// whether the overlay it opens survives, so both are observed here.
const discardTop = vi.fn();
vi.mock('../src/lib/modalStack', () => ({
  closeOnBack: (close: () => void) => close,
  discardTop: (...a: unknown[]) => discardTop(...a),
  isTopLayer: () => topLayer,
}));
let topLayer = true;

import { projects, showError } from '../src/lib/store';
import GlobalSearch from '../src/lib/desktop/GlobalSearch.svelte';

const PROJECT: ProjectDoc = {
  _id: 'project:1', type: 'project', space_id: 'space:unsorted', name: 'Test Project',
  position: 0, columns: [{ id: 'col:todo', name: 'To do' }], default_view: 'list',
  updated_at: '2026-01-01T00:00:00.000Z', source: 'PC',
};

function mkResult(extra: Partial<TaskDoc> = {}) {
  return {
    _id: 'task:1', type: 'task', project_id: 'project:1', space_id: 'space:unsorted',
    column_id: 'col:todo', title: 'Report draft', body: '', priority: 2,
    due_date: null, reminder_at: null, tags: [], position: 100, deleted: false,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    source: 'PC', project_name: 'Test Project', matchedIn: 'title',
    ...extra,
  } as TaskDoc & { project_name: string; matchedIn: string };
}

const run = vi.fn();
const runOverlay = vi.fn();
const COMMANDS: Command[] = [
  { id: 'dashboard', label: 'Go to Dashboard', keywords: 'home view', run },
  { id: 'quickadd', label: 'Quick Add Task', keywords: 'new create', run: runOverlay, opensOverlay: true },
];

const rows = (container: HTMLElement) => [...container.querySelectorAll('.result-row')] as HTMLElement[];
const selectedRow = (container: HTMLElement) => container.querySelector('.result-row.selected') as HTMLElement;
const input = (container: HTMLElement) => container.querySelector('.search-input') as HTMLInputElement;

async function typeQuery(container: HTMLElement, q: string) {
  await fireEvent.input(input(container), { target: { value: q } });
}

beforeEach(() => {
  vi.clearAllMocks();
  topLayer = true;
  searchAllTasks.mockResolvedValue([]);
  searchProjectNotes.mockResolvedValue([]);
  projects.set([PROJECT]);
});
afterEach(cleanup);

describe('GlobalSearch matching', () => {
  it('is announced as a dialog named Search', () => {
    const { getByRole } = render(GlobalSearch, { props: { commands: COMMANDS } });
    expect(getByRole('dialog', { name: 'Search' })).toBeTruthy();
  });

  it('opens with the cursor in the search box', async () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });
    await waitFor(() => expect(document.activeElement).toBe(input(container)));
  });

  it('lists every command when the query is empty', () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });
    expect(rows(container).map(r => r.textContent?.replace(/\s+/g, ' ').trim()))
      .toEqual(['Go to Dashboard', 'Quick Add Task']);
  });

  it('shows the text around a hit in a note, a step or a file name', async () => {
    searchAllTasks.mockResolvedValue([
      mkResult({ _id: 'task:n', body: 'Ask about the Paint color', matchedIn: 'body' } as Partial<TaskDoc>),
      mkResult({ _id: 'task:s', checklist: [{ text: 'Tape', done: false }, { text: 'Buy paint', done: false }], matchedIn: 'checklist' } as Partial<TaskDoc>),
      mkResult({ _id: 'task:f', attachments: [{ key: 'a', filename: 'paint-list.pdf' }], matchedIn: 'attachments' } as unknown as Partial<TaskDoc>),
    ]);
    const { container } = render(GlobalSearch, { props: { commands: [] } });
    await typeQuery(container, 'paint');
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    expect(rows(container).map(r => r.querySelector('.result-match-hint')?.textContent)).toEqual(['Ask about the Paint color', 'Buy paint', 'paint-list.pdf']);
    expect(rows(container).map(r => r.querySelector('.result-match-hint mark')?.textContent)).toEqual(['Paint', 'paint', 'paint']);
  });

  it('matches a command by its keywords, not only its label', async () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await typeQuery(container, 'create');

    await waitFor(() => expect(rows(container)).toHaveLength(1));
    expect(rows(container)[0].textContent).toContain('Quick Add Task');
  });

  it('finds a project by name once something is typed, and opens it', async () => {
    const open = vi.fn();
    const space = { _id: 'space:home', type: 'space', name: 'Home', color: '#000', position: 0, updated_at: '', source: 'PC' } as const;
    const groceries = { ...PROJECT, _id: 'project:groc', name: 'Groceries', space_id: 'space:home' };
    const shelved = { ...PROJECT, _id: 'project:old', name: 'Grocery archive', archived: true };
    const commands = [...COMMANDS, ...projectCommands([groceries, shelved], [space], open)];
    const { container } = render(GlobalSearch, { props: { commands } });
    expect(rows(container).some(r => r.textContent!.includes('Groceries'))).toBe(false);

    await typeQuery(container, 'groc');
    await waitFor(() => expect(rows(container).map(r => r.textContent!.replace(/\s+/g, ' ').trim())).toContain('Go to project · Groceries (Home)'));
    expect(rows(container).some(r => r.textContent!.includes('Grocery archive'))).toBe(false);

    await fireEvent.click(rows(container).find(r => r.textContent!.includes('Groceries'))!);
    expect(open).toHaveBeenCalledWith('project:groc');
  });

  it('shows task results below the commands once the debounced search returns', async () => {
    searchAllTasks.mockResolvedValue([mkResult()]);
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await typeQuery(container, 'report');

    await waitFor(() => expect(rows(container)).toHaveLength(1));
    expect(searchAllTasks).toHaveBeenCalledWith('report');
    expect(rows(container)[0].textContent).toContain('Report draft');
  });

  it('a result shows its due date in the app style, not as an ISO date', async () => {
    searchAllTasks.mockResolvedValue([mkResult({ due_date: '2030-03-15' })]);
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });
    await typeQuery(container, 'report');
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    expect(rows(container)[0].textContent).toContain('15 Mar 2030');
    expect(rows(container)[0].textContent).not.toContain('2030-03-15');
  });

  it('reports no results when neither a command nor a task matches', async () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await typeQuery(container, 'zzzz');

    await waitFor(() => {
      const hint = container.querySelector('.hint-empty');
      if (!hint) throw new Error('empty hint not shown');
      expect(hint.textContent).toContain('zzzz');
    });
  });

  it('surfaces a search failure instead of leaving the spinner running forever', async () => {
    searchAllTasks.mockRejectedValue(new Error('boom'));
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await typeQuery(container, 'report');

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not search. Please try again.'));
    expect(container.querySelector('.spinner')).toBeNull();
  });
});

describe('GlobalSearch project notes', () => {
  it('lists a note after the tasks, and Enter on it opens the project notes', async () => {
    searchAllTasks.mockResolvedValue([mkResult()]);
    searchProjectNotes.mockResolvedValue([{ project: PROJECT, body: 'the report is due' }]);
    const notes = vi.fn();
    const { container } = render(GlobalSearch, { props: { commands: [], onnotes: notes } });
    await typeQuery(container, 'report');
    await waitFor(() => expect(rows(container)).toHaveLength(2));
    expect(rows(container)[1].textContent).toContain('the report is due');
    await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    await fireEvent.keyDown(input(container), { key: 'Enter' });
    expect(notes.mock.calls[0][0]).toBe('project:1');
    expect(discardTop).not.toHaveBeenCalled();
  });
});

describe('GlobalSearch result cap', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => mkResult({ _id: `task:${i}`, title: `Report ${i}` }));

  it('150 matches: the first 100 in rank order, then a line with the total', async () => {
    searchAllTasks.mockResolvedValue(many(150));
    const { container } = render(GlobalSearch, { props: { commands: [] } });
    await typeQuery(container, 'report');
    await waitFor(() => expect(rows(container)).toHaveLength(100));
    expect(rows(container)[0].textContent).toContain('Report 0');
    expect(rows(container)[99].textContent).toContain('Report 99');
    expect(container.querySelector('.cap-note')?.textContent).toBe('Showing 100 of 150 — keep typing to narrow it down');
  });

  it('no count line at or under the cap', async () => {
    searchAllTasks.mockResolvedValue(many(100));
    const { container } = render(GlobalSearch, { props: { commands: [] } });
    await typeQuery(container, 'report');
    await waitFor(() => expect(rows(container)).toHaveLength(100));
    expect(container.querySelector('.cap-note')).toBeNull();
  });

  it('the arrow keys step from the 100th task straight to the notes below it', async () => {
    const onnotes = vi.fn();
    searchAllTasks.mockResolvedValue(many(150));
    searchProjectNotes.mockResolvedValue([{ project: PROJECT, body: 'report notes' }]);
    const { container } = render(GlobalSearch, { props: { commands: [], onnotes } });
    await typeQuery(container, 'report');
    await waitFor(() => expect(rows(container)).toHaveLength(101));
    // Held down: redrawn once at the end, not 99 times.
    for (let i = 0; i < 98; i++) input(container).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    expect(selectedRow(container).textContent).toContain('Report 99');
    await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    await fireEvent.keyDown(input(container), { key: 'ArrowDown' }); // clamps on the last row
    expect(selectedRow(container).textContent).toContain('Test Project');
    await fireEvent.keyDown(input(container), { key: 'Enter' });
    expect(onnotes).toHaveBeenCalledWith('project:1');
  });
});

describe('GlobalSearch keyboard navigation', () => {
  it('ArrowDown/ArrowUp move through commands and task results as one list', async () => {
    searchAllTasks.mockResolvedValue([mkResult()]);
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await typeQuery(container, 'a');
    await waitFor(() => expect(rows(container)).toHaveLength(3));

    expect(selectedRow(container).textContent).toContain('Go to Dashboard');
    await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    expect(selectedRow(container).textContent).toContain('Quick Add Task');
    // Crossing from the last command into the first task result is the
    // point of the shared index.
    await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    expect(selectedRow(container).textContent).toContain('Report draft');
    await fireEvent.keyDown(input(container), { key: 'ArrowUp' });
    expect(selectedRow(container).textContent).toContain('Quick Add Task');
  });

  it('clamps at both ends of the list', async () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await fireEvent.keyDown(input(container), { key: 'ArrowUp' });
    expect(selectedRow(container).textContent).toContain('Go to Dashboard');

    for (let i = 0; i < 5; i++) await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    expect(selectedRow(container).textContent).toContain('Quick Add Task');
  });

  it('Enter runs the selected command', async () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    await fireEvent.keyDown(input(container), { key: 'Enter' });

    expect(runOverlay).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });

  // Arrowing down past both commands first is what makes this assert the
  // command offset, not just "the only row opens".
  it('Enter opens the selected task result with its project', async () => {
    searchAllTasks.mockResolvedValue([mkResult({ _id: 'task:9' } as Partial<TaskDoc>), mkResult()]);
    const onOpen = vi.fn();
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS, onopen: onOpen } } as any);

    await typeQuery(container, 'a');
    await waitFor(() => expect(rows(container)).toHaveLength(4));
    for (let i = 0; i < 3; i++) await fireEvent.keyDown(input(container), { key: 'ArrowDown' });
    await fireEvent.keyDown(input(container), { key: 'Enter' });

    expect(onOpen).toHaveBeenCalledTimes(1);
    const detail = onOpen.mock.calls[0][0];
    expect(detail.task._id).toBe('task:1');
    expect(detail.project._id).toBe('project:1');
  });

  it('Escape closes the palette', async () => {
    const onClose = vi.fn();
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS, onclose: onClose } } as any);

    await fireEvent.keyDown(input(container), { key: 'Escape' });

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('Escape closes the palette when focus is outside the search input', async () => {
    const onClose = vi.fn();
    render(GlobalSearch, { props: { commands: COMMANDS, onclose: onClose } } as any);

    await fireEvent.keyDown(document.body, { key: 'Escape' });

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('Escape leaves the palette open while another layer sits on top of it', async () => {
    topLayer = false;
    const onClose = vi.fn();
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS, onclose: onClose } } as any);

    await fireEvent.keyDown(input(container), { key: 'Escape' });
    await new Promise(r => setTimeout(r, 400));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('selection follows the mouse, so Enter runs the hovered row', async () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await fireEvent.mouseEnter(rows(container)[1]);
    await fireEvent.keyDown(input(container), { key: 'Enter' });

    expect(runOverlay).toHaveBeenCalledTimes(1);
  });
});

describe('GlobalSearch close behaviour per row type', () => {
  it('an overlay-opening command discards the stack entry instead of going back', async () => {
    const onClose = vi.fn();
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS, onclose: onClose } } as any);

    await fireEvent.click(rows(container)[1]);

    // Both are needed: discardTop() does the history bookkeeping, the
    // 'close' event unmounts the palette over the overlay it just opened.
    expect(discardTop).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(runOverlay).toHaveBeenCalledTimes(1);
  });

  it('a plain command closes normally without discarding', async () => {
    const { container } = render(GlobalSearch, { props: { commands: COMMANDS } });

    await fireEvent.click(rows(container)[0]);

    expect(discardTop).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a task whose project is missing opens nothing', async () => {
    projects.set([]);
    searchAllTasks.mockResolvedValue([mkResult()]);
    const onOpen = vi.fn();
    const { container } = render(GlobalSearch, { props: { commands: [], onopen: onOpen } } as any);

    await typeQuery(container, 'report');
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    await fireEvent.click(rows(container)[0]);

    expect(onOpen).not.toHaveBeenCalled();
    expect(discardTop).not.toHaveBeenCalled();
  });
});

describe('GlobalSearch highlighting', () => {
  // Titles are sync-derived, untrusted data rendered via {@html} — the
  // escape has to happen before the <mark> wrap, not after.
  it('escapes a title\'s HTML rather than rendering it', async () => {
    searchAllTasks.mockResolvedValue([mkResult({ title: '<img src=x onerror=1> plan' } as Partial<TaskDoc>)]);
    const { container } = render(GlobalSearch, { props: { commands: [] } });

    await typeQuery(container, 'plan');

    await waitFor(() => expect(rows(container)).toHaveLength(1));
    const title = container.querySelector('.result-title') as HTMLElement;
    expect(title.querySelector('img')).toBeNull();
    expect(title.textContent).toContain('<img src=x onerror=1>');
    expect(title.querySelector('mark')?.textContent).toBe('plan');
  });

  // Matching ran against the escaped title, so a query could land inside an
  // entity: "amp" hit the "&amp;" for "&" and split it into broken markup.
  it('never matches inside the escaping of &, < or >', async () => {
    searchAllTasks.mockResolvedValue([mkResult({ title: 'R&D <lt> example' } as Partial<TaskDoc>)]);
    const { container } = render(GlobalSearch, { props: { commands: [] } });

    await typeQuery(container, 'amp');

    await waitFor(() => expect(rows(container)).toHaveLength(1));
    const title = container.querySelector('.result-title') as HTMLElement;
    expect(title.textContent).toBe('R&D <lt> example');
    expect([...title.querySelectorAll('mark')].map(m => m.textContent)).toEqual(['amp']);
  });

  it('highlights a query that itself contains & or <', async () => {
    searchAllTasks.mockResolvedValue([mkResult({ title: 'R&D <lt>' } as Partial<TaskDoc>)]);
    const { container } = render(GlobalSearch, { props: { commands: [] } });

    await typeQuery(container, '&d <');

    await waitFor(() => expect(rows(container)).toHaveLength(1));
    const title = container.querySelector('.result-title') as HTMLElement;
    expect(title.textContent).toBe('R&D <lt>');
    expect(title.querySelector('mark')?.textContent).toBe('&D <');
  });
});

describe('GlobalSearch quick Enter', () => {
  it('an Enter before the rows for the current text arrive opens the right task once they do', async () => {
    searchAllTasks.mockImplementation(async (q: string) => [mkResult({ _id: `task:${q}`, title: `Task ${q}` } as Partial<TaskDoc>)]);
    const onOpen = vi.fn();
    const { container } = render(GlobalSearch, { props: { commands: [], onopen: onOpen } } as any);

    await typeQuery(container, 'old');
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    await typeQuery(container, 'new');
    await fireEvent.keyDown(input(container), { key: 'Enter' });
    expect(onOpen).not.toHaveBeenCalled();

    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    expect(onOpen.mock.calls[0][0].task._id).toBe('task:new');
  });

  it('drops an older search that answers after a newer one', async () => {
    let releaseOld!: () => void;
    searchAllTasks.mockImplementation((q: string) => q === 'old'
      ? new Promise(r => { releaseOld = () => r([mkResult({ _id: 'task:old', title: 'Old' } as Partial<TaskDoc>)]); })
      : Promise.resolve([mkResult({ _id: 'task:new', title: 'New' } as Partial<TaskDoc>)]));
    const { container } = render(GlobalSearch, { props: { commands: [] } } as any);

    await typeQuery(container, 'old');
    await waitFor(() => expect(searchAllTasks).toHaveBeenCalledWith('old'));
    await typeQuery(container, 'new');
    await waitFor(() => expect(rows(container).map(r => r.textContent)).toEqual([expect.stringContaining('New')]));
    releaseOld();
    await new Promise(r => setTimeout(r, 20));
    expect(rows(container).map(r => r.textContent)).toEqual([expect.stringContaining('New')]);
  });
});

describe('GlobalSearch for a screen reader', () => {
  it('keeps the spoken result count out of the list, which holds only rows', async () => {
    searchAllTasks.mockResolvedValue([mkResult()]);
    const { container, getByRole } = render(GlobalSearch, { props: { commands: [] } } as any);
    await typeQuery(container, 'rep');
    await waitFor(() => expect(getByRole('status').textContent).toBe('1 result'));
    expect(getByRole('listbox').querySelector('[role="status"]')).toBeNull();
  });
});
