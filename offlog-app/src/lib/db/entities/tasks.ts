// Task reads, creation, the updateTask() write path (with the positional
// "done" check and recurrence reset), duplication, moving between projects
// and archiving. Reads projects straight from the database, so it never
// imports projects.ts.
import { getDefaultReminderTime } from '../../../config';
import type { ProjectDoc, TaskDoc } from '../../types';
import { wordSet, wordSetSimilarity, localDateStr, advanceDate } from '../../utils';
import { mergeEdits, mergeText, statusNow } from './taskMerge';
import { db, currentSource, getAllTasksRaw, invalidateTaskCache, now, nanoid, logChange, queueTaskWrite, bulkWrite, computeDropPosition, slotIsTied } from '../core';
import type { Slot } from '../core';

// Filters the in-memory task list rather than querying a Mango index: an
// index catches up on every edit at the next query (150-350ms at 20,000
// tasks), while the cache catches up per change and is already warm.
export async function getTasksForProject(projectId: string): Promise<TaskDoc[]> {
  const all = await getAllTasksRaw();
  return all.filter(d => d.project_id === projectId && !d.deleted && !d.archived);
}

// Duplicate-title nudge, scoped to *within one project* on purpose (unlike
// findProjectsByName/findSpacesByName): task titles repeat harmlessly across a
// workspace ("Follow up", "Review"), so a global check would just be noise.
export async function findTasksByTitleInProject(projectId: string, title: string, excludeId?: string): Promise<TaskDoc[]> {
  const key = title.trim().toLowerCase();
  if (!key) return [];
  const tasks = await getTasksForProject(projectId);
  return tasks.filter(t => t._id !== excludeId && t.title.trim().toLowerCase() === key);
}

// Fuzzy duplicate-notes nudge — a global scan (unlike the task-title check
// above), since a duplicated note plausibly lives in a different project than
// where it was first written. Skips bodies under 20 chars: word-overlap
// similarity is meaningless noise at that length. Local word-overlap only,
// never a network call.
// Each note's word set, keyed by _rev so an edited note re-tokenizes. Rebuilt
// from the live task list on every call, so it never outgrows it.
let _noteWords = new Map<string, { rev: string; words: Set<string> }>();
export async function findSimilarNotes(taskId: string | null, body: string, threshold = 0.6): Promise<{ taskId: string; title: string; similarity: number }[]> {
  const text = body.trim();
  if (text.length < 20) return [];
  const all = await getAllTasksRaw();
  const words = wordSet(text);
  const out: { taskId: string; title: string; similarity: number }[] = [];
  const next = new Map<string, { rev: string; words: Set<string> }>();
  for (const t of all) {
    if (t._id === taskId || t.deleted || !t.body || t.body.trim().length < 20) continue;
    let entry = _noteWords.get(t._id!);
    if (!entry || entry.rev !== t._rev) entry = { rev: t._rev!, words: wordSet(t.body) };
    next.set(t._id!, entry);
    const sim = wordSetSimilarity(words, entry.words);
    if (sim >= threshold) out.push({ taskId: t._id!, title: t.title, similarity: sim });
  }
  _noteWords = next;
  return out.sort((a, b) => b.similarity - a.similarity).slice(0, 3);
}

// `overrides` lets a caller set more than the title in the same write as
// creation. A create() followed by an update() would log two entries
// ("Created" then "Edited") for what should read as one action.
export async function createTask(
  projectId: string, spaceId: string, columnId: string, title: string,
  overrides?: Partial<Pick<TaskDoc, 'priority' | 'due_date' | 'reminder_at' | 'tags' | 'body' | 'custom_values' | 'checklist' | 'recurrence' | 'recurrenceInterval' | 'recurrenceWeekdaysOnly'>>,
): Promise<TaskDoc> {
  const existing = await getTasksForProject(projectId);
  const colTasks = existing.filter(t => t.column_id === columnId);
  const maxPos = colTasks.length ? Math.max(...colTasks.map(t => t.position)) : 0;
  const ts = now();
  const doc: TaskDoc = {
    _id: `task:${nanoid()}`, type: 'task',
    project_id: projectId, space_id: spaceId, column_id: columnId,
    title, body: overrides?.body ?? '', priority: overrides?.priority ?? 1,
    due_date: overrides?.due_date ?? null, reminder_at: overrides?.reminder_at ?? null,
    tags: overrides?.tags ?? [],
    custom_values: overrides?.custom_values, checklist: overrides?.checklist,
    recurrence: overrides?.recurrence ?? null,
    recurrenceInterval: overrides?.recurrenceInterval, recurrenceWeekdaysOnly: overrides?.recurrenceWeekdaysOnly,
    position: maxPos + 1024,
    deleted: false, created_at: ts, updated_at: ts, source: currentSource(),
  };
  await db.put(doc);
  invalidateTaskCache();
  let projName: string | undefined;
  try { projName = (await db.get<ProjectDoc>(projectId)).name; } catch {}
  await logChange(doc._id!, 'create', undefined, undefined, undefined, { task_title: title, project_name: projName });
  return doc;
}

