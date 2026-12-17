import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import db, { subscribe, storageState } from '../src/lib/db';
import { noteStorageError, bulkWrite } from '../src/lib/db/core';
import StorageLost from '../src/lib/app/StorageLost.svelte';

// One aborted write (a full disk) closes IndexedDB for good: every later
// action failed with "Please try again" and Agenda claimed there were no
// tasks. The app now says once what happened and offers Restart.
afterEach(() => { cleanup(); storageState.lost = false; vi.restoreAllMocks(); });
const closing = () => new DOMException("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.", 'InvalidStateError');

describe('storage closed for good', () => {
  it('an ordinary failure says nothing extra', () => {
    noteStorageError(new Error('conflict'));
    noteStorageError(null);
    expect(storageState.lost).toBe(false);
  });

  it('a closed database brings up one lasting message with Restart', async () => {
    const { getByRole } = render(StorageLost);
    noteStorageError(closing());
    await tick();
    expect(getByRole('alert').textContent).toMatch(/Restart Offlog/);
    expect(getByRole('button', { name: 'Restart' })).toBeTruthy();
  });

  it('is noticed from a failed write', async () => {
    vi.spyOn(db, 'bulkDocs').mockRejectedValueOnce(closing());
    await expect(bulkWrite([{ _id: 'task:x' }])).rejects.toBeTruthy();
    expect(storageState.lost).toBe(true);
  });

  it('is noticed from the change feed dying', async () => {
    let fail: ((e: unknown) => void) | undefined;
    const feed = { on(ev: string, cb: (e: unknown) => void) { if (ev === 'error') fail = cb; return feed; }, cancel() {} };
    vi.spyOn(db, 'changes').mockReturnValue(feed as never);
    const stop = subscribe(() => {});
    fail!(closing());
    expect(storageState.lost).toBe(true);
    stop();
  });
});
