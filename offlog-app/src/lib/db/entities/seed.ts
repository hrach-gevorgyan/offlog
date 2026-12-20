// First-run seed, data reset, and discarding an untouched seed before pairing.
import type { SpaceDoc, ProjectDoc, Column } from '../../types';
import { db, currentSource, DEFAULT_COLS, invalidateTaskCache, now, bulkWrite, everyVersion } from '../core';
import { getSpaces } from './spaces';

// seedIfEmpty() gives every fresh install space:unsorted/personal/work +
// project:draft under FIXED ids, so two independently-seeded devices collide
// on those 4 ids the moment they first pair. Called from discovery.ts's
// pairWithHost() right before sync starts: a genuinely untouched seed is safe
// to discard so the upcoming pull creates the host's versions cleanly instead
// of forking a divergent revision history.
//
// "Untouched" means all three of: no tasks, no space or project the user
// created themselves, and none of the four seed docs edited (rev generation
// still 1). Checking tasks alone deletes real work: setting up spaces and
// projects before adding any task is a normal way to start, and renaming a
// seeded space is an edit to one of these exact ids.
export async function clearLocalSeedBeforeFirstPair(): Promise<void> {
  const tasks = await db.allDocs({ startkey: 'task:', endkey: 'task:￰', limit: 1 });
  if (tasks.rows.length > 0) return;

  const [spaces, projects] = await Promise.all([
    db.allDocs<PristineDoc>({ startkey: 'space:', endkey: 'space:￰', include_docs: true }),
    db.allDocs<PristineDoc>({ startkey: 'project:', endkey: 'project:￰', include_docs: true }),
  ]);
  const rows = [...spaces.rows, ...projects.rows];

  // Anything outside the four seed ids is the user's own.
  if (rows.some(r => !SEED_IDS.includes(r.id))) return;
  // A seed doc whose content no longer matches seedIfEmpty()'s output has been
  // edited — renamed, recoloured, reordered, columns changed.
  if (rows.some(r => r.doc && !PRISTINE_DEFAULTS[r.id]?.(r.doc))) return;

  // Only this device's own seed, matched by the exact revision seedIfEmpty
  // wrote. A copy pulled from the host looks just as pristine, and removing
  // it would build the tombstone on the host's revision and delete the host's
  // spaces and starter project on the next sync (a second pairing, before any task).
  const own = await getSeedMarker();
  if (!own) {
    // Seeded before the marker existed: only safe if this device has never
    // synced, so nothing here can be a host copy. sync.ts owns this key.
    if (localStorage.getItem('offlog_last_synced')) return;
  }
  for (const id of SEED_IDS) {
    try {
      const doc = await db.get(id);
      if (own && own.revs[id] !== doc._rev) continue;
      await db.remove(doc);
    } catch {
      // not present locally -- nothing to clear
    }
  }
  invalidateTaskCache();
}

// Local-only (never replicated): the revisions this device's own seed wrote.
const SEED_MARKER = '_local/offlog_seed';
type SeedMarker = { _id: string; _rev?: string; revs: Record<string, string> };
async function getSeedMarker(): Promise<SeedMarker | null> {
  try { return await db.get<SeedMarker>(SEED_MARKER); } catch { return null; }
}
async function setSeedMarker(revs: Record<string, string>): Promise<void> {
  const prev = await getSeedMarker();
  await db.put({ _id: SEED_MARKER, ...(prev?._rev ? { _rev: prev._rev } : {}), revs });
}

export async function wipeAndReseed(): Promise<void> {
  // Hard-delete every doc except _design/ ones: tombstoning a design doc drops
  // the Mango indexes initIndexes() has already marked as built.
  const all = await db.allDocs();
  const dels = await everyVersion(all.rows.filter(r => !r.id.startsWith('_')).map(r => ({ _id: r.id, _rev: r.value.rev })));
  if (dels.length) await bulkWrite(dels);
  invalidateTaskCache();

  // Seed fresh: one space + one project
  const s = await db.put<SpaceDoc>({
    _id: 'space:unsorted', type: 'space', name: 'Unsorted', color: '#6B7280',
    position: 0, updated_at: now(), source: currentSource(),
  });
  const p = await db.put({
    _id: 'project:draft', type: 'project', space_id: 'space:unsorted',
    name: 'Inbox', position: 0, columns: DEFAULT_COLS,
    default_view: 'kanban', updated_at: now(), source: currentSource(),
  });
  await setSeedMarker({ [s.id]: s.rev, [p.id]: p.rev });
}