// Computes the reset-in-place fields for a recurring task that just got
// completed. A recurring series is ONE task doc that resets, never a second
// spawned card -- completion is recorded only in the log entry updateTask()
// writes, so no duplicate card is ever left sitting in the done column.
function computeRecurrenceReset(doc: TaskDoc, proj: ProjectDoc): Partial<TaskDoc> | null {
  const firstColId = proj.columns[0]?.id;
  if (!firstColId || !doc.recurrence) return null;

  // Advances from the task's ORIGINAL due_date, not from today: a task due
  // every Monday stays on Monday even when completed on a Wednesday.
  // Advancing from "today" would drift the schedule on every late completion.
  const baseDate = doc.due_date ?? localDateStr(new Date());
  const nextDate = advanceDate(baseDate, doc.recurrence, doc.recurrenceInterval, doc.recurrenceWeekdaysOnly, doc.repeat_day);
  const monthDay = doc.recurrence === 'monthly' ? doc.repeat_day ?? Number(baseDate.slice(8)) : undefined;

  let nextReminder: string | null = null;
  if (doc.remindOnDue && !doc.reminder_at) {
    const [h, m] = getDefaultReminderTime().split(':').map(Number);
    const d = new Date(`${nextDate}T00:00:00`);
    d.setHours(h, m, 0, 0);
    // A late repeat's next turn can be due already; a reminder time past is
    // none (the PC would ring it at once, the phone never). It comes back
    // with the turn after, from the due date.
    nextReminder = d.getTime() > Date.now() ? d.toISOString() : null;
  } else if (doc.reminder_at) {
    // Moved by as many days as the due date, so a reminder set for "the
    // evening before" stays the evening before. Days, not milliseconds: the
    // day the clocks change is an hour shorter or longer.
    const days = Math.round((Date.parse(`${nextDate}T00:00:00Z`) - Date.parse(`${baseDate}T00:00:00Z`)) / 864e5);
    const d = new Date(doc.snoozed_from ?? doc.reminder_at);
    d.setDate(d.getDate() + days);
    nextReminder = d.toISOString();
  }

  // Checklist structure carries over, but every item starts unchecked --
  // the new occurrence hasn't had any of its steps done yet.
  const resetChecklist = doc.checklist?.map(i => ({ text: i.text, done: false }));

  return {
    column_id: firstColId, due_date: nextDate, reminder_at: nextReminder, checklist: resetChecklist,
    repeat_day: monthDay !== undefined && monthDay > Number(nextDate.slice(8)) ? monthDay : undefined,
    snoozed_from: undefined, last_done: localDateStr(new Date()),
  };
}

// Skip one recurrence occurrence: the same date/reminder/checklist advance a
// real completion gets, minus the column_id -- skipping isn't completing, so
// the task stays where it sits. Routed through updateTask() for the usual
// write-queue serialization, cache invalidation and log entry; because
// column_id never changes here it can't re-trigger computeRecurrenceReset().
export async function skipRecurrence(id: string): Promise<TaskDoc> {
  const doc = await db.get<TaskDoc>(id);
  if (!doc.recurrence) throw new Error('This task is not set to repeat.');
  let proj: ProjectDoc | null = null;
  try { proj = await db.get<ProjectDoc>(doc.project_id); } catch {}
  if (!proj) throw new Error("Could not find this task's project.");
  const reset = computeRecurrenceReset(doc, proj);
  if (!reset) throw new Error('This task is not set to repeat.');
  const { column_id, last_done, ...rest } = reset;
  return updateTask(id, rest);
}

export function updateTask(id: string, changes: Partial<TaskDoc>): Promise<TaskDoc> {
  return queueTaskWrite(id, () => updateTaskImpl(id, changes));
}

// For a change derived from the doc's current value (append to an array,
// clear a field only if it still holds X): `compute` runs inside the per-task
// write queue on the freshly read doc, so a concurrent write to the same task
// can't be overwritten by a value computed from an older read. Returning null
// writes nothing. Internal to entities/: not re-exported from the db barrel.
export function updateTaskFrom(id: string, compute: (doc: TaskDoc) => Partial<TaskDoc> | null): Promise<TaskDoc> {
  return queueTaskWrite(id, () => updateTaskImpl(id, compute));
}

