import { describe, expect, it, vi, afterEach } from 'vitest';

// The History index on the real in-memory database. Each test takes a fresh
// copy of db/core so the shared index promise starts empty; pouchdb-find is
// loaded by initIndexes() itself, never at import.
async function freshCore() {
  vi.resetModules();
  return import('../src/lib/db/core');
}
const flush = () => new Promise(r => setTimeout(r, 0));

afterEach(() => { vi.restoreAllMocks(); });

describe('History index', () => {
  // First in the file: setup.ts gives each file a clean constructor, and any
  // initIndexes() below registers the plugin on it for good.
  it('pouchdb-find is not registered by importing the database', async () => {
    const core = await freshCore();
    expect((core.db as { find?: unknown }).find).toBeUndefined();
    await core.initIndexes();
    expect(typeof core.db.find).toBe('function');
  });

  it('getLogsForTask waits for index creation, then queries through the index', async () => {
    const core = await freshCore();
    await core.initIndexes();
    const fresh = await freshCore();
    let release!: () => void;
    const createIndex = vi.spyOn(fresh.db, 'createIndex').mockImplementation(
      () => new Promise(r => { release = () => r({ result: 'exists' } as PouchDB.Find.CreateIndexResponse<object>); }));
    const find = vi.spyOn(fresh.db, 'find');
    const logs = fresh.getLogsForTask('task:none');
    await flush(); await flush();
    expect(createIndex).toHaveBeenCalledTimes(1);
    expect(find).not.toHaveBeenCalled();
    release();
    expect(await logs).toEqual([]);
    // pouchdb-find rewrites the request in place ($eq selectors, use_index
    // as an array), so the recorded argument is its normalized form.
    expect(find).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(find.mock.calls[0][0])).toContain('idx-type-ref');
  });

  it('concurrent callers share one build', async () => {
    const core = await freshCore();
    await core.initIndexes();
    const fresh = await freshCore();
    const createIndex = vi.spyOn(fresh.db, 'createIndex');
    const a = fresh.initIndexes(), b = fresh.initIndexes();
    expect(a).toBe(b);
    await Promise.all([a, b, fresh.getLogsForTask('task:none')]);
    expect(createIndex).toHaveBeenCalledTimes(1);
  });

  it('a failed build resolves (History falls back) and the next call tries again', async () => {
    const core = await freshCore();
    await core.initIndexes();
    const fresh = await freshCore();
    const createIndex = vi.spyOn(fresh.db, 'createIndex').mockRejectedValueOnce(new Error('disk'));
    await expect(fresh.initIndexes()).resolves.toBeUndefined();
    await fresh.initIndexes();
    expect(createIndex).toHaveBeenCalledTimes(2);
    await fresh.initIndexes();
    expect(createIndex).toHaveBeenCalledTimes(2);
  });
});
