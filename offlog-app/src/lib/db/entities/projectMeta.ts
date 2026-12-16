// A project's saved filters and note: meta: docs of their own, never fields
// on the project doc, so editing them can't conflict with a project edit made
// on another device.
import type { ProjectDoc, SavedFilterDoc } from '../../types';
import { db, currentSource, now, logChange, queueTaskWrite } from '../core';
import { mergeText } from './taskMerge';

// Saved filters: one doc per project and name, so two devices saving
// different filters never touch the same doc. Deleting keeps the doc with
// deleted: true, so a copy another device still holds locally from before
// filters synced is not moved back in.
// filterPrefix and noteDoc are internal to entities/: not re-exported from
// the db barrel.
export const filterPrefix = (projectId: string) => `meta:filter:${projectId}:`;
export interface SavedFilterRecord { name: string; deleted: boolean; filter: SavedFilterDoc }

export async function getSavedFilterRecords(projectId: string): Promise<SavedFilterRecord[]> {
  const prefix = filterPrefix(projectId);
  const r = await db.allDocs<SavedFilterDoc & { deleted?: boolean }>({ startkey: prefix, endkey: prefix + '￰', include_docs: true });
  return r.rows.flatMap(row => {
    const d = row.doc;
    if (!d || typeof d.name !== 'string') return [];
    const { _id, _rev, type, deleted, updated_at, source, project_id, ...filter } = d as typeof d & Record<string, unknown>;
    return [{ name: d.name, deleted: !!deleted, filter: filter as SavedFilterDoc }];
  });
}

// Same name replaces, and brings back one deleted earlier.
export async function putSavedFilterRecord(projectId: string, filter: SavedFilterDoc, deleted = false): Promise<void> {
  const _id = filterPrefix(projectId) + filter.name;
  let rev: string | undefined;
  try { rev = (await db.get(_id))._rev; } catch { /* first write */ }
  await db.put({ ...filter, _id, _rev: rev, type: 'meta', project_id: projectId, deleted, updated_at: now(), source: currentSource() });
}

export const NOTE_PREFIX = 'meta:note:';
interface ProjectNoteDoc { _id: string; _rev: string; body?: string; project_id?: string }

export async function noteDoc(projectId: string): Promise<ProjectNoteDoc | null> {
  try { return await db.get<ProjectNoteDoc>(NOTE_PREFIX + projectId); }
  // Any other failure must reach the caller: read as "empty", it would be
  // shown as an empty note and saved over the real one.
  catch (e) { if ((e as { status?: number }).status === 404) return null; throw e; }
}

export async function getProjectNote(projectId: string): Promise<string> {
  return (await noteDoc(projectId))?.body ?? '';
}

// `base` is the text the editor started from: what another device saved since
// is merged in. Resolves to the text stored.
export function putProjectNote(projectId: string, typed: string, base?: string): Promise<string> {
  const _id = NOTE_PREFIX + projectId;
  return queueTaskWrite(_id, async () => {
    let project: ProjectDoc;
    // Text still unsaved when its project is deleted goes with it.
    try { project = await db.get<ProjectDoc>(projectId); }
    catch (e) { if ((e as { status?: number }).status === 404) return typed; throw e; }
    const old = await noteDoc(projectId);
    const from = old?.body ?? '';
    const body = base === undefined ? typed : mergeText(base, typed, from);
    if (from === body) return body;
    await db.put({ _id, _rev: old?._rev, type: 'meta', project_id: projectId, body, updated_at: now(), source: currentSource() });
    await logChange(projectId, 'update', undefined, undefined, undefined, { project_name: project.name, diffs: { body: { from, to: body } } });
    return body;
  });
}

// Every project's note that has text, by project id.
export async function getProjectNotes(): Promise<Map<string, string>> {
  const r = await db.allDocs<ProjectNoteDoc>({ startkey: NOTE_PREFIX, endkey: NOTE_PREFIX + '\ufff0', include_docs: true });
  return new Map(r.rows.flatMap(row => row.doc?.body?.trim() ? [[row.id.slice(NOTE_PREFIX.length), row.doc.body] as const] : []));
}
