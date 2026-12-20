// PouchDB core is loaded as a UMD global via index.html <script src="/pouchdb.js">.
// That bundle is core-only: pouchdb-find must be registered as a plugin on the
// global constructor (initIndexes() does it), or createIndex() and find() are
// missing.
/// <reference types="pouchdb" />
/// <reference types="pouchdb-find" />
import { getDeviceName, getDeviceId } from '../../config';
import type { TaskDoc, Source } from '../types';

// Shared substrate for the db/ modules: the PouchDB instance, indexes, the
// task cache, small helpers, the changelog, the per-task write queue and the
// live change feed. Imports nothing from its siblings, so the dependency
// order stays core <- entities <- {sync, tags, stats, maintenance}.
// Several members below are exported only so the sibling modules can reach
// them; ../db.ts's barrel deliberately does not re-export those, keeping the
// public surface of './db' exactly what it was before the split.

// Read at every write, never cached at import: the device's real name
// arrives after start-up (initDeviceName) and a rename in Settings applies
// at once.
export function currentSource(): Source { return getDeviceName(); }
const SOURCE_ID: string = getDeviceId();
// auto_compaction discards superseded revision bodies as soon as a new
// revision lands. Without it PouchDB keeps every historical revision
// forever, and deleting a 10MB attachment frees zero disk space because the
// previous revision still references the blob. Local-only: it does not
// affect the sync remote's history, so replication semantics are unchanged.
// It only applies going forward — clearing already-accumulated revisions on
// an existing database is the manual Settings → Maintenance compaction.
export const db = new PouchDB('offlog', { auto_compaction: true });

// ── Indexes ───────────────────────────────────────────────────────────────────
// One Mango index, for getLogsForTask: log docs are never cached in memory
// and outnumber tasks several times over, so History scans would grow with
// the whole changelog. Task reads go through the task cache instead.
// _design/idx-type-project, which older versions create, is left in place:
// design docs replicate, so deleting it here would ping-pong with any device
// still on an older version. Nothing queries it, and an unqueried Mango index
// is never rebuilt.
// Never awaited at startup: createIndex() ends with a query that brings the
// index up to date, which after a big first sync means processing every doc
// written since the last start. The store builds it once the first screen is
// up; getLogsForTask() awaits it itself. pouchdb-find is fetched here, not
// at import, so it stays out of the startup bundle.
// Concurrent callers share one promise. It never rejects: on failure it
// resolves (callers fall back to allDocs) and forgets itself, so the next
// call tries again.
let _indexesReady: Promise<void> | null = null;
let _findRegistered = false;
export function initIndexes(): Promise<void> {
  if (_indexesReady) return _indexesReady;
  const ready: Promise<void> = buildIndexes().catch(() => {
    if (_indexesReady === ready) _indexesReady = null;
  });
  _indexesReady = ready;
  return ready;
}
async function buildIndexes(): Promise<void> {
  if (!_findRegistered) {
    PouchDB.plugin((await import('pouchdb-find')).default);
    _findRegistered = true;
  }
  // `ddoc` names the design doc the index lives in -- a real pouchdb-find
  // option missing from @types/pouchdb-find's CreateIndexOptions, hence
  // the cast. Don't drop it: without an explicit ddoc each index gets its
  // own generated design doc, slower to query and churnier on replication.
  await db.createIndex({ index: { fields: ['type', 'ref'] }, ddoc: 'idx-type-ref' } as PouchDB.Find.CreateIndexOptions);
}

// ── In-memory task cache ──────────────────────────────────────────────────────
// Cross-cutting reads (search, agenda, dashboard, tags) all need every task
// in the database, not just one project's — an index can't reduce that to
// less than a full scan. Caching the full task list avoids re-reading and
// re-parsing every task doc from IndexedDB on every keystroke/search/reload.
// Invalidated centrally in subscribe() below, the single point through which
// every local write and every incoming sync change already flows.
let _taskCache: TaskDoc[] | null = null;
let _taskCacheSeq: string | number | null = null;
let _taskCacheStale = false;
// Bumped by every invalidation. A reload or catch-up only clears the stale
// flag if no invalidation landed while it was awaiting, or a write made
// during the read would be marked as seen without being in the cache.
let _taskCacheGen = 0;

