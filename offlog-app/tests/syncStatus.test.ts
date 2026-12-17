import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';

// SyncStatus serves both shells: the PC's Settings and ConflictsModal, and
// the phone's Sync page.
const h = vi.hoisted(() => ({
  syncState: { status: 'idle', lastSynced: null as string | null, error: null, lastErrorAt: null, conflictCount: 0, rejected: 0, hostHere: null as string | null, listeners: new Set<() => void>() },
  getConflicts: vi.fn(), resolveConflict: vi.fn(), confirmAction: vi.fn(), showError: vi.fn(),
}));
vi.mock('../src/lib/db', () => ({
  syncState: h.syncState,
  getConflicts: (...a: unknown[]) => h.getConflicts(...a),
  resolveConflict: (...a: unknown[]) => h.resolveConflict(...a),
  getCustomFieldDefs: async () => [{ id: 'f1', name: 'Cost' }],
  getDeviceLastSeen: async () => [],
}));
vi.mock('../src/lib/store', async () => {
  const { writable: w } = await import('svelte/store');
  return { showError: (...a: unknown[]) => h.showError(...a), projects: w([]), spaces: w([]) };
});
vi.mock('../src/lib/confirm', () => ({ confirmAction: (...a: unknown[]) => h.confirmAction(...a) }));

import { SyncStatus } from '../src/lib/shared/settings/syncStatus.svelte';
import ConflictsModal from '../src/lib/desktop/settings/ConflictsModal.svelte';
import type { ConflictInfo } from '../src/lib/db';

const conflict = {
  docId: 'task:a', label: 'Buy paint', type: 'task', differing: ['title'],
  versions: [
    { rev: '', isCurrent: true, isNewest: false, doc: { _rev: '3-a', source: 'Pixel', title: 'Buy paint' } },
    { rev: '3-b', isCurrent: false, isNewest: true, doc: { _rev: '3-b', source: 'PC', title: 'Buy paint now' } },
  ],
} as unknown as ConflictInfo;

let s: SyncStatus | null = null;
beforeEach(() => { vi.clearAllMocks(); h.syncState.lastSynced = null; h.syncState.hostHere = null; h.syncState.conflictCount = 0; h.confirmAction.mockResolvedValue(true); });
afterEach(() => { s?.stop(); s = null; cleanup(); });

describe('SyncStatus', () => {
  it('follows the computer-here state and tells the shell whether a sync finished', () => {
    const onChange = vi.fn();
    s = new SyncStatus({ onChange });
    h.syncState.hostHere = 'blocked';
    h.syncState.listeners.forEach(f => f());
    expect(s.hostHere).toBe('blocked');
    expect(onChange).toHaveBeenLastCalledWith(false);
    h.syncState.lastSynced = '2026-12-01T10:00:00.000Z';
    h.syncState.listeners.forEach(f => f());
    expect(onChange).toHaveBeenLastCalledWith(true);
    s.stop();
    expect(h.syncState.listeners.size).toBe(0);
  });

  it('loads the conflicts once per new count, even when the load fails', async () => {
    s = new SyncStatus();
    h.getConflicts.mockRejectedValue(new Error('x'));
    s.loadConflictsIfDue();
    expect(h.getConflicts).not.toHaveBeenCalled();
    s.conflictCount = 2;
    s.loadConflictsIfDue();
    await vi.waitFor(() => expect(s!.loadingConflicts).toBe(false));
    s.loadConflictsIfDue();
    expect(h.getConflicts).toHaveBeenCalledTimes(1);
    expect(h.showError).toHaveBeenCalledWith('Could not load sync conflicts. Please try again.');
  });

  it('resolve keeps the picked version and says when none are left', async () => {
    s = new SyncStatus();
    h.getConflicts.mockResolvedValueOnce([conflict]).mockResolvedValueOnce([]);
    expect(await s.resolve(conflict, conflict.versions[1])).toBe(false);
    expect(h.resolveConflict).toHaveBeenCalledWith('task:a', 'other', '3-b', ['3-a', '3-b']);
    expect(await s.resolve(conflict, conflict.versions[0])).toBe(true);
    expect(h.resolveConflict).toHaveBeenLastCalledWith('task:a', 'current', '', ['3-a', '3-b']);
  });

  it('resolve asks first, and a failure says so without closing', async () => {
    s = new SyncStatus();
    h.confirmAction.mockResolvedValueOnce(false);
    expect(await s.resolve(conflict, conflict.versions[0])).toBe(false);
    expect(h.resolveConflict).not.toHaveBeenCalled();
    h.resolveConflict.mockRejectedValueOnce(new Error('x'));
    expect(await s.resolve(conflict, conflict.versions[0])).toBe(false);
    expect(h.showError).toHaveBeenLastCalledWith('Could not resolve conflict. Please try again.');
    const changed = Object.assign(new Error('Changed on another device.'), { name: 'ConflictChangedError' });
    h.resolveConflict.mockRejectedValueOnce(changed);
    h.getConflicts.mockResolvedValueOnce([]);
    expect(await s.resolve(conflict, conflict.versions[0])).toBe(false);
    expect(h.showError).toHaveBeenLastCalledWith('Changed on another device.');
    expect(h.getConflicts).toHaveBeenCalledTimes(1);
  });
});

describe('PC ConflictsModal', () => {
  it('closes once the last conflict is resolved, and stays open while one is left', async () => {
    const onresolve = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const r = render(ConflictsModal, { open: true, conflictList: [conflict], loadingConflicts: false, conflictCount: 1, conflictFieldNames: {}, deviceName: 'PC', onrefresh: async () => {}, onresolve });
    // An outroing dialog is inert until its exit has played.
    const closing = (el: Element | null): boolean => !!el && ((el as HTMLElement).inert || closing(el.parentElement));
    const dialog = () => r.getByRole('dialog', { name: 'Resolve conflicts' });
    const keep = () => r.getAllByRole('button', { name: /^Keep this/ })[1];
    await fireEvent.click(keep());
    await waitFor(() => expect(onresolve).toHaveBeenCalledWith(conflict, conflict.versions[1]));
    flushSync();
    expect(closing(dialog())).toBe(false);
    await fireEvent.click(keep());
    await waitFor(() => expect(closing(dialog())).toBe(true));
  });
});
