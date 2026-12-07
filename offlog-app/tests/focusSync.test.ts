import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import db, { getConflicts, getFocusRecord, scanConflicts, syncState } from '../src/lib/db';
import { FOCUS_CHANGED, loadFocusLock, saveFocusLock, storeFocusLock, today } from '../src/lib/focusLock';
import { startFocusSync } from '../src/lib/focusSync';

// Real replication with a second database as the other device, like
// replication.test.ts: who wins a split and what is left behind is the point.
const PouchDB = (globalThis as { PouchDB?: PouchDB.Static }).PouchDB!;
type Doc = { _id: string; _rev?: string; date: string; taskIds: string[]; updated_at?: string };
let peer: PouchDB.Database, n = 0;
const both = async () => { await PouchDB.replicate(db, peer); await PouchDB.replicate(peer, db); };
const mine = () => loadFocusLock()?.taskIds ?? [];
const pick = (...ids: string[]) => saveFocusLock(ids.length ? { date: today(), taskIds: ids } : null);
const recorded = (...ids: string[]) => vi.waitFor(async () => expect((await getFocusRecord())?.taskIds).toEqual(ids));
async function pickThere(ids: string[], over: Partial<Doc> = {}) {
  const cur = await peer.get<Doc>('meta:focus').catch(() => null);
  await peer.put({ ...cur, _id: 'meta:focus', type: 'meta', date: today(), taskIds: ids, updated_at: new Date().toISOString(), ...over } as Doc);
}
const onFail = vi.fn();

let started = false;
beforeEach(async () => {
  localStorage.clear();
  onFail.mockReset();
  peer = new PouchDB(`focus-peer-${n++}`, { adapter: 'memory' });
  if (!started) { started = true; await startFocusSync(onFail); }
  // Both devices start from the same empty day.
  pick();
  await recorded();
  await both();
});
afterEach(async () => { await peer.destroy(); vi.restoreAllMocks(); });

describe('Focus on two devices', () => {
  it('a pick here reaches the other, and one there shows up here', async () => {
    pick('task:a', 'task:b');
    await recorded('task:a', 'task:b');
    await both();
    expect((await peer.get<Doc>('meta:focus')).taskIds).toEqual(['task:a', 'task:b']);

    const heard = vi.fn();
    window.addEventListener(FOCUS_CHANGED, heard);
    await pickThere(['task:b', 'task:c']);
    await both();
    await vi.waitFor(() => expect(mine()).toEqual(['task:b', 'task:c']));
    expect(heard).toHaveBeenCalled();
    window.removeEventListener(FOCUS_CHANGED, heard);
  });

  it('a reset there clears it here', async () => {
    pick('task:a');
    await recorded('task:a');
    await both();
    await pickThere([]);
    await both();
    await vi.waitFor(() => expect(mine()).toEqual([]));
  });

  it.each([['there', '2999-01-01T00:00:00.000Z', ['task:there']], ['here', '2000-01-01T00:00:00.000Z', ['task:here']]])(
    'picked apart, the later one (%s) wins, with nothing to resolve', async (_w, at, won) => {
      await pickThere(['task:there'], { updated_at: at });
      pick('task:here');
      await recorded('task:here');
      await both();
      await vi.waitFor(() => expect(mine()).toEqual(won));
      await scanConflicts();
      expect(syncState.conflictCount).toBe(0);
      expect(await getConflicts()).toEqual([]);
      expect((await db.get<Doc & { _conflicts?: string[] }>('meta:focus', { conflicts: true }))._conflicts).toBeUndefined();
      await both();
      expect((await peer.get<Doc>('meta:focus')).taskIds).toEqual(won);
    });

  it('yesterday\'s pick from another device is not today\'s', async () => {
    pick('task:a');
    await recorded('task:a');
    await both();
    await pickThere(['task:old'], { date: '2020-01-01' });
    await both();
    await new Promise(r => setTimeout(r, 300));
    expect(mine()).toEqual(['task:a']);
  });

  it('a pick still being written is not undone by the one before it', async () => {
    const put = db.put.bind(db);
    let go!: () => void;
    const gate = new Promise<void>(r => { go = r; });
    const spy = vi.spyOn(db, 'put').mockImplementationOnce((async (...a: Parameters<typeof put>) => { await gate; return put(...a); }) as never);
    pick('task:a');
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    await db.put({ _id: 'space:noise', type: 'space' } as never); // any change wakes the feed
    await new Promise(r => setTimeout(r, 300));
    expect(mine()).toEqual(['task:a']);
    go();
    await recorded('task:a');
    await db.remove(await db.get('space:noise'));
  });

  it('a write that fails is reported', async () => {
    vi.spyOn(db, 'put').mockRejectedValueOnce(new Error('full'));
    pick('task:a');
    await vi.waitFor(() => expect(onFail).toHaveBeenCalledTimes(1));
  });

  it('a pick made today by an older version is shared on start', async () => {
    await pickThere(['task:old'], { date: '2020-01-01' });
    await both();
    storeFocusLock({ date: today(), taskIds: ['task:a'] });
    await startFocusSync(onFail);
    await recorded('task:a');
  });
});
