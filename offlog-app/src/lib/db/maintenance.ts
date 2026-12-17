// Housekeeping: log/deleted-task retention, integrity check + repair, the
// Settings maintenance run, and backup import/export.
import type { SpaceDoc, ProjectDoc, TaskDoc, Column } from '../types';
import { db, currentSource, getAllTasksRaw, invalidateTaskCache, now, DEFAULT_COLS, bulkWrite, conflictRevs } from './core';
import { getProjects, getArchivedProjects, getSpaces, getCustomFieldDefs, createProject, tombstone, mergeColumns, ATTACHMENT_MAX_PER_TASK, NOTE_PREFIX, FOCUS_DOC_ID, SYNC_HOST_DOC_ID } from './entities';
import { ATTACHMENT_MAX_BYTES } from '../attachments';
// repairDatabase() re-scans for conflicts after rewriting docs. maintenance ->
// sync is the one edge beyond core <- entities; sync never imports back.
import { scanConflicts, conflictBearingRows, syncState, logTaskOrProject } from './sync';
import { hasSavedSyncUrl, isSyncEnabled } from '../../config';

// ── Log retention ────────────────────────────────────────────────────────────
// log: docs are append-only and never pruned by any other code path, so the
// changelog grows forever. getRecentLogs() is capped at 80 for display, but
// getLogsForTask() and checkIntegrity() (via allDocs) still scan the full
// set — bounding total growth is cheaper than trying to optimize every future
// query against an unbounded table.

const LOG_RETENTION_MONTHS = 6;
const LOG_PRUNE_KEY = 'offlog_logs_pruned_at';
const LOG_PRUNE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // at most once a week

export async function pruneOldLogs(): Promise<number> {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - LOG_RETENTION_MONTHS);
  const cutoffIso = cutoff.toISOString();
  // A log's id is `log:<ISO ts>-<random>`, so ids sort by time and the cutoff
  // can be the endkey -- the scan stops at the newest stale entry instead of
  // reading every log in the database. Deleting needs only _id and _rev, and
  // allDocs returns the rev without include_docs, so no bodies are loaded.
  const r = await db.allDocs({ startkey: 'log:', endkey: `log:${cutoffIso}` });
  const stale = r.rows.filter(row => !row.value.deleted);
  if (stale.length) {
    await bulkWrite(stale.map(row => ({ _id: row.id, _rev: row.value.rev, _deleted: true })));
  }
  return stale.length;
}

// Fire-and-forget, rate-limited so it doesn't re-scan the whole log table on
// every single app launch — called once from store.ts's init().
// A stamp in the future (the clock was once set ahead) counts as due: waiting
// for real time to catch up would stall retention for however far ahead it was.
function pruneDue(key: string): boolean {
  const last = Number(localStorage.getItem(key) ?? 0);
  const elapsed = Date.now() - last;
  return elapsed < 0 || elapsed >= LOG_PRUNE_INTERVAL_MS;
}

export function maybePruneOldLogs(): void {
  if (!pruneDue(LOG_PRUNE_KEY)) return;
  // Stamped only on success, so a failed prune is retried next hour.
  pruneOldLogs().then(() => localStorage.setItem(LOG_PRUNE_KEY, String(Date.now()))).catch(() => {});
}

// ── Deleted-task retention ──────────────────────────────────────────────────
// Soft-deleted tasks (deleted: true) are never hard-removed by any other
// code path either — the same unbounded-growth problem as logs above, just
// for a different doc type. The Recycle bin keeps them for 3 months, well
// past the point anyone would still want one back; logs, a historical record,
// are kept longer.

const TASK_RETENTION_MONTHS = 3;
const TASK_PRUNE_KEY = 'offlog_deleted_tasks_pruned_at';

export async function pruneOldDeletedTasks(): Promise<number> {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - TASK_RETENTION_MONTHS);
  const cutoffIso = cutoff.toISOString();
  const all = await getAllTasksRaw();
  // An item with an open conflict waits: its other version may be the live one.
  const old = all.filter(d => d.deleted && d.updated_at && d.updated_at < cutoffIso);
  const open = await conflictRevs(old.map(d => d._id!));
  const stale = old.filter(d => !open.has(d._id!));
  if (stale.length) {
    await bulkWrite(stale.map(tombstone));
    invalidateTaskCache();
  }
  return stale.length;
}

// Fire-and-forget, rate-limited the same way as maybePruneOldLogs — called
// alongside it from store.ts's init().
export function maybePruneOldDeletedTasks(): void {
  if (!pruneDue(TASK_PRUNE_KEY)) return;
  pruneOldDeletedTasks().then(() => localStorage.setItem(TASK_PRUNE_KEY, String(Date.now()))).catch(() => {});
}



