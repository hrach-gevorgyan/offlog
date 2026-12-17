import type { CustomFieldDef, Source } from '../../types';
import { db, currentSource, getAllTasksRaw, invalidateTaskCache, now, nanoid, logChange, bulkWrite } from '../core';

// Custom fields are global, not per-project: every task shares the same field
// definitions, configured once from Settings → Organize. Stored as a single
// fixed-id doc rather than a `field:` range scan — there's only ever one list
// to read/write, never a query over many.
const CUSTOM_FIELDS_DOC_ID = 'meta:custom_fields';

// The single fixed-id doc holding every custom-field definition. `fields` is
// optional: the doc is created on first write, and the catch branches below
// synthesize a bare one when it doesn't exist yet.
interface CustomFieldsDoc {
  _id: string;
  _rev?: string;
  type: 'meta';
  fields?: CustomFieldDef[];
  updated_at?: string;
  source?: Source;
}

export async function getCustomFieldDefs(): Promise<CustomFieldDef[]> {
  try {
    const doc = await db.get<{ fields: CustomFieldDef[] }>(CUSTOM_FIELDS_DOC_ID);
    return doc.fields ?? [];
  } catch {
    return [];
  }
}

// A repeated option would show twice in the picker and match the same value.
const uniqueOptions = (options?: string[]) => options?.filter((o, i) => options.findIndex(x => x.toLowerCase() === o.toLowerCase()) === i);

export async function addCustomFieldDef(name: string, type: CustomFieldDef['type'], options?: string[]): Promise<CustomFieldDef[]> {
  options = uniqueOptions(options);
  const field: CustomFieldDef = { id: `field:${nanoid()}`, name, type, ...(options ? { options } : {}) };
  let doc: CustomFieldsDoc;
  try { doc = await db.get<CustomFieldsDoc>(CUSTOM_FIELDS_DOC_ID); } catch { doc = { _id: CUSTOM_FIELDS_DOC_ID, type: 'meta' }; }
  const fields = [...(doc.fields ?? []), field];
  await db.put({ ...doc, fields, updated_at: now(), source: currentSource() });
  await logChange(field.id, 'create', undefined, undefined, undefined, { field_name: name });
  return fields;
}

// Renaming is always safe: tasks store values keyed by field *id*, never by
// name. Changing type/options is left to the caller's judgment — an existing
// text value under a field switched to 'number' simply won't parse until the
// task is edited again, which is not a crash.
// `openedWith`: the choices the editor showed. Choices added on another
// device since then are kept, not dropped by a save that never saw them.
export async function updateCustomFieldDef(fieldId: string, patch: { name?: string; type?: CustomFieldDef['type']; options?: string[] }, openedWith?: string[]): Promise<CustomFieldDef[]> {
  if (patch.options) patch = { ...patch, options: uniqueOptions(patch.options) };
  let doc: CustomFieldsDoc;
  try { doc = await db.get<CustomFieldsDoc>(CUSTOM_FIELDS_DOC_ID); } catch { return []; }
  const fields = (doc.fields ?? []).map(f => {
    if (f.id !== fieldId) return f;
    if (!patch.options || !openedWith) return { ...f, ...patch };
    const had = new Set(openedWith), mine = new Set(patch.options);
    const addedThere = (f.options ?? []).filter(o => !had.has(o) && !mine.has(o));
    return { ...f, ...patch, options: uniqueOptions([...patch.options, ...addedThere]) };
  });
  await db.put({ ...doc, fields, updated_at: now(), source: currentSource() });
  await logChange(fieldId, 'update', undefined, undefined, undefined, { field_name: patch.name });
  return fields;
}

// Read-only count for the remove confirm dialog -- same shape as
// getTagCounts(), and the same tasks removeCustomFieldDef's sweep below
// would actually touch (deleted tasks included, since a restore from the
// Recycle bin would otherwise resurrect a value for a field that no longer
// has a definition).
export async function getCustomFieldUsageCount(fieldId: string): Promise<number> {
  const all = await getAllTasksRaw();
  return all.filter(t => t.custom_values && fieldId in t.custom_values).length;
}

// Removing a field definition also sweeps custom_values[fieldId] off every
// task that has it (below) — the caller's confirm dialog must say so, not
// "kept but hidden".
export async function removeCustomFieldDef(fieldId: string): Promise<CustomFieldDef[]> {
  let doc: CustomFieldsDoc;
  try { doc = await db.get<CustomFieldsDoc>(CUSTOM_FIELDS_DOC_ID); } catch { return []; }
  const removed = (doc.fields ?? []).find(f => f.id === fieldId);
  const fields = (doc.fields ?? []).filter(f => f.id !== fieldId);
  // Definition first: if the value sweep below fails, the field is gone and
  // the leftovers are a known, detectable state (checkIntegrity's
  // orphaned_custom_value). Sweeping first and then failing would throw the
  // values away while the field still existed -- silent data loss.
  await db.put({ ...doc, fields, updated_at: now(), source: currentSource() });

  // custom_values is keyed by field id, so deleting a definition without this
  // sweep would strand every value under it: nothing renders them, nothing cleans them,
  // and they ride along in every sync payload forever. Deleted tasks are
  // swept too -- restoring one later should not resurrect values for a field
  // that no longer exists.
  const affected = (await getAllTasksRaw()).filter(t => t.custom_values && fieldId in t.custom_values);
  if (affected.length) {
    await bulkWrite(affected.map(t => {
      const next = { ...t.custom_values };
      delete next[fieldId];
      return { ...t, custom_values: next, updated_at: now(), source: currentSource() };
    }));
    invalidateTaskCache();
  }

  // One entry for the deletion, not one per task -- same as renameTag's bulk
  // rewrite, which is the established shape for a sweep like this.
  if (removed) await logChange(fieldId, 'delete', undefined, undefined, undefined, { field_name: removed.name, tasks_cleared: affected.length });
  return fields;
}