// An open editor's save: `edits` against the `base` it opened on, merged into
// the task as stored. The caller checks `deleted` on the result: the edits are
// kept on a task another device moved to the Recycle bin meanwhile.
export function saveTaskEdits(id: string, base: TaskDoc, edits: Partial<TaskDoc>, project: ProjectDoc): Promise<TaskDoc> {
  return queueTaskWrite(id, async () => {
    const now = await db.get<TaskDoc>(id);
    let to: ProjectDoc | null = null;
    try { to = await db.get<ProjectDoc>(now.project_id); } catch {}
    const merged = mergeEdits(base, edits, now, project, to);
    return Object.keys(merged).length ? updateTaskImpl(id, merged) : now;
  });
}

// The phone's note: `text` was typed over `base`, which may no longer be what
// is stored.
export function saveTaskNote(id: string, base: string, text: string): Promise<TaskDoc> {
  return updateTaskFrom(id, doc => ({ body: mergeText(base, text, doc.body ?? '') }));
}

// One tag added to or removed from the task as stored, never a whole list
// read earlier: a tag that arrived from another device meanwhile stays.
export function addTaskTag(id: string, tag: string): Promise<TaskDoc> {
  return updateTaskFrom(id, doc => (doc.tags.includes(tag) ? null : { tags: [...doc.tags, tag] }));
}
export function removeTaskTag(id: string, tag: string): Promise<TaskDoc> {
  return updateTaskFrom(id, doc => (doc.tags.includes(tag) ? { tags: doc.tags.filter(x => x !== tag) } : null));
}

// Clears a fired or stale reminder only if the task still holds the reminder
// the caller saw -- a reminder set since then (on this device or synced in)
// must survive.
export async function clearReminderIfUnchanged(id: string, reminderAt: string): Promise<void> {
  await updateTaskFrom(id, doc => doc.reminder_at === reminderAt ? { reminder_at: null } : null);
}

async function projectWithStatus(columnId: string): Promise<ProjectDoc | null> {
  const res = await db.allDocs<ProjectDoc>({ startkey: 'project:', endkey: 'project:￰', include_docs: true });
  return res.rows.map(r => r.doc).find(p => p?.columns?.some(c => c.id === columnId)) ?? null;
}