// Restoring a backup is the app's emergency exit: it must work against a file
// that may be old, hand-edited, truncated, or written by a much older version.
// Three hazards it guards against:
//
//  1. Attachment stubs take the WHOLE restore down. A backup can store
//     `{stub: true}` with no bytes, and PouchDB rejects an entire bulkDocs
//     batch with `missing_stub` if any doc carries a stub it can't resolve --
//     one attached photo would make every doc in the file unrestorable. A stub
//     whose key the local copy of the same doc still holds keeps that local
//     attachment -- the restore is an update of the live doc, so dropping the
//     stub would delete the file. Any other stub is dropped (losing an
//     attachment beats losing the backup); real inlined base64 `data` is kept.
//  2. Custom-field definitions and tag colours must not be filtered out, or
//     restored tasks keep `custom_values` keyed to field ids that no longer
//     exist -- values present but invisible in the UI. The definitions are
//     merged by id with the local list, never replaced: a field created after
//     the backup still has values on tasks made after it, and Repair deletes
//     values whose definition is missing.
//  3. A project doc missing `columns` imports fine and then crashes the
//     Dashboard, Board, List, FilterBar and CardDetail on `columns.at(-1)`,
//     so structure is normalized on the way in.
// A record straight out of a backup file: arbitrary, unvalidated JSON. Nothing
// about its shape is known until the checks below run, so every field reads as
// `any` on purpose.
export type ImportedDoc = Record<string, any>;

// bulkDocs' per-doc result, narrowed to the only field read here plus the two
// minimal stand-ins the per-document fallback pushes.
type ImportResult = { ok?: boolean; error?: unknown };

const CUSTOM_FIELDS_ID = 'meta:custom_fields';

type ImportAttachment = Partial<PouchDB.Core.FullAttachment> | Partial<PouchDB.Core.StubAttachment>;

function hasStub(d: ImportedDoc): boolean {
  return !!d._attachments && typeof d._attachments === 'object'
    && Object.values<ImportAttachment | null>(d._attachments).some(a => !a || !('data' in a) || typeof a.data !== 'string');
}

// `local` is the same id's current local doc, when one exists and is needed.
function sanitizeImportedDoc(d: ImportedDoc, local?: ImportedDoc): ImportedDoc {
  const out = { ...d };
  // A backup never holds deletions (it is read from allDocs, and Offlog only
  // soft-deletes), so a `_deleted` here can only come from an edited file;
  // honouring it would hard-delete the doc on every synced device.
  delete out._deleted;
  delete out._revisions;

  if (out._id === CUSTOM_FIELDS_ID && Array.isArray(local?.fields)) {
    const incoming: { id?: unknown }[] = Array.isArray(out.fields) ? out.fields : [];
    const ids = new Set(incoming.map(f => f?.id));
    out.fields = [...incoming, ...local.fields.filter((f: { id?: unknown }) => !ids.has(f?.id))];
  }

  if (out._attachments && typeof out._attachments === 'object') {
    const kept: Record<string, ImportAttachment> = {};
    const localAtts: Record<string, ImportAttachment> = local?._attachments ?? {};
    for (const [key, att] of Object.entries<ImportAttachment | null>(out._attachments)) {
      if (localAtts[key] && !(att && 'data' in att && typeof att.data === 'string')) { kept[key] = localAtts[key]; continue; }
      // The same limits as attaching a file in the app; an edited backup
      // could otherwise bring in files of any size, which then sync.
      if (!att || !('data' in att) || typeof att.data !== 'string') continue;
      if (Object.keys(kept).length >= ATTACHMENT_MAX_PER_TASK) continue;
      if (Math.floor(att.data.replace(/=+$/, '').length * 3 / 4) > ATTACHMENT_MAX_BYTES) continue;
      kept[key] = att; // real base64 payload
    }
    if (Object.keys(kept).length) out._attachments = kept;
    else delete out._attachments;
    // Keep the metadata array honest about what actually came back.
    if (Array.isArray(out.attachments)) {
      out.attachments = out.attachments.filter((a: { key?: string } | null) => a?.key && kept[a.key]);
    }
  }

  if (out.type === 'project') {
    const cols = Array.isArray(out.columns)
      ? out.columns.filter((c: Partial<Column> | null) => c && typeof c.id === 'string' && typeof c.name === 'string')
      : [];
    // A project with no usable columns is the shape that crashes every
    // view reading columns.at(-1). Give it the standard starter set
    // rather than importing a landmine.
    out.columns = cols.length ? cols : DEFAULT_COLS;
    // A status added here since the backup keeps the tasks created on it
    // (they aren't in the file, so the restore leaves them in place).
    if (local?.type === 'project' && Array.isArray(local.columns)) out.columns = mergeColumns(out.columns, local.columns);
    if (typeof out.name !== 'string') out.name = 'Untitled project';
  }

  if (out.type === 'task') {
    if (!Array.isArray(out.tags)) out.tags = [];
    if (typeof out.title !== 'string') out.title = 'Untitled task';
    if (typeof out.priority !== 'number') out.priority = 0;
    if (typeof out.position !== 'number') out.position = 0;
  }

  if (out.type === 'space' && typeof out.name !== 'string') out.name = 'Untitled space';

  return out;
}

// Today's Focus picks and which PC hosts sync describe now, not the day of
// the backup: a restore keeps the ones already here.
const NOT_RESTORED = new Set([FOCUS_DOC_ID, SYNC_HOST_DOC_ID]);