// Past this many pending changes, catching up one doc at a time costs more
// than re-reading the table -- a first sync or a wipeAndReseed lands here.
const CATCHUP_LIMIT = 500;

async function fullReload(): Promise<TaskDoc[]> {
  // The sequence FIRST, then the documents -- never concurrently. This
  // number is where the next catchUp() resumes, so it has to be a lower
  // bound on what the cache actually contains. Read together, a write
  // landing between them (a sync change arrives at any time) would be
  // included in update_seq but missing from the rows, and catchUp() would
  // resume past it: the cache keeps a stale copy of that task until
  // something forces another full reload, which normally never happens.
  // Taken first, the worst case is replaying a change the rows already
  // have, which just re-sets the same doc.
  const gen = _taskCacheGen;
  const info = await db.info();
  const r = await db.allDocs<TaskDoc>({ startkey: 'task:', endkey: 'task:￰', include_docs: true });
  _taskCache = r.rows.map(r => r.doc!);
  _taskCacheSeq = info.update_seq;
  _taskCacheStale = gen !== _taskCacheGen;
  return _taskCache;
}

// Returns false when it declines, so the caller falls back to a full reload.
async function catchUp(cache: TaskDoc[]): Promise<boolean> {
  const gen = _taskCacheGen;
  const res = await db.changes<TaskDoc>({ since: _taskCacheSeq ?? 0, include_docs: true, limit: CATCHUP_LIMIT + 1 });
  if (res.results.length > CATCHUP_LIMIT) return false;

  const byId = new Map(cache.map(t => [t._id!, t]));
  for (const change of res.results) {
    if (!change.id.startsWith('task:')) continue;
    if (change.deleted) { byId.delete(change.id); continue; }
    // A doc arriving without include_docs would silently drop an update, so
    // decline rather than let the cache drift out of sync with the database.
    if (!change.doc) return false;
    byId.set(change.id, change.doc);
  }
  _taskCache = [...byId.values()];
  _taskCacheSeq = res.last_seq;
  _taskCacheStale = gen !== _taskCacheGen;
  return true;
}

async function refreshTaskCache(): Promise<TaskDoc[]> {
  // Stale, not empty: catch the cache up from the change feed instead of
  // re-reading every task. Every task write calls invalidateTaskCache(), so
  // dropping the table wholesale meant one edit cost the next read a full
  // rebuild -- measured at 139ms against 20,000 tasks, versus 1ms warm.
  if (_taskCache && _taskCacheSeq !== null && await catchUp(_taskCache)) return _taskCache;
  return fullReload();
}

// Callers arriving while a refresh runs share it, so a burst of reads opens
// one change feed, not one each. Only while no invalidation has landed since
// it started: a caller whose write came later needs a read that begins after it.
let _refresh: { gen: number; p: Promise<TaskDoc[]> } | null = null;

export async function getAllTasksRaw(): Promise<TaskDoc[]> {
  if (_taskCache && !_taskCacheStale) return _taskCache;
  if (_refresh && _refresh.gen === _taskCacheGen) return _refresh.p;
  const p: Promise<TaskDoc[]> = refreshTaskCache().finally(() => { if (_refresh?.p === p) _refresh = null; });
  _refresh = { gen: _taskCacheGen, p };
  return p;
}

// Marks the cache stale rather than discarding it. The guarantee callers rely
// on is unchanged -- the next getAllTasksRaw() reflects every write made
// before it -- but the catch-up above makes that cost proportional to what
// changed, not to how much data exists.
export function invalidateTaskCache(): void { _taskCacheStale = true; _taskCacheGen++; }