async function updateTaskImpl(id: string, changesOrCompute: Partial<TaskDoc> | ((doc: TaskDoc) => Partial<TaskDoc> | null)): Promise<TaskDoc> {
  const doc = await db.get<TaskDoc>(id);
  const asked = typeof changesOrCompute === 'function' ? changesOrCompute(doc) : changesOrCompute;
  if (!asked) return doc;
  // A date or reminder set anew no longer follows the old one.
  const changes: Partial<TaskDoc> = { ...asked };
  if (doc.repeat_day && 'due_date' in asked && asked.due_date !== doc.due_date && !('repeat_day' in asked)) changes.repeat_day = undefined;
  if (doc.snoozed_from && 'reminder_at' in asked && asked.reminder_at !== doc.reminder_at && !('snoozed_from' in asked)) changes.snoozed_from = undefined;

  // Resolve project once -- needed both to detect "moved into the last
  // column" (this app's positional definition of "done") and, if so,
  // to compute the recurrence reset below.
  let proj: ProjectDoc | null = null;
  try { proj = await db.get<ProjectDoc>(doc.project_id); } catch {}

  // A status picked in the task's old project (another device moved it
  // meanwhile, or an Undo after a move) is mapped as an open editor's save
  // is, so the task never holds a status its project doesn't have.
  if (changes.column_id !== undefined && !('project_id' in changes) && proj && !proj.columns.some(c => c.id === changes.column_id)) {
    const from = await projectWithStatus(changes.column_id);
    const mapped = from ? statusNow(changes.column_id, from, proj) : undefined;
    if (mapped) changes.column_id = mapped; else delete changes.column_id;
  }

  const isMove      = changes.column_id !== undefined && changes.column_id !== doc.column_id;
  const isDelete    = !!changes.deleted;
  const isCompleting = isMove && !!proj && changes.column_id === proj.columns.at(-1)?.id;

  // recurrenceReset's fields win over `changes` on conflict (e.g. a
  // recurring task can't be simultaneously "completed" and manually
  // moved somewhere else in the same call -- completion takes priority),
  // but everything else the caller sent (title/tags/priority edited in
  // the same CardDetail save, say) still applies normally.
  // Computed from the task as edited: a step added, a date moved or Repeat
  // turned off in the same save counts.
  const edited: TaskDoc = { ...doc, ...changes };
  const recurrenceReset = isCompleting && edited.recurrence && proj ? computeRecurrenceReset(edited, proj) : null;
  const finalChanges: Partial<TaskDoc> = recurrenceReset ? { ...changes, ...recurrenceReset } : changes;

  await db.put({ ...doc, ...finalChanges, updated_at: now(), source: currentSource() });
  invalidateTaskCache();

  // Collect genuinely changed fields (excluding position/meta) -- always
  // against `changes` (what the caller asked for), not finalChanges, so
  // a completed recurring task's diff list still reads as "what actually
  // changed" (due date moved, checklist reset) rather than being
  // swallowed by comparing against itself.
  const skip = new Set(['updated_at', 'source', 'position', 'column_id', 'repeat_day', 'snoozed_from', 'last_done']);
  // undefined/null and an empty object/array both mean "nothing here".
  // CardDetail.save() always sends the full custom_values/checklist shape
  // (defaulting to {}/[]), while a task that never had either stores the field
  // as undefined. Without this check every save on such a task logs a false
  // "Custom fields updated"/"Checklist updated" diff: JSON.stringify(undefined)
  // returns undefined, which never equals "{}" or "[]".
  const isEmpty = (v: unknown) => v == null || (typeof v === 'object' && Object.keys(v).length === 0);
  const diffs: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(finalChanges) as (keyof TaskDoc)[]) {
    if (skip.has(key)) continue;
    const from = doc[key], to = finalChanges[key];
    if (isEmpty(from) && isEmpty(to)) continue;
    if (JSON.stringify(from) !== JSON.stringify(to)) {
      diffs[key] = { from, to };
    }
  }

  const projName = proj?.name;
  const taskTitle = (changes.title as string | undefined) ?? doc.title;

  // isDelete checked first: only one log entry is written per call, and if a
  // caller ever combined a delete with a column move, logging "moved" and
  // dropping the delete from history would be the worse outcome.
  if (isDelete) {
    await logChange(id, 'delete', undefined, undefined, undefined, { task_title: doc.title, project_name: projName });
  } else if (isMove) {
    // Logs the transition the user actually triggered (Backlog -> Done),
    // not the auto-reset resting state (back in Backlog) -- diffs still
    // shows the real due-date/checklist changes so the log entry reads as
    // "moved to Done, due date advanced to <next>" even though the task
    // itself never stays there.
    const fromName = proj?.columns.find(c => c.id === doc.column_id)?.name ?? doc.column_id;
    const toName   = proj?.columns.find(c => c.id === changes.column_id)?.name ?? changes.column_id!;
    await logChange(id, 'move', 'column_id', fromName, toName, {
      task_title: taskTitle, project_name: projName,
      diffs: Object.keys(diffs).length ? diffs : undefined,
    });
  } else if (Object.keys(diffs).length) {
    await logChange(id, 'update', undefined, undefined, undefined, { task_title: taskTitle, project_name: projName, diffs });
  }

  return { ...doc, ...finalChanges, updated_at: now(), source: currentSource() } as TaskDoc;
}

export async function duplicateTask(id: string): Promise<TaskDoc> {
  const src = await db.get<TaskDoc>(id);
  const existing = await getTasksForProject(src.project_id);
  const colTasks = existing.filter(t => t.column_id === src.column_id);
  const maxPos = colTasks.length ? Math.max(...colTasks.map(t => t.position)) : 0;
  const ts = now();
  const doc: TaskDoc = {
    ...src,
    _id: `task:${nanoid()}`,
    _rev: undefined,
    title: `${src.title} (copy)`,
    position: maxPos + 1024,
    deleted: false,
    archived: false,
    pinned: false,
    reminder_at: null,
    // A copy of a repeating task finished today is not itself finished.
    last_done: undefined,
    snoozed_from: undefined,
    created_at: ts,
    updated_at: ts,
    source: currentSource(),
  };
  await db.put(doc);
  invalidateTaskCache();
  let projName: string | undefined;
  try { projName = (await db.get<ProjectDoc>(src.project_id)).name; } catch {}
  await logChange(doc._id!, 'create', undefined, undefined, undefined, { task_title: doc.title, project_name: projName });
  return doc;
}

// Where a task sat in its project; hand it back to moveTaskToProject to undo.
export type TaskPlace = Pick<TaskDoc, 'project_id' | 'column_id' | 'position'>;