export async function importJSON(docs: ImportedDoc[]): Promise<{ ok: number; skipped: number }> {
  const candidates = docs
    .filter(d =>
      d && d._id && typeof d._id === 'string' && !NOT_RESTORED.has(d._id) &&
      // 'meta' carries the custom-field definitions and 'tag_color' the
      // per-tag colour overrides -- dropping either orphans restored custom
      // values (see #2 above).
      ['space', 'project', 'task', 'meta', 'tag_color'].includes(d.type) &&
      // A task pointing at no project can never be rendered anywhere.
      !(d.type === 'task' && typeof d.project_id !== 'string')
    );
  const needLocal = candidates.filter(d => d._id === CUSTOM_FIELDS_ID || d.type === 'project' || hasStub(d)).map(d => d._id as string);
  const localById = new Map<string, ImportedDoc>();
  if (needLocal.length) {
    const r = await db.allDocs({ keys: needLocal, include_docs: true });
    for (const row of r.rows) if ('doc' in row && row.doc) localById.set(row.id, row.doc);
  }
  const valid = candidates.map(d => sanitizeImportedDoc(d, localById.get(d._id)));
  // One project's backup leaves its space out: where that space doesn't exist,
  // the project and its tasks land in Unsorted instead of under nothing.
  const projectDocs = valid.filter(d => d.type === 'project');
  const spaceIds = [...new Set(projectDocs.map(d => d.space_id).filter((s): s is string => typeof s === 'string'))];
  const have = new Set(valid.filter(d => d.type === 'space').map(d => d._id));
  if (spaceIds.length) {
    const r = await db.allDocs({ keys: spaceIds });
    for (const row of r.rows as Array<{ id: string; error?: string; value?: { deleted?: boolean } }>) if (!row.error && !row.value?.deleted) have.add(row.id);
  }
  const homeless = new Set(projectDocs.filter(d => !have.has(d.space_id)).map(d => d._id));
  for (const d of valid) if (homeless.has(d.type === 'task' ? d.project_id : d._id)) d.space_id = 'space:unsorted';
  // A doc whose id already exists locally must be overwritten with the
  // backup's content (restore "merges instead of duplicating"). Fetch each
  // existing doc's current _rev and attach it so bulkDocs treats a collision
  // as a real update. Stripping _rev unconditionally instead makes PouchDB
  // reject every collision with a 409, silently leaving the local doc
  // untouched while still reporting success.
  const existing = await db.allDocs({ keys: valid.map(d => d._id) });
  const revById = new Map<string, string>();
  for (const row of existing.rows as Array<{ id: string; error?: string; value?: { rev: string } }>) {
    if (!row.error && row.value?.rev) revById.set(row.id, row.value.rev);
  }
  const clean = valid.map(({ _rev, ...d }) => {
    const rev = revById.get(d._id);
    return rev ? { ...d, _rev: rev } : d;
  });
  // bulkDocs normally reports per-doc results, but some error classes
  // (missing_stub in particular) reject the entire call, losing every good doc
  // alongside the bad one. All-or-nothing is the wrong failure mode for a
  // restore, so fall back to writing doc by doc and salvage whatever lands.
  let results: ImportResult[];
  try {
    results = await db.bulkDocs(clean) as ImportResult[];
  } catch (e) {
    console.warn('bulk import rejected wholesale, retrying per-document', e);
    results = [];
    for (const doc of clean) {
      try {
        await db.put(doc);
        results.push({ ok: true });
      } catch (err) {
        results.push({ error: err });
      }
    }
  }
  invalidateTaskCache();
  await alignTasksWithProjects(clean.filter((d, i) => d.type === 'project' && !results[i]?.error) as ProjectDoc[]);
  const ok = results.filter(r => !r.error).length;
  const skipped = results.filter(r => r.error).length;
  return { ok, skipped };
}

// Tasks made after the backup follow their restored project: its space, and
// its archived state the way archiving and unarchiving it would leave them.
// Part of the restore, so no History entries.
async function alignTasksWithProjects(projects: ProjectDoc[]): Promise<void> {
  if (!projects.length) return;
  const byId = new Map(projects.map(p => [p._id, p]));
  const ts = now();
  const fixed: TaskDoc[] = [];
  for (const t of await getAllTasksRaw()) {
    const p = t.deleted ? undefined : byId.get(t.project_id);
    if (!p) continue;
    let next = t;
    if (p.space_id && t.space_id !== p.space_id) next = { ...next, space_id: p.space_id };
    if (p.archived && !next.archived && next.column_id !== p.columns.at(-1)?.id) next = { ...next, archived: true, archivedWithProject: true };
    else if (!p.archived && next.archived && next.archivedWithProject) next = { ...next, archived: false, archivedWithProject: false };
    if (next !== t) fixed.push({ ...next, updated_at: ts, source: currentSource() });
  }
  if (!fixed.length) return;
  await bulkWrite(fixed);
  invalidateTaskCache();
}