// bulkDocs never throws for a document it could not write; it reports it in
// the result array. User actions go through this so a partial failure
// surfaces (and the task cache is dropped, since part of the batch landed).
export async function bulkWrite(docs: object[]): Promise<void> {
  const res = await db.bulkDocs(docs as never[]).catch((e: unknown) => { noteStorageError(e); throw e; });
  const failed = res.filter(r => 'error' in r && r.error).length;
  if (failed) {
    invalidateTaskCache();
    throw new Error(`${failed} of ${docs.length} changes could not be saved`);
  }
}

// The other versions each doc holds from an unsettled sync conflict.
export async function conflictRevs(ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const res = await db.allDocs({ keys: ids, conflicts: true, include_docs: true });
  for (const row of res.rows) {
    const revs = 'doc' in row ? (row.doc as { _conflicts?: string[] } | null | undefined)?._conflicts : undefined;
    if (revs?.length) out.set(row.key, revs);
  }
  return out;
}

// A permanent delete as deletions of every version: removing only the winner
// lets a conflict's other version take its place, alive again.
export async function everyVersion(docs: { _id?: string; _rev?: string }[]): Promise<{ _id: string; _rev: string; _deleted: true }[]> {
  const others = await conflictRevs(docs.map(d => d._id!));
  return docs.flatMap(d => [d._rev!, ...(others.get(d._id!) ?? [])].map(rev => ({ _id: d._id!, _rev: rev, _deleted: true as const })));
}

// ── Helpers ───────────────────────────────────────────────────────────────────

export function now() { return new Date().toISOString(); }
export function nanoid(len = 8) { return Math.random().toString(36).slice(2, 2 + len); }

// localDateStr lives in utils.ts to avoid a circular import. It is the
// local-calendar-date convention due_date is stored in everywhere.

export function posBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) return 1024;
  if (before === null) return (after as number) / 2;
  if (after === null) return before + 1024;
  return (before + after) / 2;
}

// Shared by KanbanBoard.svelte's HTML5-drag and touch-drag paths, which both
// need the same neighbor selection to decide where a dropped card lands.
// Kept a pure function so it's testable without simulating drag events.
export function computeDropPosition(colTasks: { position: number }[], dragOverIndex: number | null): number {
  if (dragOverIndex === null) {
    const last = colTasks.at(-1);
    return last ? last.position + 1024 : 1024;
  }
  const before = dragOverIndex > 0 ? colTasks[dragOverIndex - 1]?.position ?? null : null;
  const after = colTasks[dragOverIndex]?.position ?? null;
  return posBetween(before, after);
}

// A column shows pinned cards first, so the cards beside a drop point can
// belong to the other group, whose positions say nothing about this one's
// order. Neighbours come only from the dragged card's own group (itself
// excluded). `shown` is the
// status as the filters leave it and the index a drop point in it; `whole` is
// everything the status holds, so the card goes just before the shown card
// it was dropped above, whatever hidden cards sit around it.
export interface Slot<T> { group: T[]; index: number | null }
export function groupDropSlot<T extends { _id?: string; position: number; pinned?: boolean }>(shown: T[], dragOverIndex: number | null, dragged: T, whole: T[] = shown): Slot<T> {
  const same = (t: T) => !!t.pinned === !!dragged.pinned && t._id !== dragged._id;
  const group = whole.filter(same), seen = shown.filter(same);
  if (dragOverIndex === null) return { group, index: null };
  const gi = shown.slice(0, dragOverIndex).filter(same).length;
  if (gi < seen.length) { const k = group.findIndex(t => t._id === seen[gi]._id); return { group, index: k < 0 ? null : k }; }
  if (!seen.length) return { group, index: null };
  const k = group.findIndex(t => t._id === seen.at(-1)!._id);
  return { group, index: k < 0 || k + 1 >= group.length ? null : k + 1 };
}

// True when the plain midpoint would not land strictly between the two
// neighbours: they share a position (pin and unpin, two devices adding while
// apart) or the gap has been halved past what a number can hold.
export function slotIsTied(group: { position: number }[], index: number | null): boolean {
  const before = index === null ? group.at(-1)?.position ?? null : index > 0 ? group[index - 1]?.position ?? null : null;
  const after = index === null ? null : group[index]?.position ?? null;
  const p = computeDropPosition(group, index);
  return (before !== null && !(p > before)) || (after !== null && !(p < after));
}


