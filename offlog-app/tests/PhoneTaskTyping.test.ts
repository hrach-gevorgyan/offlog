import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/svelte';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

// The phone task screen keeps what is being typed: a sync that lands during
// typing never overwrites the title or note, a delete from another device
// saves the note first, and a failed note save keeps it for the next try.
// Mock setup as in PhoneTaskScreen.test.ts.
const db = vi.hoisted(() => ({
  getTaskById: vi.fn(),
  updateTask: vi.fn(),
  saveTaskNote: vi.fn(),
  deleteTask: vi.fn(),
  archiveTask: vi.fn(),
  unarchiveTask: vi.fn(),
  duplicateTask: vi.fn(),
  moveTaskToProject: vi.fn(),
  skipRecurrence: vi.fn(),
  getRelatedTasks: vi.fn(),
  getBlockingTasks: vi.fn(),
  searchTasksForLinking: vi.fn(),
  linkRelatedTask: vi.fn(),
  linkBlockedBy: vi.fn(),
  getCustomFieldDefs: vi.fn(),
  getAllTags: vi.fn(),
  ensureFreshTagColor: vi.fn(),
}));
vi.mock('../src/lib/db', () => ({
  ...db,
  subscribe: vi.fn().mockReturnValue(() => {}),
  getTagColorOverrides: vi.fn().mockResolvedValue({}),
  findTasksByTitleInProject: vi.fn().mockResolvedValue([]),
  findSimilarNotes: vi.fn().mockResolvedValue([]),
  isBlockerResolved: vi.fn().mockReturnValue(false),
  unlinkRelatedTask: vi.fn(),
  unlinkBlockedBy: vi.fn(),
  addAttachment: vi.fn(),
  deleteAttachment: vi.fn(),
  getAttachmentBlob: vi.fn(),
  getLogsForTask: vi.fn().mockResolvedValue([]),
  ATTACHMENT_MAX_PER_TASK: 10,
  computeDropPosition: (col: { position: number }[], i: number | null) => {
    if (i === null) { const l = col.at(-1); return l ? l.position + 1024 : 1024; }
    const before = i > 0 ? col[i - 1]?.position ?? null : null, after = col[i]?.position ?? null;
    return before === null ? (after === null ? 1024 : after / 2) : after === null ? before + 1024 : (before + after) / 2;
  },
}));
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return {
    showError: vi.fn(),
    reloadTasks: vi.fn().mockResolvedValue(undefined),
    modalOpen: w(false),
    spaces: w([{ _id: 'space:s', name: 'Home', color: '#3b82f6', position: 0 }]),
    projects: w([]),
  };
});
vi.mock('../src/lib/notifications', async () => {
  const { writable: w } = await import('svelte/store');
  return { requestPermission: vi.fn(), permissionState: w('granted') };
});


import TaskScreen from '../src/lib/phone/TaskScreen.svelte';
import { projects, showError } from '../src/lib/store';
import { subscribe } from '../src/lib/db';
import { switchTab, toast } from '../src/lib/phone/nav';
import type { Writable } from 'svelte/store';
import { editorEl, editorText, typeAtEnd } from './editorDriver';

const project = {
  _id: 'project:p', type: 'project', space_id: 'space:s', name: 'House', position: 0, default_view: 'kanban',
  columns: [{ id: 'col:todo', name: 'To do' }, { id: 'col:doing', name: 'Doing' }, { id: 'col:done', name: 'Done' }],
  updated_at: '', source: '',
} as ProjectDoc;
const task = (over: Partial<TaskDoc> = {}) => ({
  _id: 'task:t', type: 'task', project_id: 'project:p', space_id: 'space:s', column_id: 'col:doing', title: 'Order tiles',
  body: '', priority: 2, due_date: null, reminder_at: null, tags: [], position: 0, deleted: false,
  created_at: '', updated_at: '', source: '', ...over,
}) as TaskDoc;