// Read-only pass over a parsed import file so the UI can preview "what will
// happen" before anything is written. It does not check against the live DB
// (PouchDB has no dry-run for bulkDocs): "will be skipped" means "malformed,
// or not one of space/project/task". A doc colliding with an existing id is
// reported as "created" and genuinely overwritten by importJSON.
export function analyzeImport(docs: ImportedDoc[]): { toCreate: number; toSkip: number; byType: Record<string, number> } {
  // Must accept exactly what importJSON() writes, or the preview shown
  // before a restore under-reports it: 'meta' (custom-field definitions)
  // and 'tag_color' were counted as skipped and then imported anyway.
  const byType: Record<string, number> = { space: 0, project: 0, task: 0, meta: 0, tag_color: 0 };
  let toSkip = 0;
  for (const d of docs) {
    // History entries ride along in every backup and are left out on
    // purpose; counting them as "unrecognized" made a fresh backup look broken.
    if (d?.type === 'log' || NOT_RESTORED.has(d?._id)) continue;
    const usable = !!d && typeof d._id === 'string' && d.type in byType
      && !(d.type === 'task' && typeof d.project_id !== 'string');
    if (usable) byType[d.type]++;
    else toSkip++;
  }
  return { toCreate: Object.values(byType).reduce((a, b) => a + b, 0), toSkip, byType };
}

// Export a single project — the project doc plus its own tasks only, never
// the space it belongs to: including the space would silently duplicate
// spaces on re-import. Attachments are inlined as base64, as in the full
// backup: the task cache holds only stubs, which carry no bytes.
// The custom-field definitions go along: without them the tasks' values
// import as orphans that nothing shows and repair deletes. importJSON merges
// them into the definitions already there by id.
export async function exportProjectDocs(projectId: string): Promise<Array<ProjectDoc | TaskDoc | ImportedDoc>> {
  const project = await db.get<ProjectDoc>(projectId);
  const fields = await db.get(CUSTOM_FIELDS_ID).then(d => [d as ImportedDoc], () => []);
  const prefix = `meta:filter:${projectId}:`;
  const filters = (await db.allDocs({ startkey: prefix, endkey: prefix + '￰', include_docs: true }))
    .rows.flatMap(r => r.doc && !(r.doc as ImportedDoc).deleted ? [r.doc as ImportedDoc] : []);
  const ids = (await getAllTasksRaw()).filter(t => t.project_id === projectId && !t.deleted).map(t => t._id!);
  const note = await db.get(NOTE_PREFIX + projectId).then(d => [d as ImportedDoc], () => []);
  if (!ids.length) return [project, ...fields, ...filters, ...note];
  const r = await db.allDocs<TaskDoc>({ keys: ids, include_docs: true, attachments: true, binary: false });
  const tasks = r.rows.flatMap(row => 'doc' in row && row.doc && !row.doc.deleted ? [row.doc] : []);
  const colors = await Promise.all([...new Set(tasks.flatMap(t => t.tags))].map(tag => db.get('tag:' + tag).then(d => [d as ImportedDoc], () => [])));
  return [project, ...fields, ...filters, ...note, ...colors.flat(), ...tasks];
}

// Field ids from every revision of the definitions doc, not only the winner:
// while two devices' definitions are in conflict, the losing side's fields
// are still real, and their values must not be reported or repaired as orphans.
async function knownFieldIds(): Promise<Set<string>> {
  const ids = new Set((await getCustomFieldDefs()).map(f => f.id));
  try {
    const doc = await db.get<{ _conflicts?: string[] }>(CUSTOM_FIELDS_ID, { conflicts: true });
    for (const rev of doc._conflicts ?? []) {
      const other = await db.get<{ fields?: { id: string }[] }>(CUSTOM_FIELDS_ID, { rev });
      for (const f of other.fields ?? []) ids.add(f.id);
    }
  } catch { /* no definitions doc yet */ }
  return ids;
}

// The same for statuses: while two devices' versions of a project are in
// conflict, a status only the losing side has is still real, and moving its
// tasks out would lose their place when that side is chosen.
async function statusInConflictingRevision(projectId: string, columnId: string): Promise<boolean> {
  try {
    const doc = await db.get<ProjectDoc>(projectId, { conflicts: true });
    for (const rev of doc._conflicts ?? []) {
      const other = await db.get<ProjectDoc>(projectId, { rev });
      if (other.columns?.some(c => c.id === columnId)) return true;
    }
  } catch { /* project gone; the caller reports that */ }
  return false;
}

// Repairs that act on a reference to something missing. During a sync the
// "missing" project, status, field or linked task may simply not have
// arrived yet, so these wait until it settles.
const WAITS_FOR_SYNC = new Set<IntegrityIssue['type']>(['orphaned_project', 'orphaned_task', 'invalid_column', 'orphaned_custom_value', 'dangling_link', 'wrong_space']);