// The starter columns a fresh install seeds with. Shared: entities/seed.ts seeds
// them, sync.ts's pristine-default check compares against them, and
// maintenance.ts falls back to them for an imported project with no columns.
// Never reword one: an older app would take the new starter project for an edited one, and
// its own for another edit. New projects say "In Progress" (projects.ts).
export const DEFAULT_COLS = [
  { id: 'col:idea',      name: 'Idea' },
  { id: 'col:task',      name: 'Task' },
  { id: 'col:inprocess', name: 'In Process' },
  { id: 'col:completed', name: 'Completed' },
];

// ── Changelog ─────────────────────────────────────────────────────────────────

export type LogAction = 'create' | 'update' | 'move' | 'delete';

// The changelog doc every mutation writes. The index signature is the
// per-call-site `meta` (task_title, project_name, space_name, ...): the keys
// vary by mutation type and are read back only for display.
export interface LogDoc {
  _id: string;
  _rev?: string;
  type: 'log';
  ts: string;
  source: Source;
  source_id?: string;
  ref: string;
  action: LogAction;
  field?: string;
  from?: unknown;
  to?: unknown;
  [meta: string]: any;
}

// Log docs are kept for months and replicated, so free text (a task's notes,
// a long custom-field value or checklist item) is stored as an excerpt, never
// a full copy. Applies to every string at any depth of from/to and diffs.
export const LOG_EXCERPT_CHARS = 120;

function excerpt(v: unknown): unknown {
  if (typeof v === 'string') return v.length > LOG_EXCERPT_CHARS ? v.slice(0, LOG_EXCERPT_CHARS) + '…' : v;
  if (Array.isArray(v)) return v.map(excerpt);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, excerpt(x)]));
  return v;
}

// Two different long values can share an excerpt, so a diff whose values were
// shortened carries `changed: true` -- readers must not re-derive "did it
// change" by comparing the stored excerpts.
function compactDiffs(diffs: Record<string, { from: unknown; to: unknown }>) {
  const out: Record<string, { from: unknown; to: unknown; changed?: true }> = {};
  for (const [k, d] of Object.entries(diffs)) {
    const from = excerpt(d.from), to = excerpt(d.to);
    const shortened = JSON.stringify(from) !== JSON.stringify(d.from) || JSON.stringify(to) !== JSON.stringify(d.to);
    out[k] = shortened ? { from, to, changed: true } : { from, to };
  }
  return out;
}

// Never rejects: by the time this runs the caller's data write has landed, so
// failing the action would report "Could not save" for a saved change, and a
// retry would duplicate a create or flip a toggle back.
export async function logChange(
  ref: string,
  action: LogAction,
  field?: string,
  from?: unknown,
  to?: unknown,
  meta?: Record<string, unknown>,
) {
  try {
    const ts = now();
    const m = meta?.diffs && typeof meta.diffs === 'object'
      ? { ...meta, diffs: compactDiffs(meta.diffs as Record<string, { from: unknown; to: unknown }>) }
      : meta;
    await db.put({
      _id: `log:${ts}-${nanoid(8)}`,
      type: 'log', ts, source: currentSource(), source_id: SOURCE_ID, ref, action,
      ...(field !== undefined ? { field, from: excerpt(from ?? null), to: excerpt(to ?? null) } : {}),
      ...(m ?? {}),
    });
  } catch (e) {
    // Error name/status only -- the doc being logged can hold task content.
    const err = e as { name?: string; status?: number } | null;
    console.warn('History entry not saved:', err?.name ?? 'error', err?.status ?? '');
  }
}

export async function getRecentLogs(limit = 80): Promise<LogDoc[]> {
  const r = await db.allDocs<LogDoc>({ startkey: 'log:￰', endkey: 'log:', descending: true, limit, include_docs: true });
  return r.rows.map(r => r.doc!);
}

