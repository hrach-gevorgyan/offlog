<script lang="ts">
  import { watch } from '../watch.svelte';
  import { isTextField } from '../textField';
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { fade, scale } from 'svelte/transition';
  import { scrimIn, scrimOut, centredIn, centredOut, exitMs } from '../motion';
  import type { TaskDoc, ProjectDoc, CustomFieldDef } from '../types';
  import { saveTaskEdits, getTaskById, updateTask, deleteTask, getAllTags, archiveTask, unarchiveTask, duplicateTask, skipRecurrence, getCustomFieldDefs, findTasksByTitleInProject, findSimilarNotes, getRelatedTasks, searchTasksForLinking, linkRelatedTask, unlinkRelatedTask, getBlockingTasks, linkBlockedBy, unlinkBlockedBy, moveTaskToProject } from '../db';
  import { reloadTasks, showError } from '../store';
  import { confirmAction } from '../confirm';
  import { closeOnBack, isTopLayer, releaseLayer } from '../modalStack';
  import { holdModal } from '../modalHold';
  import { underPanel } from './openPanels';
  import { trapFocus } from '../focusTrap';
  import { keepOnLeave } from '../openEdits';
  import { localDateStr, dueDateShort } from '../utils';
  import { haptic } from '../haptics';
  import ActionsMenu from './carddetail/ActionsMenu.svelte';
  import StatusPills from './carddetail/StatusPills.svelte';
  import FieldRows from './carddetail/FieldRows.svelte';
  import ExtrasSection from './carddetail/ExtrasSection.svelte';
  import { AttachmentDraft } from './carddetail/attachmentDraft.svelte';
  import MarkdownEditor from '../shared/MarkdownEditor.svelte';
  import { openWebLink } from './openWebLink';
  import { isoToLocalInput, dueDateToReminderInput, openAttachmentFile, saveAttachmentFile } from '../shared/taskHelpers';
  import { isTauri } from '../../config';
  import { askOpenFile } from './openNotice';
  import { offerUndo, shortTitle } from '../undoToast';
  import { offerMoveBack } from './taskUndo';
  import { offerCopyUndo } from './kanban/cardActions';
  import { moveSnapshot } from '../completion';
  const OPEN_NOTICE_KEY = 'offlog_attachment_open_notice_off';
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = $state(false);
  onMount(() => { __introReady = true; });
  const covered = underPanel();

  // Kept as opened: while this instance still saves on its way out, the parent's
  // value may already be the next task, or none.
  interface Props {
    task: TaskDoc;
    project: ProjectDoc;
    onclose?: () => void;
    onopenRelated?: (detail: string) => void;
  }

  let { task: taskProp, project: projectProp, onclose, onopenRelated }: Props = $props();

  const task = untrack(() => taskProp), project = untrack(() => projectProp);

    // Closing hides the markup first and only tells the parent once the outro
  // has played -- the parent's {#if} destroys this component the instant it
  // hears, which would cut the exit off before its first frame.
  //
  // modalStack is deliberately untouched: closeOnBack() still runs
  // history.back() immediately and unwinds its own entry, so back-button
  // behaviour is identical. Only the parent notification waits.
  //
  // The duration is read HERE, at close time, so Reduce Motion is honoured
  // even if it was switched on after this modal opened.
  // Every way out keeps what was typed, as on the phone. Done, ×, Escape and
  // the scrim go through finish(), which stays open if a write fails; a back
  // gesture closes straight away, so the close itself saves. Archive, duplicate,
  // move and skip save first and then set `leaving`; Delete only sets it: its
  // edits are not wanted. A back gesture while finish() is still saving leaves
  // that save to finish (`saving`), or the edit is written twice.
  let leaving = false;
  const saveOnTheWay = () => { if (!leaving && !saving) afterKept(persist).then(reportErrors, () => reportErrors(['Could not save the task. Please try again.'])); };
  // Leaving the window saves the typing and stays open (openEdits.ts).
  let keeping: Promise<unknown> = Promise.resolve();
  function afterKept<T>(job: () => Promise<T>): Promise<T> {
    const run = keeping.then(job);
    keeping = run.catch(() => {});
    return run;
  }
  onDestroy(keepOnLeave(quitting => {
    if (leaving || saving) return keeping;
    return afterKept(() => persist(quitting ? 'all' : 'typed')).then(reportErrors);
  }));
  const layer = closeOnBack(() => {
    saveOnTheWay();
    __introReady = false;
    setTimeout(() => onclose?.(), exitMs.medium);
  });
  // A save that outlives the window must not navigate back from what replaced it.
  function requestClose() { if (!destroyed) layer(); }
  // Replaced by another task or view without closing.
  onDestroy(() => { if (releaseLayer(layer)) saveOnTheWay(); });

  let actionsMenu = $state<ReturnType<typeof ActionsMenu>>();
  let fieldRows = $state<ReturnType<typeof FieldRows>>();

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(layer)) return;
    // An open ⋯ menu (or its project list) takes the first Escape; the editor the next.
    if (actionsMenu?.escape()) return;
    finish();
  }
  const closeMoveList = () => actionsMenu?.closeMoveList();

  let title = $state.raw(task.title);
  let body = $state.raw(task.body);

  // Duplicate nudges never block saving — see utils.ts's header comment.
  // Debounced because both re-fire on every keystroke via the two-way
  // bound title/body inputs, and checkNotesSimilarity scans every task's
  // body in the whole app, not just this project.
  //
  // Each lookup is stamped from `latestQuery` and only the newest may write
  // its result: these resolve out of order, and a slow earlier one would
  // otherwise overwrite the answer for what is typed now. A plain const
  // object, so bumping it never re-triggers a reactive block.
  const latestQuery = { title: 0, notes: 0, links: 0 };
  let duplicateTitleHint = $state('');
  let titleCheckTimer: ReturnType<typeof setTimeout> | undefined;
  async function checkTitleDuplicate(t: string, projectId: string, excludeId?: string) {
    const seq = ++latestQuery.title;
    if (!t.trim()) { duplicateTitleHint = ''; return; }
    try {
      const matches = await findTasksByTitleInProject(projectId, t, excludeId);
      if (seq !== latestQuery.title) return;
      duplicateTitleHint = matches.length ? `Another task titled "${t.trim()}" already exists in this project.` : '';
    } catch { /* a nudge only; a failed lookup just shows none */ }
  }

  let similarNotesHint = $state('');
  let notesCheckTimer: ReturnType<typeof setTimeout> | undefined;
  async function checkNotesSimilarity(text: string, excludeId?: string) {
    const seq = ++latestQuery.notes;
    try {
      const matches = await findSimilarNotes(excludeId ?? null, text);
      if (seq !== latestQuery.notes) return;
      similarNotesHint = matches.length
        ? `This looks similar to notes on "${matches[0].title}" (${Math.round(matches[0].similarity * 100)}% word overlap).`
        : '';
    } catch { /* a nudge only; a failed lookup just shows none */ }
  }
  // As tall as its text, from the start: a long title must not open cut off.
  function fitTitle(t: HTMLTextAreaElement) {
    t.style.height = 'auto';
    if (t.scrollHeight) t.style.height = t.scrollHeight + 'px';
  }
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
    clearTimeout(titleCheckTimer); clearTimeout(notesCheckTimer);
    draft.destroy();
  });
  let priority = $state.raw(task.priority);
  // The picker works in strings; priority stays 1|2|3 for persist().
  let priorityStr = $state.raw(untrack(() => String(priority)));
  const statusOptions = project.columns.map(col => ({ value: col.id, label: col.name }));
  let due_date = $state.raw(task.due_date ?? '');
  const reminderAtOpen = task.reminder_at ? isoToLocalInput(task.reminder_at) : '';
  let reminder_at = $state.raw(reminderAtOpen);
  let remindOnDue = $state.raw(task.remindOnDue ?? false);

  // Recurrence needs a due_date to advance from. Clearing the due date while
  // a repeat rule is set would leave a rule nothing can act on, so clear it
  // too rather than silently keep a rule the UI no longer shows a control for.
  // recurrenceStr is the single source of truth; recurrence is a pure
  // derived value, never assigned to.
  let recurrenceStr = $state.raw(task.recurrence ?? '');
  // Custom recurrence intervals: every N days/weeks/months, plus a
  // "weekdays only" toggle for daily. Kept as a plain string bound to the
  // number input (not a number directly) so an in-progress empty/partial
  // edit doesn't collapse to NaN -- recurrenceInterval below is the
  // derived, clamped value actually sent on save.
  let recurrenceIntervalStr = $state.raw(String(task.recurrenceInterval ?? 1));
  let recurrenceWeekdaysOnly = $state.raw(task.recurrenceWeekdaysOnly ?? false);
  let column_id = $state.raw(task.column_id);
  let tags = $state.raw<string[]>([...(task.tags ?? [])]);
  let pinned = $state.raw(task.pinned ?? false);
  // Flat, not nested/reorderable. Batched into persist() like tags/custom
  // fields, not an immediate write per toggle — consistent with every
  // other field in this form.
  let checklist = $state.raw<{ text: string; done: boolean }[]>((task.checklist ?? []).map(i => ({ ...i })));
  let checklistInput = $state('');
  let allTags = $state.raw<string[]>([]);
  let projectTags = $state.raw<string[]>([]);
  let saving = false;
  let showHistory = $state(false);

  // Task linking, non-directional "related to" only. Batched into persist()
  // like every other field on this card -- add/remove just edit this local
  // list; the diff against originalRelatedIds is replayed as real
  // linkRelatedTask()/unlinkRelatedTask() calls when Save is actually
  // clicked, so closing the card any other way discards it same as a tag.
  let relatedTasks = $state.raw<TaskDoc[]>([]);
  let linkInput = $state('');
  let linkSuggestions = $state.raw<TaskDoc[]>([]);
  let originalRelatedIds = new Set<string>();

  async function loadRelatedTasks() {
    relatedTasks = await getRelatedTasks(task._id!);
    originalRelatedIds = new Set(relatedTasks.map(t => t._id!));
  }

  // "Blocked by" — same batched pattern, its own list and field: Related stays
  // non-directional and dependency-free. Both show in LinkedBlock.
  let blockingTasks = $state.raw<TaskDoc[]>([]);
  let originalBlockedByIds = new Set<string>();

  async function loadBlockingTasks() {
    blockingTasks = await getBlockingTasks(task._id!);
    originalBlockedByIds = new Set(blockingTasks.map(t => t._id!));
  }

  // Field definitions are global (Settings → Organize → Manage Custom
  // Fields), not managed from here — CardDetail only reads and fills in
  // values. custom_values stays keyed by field id, not name (see
  // types.ts), so a field rename in Settings doesn't orphan values.
  let customFields = $state.raw<CustomFieldDef[]>([]);
  let customValues = $state.raw<Record<string, string | number | null>>({ ...(task.custom_values ?? {}) });

  // Only the due date *value* is mandatory (joining Status/Priority/
  // Tags); Repeat and Reminder live in Extras along with Checklist/Custom
  // fields/Related. Notes sit under the title, always open: they are what
  // the person wrote, not an extra.
  let showExtras = $state(false);
  let showAttachmentsBlock = $state(false);

  // TaskHistoryPanel is only ever needed if the user clicks "Show history" —
  // loading it as a dynamic import keeps its query/formatting logic out of
  // the main bundle for the common case where nobody opens it.
  let TaskHistoryPanelComp = $state.raw<typeof import('../shared/TaskHistoryPanel.svelte').default | null>(null);
  let loadingHistory = false;

  onDestroy(holdModal());
  onMount(async () => {
    try {
      [allTags, projectTags, customFields] = await Promise.all([getAllTags(), getAllTags(project._id), getCustomFieldDefs()]);
      await Promise.all([loadRelatedTasks(), loadBlockingTasks()]);
    } catch {
      showError('Could not load task details. Please try again.');
    }
  });

  async function loadHistory() {
    if (showHistory) { showHistory = false; return; }
    if (loadingHistory) return;
    try {
      if (!TaskHistoryPanelComp) {
        loadingHistory = true;
        TaskHistoryPanelComp = (await import('../shared/TaskHistoryPanel.svelte')).default;
      }
      showHistory = true;
    } catch (e) {
      showError('Could not load task history. Please try again.');
    } finally {
      loadingHistory = false;
    }
  }

  function addChecklistItem() {
    const t = checklistInput.trim();
    if (!t) return;
    checklist = [...checklist, { text: t, done: false }];
    checklistInput = '';
  }
  function toggleChecklistItem(i: number) {
    haptic(checklist[i]?.done ? 'off' : 'on');
    checklist = checklist.map((item, idx) => idx === i ? { ...item, done: !item.done } : item);
  }
  function setChecklist(next: typeof checklist) { checklist = next; }
  // Undo puts the step back where it was: in the open window, or in the task
  // as saved once the window has closed.
  function removeChecklistItem(i: number) {
    const step = checklist[i];
    checklist = checklist.filter((_, idx) => idx !== i);
    const at = (list: typeof checklist) => [...list.slice(0, i), step, ...list.slice(i)];
    offerUndo(`step:${task._id}`, 'Step removed', async () => {
      if (!destroyed) { checklist = at(checklist); return; }
      const now = await getTaskById(task._id!);
      if (!now) return;
      await updateTask(task._id!, { checklist: at(now.checklist ?? []) });
      await refresh();
    }, true);
  }
  function onChecklistKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); addChecklistItem(); }
  }

  function searchLinks(q: string, related: TaskDoc[], blocking: TaskDoc[]) {
    const seq = ++latestQuery.links;
    if (!q) { linkSuggestions = []; return; }
    // Only a task linked both ways has nothing left to offer.
    const both = related.map(t => t._id!).filter(id => blocking.some(b => b._id === id));
    searchTasksForLinking(q, task._id!, both)
      .then(r => { if (seq === latestQuery.links) linkSuggestions = r; })
      .catch(() => { if (seq === latestQuery.links) linkSuggestions = []; });
  }

  // These just edit the local lists -- see relatedTasks' own comment.
  // The suggestion is already a full TaskDoc (searchTasksForLinking()'s
  // result), so no round-trip through the database is needed to display it.
  function addLink(kind: 'related' | 'blocked', otherId: string) {
    const found = linkSuggestions.find(s => s._id === otherId);
    linkInput = '';
    linkSuggestions = [];
    if (!found) return;
    if (kind === 'related') { if (!relatedTasks.some(t => t._id === otherId)) relatedTasks = [...relatedTasks, found]; }
    else if (!blockingTasks.some(t => t._id === otherId)) blockingTasks = [...blockingTasks, found];
  }

  function removeLink(kind: 'related' | 'blocked', otherId: string) {
    if (kind === 'related') relatedTasks = relatedTasks.filter(t => t._id !== otherId);
    else blockingTasks = blockingTasks.filter(t => t._id !== otherId);
  }

  // Replays the relatedTasks/blockingTasks diffs as real link/unlink calls
  // on Save, in place -- succeeded items are removed from the diff so a
  // second Save (after fixing an error below) doesn't redo them. A blocked-by
  // cycle is only ever caught here, not at add time: the invalid link is rolled back out of the local list so it
  // doesn't sit there looking like it worked when it never will.
  async function flushRelated(): Promise<string[]> {
    const errors: string[] = [];
    const currentIds = new Set(relatedTasks.map(t => t._id!));
    for (const id of [...originalRelatedIds]) {
      if (currentIds.has(id)) continue;
      try { await unlinkRelatedTask(task._id!, id); originalRelatedIds.delete(id); }
      catch { errors.push('Could not remove a related-task link. Please try again.'); }
    }
    for (const id of currentIds) {
      if (originalRelatedIds.has(id)) continue;
      try { await linkRelatedTask(task._id!, id); originalRelatedIds.add(id); }
      catch { errors.push('Could not link a related task. Please try again.'); }
    }
    return errors;
  }

  async function flushBlockedBy(): Promise<string[]> {
    const errors: string[] = [];
    const currentIds = new Set(blockingTasks.map(t => t._id!));
    for (const id of [...originalBlockedByIds]) {
      if (currentIds.has(id)) continue;
      try { await unlinkBlockedBy(task._id!, id); originalBlockedByIds.delete(id); }
      catch { errors.push('Could not remove a dependency. Please try again.'); }
    }
    for (const id of currentIds) {
      if (originalBlockedByIds.has(id)) continue;
      try {
        await linkBlockedBy(task._id!, id);
        originalBlockedByIds.add(id);
      } catch (e) {
        const name = blockingTasks.find(t => t._id === id)?.title ?? 'that task';
        errors.push(e instanceof Error && e.message === 'circular dependency'
          ? `Can't be blocked by "${name}" — these two tasks already block each other.`
          : `Could not link "${name}" as a blocker. Please try again.`);
        blockingTasks = blockingTasks.filter(t => t._id !== id);
      }
    }
    return errors;
  }

  // File attachments: staged in the draft, written by persist().
  const draft = new AttachmentDraft(task._id!, task.attachments ?? []);

  // Files dropped or pasted anywhere on the editor; what came in is shown.
  async function attachAndShow(files: File[]) {
    if (!files.length || leaving) return;
    draft.attachFiles(files);
    showExtras = true;
    showAttachmentsBlock = true;
    await draft.job;
    await tick();
    document.querySelector('.attachments-field')?.scrollIntoView?.({ block: 'nearest' });
  }

  let dropping = $state(false);
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  function onFileDragOver(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
    dropping = true;
  }
  // Every element the pointer crosses fires this; only leaving the whole
  // editor, or the window, has nowhere inside to go to.
  function onFileDragLeave(e: DragEvent) {
    if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) dropping = false;
  }
  // Caught on the way down: the notes editor would type a text file's contents.
  function onFileDrop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dropping = false;
    attachAndShow(Array.from(e.dataTransfer!.files));
  }

  // Office copies a picture of the text along with the text: in a text field
  // the text wins.
  function onFilePaste(e: ClipboardEvent) {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (!files.length || !isTopLayer(layer)) return;
    if (isTextField(e.target) && e.clipboardData!.types.includes('text/plain')) return;
    e.preventDefault();
    e.stopPropagation();
    attachAndShow(files.map(named));
  }
  // A pasted screenshot has no name of its own.
  function named(f: File): File {
    if (!/^image\.\w+$/i.test(f.name)) return f;
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
    return new File([f], `Screenshot ${localDateStr(d)} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.${f.name.split('.').pop()}`, { type: f.type });
  }

  // Open hands any file type to Windows, so the first one asks; ticking the
  // box makes every later Open on this PC go straight through.
  async function confirmOpenAttachment(key: string, filename: string): Promise<boolean> {
    if (!isTauri() || localStorage.getItem(OPEN_NOTICE_KEY) === '1') return true;
    const size = draft.attachments.find(a => a.key === key)?.size ?? 0;
    const answer = await askOpenFile(filename, size, draft.thumbnailUrls[key] ?? null);
    if (answer.open && answer.dontAsk) localStorage.setItem(OPEN_NOTICE_KEY, '1');
    return answer.open;
  }

  async function openAttachment(key: string, filename: string) {
    try {
      if (!(await confirmOpenAttachment(key, filename))) return;
      const blob = await draft.blob(key);
      if (blob) await openAttachmentFile(blob, filename);
    } catch {
      showError('Could not open that attachment. Please try again.');
    }
  }

  async function saveAttachment(key: string, filename: string) {
    try {
      const blob = await draft.blob(key);
      if (blob) await saveAttachmentFile(blob, filename);
    } catch {
      showError('Could not save that attachment. Please try again.');
    }
  }

  // The values last written or opened with; edits are told from these.
  let base: TaskDoc = task;
  // 'typed' is a save with the editor still open: it leaves out what is not
  // final until the task is closed -- a half-entered step or tag, a removed
  // file, links, and the status, which can finish a repeating task.
  async function persist(what: 'all' | 'typed' | 'all but status' = 'all'): Promise<string[]> {
    const errors: string[] = [];
    if (what !== 'typed') {
      // Typed but not entered yet.
      addChecklistItem();
      await fieldRows?.addTag();
      await draft.job;
      errors.push(
        ...await draft.flush(),
        ...await flushRelated(),
        ...await flushBlockedBy(),
      );
    }
    try {
      const edited: Partial<TaskDoc> = {
        // A cleared title keeps the old one, as on the phone: a task with no
        // name has nothing to show on its card.
        title: title.trim() ? title : base.title, body,
        priority: priority as 1 | 2 | 3,
        due_date: due_date || null,
        // The input drops seconds; untouched, it must not count as an edit.
        reminder_at: reminder_at === reminderAtOpen ? task.reminder_at : reminder_at ? new Date(reminder_at).toISOString() : null,
        ...(what === 'all' ? { column_id } : {}), tags, pinned, remindOnDue,
        custom_values: customValues, checklist, recurrence,
        recurrenceInterval: recurrence ? recurrenceInterval : undefined,
        recurrenceWeekdaysOnly: recurrence === 'daily' ? recurrenceWeekdaysOnly : undefined,
      };
      // Only what was edited here: a field written back unchanged from the
      // moment the card opened would undo a change made meanwhile (a
      // notification's Done or Snooze, a cleared reminder, a synced edit).
      const before: Partial<Record<keyof TaskDoc, unknown>> = base;
      // The editor holds false / [] / {} where the doc may have nothing at all.
      const blank = (v: unknown) => v == null || v === false || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
      const same = (a: unknown, b: unknown) => (blank(a) && blank(b)) || JSON.stringify(a) === JSON.stringify(b);
      const changes = Object.fromEntries(
        Object.entries(edited).filter(([k, v]) => !same(v, before[k as keyof TaskDoc])),
      ) as Partial<TaskDoc>;
      if (Object.keys(changes).length) {
        const saved = await saveTaskEdits(task._id!, base, changes, project);
        base = { ...base, ...changes };
        if (saved?.deleted && !task.deleted && !toldDeleted) {
          toldDeleted = true;
          showError('This task was deleted on another device. Your changes are in the Recycle bin copy.');
        }
      } else if (what === 'typed') return errors;
    } catch (e) {
      errors.push('Could not save the rest of the task. Please try again.');
    }
    await refresh();
    return errors;
  }
  // After a write that landed, a list that cannot refresh is no failure of
  // it: the lists catch up on the next change.
  const refresh = () => reloadTasks().catch(() => {});
  let toldDeleted = false;

  function reportErrors(errors: string[]) {
    if (errors.length) showError(errors.length === 1 ? errors[0] : `${errors.length} things didn't save: ${errors.join(' ')}`);
  }

  async function saveFirst(what: 'all' | 'all but status' = 'all'): Promise<string[]> {
    saving = true;
    try { return await afterKept(() => persist(what)); }
    catch { return ['Could not save the task. Please try again.']; }
    finally { saving = false; }
  }

  // A new status is saved on its own, last, so Undo can put back what it
  // changed (a repeating task moves on to its next date when finished).
  async function finish() {
    if (saving || leaving) return;
    const moved = column_id !== base.column_id;
    let errors = await saveFirst(moved ? 'all but status' : 'all');
    let before: Partial<TaskDoc> | null = null;
    if (moved && !errors.length) {
      try { const now = await getTaskById(task._id!); if (now) before = moveSnapshot(now); } catch { /* no Undo then */ }
      errors = await saveFirst();
    }
    // Stays open so the user can see and fix what failed.
    if (errors.length) { reportErrors(errors); return; }
    leaving = true;
    requestClose();
    if (moved && before) offerMoveBack({ ...task, title: base.title }, before, column_id, project.columns);
  }

  async function softDelete() {
    if (!(await confirmAction('Move this task to the Recycle bin?', { danger: true, confirmLabel: 'Delete' }))) return;
    try {
      await deleteTask(task._id!);
      await refresh();
      leaving = true;
      requestClose();
    } catch (e) {
      showError('Could not delete task. Please try again.');
    }
  }

  // Saves the edits first, so they are there when it is restored.
  async function archive() {
    if (saving || leaving) return;
    const errors = await saveFirst();
    if (errors.length) { reportErrors(errors); return; }
    const id = task._id!, name = base.title;
    try {
      await archiveTask(id);
      await refresh();
      leaving = true;
      requestClose();
    } catch {
      showError('Could not archive task. Please try again.');
      return;
    }
    offerUndo(`archive:${id}`, `Archived "${shortTitle(name)}"`, async () => { await unarchiveTask(id); await reloadTasks(); });
  }

  // An archived task reached from search: it can be put back where it was.
  let archived = $state.raw(!!task.archived);
  async function restoreFromArchive() {
    try {
      await unarchiveTask(task._id!);
      await refresh();
      archived = false;
    } catch {
      showError('Could not restore this task. Please try again.');
    }
  }

  // Saves the edits first, so the copy is what the editor shows.
  async function duplicate() {
    if (saving || leaving) return;
    const errors = await saveFirst();
    if (errors.length) { reportErrors(errors); return; }
    let copyId: string;
    try {
      copyId = (await duplicateTask(task._id!))._id!;
    } catch (e) {
      showError('Could not duplicate task. Please try again.');
      return;
    }
    await refresh();
    leaving = true;
    requestClose();
    offerCopyUndo(copyId, base.title);
  }

  // Saves the edits first, so they go along to the new project.
  async function moveToProject(target: ProjectDoc) {
    if (saving || leaving || target._id === project._id) return;
    const errors = await saveFirst();
    if (errors.length) { reportErrors(errors); return; }
    const id = task._id!;
    let was: Awaited<ReturnType<typeof moveTaskToProject>>;
    try {
      was = await moveTaskToProject(id, target._id);
      await refresh();
      leaving = true;
      requestClose();
    } catch {
      showError('Could not move this task. Please try again.');
      return;
    }
    offerUndo(`move:${id}`, `Moved to ${shortTitle(target.name)}`, async () => { await moveTaskToProject(id, was.project_id, was); await reloadTasks(); });
  }

  // Skip one recurrence occurrence: advances due date/reminder/checklist
  // to the next occurrence without logging a completion, for the day
  // you're not doing this one but don't want the series stuck overdue.
  // Closes afterward (same as archive/
  // duplicate/delete above) rather than patching local state, since the
  // task's due date/checklist just changed underneath this open editor.
  // Saves the edits first, but not a status of done: finishing would skip twice.
  async function skipToNext() {
    if (saving || leaving) return;
    const errors = await saveFirst(column_id === project.columns.at(-1)?.id ? 'all but status' : 'all');
    if (errors.length) { reportErrors(errors); return; }
    leaving = true;
    const id = task._id!;
    let was: TaskDoc | null, next: TaskDoc;
    try {
      was = await getTaskById(id);
      next = await skipRecurrence(id);
      await refresh();
      requestClose();
    } catch (e) {
      leaving = false;
      showError('Could not skip to the next occurrence. Please try again.');
      return;
    }
    if (!was) return;
    const before = { due_date: was.due_date, reminder_at: was.reminder_at, checklist: was.checklist, repeat_day: was.repeat_day, snoozed_from: was.snoozed_from };
    offerUndo(`skip:${id}`, next?.due_date ? `Skipped to ${dueDateShort(next.due_date)}` : 'Skipped', async () => { await updateTask(id, before); await reloadTasks(); }, true);
  }
  watch(() => [title, project, task], () => { clearTimeout(titleCheckTimer); titleCheckTimer = setTimeout(() => checkTitleDuplicate(title, project._id, task._id), 350); });
  watch(() => [body, task], () => { clearTimeout(notesCheckTimer); notesCheckTimer = setTimeout(() => checkNotesSimilarity(body, task._id), 350); });
  watch(() => showAttachmentsBlock, () => { if (showAttachmentsBlock) draft.ensureThumbnails(); });
  watch(() => priorityStr, () => { priority = (Number(priorityStr) || 1) as 1 | 2 | 3; });
  // With no date left the reminder has nothing to follow, and its controls are off.
  watch(() => [remindOnDue, due_date, task], () => { if (remindOnDue && !due_date) { remindOnDue = false; if (task.due_date) reminder_at = ''; } });
  // Only a changed date moves it: recomputing on open would replace a snoozed
  // or already shown reminder, and ring it again.
  watch(() => [remindOnDue, due_date, task, reminderAtOpen], () => { if (remindOnDue && due_date) reminder_at = task.remindOnDue && due_date === task.due_date ? reminderAtOpen : dueDateToReminderInput(due_date); });
  watch(() => [due_date, recurrenceStr], () => { if (!due_date && recurrenceStr) recurrenceStr = ''; });
  let recurrence = $derived((recurrenceStr || null) as 'daily' | 'weekly' | 'monthly' | null);
  let recurrenceInterval = $derived(Math.max(1, Math.min(365, parseInt(recurrenceIntervalStr, 10) || 1)));
  watch(() => [linkInput, relatedTasks, blockingTasks], () => searchLinks(linkInput.trim(), relatedTasks, blockingTasks));
