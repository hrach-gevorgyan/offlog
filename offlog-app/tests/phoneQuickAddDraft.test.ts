import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/svelte';
import type { ProjectDoc } from '../src/lib/types';

// Phone Quick add: the whole draft outlives the phone layout and an Android
// restart, the open project vanishing stops it, and a blocked reminder is named.
const createTask = vi.fn();
vi.mock('../src/lib/db', () => ({
  createTask: (...a: unknown[]) => createTask(...a),
  findTasksByTitleInProject: async () => [],
  ensureFreshTagColor: async () => {},
  getAllTags: async () => [],
  getTagColorOverrides: async () => ({}),
}));
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return {
    showError: vi.fn(), reloadTasks: vi.fn(async () => {}), modalOpen: w(false),
    spaces: w([{ _id: 'space:w', name: 'Work', color: '#3b82f6', position: 0 }]),
    projects: w([]),
  };
});
vi.mock('../src/lib/notifications', async () => {
  const { writable: w } = await import('svelte/store');
  return { permissionState: w('granted'), requestPermission: vi.fn(async () => 'granted') };
});
vi.mock('../src/lib/phone/nav', async (orig) => {
  const { writable: w } = await import('svelte/store');
  return { ...(await orig<typeof import('../src/lib/phone/nav')>()), isPhone: w(true) };
});

import QuickAddSheet from '../src/lib/phone/QuickAddSheet.svelte';
import { projects } from '../src/lib/store';
import { permissionState, requestPermission } from '../src/lib/notifications';
import { isPhone, toast, takeQueuedAdd } from '../src/lib/phone/nav';
import { keepForPhoneLayout, takeRestoredDraft } from '../src/lib/phone/reopen';
import { get, type Writable } from 'svelte/store';

const proj = (id: string, name: string, cols: string[]) => ({
  _id: id, type: 'project', space_id: 'space:w', name, position: 0, default_view: 'kanban',
  columns: cols.map(c => ({ id: c, name: c })), updated_at: '', source: '',
}) as ProjectDoc;
const Q = proj('project:q', 'Q4 Sprint', ['col:q1', 'col:q2']);
const F = proj('project:f', 'Fitness Tracker', ['col:f1', 'col:f2']);
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d; };
const phone = isPhone as unknown as Writable<boolean>;

async function type(getByLabelText: (s: string) => HTMLElement, text: string) {
  await fireEvent.input(getByLabelText('Task title'), { target: { value: text } });
}

beforeEach(async () => {
  await new Promise(r => setTimeout(r, 20));
  (projects as Writable<ProjectDoc[]>).set([Q, F]);
  phone.set(true);
  (permissionState as Writable<string>).set('granted');
  vi.mocked(requestPermission).mockClear();
  createTask.mockReset().mockResolvedValue({ _id: 'task:new', title: 'x' });
  toast.set(null);
  takeQueuedAdd(); takeRestoredDraft();
  localStorage.clear();
});

describe('the draft outlives the phone layout', () => {
  it('unfolding keeps text, choices and where it was opened, and the next phone layout opens it again', async () => {
    const a = render(QuickAddSheet, { props: { projectId: 'project:f', columnId: 'col:f2' } });
    await type(a.getByLabelText, 'Stretch');
    await fireEvent.click(a.getByLabelText('Priority: not set'));
    await fireEvent.click(a.getByRole('button', { name: /^High/ }));
    phone.set(false);
    a.unmount();
    expect(takeQueuedAdd()).toBeTruthy();
    phone.set(true);
    const b = render(QuickAddSheet);
    expect((b.getByLabelText('Task title') as HTMLTextAreaElement).value).toBe('Stretch');
    expect(b.getByLabelText('Project: Fitness Tracker')).toBeTruthy();
    await fireEvent.click(b.getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:f', 'space:w', 'col:f2', 'Stretch', expect.objectContaining({ priority: 3 })));
  });

  it('closing it, or leaving the phone layout empty, keeps nothing', async () => {
    const a = render(QuickAddSheet);
    phone.set(false);
    a.unmount();
    expect(takeQueuedAdd()).toBeNull();
    phone.set(true);
    const b = render(QuickAddSheet);
    await type(b.getByLabelText, 'Gone');
    b.unmount();
    expect(takeRestoredDraft()).toBeNull();
  });

  it('a draft put back after Android restarted the app has its note, tags, date and reminder', async () => {
    const at = new Date(tomorrow().setHours(9, 0, 0, 0)).toISOString();
    keepForPhoneLayout({ text: 'Call bank', body: 'ask about fees', pickedDue: null, pickedReminder: at, addedTags: ['money'], from: { projectId: 'project:q', columnId: 'col:q2', dueDate: null } });
    takeQueuedAdd();
    const { getByLabelText } = render(QuickAddSheet);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:q', 'space:w', 'col:q2', 'Call bank', {
      priority: undefined, due_date: null, reminder_at: at, tags: ['money'], body: 'ask about fees',
    }));
  });
});

describe('the open project deleted on another device', () => {
  it('shows No project and opens the list instead of switching to another project', async () => {
    const { getByLabelText, getByRole, findByRole } = render(QuickAddSheet, { props: { projectId: 'project:q' } });
    await type(getByLabelText, 'Plan');
    (projects as Writable<ProjectDoc[]>).set([F]);
    await waitFor(() => expect(getByLabelText('Project: none')).toBeTruthy());
    expect(await findByRole('group', { name: 'Project' })).toBeTruthy();
    await fireEvent.keyDown(getByLabelText('Task title'), { key: 'Enter' });
    await new Promise(r => setTimeout(r, 20));
    expect(createTask).not.toHaveBeenCalled();
    await fireEvent.click(getByRole('button', { name: /Fitness Tracker/ }));
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith('project:f', 'space:w', 'col:f1', 'Plan', expect.anything()));
  });
});

describe('a reminder Android is blocking', () => {
  it('the added message says so and offers Allow', async () => {
    (permissionState as Writable<string>).set('denied');
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Call bank');
    await fireEvent.click(getByLabelText('Reminder: none'));
    await fireEvent.click(getByRole('button', { name: /^Tomorrow / }));
    await fireEvent.click(getByRole('button', { name: /^Remind me tomorrow, / }));
    await findByLabelText(/^Reminder: Tomorrow, /);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(get(toast)?.text).toBe("Added to Q4 Sprint. Android is blocking reminders, so this one won't pop up."));
    get(toast)!.action!.run();
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it('with reminders allowed the message is the plain one', async () => {
    const { getByLabelText, getByRole, findByLabelText } = render(QuickAddSheet);
    await type(getByLabelText, 'Call bank');
    await fireEvent.click(getByLabelText('Reminder: none'));
    await fireEvent.click(getByRole('button', { name: /^Tomorrow / }));
    await fireEvent.click(getByRole('button', { name: /^Remind me tomorrow, / }));
    await findByLabelText(/^Reminder: Tomorrow, /);
    await fireEvent.click(getByLabelText('Add'));
    await waitFor(() => expect(get(toast)?.text).toBe('Added to Q4 Sprint'));
    expect(get(toast)!.action).toBeUndefined();
  });
});
