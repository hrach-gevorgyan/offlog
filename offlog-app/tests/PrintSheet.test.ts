import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';
import PrintSheet from '../src/lib/desktop/PrintSheet.svelte';
import { printGroups } from '../src/lib/desktop/printGroups';

const project = { _id: 'project:p', name: 'House', columns: [{ id: 'a', name: 'To do' }, { id: 'b', name: 'Doing' }, { id: 'c', name: 'Done' }] } as ProjectDoc;
const task = (id: string, column_id: string, over: Partial<TaskDoc> = {}) => ({ _id: id, title: id, column_id, priority: 1, due_date: null, tags: [], ...over }) as TaskDoc;

describe('printGroups', () => {
  it('lists open tasks under their statuses, in the order given, without done or empty ones', () => {
    expect(printGroups(project, [task('2', 'a'), task('1', 'a'), task('x', 'c')]).map(g => [g.name, g.tasks.map(t => t._id)])).toEqual([['To do', ['2', '1']]]);
  });
  it('a one-status project prints that status', () => {
    expect(printGroups({ ...project, columns: [{ id: 'a', name: 'All' }] }, [task('1', 'a')])).toHaveLength(1);
  });
});

describe('PrintSheet', () => {
  const print = vi.fn();
  beforeEach(() => { print.mockReset(); vi.stubGlobal('print', print); window.print = print; document.title = 'Offlog'; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('opens the print window once drawn, named after the project, and puts everything back after', async () => {
    const close = vi.fn();
    let drawn = '';
    print.mockImplementation(() => { drawn = document.querySelector('.print-sheet')!.textContent!; });
    const { unmount } = render(PrintSheet, { props: { project, spaceName: 'Home', tasks: [
      task('Buy <b>paint</b>', 'a', { due_date: '2030-10-09', priority: 3, checklist: [{ text: 'White', done: true }, { text: 'Blue', done: false }] }), task('Finished', 'c')] }, events: { close } } as never);
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    for (const s of ['House', 'Home', 'To do', 'Buy <b>paint</b>', 'Wed 9 Oct 2030', 'High', 'White', 'Blue']) expect(drawn).toContain(s);
    expect(drawn).not.toContain('Finished');
    expect(document.querySelectorAll('.print-sheet .steps .done')).toHaveLength(1);
    expect(document.title).toBe('House');
    expect(document.body.classList.contains('printing')).toBe(true);
    window.dispatchEvent(new Event('afterprint'));
    expect(close).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.title).toBe('Offlog');
    expect(document.body.classList.contains('printing')).toBe(false);
    expect(document.querySelector('.print-sheet')).toBeNull();
  });
});
