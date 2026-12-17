import { beforeEach, describe, expect, it, vi } from 'vitest';

// "Copy diagnostics" is pasted into public bug reports: it may say what state
// Offlog is in, never what the person keeps in it.
const pc = vi.hoisted(() => ({ on: false, invoke: vi.fn() }));
vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return { ...actual, isTauri: () => pc.on, invokeTauri: (cmd: string) => pc.invoke(cmd) };
});
import { createProject, createTask, updateTask, seedIfEmpty, syncState } from '../src/lib/db';
import { collectDiagnostics, noteError } from '../src/lib/diagnostics';
import { showError } from '../src/lib/store';

beforeEach(() => { localStorage.removeItem('offlog_recent_errors'); pc.on = false; pc.invoke.mockReset(); });

describe('Copy diagnostics', () => {
  it('counts tasks without naming them, and keeps no names or addresses from errors', async () => {
    await seedIfEmpty();
    const p = await createProject('space:unsorted', 'Divorce papers');
    const t = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'Call the lawyer about custody');
    await updateTask(t._id!, { body: 'private note text', tags: ['health'] });
    showError('Could not delete "Call the lawyer". Please try again.');
    noteError('Sync failed at http://192.168.1.50:5984/offlog-e-abc with user offlog');
    syncState.error = 'Something unexpected stopped sync (fetch https://my.server.example/db).';
    const text = await collectDiagnostics();
    syncState.error = null;
    for (const secret of ['Divorce', 'lawyer', 'custody', 'private note', 'health', '192.168', 'my.server.example']) expect(text).not.toContain(secret);
    expect(text).toMatch(/Tasks: \d+ active/);
    expect(text).toContain('Could not delete "…". Please try again.');
    expect(text).toContain('<address>');
  });

  it('keeps only the last 40 errors', () => {
    for (let i = 0; i < 45; i++) noteError(`error ${i}`);
    const kept = JSON.parse(localStorage.getItem('offlog_recent_errors')!);
    expect(kept).toHaveLength(40);
    expect(kept.at(-1).msg).toBe('error 44');
  });

  it('on the PC adds the end of the log and the engine crashes kept here', async () => {
    pc.on = true;
    pc.invoke.mockResolvedValue({ log_tail: 'sync_host: NyxDB ready on port 5984', crash_times: [Date.UTC(2026, 11, 1)] });
    const text = await collectDiagnostics();
    expect(pc.invoke).toHaveBeenCalledWith('get_diagnostics');
    expect(text).toContain('Engine crashes kept on this PC: 1 (last 2026-12-01');
    expect(text).toContain('NyxDB ready on port 5984');
  });
});
