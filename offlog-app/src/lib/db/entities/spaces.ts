import type { SpaceDoc } from '../../types';
import { db, currentSource, now, nanoid, logChange, bulkWrite, everyVersion } from '../core';
import { getProjects, getArchivedProjects, moveProjectTasksToSpace } from './projects';

export async function getSpaces(): Promise<SpaceDoc[]> {
  const r = await db.allDocs<SpaceDoc>({ startkey: 'space:', endkey: 'space:￰', include_docs: true });
  return r.rows.map(r => r.doc!).sort((a, b) => a.position - b.position);
}

// Duplicate-name nudge. Case-insensitive/trimmed match, never blocking; the
// caller decides whether to show a dismissible hint.
export async function findSpacesByName(name: string, excludeId?: string): Promise<SpaceDoc[]> {
  const key = name.trim().toLowerCase();
  if (!key) return [];
  const all = await getSpaces();
  return all.filter(s => s._id !== excludeId && s.name.trim().toLowerCase() === key);
}

export async function createSpace(name: string, color: string, icon?: string): Promise<SpaceDoc> {
  const existing = await getSpaces();
  const position = existing.length ? Math.max(...existing.map(s => s.position)) + 1 : 0;
  const doc: SpaceDoc = {
    _id: `space:${nanoid()}`, type: 'space', name, color, ...(icon ? { icon } : {}), position,
    updated_at: now(), source: currentSource(),
  };
  await db.put(doc);
  await logChange(doc._id!, 'create', undefined, undefined, undefined, { space_name: name });
  return doc;
}

export async function updateSpace(id: string, changes: Partial<Pick<SpaceDoc, 'name' | 'color' | 'icon'>>): Promise<SpaceDoc> {
  const doc = await db.get<SpaceDoc>(id);
  const updated = { ...doc, ...changes, updated_at: now(), source: currentSource() };
  await db.put(updated);
  const skip = new Set(['updated_at', 'source']);
  // Keyed to what `changes` can contain, not all of SpaceDoc: `keyof SpaceDoc`
  // is wider than the object being indexed, making every lookup implicit `any`.
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    if (skip.has(key)) continue;
    if (JSON.stringify(doc[key]) === JSON.stringify(changes[key])) continue;
    await logChange(id, 'update', key, doc[key], changes[key], { space_name: doc.name });
  }
  return updated;
}

// Deliberately unlogged, like task drag-reorder within a column (updateTask's
// diff skip set excludes `position`): a pure display-order tweak is changelog
// noise, not a real edit.
export async function reorderSpaces(spaceIds: string[]): Promise<void> {
  const all = await getSpaces();
  const byId = new Map(all.map(s => [s._id, s]));
  const updates = spaceIds
    .map((id, i) => {
      const doc = byId.get(id);
      return doc ? { ...doc, position: i, updated_at: now(), source: currentSource() } : null;
    })
    .filter((d): d is SpaceDoc => d !== null);
  if (updates.length) await bulkWrite(updates);
}

// "Unsorted" can't be deleted — it's the permanent fallback target
// repairDatabase() and reseeding rely on. Deleting any other space
// reassigns its projects to Unsorted rather than deleting them, matching
// the same reassign-not-destroy approach repairDatabase() already uses for
// orphaned projects.
export async function deleteSpace(id: string): Promise<void> {
  if (id === 'space:unsorted') throw new Error('The Unsorted space cannot be deleted.');
  const doc = await db.get<SpaceDoc>(id);
  // Archived projects too, or unarchiving one restores it into a space that
  // is gone.
  const projects = [...await getProjects(id), ...(await getArchivedProjects()).filter(p => p.space_id === id)];
  if (projects.length) {
    await bulkWrite(projects.map(p => ({ ...p, space_id: 'space:unsorted', updated_at: now(), source: currentSource() })));
    await moveProjectTasksToSpace(new Set(projects.map(p => p._id!)), 'space:unsorted');
  }
  await bulkWrite(await everyVersion([doc]));
  await logChange(id, 'delete', undefined, undefined, undefined, { space_name: doc.name });
}