// The stored doc: getTaskById reads it and updateTask writes into it.
let stored: TaskDoc | null = null;
async function open(t: TaskDoc = task()) {
  stored = t;
  db.getTaskById.mockImplementation(async () => stored && { ...stored });
  db.updateTask.mockImplementation(async (_id: string, c: Partial<TaskDoc>) => { stored = { ...stored!, ...c }; return stored; });
  db.saveTaskNote.mockImplementation(async (_id: string, _base: string, text: string) => { stored = { ...stored!, body: text }; return stored; });
  const r = render(TaskScreen, { id: 'task:t' });
  await waitFor(() => r.getByLabelText('Title'));
  return r;
}
// A change arriving from sync: the screen's change-feed listener runs.
async function syncArrives(change: Partial<TaskDoc>) {
  stored = { ...stored!, ...change };
  const feed = vi.mocked(subscribe).mock.calls.at(-1)![0] as () => Promise<void>;
  await feed();
  await new Promise(r => setTimeout(r, 0));
}
const leaveNote = () => fireEvent.focusOut(document.querySelector('.note') as HTMLElement);

window.matchMedia = ((q: string) => ({
  matches: q.includes('reduce'), media: q, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

beforeEach(async () => {
  await new Promise(r => setTimeout(r, 20));
  switchTab('home');
  toast.set(null);
  for (const f of Object.values(db)) f.mockReset();
  db.getRelatedTasks.mockResolvedValue([]);
  db.getBlockingTasks.mockResolvedValue([]);
  db.getCustomFieldDefs.mockResolvedValue([]);
  db.getAllTags.mockResolvedValue([]);
  (projects as Writable<ProjectDoc[]>).set([project]);
  vi.mocked(showError).mockClear();
});
afterEach(cleanup);

describe('phone TaskScreen keeps what is being typed', () => {
  it('a rename synced in while the title is being typed leaves the typing alone', async () => {
    const r = await open();
    const ttl = r.getByLabelText('Title') as HTMLTextAreaElement;
    await fireEvent.focus(ttl);
    await fireEvent.input(ttl, { target: { value: 'Order grey tiles' } });
    await syncArrives({ title: 'Renamed on the PC' });
    expect(ttl.value).toBe('Order grey tiles');
    await fireEvent.blur(ttl);
    expect(db.updateTask).toHaveBeenCalledWith('task:t', { title: 'Order grey tiles' });
  });

  it('a note edit synced in while the note is being typed leaves the typing alone, and merges over the text it was typed on', async () => {
    await open();
    const ed = await waitFor(() => editorEl());
    typeAtEnd(ed, 'Grey, matte');
    await syncArrives({ body: 'From the PC' });
    expect(editorText(ed)).toBe('Grey, matte');
    typeAtEnd(ed, '!');
    await leaveNote();
    await waitFor(() => expect(db.saveTaskNote).toHaveBeenCalledWith('task:t', '', 'Grey, matte!'));
  });

  it('a change synced in while a title save is still being written does not put the old title back', async () => {
    const r = await open();
    const ttl = r.getByLabelText('Title') as HTMLTextAreaElement;
    let land!: () => void;
    db.updateTask.mockImplementation((_id: string, c: Partial<TaskDoc>) => new Promise(res => { land = () => { stored = { ...stored!, ...c }; res(stored); }; }));
    await fireEvent.focus(ttl);
    await fireEvent.input(ttl, { target: { value: 'Order grey tiles' } });
    await fireEvent.blur(ttl);
    expect(db.updateTask).toHaveBeenCalledWith('task:t', { title: 'Order grey tiles' });
    await syncArrives({ priority: 3 });
    expect(ttl.value).toBe('Order grey tiles');
    land();
    await waitFor(() => expect(ttl.value).toBe('Order grey tiles'));
  });

  it('a soft delete from another device while the note is being typed saves the note first', async () => {
    await open();
    const ed = await waitFor(() => editorEl());
    typeAtEnd(ed, 'Grey, matte');
    expect(db.saveTaskNote).not.toHaveBeenCalled();
    await syncArrives({ deleted: true });
    await waitFor(() => expect(db.saveTaskNote).toHaveBeenCalledWith('task:t', '', 'Grey, matte'));
  });

  it('a failed note save keeps the note, and the next leave tries again', async () => {
    await open();
    const ed = await waitFor(() => editorEl());
    typeAtEnd(ed, 'Grey, matte');
    db.saveTaskNote.mockRejectedValueOnce(new Error('disk full'));
    await leaveNote();
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not save the note. Please try again.'));
    await new Promise(r => setTimeout(r, 20));
    expect(editorText(ed)).toBe('Grey, matte');
    await leaveNote();
    await waitFor(() => expect(db.saveTaskNote).toHaveBeenCalledTimes(2));
    expect(db.saveTaskNote).toHaveBeenLastCalledWith('task:t', '', 'Grey, matte');
  });
});