// CSV export — every non-deleted task, one row each. Status/Priority resolve
// to display names, not raw column_id / 1-2-3: CSV is a one-way, human-facing
// format. JSON export is the round-trippable one.
export async function exportTasksCSV(): Promise<string> {
  const [tasks, active, archived, spaces, fields] = await Promise.all([getAllTasksRaw(), getProjects(), getArchivedProjects(), getSpaces(), getCustomFieldDefs()]);
  const projById: Record<string, ProjectDoc> = Object.fromEntries([...active, ...archived].map(p => [p._id, p]));
  const spaceById: Record<string, SpaceDoc> = Object.fromEntries(spaces.map(s => [s._id!, s]));
  const PRIO_NAME: Record<number, string> = { 1: 'Low', 2: 'Medium', 3: 'High' };
  // A cell starting with = + - @ (or a tab/CR) is a formula to a spreadsheet,
  // and titles arrive by sync: those get a leading ' so they stay plain text.
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  // A spreadsheet shows a timestamp as written, so stored UTC becomes the
  // device's local date and time.
  const local = (iso: string | null | undefined) => {
    const d = new Date(iso ?? '');
    if (!iso || isNaN(d.getTime())) return iso ?? '';
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const header = ['Title', 'Space', 'Project', 'Status', 'Archived', 'Priority', 'Due Date', 'Reminder', 'Tags', 'Notes', ...fields.map(f => f.name), 'Created', 'Updated'];
  const lines = [header.map(esc).join(',')];
  for (const t of tasks) {
    if (t.deleted) continue;
    const proj = projById[t.project_id];
    const status = proj?.columns.find(c => c.id === t.column_id)?.name ?? '';
    lines.push([
      t.title, spaceById[proj?.space_id ?? t.space_id]?.name ?? '', proj?.name ?? '', status, t.archived || proj?.archived ? 'Yes' : '',
      PRIO_NAME[t.priority] ?? '', t.due_date ?? '', local(t.reminder_at), (t.tags ?? []).join('; '), t.body ?? '',
      ...fields.map(f => t.custom_values?.[f.id] ?? ''), local(t.created_at), local(t.updated_at),
    ].map(esc).join(','));
  }
  // The BOM tells Excel on Windows the file is UTF-8, not the ANSI code page.
  return '﻿' + lines.join('\r\n');
}


// ── Integrity check + repair ──────────────────────────────────────────────────

export interface IntegrityIssue {
  type: 'orphaned_project' | 'orphaned_task' | 'invalid_column' | 'no_columns' | 'conflict'
      | 'orphaned_custom_value' | 'dangling_link' | 'unarchived_in_archived' | 'attachment_mismatch' | 'wrong_space';
  docId: string;
  description: string;
}

type NamedDoc = { _id: string; type?: string; title?: string; name?: string };
function named(d: NamedDoc): string {
  const name = d.title ?? d.name;
  if (name) return `${d.type === 'task' ? 'Task' : d.type === 'project' ? 'Project' : d.type === 'space' ? 'Space' : 'Item'} "${name}"`;
  if (d._id.startsWith('tag:')) return `The color of #${d._id.slice(4)}`;
  if (d._id.startsWith(NOTE_PREFIX)) return "A project's notes";
  return d._id === 'meta:custom_fields' ? 'Your list of fields' : 'A setting';
}

export async function checkIntegrity(): Promise<{ issues: IntegrityIssue[]; checked: number }> {
  const issues: IntegrityIssue[] = [];

  // Every doc except the changelog, in two range scans. Not one allDocs over
  // the whole database: that pulls in every log: doc -- thousands after a few
  // months -- loads their bodies, and counts them as "items checked" though no
  // check below looks at one. Not a per-prefix allowlist either; the same rows
  // feed the conflict pass at the bottom, and an allowlist there quietly
  // stopped reporting conflicts on docs the Resolve-conflicts screen can fix.
  const rows = await conflictBearingRows();
  const docs = rows.map(r => r.doc as (SpaceDoc | ProjectDoc | TaskDoc) | undefined)
    .filter((d): d is SpaceDoc | ProjectDoc | TaskDoc => !!d && !d._id!.startsWith('_'));

  const spaces = docs.filter(d => d.type === 'space') as SpaceDoc[];
  const projects = docs.filter(d => d.type === 'project') as ProjectDoc[];
  const tasks = docs.filter(d => d.type === 'task') as TaskDoc[];
  const spaceIds = new Set(spaces.map(s => s._id));
  const projectIds = new Set(projects.map(p => p._id));
  const taskIds = new Set(tasks.map(t => t._id));
  const fieldIds = await knownFieldIds();
  const archivedProjectIds = new Set(projects.filter(p => p.archived).map(p => p._id));
  // archiveProject() leaves finished tasks (last status) as they are, so
  // only an unfinished task in an archived project is out of place.
  const lastColOf = new Map(projects.map(p => [p._id, p.columns?.at(-1)?.id]));

  for (const p of projects) {
    if (!spaceIds.has(p.space_id)) {
      issues.push({ type: 'orphaned_project', docId: p._id!, description: `Project "${p.name}" points to a missing space` });
    }
    if (!p.columns || p.columns.length === 0) {
      issues.push({ type: 'no_columns', docId: p._id!, description: `Project "${p.name}" has no statuses. Open it and add one, then run this check again to move its tasks in.` });
    }
  }

  const projectById = new Map(projects.map(p => [p._id!, p]));
  for (const t of tasks) {
    if (t.deleted) continue;
    if (!projectIds.has(t.project_id)) {
      issues.push({ type: 'orphaned_task', docId: t._id!, description: `Task "${t.title}" points to a missing project` });
      continue;
    }
    const proj = projectById.get(t.project_id);
    if (proj && proj.columns?.length && !proj.columns.some(c => c.id === t.column_id) && !(await statusInConflictingRevision(proj._id, t.column_id))) {
      issues.push({ type: 'invalid_column', docId: t._id!, description: `Task "${t.title}" points to a missing status in "${proj.name}"` });
    }
    // Moving a project rewrites its tasks' space after the project itself; a
    // write that collided, or a task another device added meanwhile, keeps
    // the old one and shows under the wrong space.
    if (proj && t.space_id !== proj.space_id) {
      issues.push({ type: 'wrong_space', docId: t._id!, description: `Task "${t.title}" is filed under a different space than its project "${proj.name}"` });
    }

    // A custom field can be deleted while tasks still carry values keyed to
    // its id. Nothing renders them and nothing else cleans them up, so they
    // sit in the doc -- and in every sync payload -- forever.
    const staleFields = Object.keys(t.custom_values ?? {}).filter(id => !fieldIds.has(id));
    if (staleFields.length) {
      issues.push({ type: 'orphaned_custom_value', docId: t._id!, description: `Task "${t.title}" still holds values from ${staleFields.length === 1 ? 'a deleted field' : `${staleFields.length} deleted fields`}` });
    }

    // pruneOldDeletedTasks() hard-deletes trashed tasks after 3 months, so
    // anything that named one keeps an id pointing at nothing. Reads already
    // ignore unresolvable ids, so this is cleanup, not a visible break.
    const dangling = [...(t.related ?? []), ...(t.blocked_by ?? [])].filter(id => !taskIds.has(id));
    if (dangling.length) {
      issues.push({ type: 'dangling_link', docId: t._id!, description: `Task "${t.title}" links to ${dangling.length} task${dangling.length === 1 ? '' : 's'} that no longer exist` });
    }

    // archiveProject() cascades archived onto its tasks, but an import or a
    // sync merge can land a task into an archived project without it.
    if (!t.archived && archivedProjectIds.has(t.project_id) && t.column_id !== lastColOf.get(t.project_id)) {
      issues.push({ type: 'unarchived_in_archived', docId: t._id!, description: `Task "${t.title}" is active inside an archived project` });
    }

    // attachments[] is loggable metadata; the bytes live in PouchDB's own
    // _attachments. Either side can outlive the other -- a phantom row shows
    // an attachment that cannot open, an orphaned blob counts against the
    // 10MB cap while nothing references it.
    const blobKeys = new Set(Object.keys((t as { _attachments?: Record<string, unknown> })._attachments ?? {}));
    const metaKeys = (t.attachments ?? []).map(a => a.key);
    const phantom = metaKeys.filter(k => !blobKeys.has(k));
    const orphanBlobs = [...blobKeys].filter(k => !metaKeys.includes(k));
    if (phantom.length || orphanBlobs.length) {
      issues.push({ type: 'attachment_mismatch', docId: t._id!, description: `Task "${t.title}" lists files that don't match the ones it holds (${phantom.length} missing, ${orphanBlobs.length} extra)` });
    }
  }

  // log: docs are deliberately not scanned for conflicts: their ids embed a
  // random suffix, so two devices can never mint the same one and a
  // conflicting revision is not reachable.
  for (const row of rows) {
    // See scanConflicts()'s comment — conflicts live on row.doc._conflicts,
    // never on row.value.
    const doc = row.doc as { _conflicts?: string[] } | undefined;
    if (doc?._conflicts?.length) {
      // Never auto-resolved. Keeping whichever revision PouchDB calls the
      // winner is arbitrary, not "most recent", so repairing this silently
      // discarded one device's edit. Sync settings has a screen for choosing,
      // and scanConflicts() already auto-settles the only safe case (a
      // pristine default vs a real edit) -- whatever is left is a genuine
      // disagreement that needs a person.
      issues.push({ type: 'conflict', docId: row.id, description: `${named(row.doc as NamedDoc)} was edited on two devices. Choose which of the ${doc._conflicts.length + 1} versions to keep in Settings → Sync.` });
    }
  }

  // Only records a check actually inspected -- counting logs here made the
  // number look impressive and mean nothing.
  return { issues, checked: spaces.length + projects.length + tasks.length };
}

// Applies safe, well-understood fixes only. "no_columns" is deliberately
// left for manual review — inventing default statuses for a project the
// user configured a specific way is too destructive to do silently.
// `known` lets a caller that has just run checkIntegrity() hand its result
// straight in. Without it a maintenance run scanned the whole database twice
// -- once for the check step, once inside here -- and a third time when
// anything was left unfixed.
export async function repairDatabase(known?: IntegrityIssue[]): Promise<{ fixed: number; skipped: number }> {
  const issues = known ?? (await checkIntegrity()).issues;
  let fixed = 0, skipped = 0;

  // A sync that stopped short counts too: a first pull cut off part way, or
  // one that failed, leaves tasks whose project or status comes later, and
  // a repair written now would replicate over their real placement.
  const status = syncState.status;
  // With sync off nothing is arriving, whatever the last status said.
  const syncing = isSyncEnabled() && (status !== 'idle' || (hasSavedSyncUrl() && !syncState.lastSynced));
  for (const issue of issues) {
    if (syncing && WAITS_FOR_SYNC.has(issue.type)) { skipped++; continue; }
    const before = fixed;
    try {
      if (issue.type === 'orphaned_task') {
        const doc = await db.get<TaskDoc>(issue.docId);
        // Always land it in a real project. Archiving it while leaving the
        // dangling project_id is not a fix: checkIntegrity does not skip
        // archived tasks, so the same task would come back as an orphan on
        // every later run. Unsorted cannot be deleted, so creating a
        // home there is always available.
        let fallback = (await getProjects('space:unsorted'))[0];
        if (!fallback) fallback = await createProject('space:unsorted', 'Recovered');
        await db.put({ ...doc, project_id: fallback._id, space_id: fallback.space_id, column_id: fallback.columns[0]?.id ?? doc.column_id, updated_at: now(), source: currentSource() });
        fixed++;
      } else if (issue.type === 'invalid_column') {
        const doc = await db.get<TaskDoc>(issue.docId);
        const proj = await db.get<ProjectDoc>(doc.project_id);
        await db.put({ ...doc, column_id: proj.columns[0]?.id ?? doc.column_id, updated_at: now(), source: currentSource() });
        fixed++;
      } else if (issue.type === 'orphaned_project') {
        const doc = await db.get<ProjectDoc>(issue.docId);
        await db.put({ ...doc, space_id: 'space:unsorted', updated_at: now(), source: currentSource() });
        fixed++;
      } else if (issue.type === 'orphaned_custom_value') {
        const doc = await db.get<TaskDoc>(issue.docId);
        const live = await knownFieldIds();
        const custom_values = Object.fromEntries(
          Object.entries(doc.custom_values ?? {}).filter(([id]) => live.has(id)),
        );
        await db.put({ ...doc, custom_values, updated_at: now(), source: currentSource() });
        fixed++;
      } else if (issue.type === 'dangling_link') {
        const doc = await db.get<TaskDoc>(issue.docId);
        const exists = async (id: string) => {
          try { await db.get(id); return true; } catch { return false; }
        };
        const keep = async (ids: string[]) => {
          const flags = await Promise.all(ids.map(exists));
          return ids.filter((_, i) => flags[i]);
        };
        const related = doc.related ? await keep(doc.related) : undefined;
        const blocked_by = doc.blocked_by ? await keep(doc.blocked_by) : undefined;
        await db.put({ ...doc, related, blocked_by, updated_at: now(), source: currentSource() });
        fixed++;
      } else if (issue.type === 'unarchived_in_archived') {
        const doc = await db.get<TaskDoc>(issue.docId);
        // archivedWithProject, because this is the project's archive catching
        // up -- exactly what archiveProject()'s cascade does. Without the flag
        // un-archiving the project would never bring this task back, so the
        // repair would quietly make the hiding permanent.
        await db.put({ ...doc, archived: true, archivedWithProject: true, updated_at: now(), source: currentSource() });
        fixed++;
      } else if (issue.type === 'wrong_space') {
        const doc = await db.get<TaskDoc>(issue.docId);
        const proj = await db.get<ProjectDoc>(doc.project_id);
        await db.put({ ...doc, space_id: proj.space_id, updated_at: now(), source: currentSource() });
        fixed++;
      } else if (issue.type === 'attachment_mismatch') {
        const doc = await db.get<TaskDoc & { _attachments?: Record<string, unknown> }>(issue.docId);
        const blobKeys = new Set(Object.keys(doc._attachments ?? {}));
        // Drop metadata rows whose bytes are gone. The reverse -- bytes with
        // no metadata row -- is left alone: removing them needs a separate
        // revision per attachment, and dead bytes are a space cost, not a
        // broken card.
        const attachments = (doc.attachments ?? []).filter(a => blobKeys.has(a.key));
        await db.put({ ...doc, attachments, updated_at: now(), source: currentSource() });
        fixed++;
      } else {
        skipped++;
      }
    } catch {
      skipped++;
    }
    if (fixed > before) await logTaskOrProject(issue.docId, 'repaired');
  }

  invalidateTaskCache();
  await scanConflicts();
  return { fixed, skipped };
}

// Pure orchestration for Settings' maintenance run: SettingsPanel.svelte wires
// this to its reactive step-list UI via the onStep callback, so the
// sequencing/error-handling stays testable without mounting the component.
type MaintStepKey = 'check' | 'repair' | 'history' | 'trash' | 'compact';
// Set once a full compaction has completed, so the expensive whole-history
// pass is never repeated on a database that cannot accumulate revisions.
// localStorage, not a doc: this is about one device's local storage, and
// syncing it would make one device's compaction silence another's.
const COMPACTED_KEY = 'offlog_compacted';

export type MaintStatus = 'running' | 'done' | 'skipped' | 'error';
export interface MaintStepResult { key: MaintStepKey; status: MaintStatus; note: string }

// Emits a 'running' result for each step right before it starts (so the
// caller's UI can show a per-step spinner) and one final done/skipped/error
// result once it settles -- callers that only care about the end state can
// filter for `status !== 'running'`.
export interface MaintOptions {
  // Asked before repair, which rewrites documents and drops conflicting
  // revisions with no undo. Lives here as a callback rather than a direct
  // confirmAction() call because db/ must never import UI.
  confirmRepair?: (issues: IntegrityIssue[]) => Promise<boolean>;
  // Polled between steps. A step already in flight always finishes -- there
  // is no safe way to interrupt a bulkDocs or a compaction partway.
  isCancelled?: () => boolean;
}

export async function runMaintenanceSteps(
  onStep: (result: MaintStepResult) => void,
  opts: MaintOptions = {},
): Promise<{ remainingIssues: IntegrityIssue[]; cancelled: boolean }> {
  let remainingIssues: IntegrityIssue[] = [];
  const cancelled = () => opts.isCancelled?.() === true;
  const stop = (...rest: MaintStepKey[]) => {
    for (const k of rest) onStep({ key: k, status: 'skipped', note: 'Canceled' });
    return { remainingIssues, cancelled: true };
  };

  onStep({ key: 'check', status: 'running', note: '' });
  const { issues, checked } = await checkIntegrity();
  onStep({ key: 'check', status: 'done', note: issues.length === 0 ? `No problems found (${checked} spaces, projects and tasks checked)` : `${issues.length} problem${issues.length === 1 ? '' : 's'} found` });

  if (cancelled()) return stop('repair', 'history', 'trash', 'compact');

  if (issues.length === 0) {
    onStep({ key: 'repair', status: 'skipped', note: 'Nothing to repair' });
  } else if (opts.confirmRepair && !(await opts.confirmRepair(issues))) {
    remainingIssues = issues;
    onStep({ key: 'repair', status: 'skipped', note: 'Skipped — not confirmed' });
  } else {
    onStep({ key: 'repair', status: 'running', note: '' });
    const { fixed, skipped } = await repairDatabase(issues);
    onStep({ key: 'repair', status: 'done', note: `Fixed ${fixed}${skipped ? `, ${skipped} need manual review` : ''}` });
    if (skipped > 0) {
      const after = await checkIntegrity();
      remainingIssues = after.issues;
    }
  }

  if (cancelled()) return stop('history', 'trash', 'compact');

  onStep({ key: 'history', status: 'running', note: '' });
  const prunedLogs = await pruneOldLogs();
  onStep({ key: 'history', status: 'done', note: prunedLogs > 0 ? `Removed ${prunedLogs} entr${prunedLogs === 1 ? 'y' : 'ies'} older than 6 months` : 'Nothing old enough to remove' });

  if (cancelled()) return stop('trash', 'compact');

  onStep({ key: 'trash', status: 'running', note: '' });
  const prunedTasks = await pruneOldDeletedTasks();
  onStep({ key: 'trash', status: 'done', note: prunedTasks > 0 ? `Removed ${prunedTasks} item${prunedTasks === 1 ? '' : 's'} older than 3 months` : 'Nothing old enough to remove' });

  // Compaction is the expensive step by a wide margin: PouchDB's _compact
  // walks the whole changes feed from seq 0 and fires one compactDocument()
  // per row concurrently, so on a heavily-churned database it queues
  // thousands of IndexedDB transactions, starves the main thread for
  // minutes, and the modal cannot even repaint.
  //
  // It is also almost always pointless here. core.ts opens the database with
  // auto_compaction, so superseded revision bodies are discarded as each
  // write lands and nothing accumulates. The only way this run can free
  // space is if it just deleted something -- a repair, pruned history, or
  // pruned trash. When all three did nothing there is, by construction,
  // nothing new to reclaim.
  //
  // The exception is a database that predates auto_compaction: it carries
  // real accumulated revisions and needs one full pass. COMPACTED_KEY marks
  // that pass as done so it is paid once, never again.
  if (cancelled()) return stop('compact');

  // Once, ever -- not "whenever this run deleted something". auto_compaction
  // discards a superseded revision body as the new one lands, so rewriting a
  // doc during repair, or tombstoning one during a prune, leaves nothing
  // behind for a later compaction to collect. Re-running it after those steps
  // walked the whole changes feed for zero bytes and blocked the UI for
  // minutes doing it.
  //
  // The one database that genuinely needs the pass is one that predates
  // auto_compaction and carries real accumulated revisions. That is a
  // migration, so it is paid once and recorded.
  const everCompacted = localStorage.getItem(COMPACTED_KEY) === '1';
  if (everCompacted) {
    onStep({ key: 'compact', status: 'skipped', note: 'Nothing to reclaim — space is freed as you work' });
  } else {
    onStep({ key: 'compact', status: 'running', note: '' });
    const before = await storageUsage();
    await db.compact();
    localStorage.setItem(COMPACTED_KEY, '1');
    const after = await storageUsage();
    const freed = before !== null && after !== null ? before - after : null;
    onStep({ key: 'compact', status: 'done', note: describeFreed(freed) });
  }

  return { remainingIssues, cancelled: false };
}

// navigator.storage is absent or permission-gated on some platforms, so a
// missing reading is normal and must not read as "freed nothing".
async function storageUsage(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    return typeof est?.usage === 'number' ? est.usage : null;
  } catch { return null; }
}

function describeFreed(bytes: number | null): string {
  if (bytes === null) return 'Reclaimed disk space';
  // The estimate is coarse and can drift upward between the two readings;
  // reporting a negative number as a gain would be worse than saying nothing.
  if (bytes < 64 * 1024) return 'Nothing left to reclaim';
  const mb = bytes / 1048576;
  return `Freed ${mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`}`;
}