// Per-device last-seen list for Settings. Scans a bounded window of the most
// recent changelog entries rather than every log ever. Descending order means
// the first entry seen for a given source is already its most recent.
// `id` is the device's source_id (or, for old entries, its name), so a caller
// can recognise this device after a rename.
export async function getDeviceLastSeen(): Promise<{ device: string; lastSeen: string; id: string }[]> {
  const r = await db.allDocs<LogDoc>({ startkey: 'log:￰', endkey: 'log:', descending: true, limit: 500, include_docs: true });
  // Group by the stable source_id where present, so a rename doesn't split one
  // device into two rows. Older log entries have no source_id and fall back to
  // grouping by the literal source string.
  const seen = new Map<string, string>();
  const names = new Map<string, string>();
  const legacy = new Set<string>();
  for (const row of r.rows) {
    const doc = row.doc;
    if (!doc?.source) continue;
    const key = doc.source_id ?? doc.source;
    if (seen.has(key)) continue;
    seen.set(key, doc.ts);
    names.set(key, doc.source);
    if (!doc.source_id) legacy.add(key);
  }
  // A device that logged before source_id existed and again after it does
  // owns two identity keys above (the literal name string, then a real
  // source_id) with the same display name -- without this merge, the
  // caller's keyed {#each device.device} render gets two rows named "PC"
  // and Svelte throws each_key_duplicate the instant this list renders.
  // So an old name-only entry folds into a device with that name. Two
  // devices with their own ids stay two rows even with the same name (two
  // phones of one model); callers key rows by id.
  const rows = new Map<string, { device: string; lastSeen: string; id: string }>();
  for (const [key, ts] of seen) if (!legacy.has(key)) rows.set(key, { device: names.get(key)!, lastSeen: ts, id: key });
  for (const key of legacy) {
    const ts = seen.get(key)!;
    const same = [...rows.values()].find(d => d.device === key);
    if (same) { if (ts > same.lastSeen) same.lastSeen = ts; }
    else rows.set(key, { device: key, lastSeen: ts, id: key });
  }
  return [...rows.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}

export async function getLogsForTask(taskId: string): Promise<LogDoc[]> {
  await initIndexes();
  try {
    // idx-type-ref lets this skip scanning every log doc in the database —
    // matters once the changelog has accumulated thousands of entries.
    const r = await db.find({
      selector: { type: 'log', ref: taskId },
      use_index: 'idx-type-ref',
      limit: 100000,
    });
    return (r.docs as LogDoc[]).sort((a, b) => (b.ts ?? '').localeCompare(a.ts ?? ''));
  } catch {
    const r = await db.allDocs<LogDoc>({ startkey: 'log:￰', endkey: 'log:', descending: true, include_docs: true });
    return r.rows.map(r => r.doc!).filter(d => d.ref === taskId);
  }
}


// Serializes concurrent updateTask() calls on the same doc id. Without this,
// two overlapping get-then-put calls (e.g. notifications.ts's fire-and-forget
// reminder_at clear racing a real edit) both read the same starting rev and
// one fails with "Document update conflict". Chaining onto the previous
// call's promise (success or failure) makes every writer see the previous
// writer's result before its own get(), whether or not callers await.
const _taskWriteQueues = new Map<string, Promise<unknown>>();

// Shared by updateTask() and the attachment writers below -- they do their own
// get-then-put on the same doc and need identical per-id serialization, or
// attaching two files back-to-back races the same way.
export function queueTaskWrite<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = _taskWriteQueues.get(id) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const settled = run.catch(noteStorageError);
  _taskWriteQueues.set(id, settled);
  // Drop the entry once nothing else has chained onto it. Without this the map
  // retains one resolved-promise entry per task id ever written for the life of
  // the process -- the desktop app stays tray-resident for weeks.
  settled.then(() => {
    if (_taskWriteQueues.get(id) === settled) _taskWriteQueues.delete(id);
  });
  return run;
}

// ── Live query ────────────────────────────────────────────────────────────────