// The status a task takes in another project: the one with the same name,
// else done stays done and the rest start at the first. A repeating task is
// never left in the last status: reaching it is what advances the series.
function statusInProject(task: TaskDoc, from: ProjectDoc | null, to: ProjectDoc): string {
  const key = (s: string) => s.trim().toLowerCase();
  const first = to.columns[0].id, last = to.columns.at(-1)!.id;
  const name = from?.columns.find(c => c.id === task.column_id)?.name;
  const same = name === undefined ? undefined : to.columns.find(c => key(c.name) === key(name))?.id;
  const target = same ?? (from && task.column_id === from.columns.at(-1)?.id ? last : first);
  return task.recurrence && target === last ? first : target;
}

// Not updateTask(): that reads a new column_id against the old project and
// could take the move for a completion. Everything else on the task stays,
// field values the new project doesn't use included. `place` puts it at an
// exact status and position (Undo). Resolves to where the task was.
export function moveTaskToProject(id: string, projectId: string, place?: Pick<TaskPlace, 'column_id' | 'position'>): Promise<TaskPlace> {
  return queueTaskWrite(id, async () => {
    const doc = await db.get<TaskDoc>(id);
    const was: TaskPlace = { project_id: doc.project_id, column_id: doc.column_id, position: doc.position };
    if (doc.project_id === projectId) return was;
    const to = await db.get<ProjectDoc>(projectId);
    if (!to.columns.length) throw new Error('The project has no statuses.');
    let from: ProjectDoc | null = null;
    try { from = await db.get<ProjectDoc>(doc.project_id); } catch {}

    const exact = !!place && to.columns.some(c => c.id === place.column_id);
    const column_id = exact ? place!.column_id : statusInProject(doc, from, to);
    const col = (await getTasksForProject(projectId)).filter(t => t.column_id === column_id);
    const position = exact ? place!.position : col.reduce((max, t) => Math.max(max, t.position), 0) + 1024;

    await db.put({ ...doc, project_id: projectId, space_id: to.space_id, column_id, position, updated_at: now(), source: currentSource() });
    invalidateTaskCache();
    await logChange(id, 'move', 'project_id', from?.name ?? '?', to.name, { task_title: doc.title, project_name: to.name });
    return was;
  });
}

export async function getArchivedTasksForProject(projectId: string): Promise<TaskDoc[]> {
  const all = await getAllTasksRaw();
  return all.filter(d => d.project_id === projectId && !d.deleted && !!d.archived);
}

export async function unarchiveTask(id: string): Promise<void> {
  // Routed through updateTask() (like archiveTask() below), not a direct
  // db.put(), so it logs a changelog entry the way archiving does.
  // Clearing archivedWithProject too: once restored by hand the task is no
  // longer something the project's own un-archive should act on.
  await updateTask(id, { archived: false, archivedWithProject: false });
}

export async function archiveTask(id: string): Promise<void> {
  // Deliberately not flagged as archivedWithProject: this is the user's own
  // choice, and unarchiveProject() must leave it alone.
  await updateTask(id, { archived: true, archivedWithProject: false });
}

// Returns the ids it archived, so Undo restores exactly those.
export async function archiveColumnTasks(projectId: string, columnId: string, only?: string[]): Promise<string[]> {
  const tasks = await getTasksForProject(projectId);
  const toArchive = tasks.filter(t => (only ? only.includes(t._id!) : t.column_id === columnId) && !t.archived);
  if (!toArchive.length) return [];
  await Promise.all(toArchive.map(t => updateTask(t._id!, { archived: true })));
  return toArchive.map(t => t._id!);
}

export async function getTaskById(id: string): Promise<TaskDoc | null> {
  try { return await db.get<TaskDoc>(id); } catch { return null; }
}

// The position for a card placed into `slot`. When its neighbours tie, the
// group is first numbered evenly in its shown order, so the card lands where
// it was put. Reordering, so no History entries.
export async function positionFor(slot: Slot<TaskDoc>): Promise<number> {
  if (!slotIsTied(slot.group, slot.index)) return computeDropPosition(slot.group, slot.index);
  const ids = slot.group.map(t => t._id!);
  const r = await db.allDocs<TaskDoc>({ keys: ids, include_docs: true });
  const fresh = new Map(r.rows.flatMap(row => ('doc' in row && row.doc ? [[row.id, row.doc] as const] : [])));
  const ts = now();
  const changed: TaskDoc[] = [];
  const group = slot.group.map((t, i) => {
    const position = (i + 1) * 1024, doc = fresh.get(t._id!);
    if (doc && doc.position !== position) changed.push({ ...doc, position, updated_at: ts, source: currentSource() });
    return { ...t, position };
  });
  if (changed.length) { await bulkWrite(changed); invalidateTaskCache(); }
  return computeDropPosition(group, slot.index);
}
