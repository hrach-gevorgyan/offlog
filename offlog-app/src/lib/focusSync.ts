// Today's Focus on every device. The shared record (db meta:focus) is the
// truth; focusLock.ts's localStorage copy is what the views read.
import { getFocusRecord, putFocusRecord, subscribe } from './db';
import { FOCUS_CHANGED, loadFocusLock, storeFocusLock, today, whenFocusSaved, type FocusLock } from './focusLock';

// While a pick made here is being written, the record still holds the one
// before it, which must not be taken for news.
let writing = 0;

async function adopt(): Promise<void> {
  if (writing) return;
  const rec = await getFocusRecord();
  if (writing || !rec || rec.date !== today()) return;
  const mine = loadFocusLock()?.taskIds ?? [];
  if (mine.length === rec.taskIds.length && mine.every((id, i) => id === rec.taskIds[i])) return;
  storeFocusLock(rec.taskIds.length ? rec : null);
  window.dispatchEvent(new Event(FOCUS_CHANGED));
}

// onFail: a pick that could not be written to the shared record.
export async function startFocusSync(onFail: () => void): Promise<void> {
  const send = async (lock: FocusLock | null) => {
    writing++;
    try { await putFocusRecord({ date: today(), taskIds: lock?.taskIds ?? [] }); }
    catch { onFail(); }
    finally { writing--; }
  };
  whenFocusSaved(lock => { send(lock); });
  subscribe(() => { adopt().catch(() => {}); });
  try {
    const rec = await getFocusRecord();
    const mine = loadFocusLock();
    // Picked today by a version that did not share it yet.
    if (rec?.date !== today()) { if (mine) await send(mine); }
    else await adopt();
  } catch { /* this device keeps its own; the next change tries again */ }
}