// The live feed is the app's only signal that anything changed elsewhere --
// an incoming sync, or a write made from another view. The error handler and
// restart are required, not optional: if the feed dies (IndexedDB dropped
// across a sleep/resume, a quota error, a WebView renderer hiccup) the app
// goes silently deaf, still running and looking fine but never seeing another
// sync until the process restarts — and the desktop app stays tray-resident
// across weeks of sleep cycles.
//
// The rebuilt feed uses `since: 'now'`, so changes that landed during the gap
// are never delivered -- hence every subscriber is notified on each restart to
// force a full reload rather than resuming from a hole.
// The wait doubles on each failure in a row, up to a minute, and resets once
// a change gets through: every restart reloads every subscriber, which a
// fault that persists (closed IndexedDB, full disk) would otherwise repeat
// every two seconds for as long as it lasts.
// IndexedDB closes the whole database after one aborted write (a full disk,
// say) and PouchDB never opens it again: every later read and write fails
// until the app restarts. Saved data is untouched. Noticed here once, so the
// app can say so and offer Restart instead of failing every action.
export const storageState = { lost: false, listeners: new Set<() => void>() };
export function noteStorageError(err: unknown): void {
  const e = err as { name?: string; message?: string } | null;
  const closed = e?.name === 'InvalidStateError' || /connection is clos|global failure/i.test(e?.message ?? '');
  if (!closed || storageState.lost) return;
  storageState.lost = true;
  storageState.listeners.forEach(fn => fn());
}

const CHANGE_FEED_RETRY_MS = 2000;
const CHANGE_FEED_RETRY_MAX_MS = 60000;
let _feedRetryDelay = CHANGE_FEED_RETRY_MS;

// One PouchDB feed is shared by every subscriber, and a burst of changes
// (a sync landing hundreds of docs) reaches each subscriber once per quiet
// period instead of once per doc. The cache is still invalidated per change.
const CHANGE_COALESCE_MS = 50;
const _subscribers = new Set<() => void>();
let _feed: PouchDB.Core.Changes<{}> | null = null;
let _feedRetry: ReturnType<typeof setTimeout> | undefined;
let _flushTimer: ReturnType<typeof setTimeout> | undefined;

function flushSubscribers() {
  _flushTimer = undefined;
  for (const fn of [..._subscribers]) {
    try { fn(); } catch (e) { console.warn('change subscriber failed', e); }
  }
}

function scheduleFlush() {
  if (_flushTimer === undefined) _flushTimer = setTimeout(flushSubscribers, CHANGE_COALESCE_MS);
}

function attachFeed(isRestart: boolean) {
  if (!_subscribers.size) return;
  _feed = db.changes({ since: 'now', live: true })
    .on('change', () => {
      _feedRetryDelay = CHANGE_FEED_RETRY_MS;
      invalidateTaskCache();
      scheduleFlush();
    })
    .on('error', (err: unknown) => {
      console.warn('change feed died, restarting', err);
      noteStorageError(err);
      try { _feed?.cancel(); } catch { /* already dead */ }
      _feed = null;
      const delay = _feedRetryDelay;
      _feedRetryDelay = Math.min(delay * 2, CHANGE_FEED_RETRY_MAX_MS);
      _feedRetry = setTimeout(() => { _feedRetry = undefined; attachFeed(true); }, delay);
    });
  // Anything that changed while the feed was down was never delivered.
  if (isRestart) { invalidateTaskCache(); scheduleFlush(); }
}

export function subscribe(callback: () => void): () => void {
  // A wrapper, so the same function subscribed twice is two subscriptions.
  const entry = () => callback();
  _subscribers.add(entry);
  if (!_feed && _feedRetry === undefined) attachFeed(false);
  return () => {
    if (!_subscribers.delete(entry) || _subscribers.size) return;
    clearTimeout(_feedRetry); _feedRetry = undefined;
    _feedRetryDelay = CHANGE_FEED_RETRY_MS;
    clearTimeout(_flushTimer); _flushTimer = undefined;
    try { _feed?.cancel(); } catch { /* already cancelled */ }
    _feed = null;
  };
}