const SEEDED_KEY = 'offlog_seeded';

// Content shape a still-untouched default doc from seedIfEmpty() has.
// Compared field-by-field (ignoring _id/_rev/updated_at/source, which always
// legitimately differ between two independently-seeded installs) to tell a
// genuinely pristine copy apart from one the user edited.
//
// Content, never revision number: wipeAndReseed() soft-deletes and re-puts
// these same ids, so a genuinely pristine seed can sit at generation 3 or
// higher after a data reset.
//
// One predicate map covers both a space doc and a project doc, so the union of
// the fields either predicate reads is optional here.
export interface PristineDoc {
  name?: string;
  color?: string;
  position?: number;
  space_id?: string;
  default_view?: ProjectDoc['default_view'];
  columns?: Column[];
  icon?: string;
  pinned?: boolean;
  archived?: boolean;
}

export const SEED_IDS = ['space:unsorted', 'space:personal', 'space:work', 'project:draft'];

// Every field a person can change counts: one that is left out here makes
// that edit look untouched, and pairing then throws it away.
export const PRISTINE_DEFAULTS: Record<string, (doc: PristineDoc) => boolean> = {
  'space:unsorted': (d) => d.name === 'Unsorted' && d.color === '#6B7280' && d.position === 0 && !d.icon,
  'space:personal': (d) => d.name === 'Personal' && d.color === '#10B981' && d.position === 1 && !d.icon,
  'space:work':     (d) => d.name === 'Work' && d.color === '#3B82F6' && d.position === 2 && !d.icon,
  // Installs before 7.5 named it Draft; an untouched one of those is still the seed.
  'project:draft':  (d) => (d.name === 'Inbox' || d.name === 'Draft') && d.space_id === 'space:unsorted' && d.position === 0
                         && d.default_view === 'kanban' && JSON.stringify(d.columns) === JSON.stringify(DEFAULT_COLS)
                         && !d.pinned && !d.archived,
};

export async function seedIfEmpty() {
  // getSpaces() always runs -- never gate it behind SEEDED_KEY. If the DB is
  // legitimately empty again while the flag survives (a wipe that doesn't
  // clear localStorage, a partial first run), a stale flag would leave the app
  // silently empty forever. The scan is tiny and only matters while empty.
  const existing = await getSpaces();
  if (existing.length > 0) { localStorage.setItem(SEEDED_KEY, '1'); return; }

  const SPACES = [
    { key: 'unsorted', name: 'Unsorted', color: '#6B7280' },
    { key: 'personal', name: 'Personal', color: '#10B981' },
    { key: 'work',     name: 'Work',     color: '#3B82F6' },
  ];
  const revs: Record<string, string> = {};
  // A first sync cut short can leave some of these already here (the server's
  // copy): those are kept as they are, and only what is missing is made.
  const make = async (doc: SpaceDoc | ProjectDoc) => {
    try { const r = await db.put(doc); revs[r.id] = r.rev; }
    catch (e) { if ((e as { status?: number }).status !== 409) throw e; }
  };
  for (let i = 0; i < SPACES.length; i++) {
    const { key, name, color } = SPACES[i];
    await make({ _id: `space:${key}`, type: 'space', name, color, position: i, updated_at: now(), source: currentSource() });
  }
  // One starter project
  await make({
    _id: 'project:draft', type: 'project', space_id: 'space:unsorted',
    name: 'Inbox', position: 0, columns: DEFAULT_COLS,
    default_view: 'kanban', updated_at: now(), source: currentSource(),
  });
  await setSeedMarker(revs);
  localStorage.setItem(SEEDED_KEY, '1');
}