</script>

<svelte:window onpastecapture={onFilePaste} onkeydown={onWindowKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if __introReady}
<div class="overlay" class:card-under={$covered} ondragovercapture={onFileDragOver} ondragleave={onFileDragLeave} ondropcapture={onFileDrop} onclick={(e) => { if (e.target === e.currentTarget) finish(); }} in:fade={scrimIn} out:fade={scrimOut}>
  <div class="panel" class:dropping role="dialog" aria-modal="true" aria-label="Edit task" onscroll={closeMoveList} use:trapFocus in:scale={centredIn} out:scale={centredOut}>
    <div class="panel-header">
      <textarea class="title-input" bind:value={title} aria-label="Task title" placeholder="Task title" rows="1" {@attach fitTitle} oninput={(e) => fitTitle(e.currentTarget)}></textarea>
      <ActionsMenu
        bind:this={actionsMenu} {project} {pinned} {showHistory} {archived}
        ontogglepin={() => pinned = !pinned} onhistory={loadHistory}
        onarchive={archive} onrestore={restoreFromArchive}
        onduplicate={duplicate} ondelete={softDelete} onmove={moveToProject}
      />
      <button class="close-btn" onclick={finish} aria-label="Close">
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>
      </button>
    </div>
    {#if duplicateTitleHint}<p class="dup-name-hint">{duplicateTitleHint}</p>{/if}

    <StatusPills options={statusOptions} bind:column_id />

    <FieldRows bind:this={fieldRows} bind:due_date bind:priorityStr bind:tags {allTags} {projectTags} />

    <div class="notes-field">
      <span class="sr">Notes</span>
      <MarkdownEditor bind:value={body} placeholderText="Add notes…  **bold**, - list, # heading" onLink={openWebLink} />
      {#if similarNotesHint}<p class="dup-name-hint">{similarNotesHint}</p>{/if}
    </div>

    <ExtrasSection
      {task} bind:showExtras bind:showAttachmentsBlock
      bind:recurrenceStr bind:recurrenceIntervalStr bind:recurrenceWeekdaysOnly {recurrence} {recurrenceInterval}
      {due_date} bind:reminder_at bind:remindOnDue {skipToNext}
      {checklist} bind:checklistInput {toggleChecklistItem} {removeChecklistItem} {addChecklistItem} {onChecklistKey} {setChecklist}
      {customFields} bind:customValues
      {relatedTasks} {blockingTasks} bind:linkInput {linkSuggestions} {addLink} {removeLink} {onopenRelated}
      {draft} {openAttachment} {saveAttachment}
    />

    {#if showHistory && TaskHistoryPanelComp}
      <TaskHistoryPanelComp taskId={task._id} />
    {/if}

  </div>
  {#if dropping}<div class="drop-hint">Drop to attach</div>{/if}
</div>
{/if}

<style>
  /* Same centered-card layout as SettingsPanel.svelte's
     .settings-overlay/.settings-panel: flex-centered overlay,
     fixed-width card, height fits content up to a cap, no entrance
     transition on the overlay/panel itself. */
  .overlay {
    position: fixed; inset: 0;
    background: rgba(0,0,0,.32);
    display: flex; align-items: center; justify-content: center;
    padding: env(safe-area-inset-top, 0px) 1rem env(safe-area-inset-bottom, 0px);
    /* Above every panel that can open a card while staying visible itself
       (TrashView/TimeTravelView z:402, GlobalSearch z:401, SettingsPanel
       z:301, QuickAdd z:501) — TimeTravelView in particular deliberately
       stays open behind a card, so "back" returns to it. Must also stay
       below ConfirmDialog's z:700/701, since CardDetail's own Delete
       button opens one on top of itself. */
    z-index: 600;
  }
  /* Settings, History or the Recycle bin opened over it (openPanels.ts):
     above the page and its + button's 300 stays hidden, below those. */
  .card-under { z-index: 190; }
  /* Solid, not see-through: over the scrim, see-through glass turns grey. */
  .panel {
    background: var(--surface);
    width: min(480px, 92vw);
    max-height: min(85vh, 760px);
    display: flex; flex-direction: column;
    padding: 1.1rem 1.25rem;
    gap: .55rem;
    border: 1px solid var(--glass-edge); border-radius: var(--radius);
    box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow);
    overflow-y: auto;
  }
  .panel.dropping { outline: 1.5px dashed var(--glass-edge-hover); outline-offset: 4px; box-shadow: var(--sel-ring); }
  .drop-hint {
    position: absolute; bottom: 32px; left: 50%; transform: translateX(-50%); pointer-events: none;
    padding: 8px 16px; border-radius: 999px; font-size: var(--fs-m); font-weight: 600;
    background: var(--inverse-surface); color: var(--on-inverse); box-shadow: var(--elev-2);
  }
  .panel-header { display: flex; gap: .15rem; align-items: flex-start; }
  .panel-header .title-input { margin-right: .4rem; }
  /* Centred on the title's first line, however many lines it wraps to. */
  .panel-header :global(.menu-wrap), .panel-header .close-btn { margin-top: 1px; }
  .title-input {
    flex: 1; font-size: var(--fs-t); font-weight: 700; letter-spacing: -.01em;
    border: none; border-bottom: 1.5px solid transparent;
    background: transparent; padding: .2rem 0;
    color: var(--text); line-height: 1.3;
    resize: none; overflow: hidden; min-height: 1.7rem;
    font-family: inherit;
  }
  .title-input:focus { outline: none; border-bottom-color: var(--glass-edge-hover); }

  .close-btn {
    background: none; border: none; cursor: pointer;
    width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: var(--radius-sm);
    font-size: var(--fs-m); color: var(--faint); padding: 0;
    flex-shrink: 0; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .close-btn:hover { background: var(--hover); color: var(--text); }
  .panel :global(.sr) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* One soft group of rows; fields inside it drop their own fill. */
  .notes-field :global(.md-editor) { background: none; border-color: var(--glass-edge); border-radius: var(--r-l); }

  .notes-field { display: flex; flex-direction: column; gap: .3rem; }
  .dup-name-hint { font-size: var(--fs-xs); color: var(--due-soon-ink); margin: 4px 0 0; line-height: 1.3; }

  /* .detail-block (the mandatory, always-visible Due date field) stays
     plain -- no card treatment, matching Status/Priority/Tags above. */

  textarea {
    flex: 1; resize: vertical; min-height: 90px;
    padding: .55rem .65rem; border: 1px solid var(--glass-edge);
    border-radius: var(--radius-sm); background: var(--field-bg); color: var(--text);
    font-family: 'Hanken Grotesk', sans-serif; font-size: var(--fs-m); line-height: 1.5;
  }
  textarea:focus { outline: none; border-color: var(--glass-edge-hover); background: var(--surface); box-shadow: var(--sel-ring); }
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--glass-edge); cursor: pointer;
    background: var(--sel-fill); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }

</style>
