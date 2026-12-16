import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';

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
import { editorEl, editorText, typeAtEnd } from './editorDriver';

async function open(text: string) {
  getProjectNote.mockResolvedValue(text);
  const r = render(ProjectNote, { projectId: 'project:p', editor: MarkdownEditor, onLink: () => {} });
  await waitFor(() => expect(r.container.querySelector('.md-content')).toBeTruthy());
  const el = editorEl(r.container);
  const type = async (t: string) => { typeAtEnd(el, t); await Promise.resolve(); };
  const blur = () => r.container.querySelector('.project-note')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  return { ...r, el, type, blur, text: () => editorText(el) };
}
const settle = () => new Promise(r => setTimeout(r, 20));

beforeEach(() => { vi.clearAllMocks(); putProjectNote.mockReset().mockImplementation(async (_id: string, text: string) => text); });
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
    expect(putProjectNote).toHaveBeenLastCalledWith('project:p', 'ab', 'a');
    await n.type('c');
    await waitFor(() => expect(putProjectNote).toHaveBeenLastCalledWith('project:p', 'abc', 'ab'), { timeout: 4000 });
    await n.type('d'); await settle();
    n.unmount();
    expect(putProjectNote).toHaveBeenLastCalledWith('project:p', 'abcd', 'abc');
    expect(putProjectNote).toHaveBeenCalledTimes(3);
  }, 15_000); // waits out the real three-second pause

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
    expect(container.querySelector('.md-content')).toBeNull();
    unmount();
    expect(putProjectNote).not.toHaveBeenCalled();
  });

  it('what another device added is shown once the save merged it in', async () => {
    putProjectNote.mockResolvedValueOnce('one!\ntheirs');
    const n = await open('one');
    await n.type('!'); await settle();
    n.blur();
    await waitFor(() => expect(n.text()).toBe('one!\ntheirs'));
    n.blur();
    expect(putProjectNote).toHaveBeenCalledTimes(1);
  });

  it('text typed here never goes to a project switched to meanwhile', async () => {
    const n = await open('one');
    await n.type('!'); await settle();
    await n.rerender({ projectId: 'project:other' });
    n.blur();
    expect(putProjectNote).toHaveBeenLastCalledWith('project:p', 'one!', 'one');
  });

  it('a read that overlaps a save never brings the older text back', async () => {
    const n = await open('one');
    await n.type('!'); await settle();
    let saved!: (t: string) => void, read!: (t: string) => void;
    putProjectNote.mockImplementationOnce(() => new Promise(r => { saved = r; }));
    n.blur();
    getProjectNote.mockImplementationOnce(() => new Promise(r => { read = r; }));
    feed!();
    getProjectNote.mockResolvedValue('one!');
    saved('one!'); await settle();
    read('one'); await settle();
    expect(n.text()).toBe('one!');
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
