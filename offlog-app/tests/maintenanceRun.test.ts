import { beforeEach, describe, expect, it, vi } from 'vitest';

// One Check and repair run, shared by the PC's dialog and the phone's sheet.
const h = vi.hoisted(() => ({ run: vi.fn(), showError: vi.fn() }));
vi.mock('../src/lib/db', () => ({ runMaintenanceSteps: (...a: unknown[]) => h.run(...a) }));
vi.mock('../src/lib/store', () => ({ showError: (...a: unknown[]) => h.showError(...a) }));

import { MaintenanceRun } from '../src/lib/shared/settings/maintenanceRun.svelte';

const issues = [{ type: 'orphaned_task', docId: 'task:x', description: 'x' }];
type Opts = { confirmRepair: (i: unknown[]) => Promise<boolean>; isCancelled: () => boolean };

beforeEach(() => vi.clearAllMocks());

describe('MaintenanceRun', () => {
  it('keeps what was found before asking, passes the answer on, and reports the finish', async () => {
    const onfinished = vi.fn(async () => {});
    let seenFound: unknown[] = [];
    const m: MaintenanceRun = new MaintenanceRun({
      confirmRepair: async () => { seenFound = m.foundIssues; return false; },
      onfinished,
    });
    h.run.mockImplementationOnce(async (onStep: (r: unknown) => void, opts: Opts) => {
      onStep({ key: 'check', status: 'done', note: '1 problem found' });
      const ok = await opts.confirmRepair(issues);
      onStep({ key: 'repair', status: ok ? 'done' : 'skipped', note: '' });
      return { remainingIssues: issues, cancelled: false };
    });
    await m.run();
    expect(seenFound).toEqual(issues);
    expect(m.steps.find(s => s.key === 'repair')?.status).toBe('skipped');
    expect(m.remainingIssues).toEqual(issues);
    expect(onfinished).toHaveBeenCalledTimes(1);
    expect(m.running).toBe(false);
  });

  it('Cancel is seen between steps and cleared after the run', async () => {
    const m = new MaintenanceRun({ confirmRepair: async () => true, onfinished: async () => {} });
    let seen = false;
    h.run.mockImplementationOnce(async (_: unknown, opts: Opts) => {
      m.cancel();
      seen = opts.isCancelled();
      return { remainingIssues: [], cancelled: true };
    });
    await m.run();
    expect(seen).toBe(true);
    expect(m.cancelled).toBe(false);
  });

  it('a failed run marks the running step and says so, without reporting a finish', async () => {
    const onfinished = vi.fn(async () => {});
    const m = new MaintenanceRun({ confirmRepair: async () => true, onfinished });
    h.run.mockImplementationOnce(async (onStep: (r: unknown) => void) => {
      onStep({ key: 'history', status: 'running', note: '' });
      throw new Error('x');
    });
    await m.run();
    expect(m.steps.find(s => s.key === 'history')).toMatchObject({ status: 'error', note: 'Could not finish. Please try again.' });
    expect(h.showError).toHaveBeenCalledWith('Could not finish Check and repair. Please try again.');
    expect(onfinished).not.toHaveBeenCalled();
    expect(m.running).toBe(false);
  });
});
