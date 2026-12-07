import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';
import { EditorView } from '@codemirror/view';

const getProjectNote = vi.fn();
const putProjectNote = vi.fn();
let feed: (() => void) | null = null;
vi.mock('../src/lib/db', () => ({
  getProjectNote: (...a: unknown[]) => getProjectNote(...a),
  putProjectNote: (...a: unknown[]) => putProjectNote(...a),
  subscribe: (cb: () => void) => { feed = cb; return () => { feed = null; }; },
}));
vi.mock('../src/lib/store', () => ({ showError: vi.fn() }));

import ProjectNote from '../src/lib/shared/ProjectNote.svelte';
import MarkdownEditor from '../src/lib/shared/MarkdownEditor.svelte';
import { showError } from '../src/lib/store';

async function open(text: string) {
  getProjectNote.mockResolvedValue(text);
  const r = render(ProjectNote, { projectId: 'project:p', editor: MarkdownEditor, onLink: () => {} });
  await waitFor(() => expect(r.container.querySelector('.cm-editor')).toBeTruthy());
  const view = EditorView.findFromDOM(r.container.querySelector('.cm-editor') as HTMLElement)!;
  const type = async (t: string) => { view.dispatch({ changes: { from: view.state.doc.length, insert: t } }); await Promise.resolve(); };
  const blur = () => r.container.querySelector('.project-note')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  return { ...r, view, type, blur, text: () => view.state.doc.toString() };
}
const settle = () => new Promise(r => setTimeout(r, 20));

beforeEach(() => { vi.clearAllMocks(); putProjectNote.mockReset().mockResolvedValue(undefined); });
afterEach(() => { vi.useRealTimers(); cleanup(); });

describe('ProjectNote', () => {
  it('shows the stored note and saves nothing on its own', async () => {
    const n = await open('wifi: 1234');
    expect(n.text()).toBe('wifi: 1234');
    n.blur();
    n.unmount();
    expect(putProjectNote).not.toHaveBeenCalled();
  });

  it('saves on leaving the field, on closing, and after a pause', async () => {
    const n = await open('a');
    await n.type('b'); await settle();
    n.blur();
    expect(putProjectNote).toHaveBeenLastCalledWith('project:p', 'ab');
    await n.type('c');
    await waitFor(() => expect(putProjectNote).toHaveBeenLastCalledWith('project:p', 'abc'), { timeout: 4000 });
    await n.type('d'); await settle();
    n.unmount();
    expect(putProjectNote).toHaveBeenLastCalledWith('project:p', 'abcd');
    expect(putProjectNote).toHaveBeenCalledTimes(3);
  });

  it('a failed save says so, keeps the text and is retried', async () => {
    putProjectNote.mockRejectedValueOnce(new Error('full'));
    const n = await open('');
    await n.type('x'); await settle();
    n.blur();
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not save the notes. Please try again.'));
    feed!(); await settle();
    expect(n.text()).toBe('x');
    n.blur();
    expect(putProjectNote).toHaveBeenCalledTimes(2);
  });

  it('a note that cannot be read offers no editor, so nothing can replace it', async () => {
    getProjectNote.mockRejectedValue(new Error('db'));
    const { container, unmount } = render(ProjectNote, { projectId: 'project:p', editor: MarkdownEditor, onLink: () => {} });
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not open the notes. Please try again.'));
    expect(container.querySelector('.cm-editor')).toBeNull();
    unmount();
    expect(putProjectNote).not.toHaveBeenCalled();
  });

  it('an edit from another device shows, but never over unsaved typing', async () => {
    const n = await open('one');
    getProjectNote.mockResolvedValue('two');
    feed!();
    await waitFor(() => expect(n.text()).toBe('two'));
    await n.type('!'); await settle();
    getProjectNote.mockResolvedValue('three');
    feed!(); await settle();
    expect(n.text()).toBe('two!');
  });
});
