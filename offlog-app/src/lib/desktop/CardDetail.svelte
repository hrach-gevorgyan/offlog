<script lang="ts">
  import { ICON } from '../shared/iconPaths';
  import { createEventDispatcher, onMount, onDestroy, tick } from 'svelte';
  import { fade, fly, scale, slide } from 'svelte/transition';
  import { scrimIn, scrimOut, centredIn, centredOut, popIn, popOut, revealIn, revealOut, exitMs } from '../motion';
  import type { TaskDoc, ProjectDoc, CustomFieldDef, TaskAttachment } from '../types';
  import { updateTask, deleteTask, getAllTags, archiveTask, unarchiveTask, duplicateTask, skipRecurrence, getCustomFieldDefs, findTasksByTitleInProject, findSimilarNotes, getRelatedTasks, searchTasksForLinking, linkRelatedTask, unlinkRelatedTask, getBlockingTasks, linkBlockedBy, unlinkBlockedBy, isBlockerResolved, addAttachment, deleteAttachment, getAttachmentBlob, ATTACHMENT_MAX_PER_TASK, getTagColorOverrides, ensureFreshTagColor, moveTaskToProject } from '../db';
  import { resolveTagColor, soften } from '../tagColors';
  import { PRIORITY_COLOR } from '../constants';
  import { ATTACHMENT_MAX_BYTES, isAttachmentExtensionAllowed, isAttachmentImage, attachmentExtension, attachmentMimeType } from '../attachments';
  import { reloadTasks, showError, projects, spaces } from '../store';
  import { groupProjects } from '../shared/projectGroups';
  import { confirmAction } from '../confirm';
  import { closeOnBack, isTopLayer, releaseLayer } from '../modalStack';
  import { holdModal } from '../modalHold';
  import { trapFocus } from '../focusTrap';
  import PinStar from './PinStar.svelte';
  import CalendarPicker from './CalendarPicker.svelte';
  import { findDuplicateChecklistItems, localDateStr } from '../utils';
  import { hapticToggle } from '../haptics';
  import RepeatReminderBlock from './carddetail/RepeatReminderBlock.svelte';
  import ChecklistBlock from './carddetail/ChecklistBlock.svelte';
  import CustomFieldsBlock from './carddetail/CustomFieldsBlock.svelte';
  import RelatedBlock from './carddetail/RelatedBlock.svelte';
  import BlockedByBlock from './carddetail/BlockedByBlock.svelte';
  import AttachmentsBlock from './carddetail/AttachmentsBlock.svelte';
  import MarkdownEditor from '../shared/MarkdownEditor.svelte';
  import { openWebLink } from './openWebLink';
  import { isoToLocalInput, dateFromToday, dueDateToReminderInput, formatExtrasSummary, blobToBase64, base64ToBlob, downscaleImage, openAttachmentFile, saveAttachmentFile } from '../shared/taskHelpers';
  import { isTauri } from '../../config';
  import { askOpenFile } from './openNotice';
  import { today } from '../today';
  import { offerUndo, shortTitle } from '../undoToast';
  const OPEN_NOTICE_KEY = 'offlog_attachment_open_notice_off';
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = false;
  onMount(() => { __introReady = true; });

  // The same per-tag color used everywhere else (Board cards, filters) --
  // one-time fetch, not a live subscribe, since an override changing while
  // this exact card is open is not worth the extra machinery.
  let tagColorOverrides: Record<string, string> = {};
  onMount(() => { getTagColorOverrides().then(o => tagColorOverrides = o).catch(() => {}); });

  // Kept as opened: while this instance still saves on its way out, the parent's
  // value may already be the next task, or none.
  let taskProp: TaskDoc, projectProp: ProjectDoc;
  export { taskProp as task, projectProp as project };
  const task = taskProp, project = projectProp;

  const dispatch = createEventDispatcher<{ close: void; openRelated: string }>();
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
  // gesture closes straight away, so the close itself saves. Delete, archive,
  // duplicate and skip set `leaving` first: their edits are not wanted. A back
  // gesture while finish() is still saving leaves that save to finish (`saving`),
  // or the edit is written twice.
  let leaving = false;
  const saveOnTheWay = () => { if (!leaving && !saving) persist().then(reportErrors, () => reportErrors(['Could not save the task. Please try again.'])); };
  const layer = closeOnBack(() => {
    saveOnTheWay();
    __introReady = false;
    setTimeout(() => dispatch('close'), exitMs.medium);
  });
  // A save that outlives the window must not navigate back from what replaced it.
  function requestClose() { if (!destroyed) layer(); }
  // Replaced by another task or view without closing.
  onDestroy(() => { if (releaseLayer(layer)) saveOnTheWay(); });

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(layer)) return;
    // The project list closes first, back to its menu row.
    if (movePlace) { movePlace = null; moveItemEl?.focus(); return; }
    // An open ⋯ menu takes the first Escape; the editor the next.
    if (showActionsMenu) { showActionsMenu = false; menuTriggerEl?.focus(); return; }
    finish();
  }

  // The status pills scroll sideways when they don't fit: each edge fades
  // while more pills sit past it, a mouse wheel scrolls the row, and the
  // current status is brought into view when the editor opens.
  let stFadeStart = false, stFadeEnd = false;
  function statusScroll(bar: HTMLElement) {
    const set = () => {
      stFadeStart = bar.scrollLeft > 1;
      stFadeEnd = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1;
    };
    const wheel = (e: WheelEvent) => {
      if (bar.scrollWidth <= bar.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      bar.scrollLeft += e.deltaY;
    };
    const on = bar.querySelector<HTMLElement>('.st.on');
    if (on) bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.clientWidth) / 2;
    set();
    bar.addEventListener('scroll', set, { passive: true });
    bar.addEventListener('wheel', wheel, { passive: false });
    // Resizing the window changes what overflows, so the fades follow it too.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(set);
    ro?.observe(bar);
    return { destroy() { bar.removeEventListener('scroll', set); bar.removeEventListener('wheel', wheel); ro?.disconnect(); } };
  }

  const DUE_SHORTCUTS: { label: string; days: number; months?: number }[] = [
    { label: 'Today', days: 0 },
    { label: 'Tomorrow', days: 1 },
    { label: '1 week', days: 7 },
    { label: '1 month', days: 0, months: 1 },
  ];

  // Soft guardrail only — a visible counter past this length, not a hard
  // block. Notes are unbounded markdown.
  const NOTES_SOFT_LIMIT = 500;

  let title = task.title;
  let body = task.body;

  // Duplicate nudges never block saving — see utils.ts's header comment.
  // Debounced because both re-fire on every keystroke via the two-way
  // bound title/body inputs, and checkNotesSimilarity scans every task's
  // body in the whole app, not just this project.
  //
  // Each lookup is stamped from `latestQuery` and only the newest may write
  // its result: these resolve out of order, and a slow earlier one would
  // otherwise overwrite the answer for what is typed now. A plain const
  // object, so bumping it never re-triggers a reactive block.
  const latestQuery = { title: 0, notes: 0, related: 0, blockedBy: 0 };
  let duplicateTitleHint = '';
  let titleCheckTimer: ReturnType<typeof setTimeout> | undefined;
  $: { clearTimeout(titleCheckTimer); titleCheckTimer = setTimeout(() => checkTitleDuplicate(title, project._id, task._id), 350); }
  async function checkTitleDuplicate(t: string, projectId: string, excludeId?: string) {
    const seq = ++latestQuery.title;
    if (!t.trim()) { duplicateTitleHint = ''; return; }
    try {
      const matches = await findTasksByTitleInProject(projectId, t, excludeId);
      if (seq !== latestQuery.title) return;
      duplicateTitleHint = matches.length ? `Another task titled "${t.trim()}" already exists in this project.` : '';
    } catch { /* a nudge only; a failed lookup just shows none */ }
  }

  let similarNotesHint = '';
  let notesCheckTimer: ReturnType<typeof setTimeout> | undefined;
  $: { clearTimeout(notesCheckTimer); notesCheckTimer = setTimeout(() => checkNotesSimilarity(body, task._id), 350); }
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
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
    clearTimeout(titleCheckTimer); clearTimeout(notesCheckTimer);
    for (const url of Object.values(thumbnailUrls)) URL.revokeObjectURL(url);
  });
  $: if (showAttachmentsBlock) ensureThumbnails();
  let priority = task.priority;
  // The picker works in strings; priority stays 1|2|3 for persist().
  let priorityStr = String(priority);
  $: priority = (Number(priorityStr) || 1) as 1 | 2 | 3;
  const statusOptions = project.columns.map(col => ({ value: col.id, label: col.name }));
  const priorityOptions = [
    { value: '1', label: 'Low', dotColor: PRIORITY_COLOR[1] },
    { value: '2', label: 'Medium', dotColor: PRIORITY_COLOR[2] },
    { value: '3', label: 'High', dotColor: PRIORITY_COLOR[3] },
  ];
  let due_date = task.due_date ?? '';
  const reminderAtOpen = task.reminder_at ? isoToLocalInput(task.reminder_at) : '';
  let reminder_at = reminderAtOpen;
  let remindOnDue = task.remindOnDue ?? false;

  // Only a changed date moves it: recomputing on open would replace a snoozed
  // or already shown reminder, and ring it again.
  $: if (remindOnDue && due_date) reminder_at = task.remindOnDue && due_date === task.due_date ? reminderAtOpen : dueDateToReminderInput(due_date);
  // With no date left the reminder has nothing to follow, and its controls are off.
  $: if (remindOnDue && !due_date) { remindOnDue = false; if (task.due_date) reminder_at = ''; }
  // Recurrence needs a due_date to advance from — see db.ts's
  // spawnNextRecurrence() comment. Clearing the due date while a repeat
  // rule is set would leave a rule nothing can act on, so clear it too
  // rather than silently keep a rule the UI no longer shows a control for.
  //
  // One select only -- "Not repeating" by default, Day/Week/Month as the
  // other options. Picking a real option reveals the rest of the row
  // (interval number, Weekdays-only pill, Skip-this-one pill) inline, all
  // sharing one explicit control height so the input/select/pills don't
  // render at three different heights. recurrenceStr is the single source
  // of truth; recurrence is a pure derived value, never assigned to.
  const recurrenceOptions = [
    { value: '', label: 'Not repeating' },
    { value: 'daily', label: 'Day' },
    { value: 'weekly', label: 'Week' },
    { value: 'monthly', label: 'Month' },
  ];
  let recurrenceStr = task.recurrence ?? '';
  $: if (!due_date && recurrenceStr) recurrenceStr = '';
  $: recurrence = (recurrenceStr || null) as 'daily' | 'weekly' | 'monthly' | null;
  // Custom recurrence intervals: every N days/weeks/months, plus a
  // "weekdays only" toggle for daily. Kept as a plain string bound to the
  // number input (not a number directly) so an in-progress empty/partial
  // edit doesn't collapse to NaN -- recurrenceInterval below is the
  // derived, clamped value actually sent on save.
  let recurrenceIntervalStr = String(task.recurrenceInterval ?? 1);
  $: recurrenceInterval = Math.max(1, Math.min(365, parseInt(recurrenceIntervalStr, 10) || 1));
  let recurrenceWeekdaysOnly = task.recurrenceWeekdaysOnly ?? false;
  let column_id = task.column_id;
  let tags: string[] = [...(task.tags ?? [])];
  let pinned = task.pinned ?? false;
  // Flat, not nested/reorderable. Batched into persist() like tags/custom
  // fields, not an immediate write per toggle — consistent with every
  // other field in this form.
  let checklist: { text: string; done: boolean }[] = (task.checklist ?? []).map(i => ({ ...i }));
  let checklistInput = '';
  $: duplicateChecklistItems = findDuplicateChecklistItems(checklist);
  let tagInput = '';
  let tagSuggestions: string[] = [];
  let otherTagSuggestions: string[] = [];
  let allTags: string[] = [];
  let projectTags: string[] = [];
  let saving = false;
  let showHistory = false;

  // Task linking, non-directional "related to" only. Batched into persist()
  // like every other field on this card -- add/remove just edit this local
  // list; the diff against originalRelatedIds is replayed as real
  // linkRelatedTask()/unlinkRelatedTask() calls when Save is actually
  // clicked, so closing the card any other way discards it same as a tag.
  let relatedTasks: TaskDoc[] = [];
  let relatedInput = '';
  let relatedSuggestions: TaskDoc[] = [];
  let originalRelatedIds = new Set<string>();

  async function loadRelatedTasks() {
    relatedTasks = await getRelatedTasks(task._id!);
    originalRelatedIds = new Set(relatedTasks.map(t => t._id!));
  }

  // "Blocked by" — same batched pattern as Related above, kept as its own
  // separate block/field rather than folded into Related, which stays
  // non-directional and dependency-free.
  let blockingTasks: TaskDoc[] = [];
  let blockedByInput = '';
  let blockedBySuggestions: TaskDoc[] = [];
  let originalBlockedByIds = new Set<string>();

  async function loadBlockingTasks() {
    blockingTasks = await getBlockingTasks(task._id!);
    originalBlockedByIds = new Set(blockingTasks.map(t => t._id!));
  }

  $: lastColByProject = Object.fromEntries($projects.map(p => [p._id, p.columns.at(-1)?.id]));
  $: unresolvedBlockers = blockingTasks.filter(b => !isBlockerResolved(b, lastColByProject));

  // Field definitions are global (Settings → Organize → Manage Custom
  // Fields), not managed from here — CardDetail only reads and fills in
  // values. custom_values stays keyed by field id, not name (see
  // types.ts), so a field rename in Settings doesn't orphan values.
  let customFields: CustomFieldDef[] = [];
  let customValues: Record<string, string | number | null> = { ...(task.custom_values ?? {}) };

  // Only the due date *value* is mandatory (joining Status/Priority/
  // Tags); Repeat and Reminder live in Extras along with Checklist/Custom
  // fields/Related, each as its own compact block. Notes sit under the
  // title, always open: they are what the person wrote, not an extra. Extras always
  // starts collapsed, regardless of what is already filled in underneath
  // -- never auto-open it just because it has content.
  let showExtras = false;
  // Each of the blocks inside Extras has its own collapse, under the
  // same never-auto-open rule as the outer Extras toggle: each stays
  // collapsed until clicked, regardless of whether it has content.
  let showRepeatReminder = false;
  let showChecklistBlock = false;
  let showCustomFieldsBlock = false;
  let showRelatedBlock = false;
  let showBlockedByBlock = false;
  let showAttachmentsBlock = false;
  // Cap how many custom fields show by default — a project with a dozen
  // fields defined shouldn't turn every card into a long form. Anything
  // past the cap is one click away, not hidden entirely.
  const VISIBLE_FIELD_CAP = 3;
  let showAllFields = false;
  $: visibleFields = showAllFields ? customFields : customFields.slice(0, VISIBLE_FIELD_CAP);

  $: extrasSummaryLines = formatExtrasSummary(reminder_at, recurrence, recurrenceInterval, recurrenceWeekdaysOnly, checklist, relatedTasks, blockingTasks, unresolvedBlockers.length, attachments, '');

  // Delete/Archive/Duplicate/history all live in one "⋯" menu — same
  // click-outside-closes pattern CustomSelect.svelte uses, not a new
  // mechanism. Created/Updated timestamps deliberately aren't repeated
  // here: the History panel already shows them once opened.
  let showActionsMenu = false;
  let menuTriggerEl: HTMLButtonElement;
  let menuPanelEl: HTMLDivElement;
  function onWindowClick(e: MouseEvent) {
    if (!showActionsMenu) return;
    const t = e.target as Node;
    if (menuTriggerEl?.contains(t) || menuPanelEl?.contains(t) || moveListEl?.contains(t)) return;
    showActionsMenu = false;
  }

  // "Move to project" opens its list beside the menu. The panel scrolls and
  // would clip it, so it is fixed to the window, kept inside it, and closes
  // when the panel scrolls or the window resizes.
  let moveItemEl: HTMLButtonElement;
  let moveListEl: HTMLDivElement;
  let movePlace: { left: number; top: number } | null = null;
  $: if (!showActionsMenu) movePlace = null;
  $: projectGroups = groupProjects($spaces, $projects);
  const MOVE_GAP = 6, MOVE_EDGE = 12;
  async function toggleMoveList() {
    if (movePlace) { movePlace = null; return; }
    const row = moveItemEl.getBoundingClientRect(), menu = menuPanelEl.getBoundingClientRect();
    movePlace = { left: menu.left, top: row.top - MOVE_GAP };
    await tick();
    if (!moveListEl || !movePlace) return;
    const titleBar = parseFloat(getComputedStyle(document.body).getPropertyValue('--chrome-top')) || 0;
    const top = Math.min(movePlace.top, window.innerHeight - moveListEl.offsetHeight - MOVE_EDGE);
    movePlace = {
      left: Math.max(MOVE_EDGE, menu.left - moveListEl.offsetWidth - MOVE_GAP),
      top: Math.max(titleBar + MOVE_EDGE, top),
    };
    (moveListEl.querySelector<HTMLElement>('[aria-pressed="true"]') ?? moveListEl.querySelector('button'))?.focus();
  }
  const closeMoveList = () => { movePlace = null; };

  // TaskHistoryPanel is only ever needed if the user clicks "Show history" —
  // loading it as a dynamic import keeps its query/formatting logic out of
  // the main bundle for the common case where nobody opens it.
  let TaskHistoryPanelComp: typeof import('../shared/TaskHistoryPanel.svelte').default | null = null;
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

  // Tags already used in *this* project are the most likely match, so
  // they're suggested first; tags from elsewhere are still offered, as a
  // clearly separate secondary group rather than one flat list.
  $: {
    const q = tagInput.trim().toLowerCase();
    if (q) {
      tagSuggestions = projectTags.filter(t => t.startsWith(q) && !tags.includes(t));
      otherTagSuggestions = allTags.filter(t => t.startsWith(q) && !tags.includes(t) && !projectTags.includes(t));
    } else {
      tagSuggestions = [];
      otherTagSuggestions = [];
    }
  }

  async function addTag() {
    const t = tagInput.trim().toLowerCase().replace(/\s+/g, '-');
    if (t && !tags.includes(t)) {
      const others = tags; // before the push -- tags already on this card
      tags = [...tags, t];
      // Best-effort: a genuinely new tag gets a color that isn't already
      // used by another tag already on this card (or the workspace's
      // most-used, otherwise), so it reads as distinct rather than
      // whatever the hash happened to land on. Never blocks adding the
      // tag itself if this fails.
      try {
        await ensureFreshTagColor(t, others);
        tagColorOverrides = await getTagColorOverrides();
      } catch (e) { console.warn('tag color assignment failed', e); }
    }
    tagInput = '';
  }

  function removeTag(tag: string) { tags = tags.filter(t => t !== tag); }

  function addChecklistItem() {
    const t = checklistInput.trim();
    if (!t) return;
    checklist = [...checklist, { text: t, done: false }];
    checklistInput = '';
  }
  function toggleChecklistItem(i: number) {
    hapticToggle();
    checklist = checklist.map((item, idx) => idx === i ? { ...item, done: !item.done } : item);
  }
  function setChecklist(next: typeof checklist) { checklist = next; }
  function removeChecklistItem(i: number) {
    checklist = checklist.filter((_, idx) => idx !== i);
  }
  function onChecklistKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); addChecklistItem(); }
  }

  function onTagKey(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    if (e.key === 'Backspace' && !tagInput && tags.length) { tags = tags.slice(0, -1); }
  }

  $: searchRelated(relatedInput.trim(), relatedTasks.map(t => t._id!));
  function searchRelated(q: string, excludeIds: string[]) {
    const seq = ++latestQuery.related;
    if (!q) { relatedSuggestions = []; return; }
    searchTasksForLinking(q, task._id!, excludeIds)
      .then(r => { if (seq === latestQuery.related) relatedSuggestions = r; })
      .catch(() => { if (seq === latestQuery.related) relatedSuggestions = []; });
  }

  $: searchBlockedBy(blockedByInput.trim(), blockingTasks.map(t => t._id!));
  function searchBlockedBy(q: string, excludeIds: string[]) {
    const seq = ++latestQuery.blockedBy;
    if (!q) { blockedBySuggestions = []; return; }
    searchTasksForLinking(q, task._id!, excludeIds)
      .then(r => { if (seq === latestQuery.blockedBy) blockedBySuggestions = r; })
      .catch(() => { if (seq === latestQuery.blockedBy) blockedBySuggestions = []; });
  }

  function projectNameFor(t: TaskDoc): string {
    return $projects.find(p => p._id === t.project_id)?.name ?? '—';
  }

  // These four just edit the local list -- see relatedTasks' own comment.
  // The suggestion is already a full TaskDoc (searchTasksForLinking()'s
  // result), so no round-trip through the database is needed to display it.
  function addRelated(otherId: string) {
    const found = relatedSuggestions.find(s => s._id === otherId);
    relatedInput = '';
    relatedSuggestions = [];
    if (!found || relatedTasks.some(t => t._id === otherId)) return;
    relatedTasks = [...relatedTasks, found];
  }

  function removeRelated(otherId: string) {
    relatedTasks = relatedTasks.filter(t => t._id !== otherId);
  }

  function addBlockedBy(otherId: string) {
    const found = blockedBySuggestions.find(s => s._id === otherId);
    blockedByInput = '';
    blockedBySuggestions = [];
    if (!found || blockingTasks.some(t => t._id === otherId)) return;
    blockingTasks = [...blockingTasks, found];
  }

  function removeBlockedBy(otherId: string) {
    blockingTasks = blockingTasks.filter(t => t._id !== otherId);
  }

  // Replays the relatedTasks/blockingTasks diffs as real link/unlink calls
  // on Save, in place -- succeeded items are removed from the diff so a
  // second Save (after fixing an error below) doesn't redo them. A blocked-by
  // cycle is only ever caught here, not at add time (see addBlockedBy's own
  // comment): the invalid link is rolled back out of the local list so it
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

  // File attachments. Batched into persist() like every other field -- a
  // pending attachment carries its own base64 payload locally (already
  // downscaled/encoded by attachOneFile below) until Save actually writes
  // it, keyed by a temporary "pending:N" id that doubles as the #each key
  // AttachmentsBlock uses and what removeAttachment() matches on.
  interface PendingAttachment { key: string; filename: string; content_type: string; size: number; base64Data: string }
  let savedAttachments: TaskAttachment[] = [...(task.attachments ?? [])];
  let removedAttachmentKeys = new Set<string>();
  let pendingAttachments: PendingAttachment[] = [];
  let pendingAttachmentSeq = 0;
  let attachmentBusy = false;
  let attachmentError = '';
  let thumbnailUrls: Record<string, string> = {};

  $: attachments = [
    ...savedAttachments.filter(a => !removedAttachmentKeys.has(a.key)),
    ...pendingAttachments.map(p => ({ key: p.key, filename: p.filename, content_type: p.content_type, size: p.size, added_at: '' } as TaskAttachment)),
  ];

  // Returns why the file could not be attached, or null on success. It must
  // NOT write attachmentError itself: picking several files at once runs this
  // per file, and setting a shared message meant the last file decided what
  // the user saw -- a success after a failure wiped the failure entirely, so
  // two of three files attached and nothing said so.
  async function attachOneFile(file: File): Promise<string | null> {
    if (attachments.length >= ATTACHMENT_MAX_PER_TASK) {
      return `"${file.name}" — this task already has ${ATTACHMENT_MAX_PER_TASK} attachments (the max per task).`;
    }
    const ext = attachmentExtension(file.name);
    if (!isAttachmentExtensionAllowed(file.name)) {
      return (ext === 'heic' || ext === 'heif')
        ? `"${file.name}" — HEIC/HEIF photos aren’t supported yet, please share or convert as JPEG first.`
        : `"${file.name}" — unsupported file type: .${ext || '?'}`;
    }
    try {
      const out = isAttachmentImage(file.name)
        ? await downscaleImage(file)
        : { filename: file.name, base64Data: await blobToBase64(file), size: file.size };
      if (out.size > ATTACHMENT_MAX_BYTES) {
        return `"${file.name}" — too large (max ${ATTACHMENT_MAX_BYTES / (1024 * 1024)}MB).`;
      }
      const key = `pending:${pendingAttachmentSeq++}`;
      const content_type = attachmentMimeType(out.filename);
      pendingAttachments = [...pendingAttachments, { key, filename: out.filename, content_type, size: out.size, base64Data: out.base64Data }];
      if (isAttachmentImage(out.filename)) {
        thumbnailUrls[key] = URL.createObjectURL(base64ToBlob(out.base64Data, content_type));
        thumbnailUrls = thumbnailUrls;
      }
      return null;
    } catch {
      return `"${file.name}" — could not be attached.`;
    }
  }

  function onFilesPicked(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = ''; // allow picking the same filename again later
    attachFiles(files);
  }

  // One batch at a time, so each sees how many the last one attached; a save
  // waits for the one still being read.
  let attachJob: Promise<void> = Promise.resolve();
  function attachFiles(files: File[]) {
    if (files.length) attachJob = attachJob.then(() => attachBatch(files));
  }

  // Files dropped or pasted anywhere on the editor; what came in is shown.
  async function attachAndShow(files: File[]) {
    if (!files.length || leaving) return;
    attachFiles(files);
    showExtras = true;
    showAttachmentsBlock = true;
    await attachJob;
    await tick();
    document.querySelector('.attachments-field')?.scrollIntoView?.({ block: 'nearest' });
  }

  let dropping = false;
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
    const el = e.target as HTMLElement | null;
    const typing = el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || !!el?.closest?.('[contenteditable="true"]');
    if (typing && e.clipboardData!.types.includes('text/plain')) return;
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

  async function attachBatch(files: File[]) {
    attachmentError = '';
    attachmentBusy = true;
    const failures: string[] = [];
    try {
      for (const file of files) {
        const err = await attachOneFile(file);
        if (err) failures.push(err);
      }
    } finally {
      attachmentBusy = false;
    }

    // Every failure is reported, and when only some of a batch failed the
    // count leads -- otherwise a partial success reads as a total one.
    if (!failures.length) return;
    const attached = files.length - failures.length;
    attachmentError = files.length === 1
      ? failures[0]
      : `Attached ${attached} of ${files.length}. ${failures.join(' ')}`;
  }

  // Nothing is written until Save -- a pending attachment is just dropped
  // from the local list, and an already-saved one is staged for removal
  // the same way a removed tag is, no confirmation needed twice (Save
  // itself is the point of no return now).
  function removeAttachment(key: string) {
    if (key.startsWith('pending:')) {
      pendingAttachments = pendingAttachments.filter(p => p.key !== key);
    } else {
      removedAttachmentKeys = new Set([...removedAttachmentKeys, key]);
    }
    if (thumbnailUrls[key]) { URL.revokeObjectURL(thumbnailUrls[key]); delete thumbnailUrls[key]; thumbnailUrls = thumbnailUrls; }
  }

  // Only ever needed for already-saved attachments -- a pending one gets its
  // thumbnail set directly in attachOneFile from the base64 payload already
  // in memory, since getAttachmentBlob() has nothing to fetch until Save.
  async function ensureThumbnails() {
    for (const a of savedAttachments) {
      if (removedAttachmentKeys.has(a.key) || thumbnailUrls[a.key] || !isAttachmentImage(a.filename)) continue;
      try {
        const blob = await getAttachmentBlob(task._id!, a.key);
        // A second pass or a closed window got here first: no URL to leak.
        if (destroyed || thumbnailUrls[a.key]) continue;
        thumbnailUrls[a.key] = URL.createObjectURL(blob as Blob);
        thumbnailUrls = thumbnailUrls;
      } catch { /* thumbnail is a nice-to-have, not worth surfacing an error for */ }
    }
  }

  async function attachmentBlob(key: string): Promise<Blob | null> {
    if (!key.startsWith('pending:')) return await getAttachmentBlob(task._id!, key) as Blob;
    const p = pendingAttachments.find(x => x.key === key);
    return p ? base64ToBlob(p.base64Data, p.content_type) : null;
  }

  // Open hands any file type to Windows, so the first one asks; ticking the
  // box makes every later Open on this PC go straight through.
  async function confirmOpenAttachment(key: string, filename: string): Promise<boolean> {
    if (!isTauri() || localStorage.getItem(OPEN_NOTICE_KEY) === '1') return true;
    const size = attachments.find(a => a.key === key)?.size ?? 0;
    const answer = await askOpenFile(filename, size, thumbnailUrls[key] ?? null);
    if (answer.open && answer.dontAsk) localStorage.setItem(OPEN_NOTICE_KEY, '1');
    return answer.open;
  }

  async function openAttachment(key: string, filename: string) {
    try {
      if (!(await confirmOpenAttachment(key, filename))) return;
      const blob = await attachmentBlob(key);
      if (blob) await openAttachmentFile(blob, filename);
    } catch {
      showError('Could not open that attachment. Please try again.');
    }
  }

  async function saveAttachment(key: string, filename: string) {
    try {
      const blob = await attachmentBlob(key);
      if (blob) await saveAttachmentFile(blob, filename);
    } catch {
      showError('Could not save that attachment. Please try again.');
    }
  }

  // Same replay-the-diff shape as flushRelated/flushBlockedBy: succeeded
  // items are removed from the pending/removed sets so a retry Save (after
  // fixing whatever else failed) doesn't redo them.
  async function flushAttachments(): Promise<string[]> {
    const errors: string[] = [];
    for (const key of [...removedAttachmentKeys]) {
      try {
        await deleteAttachment(task._id!, key);
        savedAttachments = savedAttachments.filter(a => a.key !== key);
        removedAttachmentKeys.delete(key);
      } catch {
        errors.push('Could not remove an attachment. Please try again.');
      }
    }
    for (const p of [...pendingAttachments]) {
      try {
        await addAttachment(task._id!, { filename: p.filename, base64Data: p.base64Data, size: p.size });
        pendingAttachments = pendingAttachments.filter(x => x.key !== p.key);
      } catch (e) {
        // A generic "try again" is actively wrong advice when storage is
        // genuinely full -- the retry fails identically. IndexedDB (via
        // PouchDB) surfaces this as a QuotaExceededError, but not always
        // with that exact `.name` once wrapped, so the message is checked too.
        const isQuota = e instanceof Error && (e.name === 'QuotaExceededError' || /quota/i.test(e.message));
        errors.push(isQuota
          ? `"${p.filename}" — your device is out of storage space. Free some up (see Settings → Data) and try again.`
          : `"${p.filename}" — could not be attached.`);
      }
    }
    return errors;
  }

  async function persist(): Promise<string[]> {
    // Typed but not entered yet.
    addChecklistItem();
    await addTag();
    await attachJob;
    const errors: string[] = [
      ...await flushAttachments(),
      ...await flushRelated(),
      ...await flushBlockedBy(),
    ];
    try {
      const edited: Partial<TaskDoc> = {
        // A cleared title keeps the old one, as on the phone: a task with no
        // name has nothing to show on its card.
        title: title.trim() ? title : task.title, body,
        priority: priority as 1 | 2 | 3,
        due_date: due_date || null,
        // The input drops seconds; untouched, it must not count as an edit.
        reminder_at: reminder_at === reminderAtOpen ? task.reminder_at : reminder_at ? new Date(reminder_at).toISOString() : null,
        column_id, tags, pinned, remindOnDue,
        custom_values: customValues, checklist, recurrence,
        recurrenceInterval: recurrence ? recurrenceInterval : undefined,
        recurrenceWeekdaysOnly: recurrence === 'daily' ? recurrenceWeekdaysOnly : undefined,
      };
      // Only what was edited here: a field written back unchanged from the
      // moment the card opened would undo a change made meanwhile (a
      // notification's Done or Snooze, a cleared reminder, a synced edit).
      const before: Partial<Record<keyof TaskDoc, unknown>> = task;
      // The editor holds false / [] / {} where the doc may have nothing at all.
      const blank = (v: unknown) => v == null || v === false || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
      const same = (a: unknown, b: unknown) => (blank(a) && blank(b)) || JSON.stringify(a) === JSON.stringify(b);
      const changes = Object.fromEntries(
        Object.entries(edited).filter(([k, v]) => !same(v, before[k as keyof TaskDoc])),
      ) as Partial<TaskDoc>;
      if (Object.keys(changes).length) await updateTask(task._id!, changes);
    } catch (e) {
      errors.push('Could not save the rest of the task. Please try again.');
    }
    await reloadTasks();
    return errors;
  }

  function reportErrors(errors: string[]) {
    if (errors.length) showError(errors.length === 1 ? errors[0] : `${errors.length} things didn't save: ${errors.join(' ')}`);
  }

  async function finish() {
    if (saving || leaving) return;
    saving = true;
    const errors = await persist();
    saving = false;
    // Stays open so the user can see and fix what failed.
    if (errors.length) { reportErrors(errors); return; }
    leaving = true;
    requestClose();
  }

  async function softDelete() {
    if (!(await confirmAction('Move this task to the Recycle bin?', { danger: true, confirmLabel: 'Delete' }))) return;
    try {
      await deleteTask(task._id!);
      await reloadTasks();
      leaving = true;
      requestClose();
    } catch (e) {
      showError('Could not delete task. Please try again.');
    }
  }

  async function archive() {
    const id = task._id!, title = task.title;
    try {
      await archiveTask(id);
      await reloadTasks();
      leaving = true;
      requestClose();
    } catch {
      showError('Could not archive task. Please try again.');
      return;
    }
    offerUndo(`archive:${id}`, `Archived "${shortTitle(title)}"`, async () => { await unarchiveTask(id); await reloadTasks(); });
  }

  // An archived task reached from search: it can be put back where it was.
  let archived = !!task.archived;
  async function restoreFromArchive() {
    try {
      await unarchiveTask(task._id!);
      await reloadTasks();
      archived = false;
    } catch {
      showError('Could not restore this task. Please try again.');
    }
  }

  // Saves the edits first, so the copy is what the editor shows.
  async function duplicate() {
    if (saving || leaving) return;
    saving = true;
    const errors = await persist();
    saving = false;
    if (errors.length) { reportErrors(errors); return; }
    try {
      await duplicateTask(task._id!);
      await reloadTasks();
      leaving = true;
      requestClose();
    } catch (e) {
      showError('Could not duplicate task. Please try again.');
    }
  }

  // Saves the edits first, so they go along to the new project.
  async function moveToProject(target: ProjectDoc) {
    showActionsMenu = false;
    if (saving || leaving || target._id === project._id) return;
    saving = true;
    const errors = await persist();
    saving = false;
    if (errors.length) { reportErrors(errors); return; }
    const id = task._id!;
    let was: Awaited<ReturnType<typeof moveTaskToProject>>;
    try {
      was = await moveTaskToProject(id, target._id);
      await reloadTasks();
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
  async function skipToNext() {
    try {
      await skipRecurrence(task._id!);
      await reloadTasks();
      leaving = true;
      requestClose();
    } catch (e) {
      showError('Could not skip to the next occurrence. Please try again.');
    }
  }
</script>

<svelte:window on:paste|capture={onFilePaste} on:keydown={onWindowKeydown} on:click={onWindowClick} on:resize={closeMoveList} />

<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
{#if __introReady}
<div class="overlay" on:dragover|capture={onFileDragOver} on:dragleave={onFileDragLeave} on:drop|capture={onFileDrop} on:click|self={finish} in:fade={scrimIn} out:fade={scrimOut}>
  <div class="panel" class:dropping role="dialog" aria-modal="true" aria-label="Edit task" on:scroll={closeMoveList} use:trapFocus in:scale={centredIn} out:scale={centredOut}>
    <div class="panel-header">
      <textarea class="title-input" bind:value={title} aria-label="Task title" placeholder="Task title" rows="1" on:input={(e) => { const t = e.currentTarget; t.style.height='auto'; t.style.height=t.scrollHeight+'px'; }}></textarea>
      <div class="menu-wrap">
        <button type="button" class="menu-trigger" bind:this={menuTriggerEl} on:click={() => showActionsMenu = !showActionsMenu} aria-label="More actions" aria-expanded={showActionsMenu}>
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="3" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="13" cy="8" r=".9"/></svg>
        </button>
        {#if showActionsMenu}
          <div class="actions-menu glass pop" bind:this={menuPanelEl} in:fly={popIn} out:fly={popOut}>
            <button type="button" class="menu-item" on:click={() => { showActionsMenu = false; pinned = !pinned; }}>
              <PinStar size={14} filled={pinned} stroked />
              {pinned ? 'Unpin' : 'Pin to top'}
            </button>
            <button type="button" class="menu-item" on:click={() => { showActionsMenu = false; loadHistory(); }}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.history}</svg>
              {showHistory ? 'Hide history' : 'Show history'}
            </button>
            <button type="button" class="menu-item" on:click={() => { showActionsMenu = false; if (archived) restoreFromArchive(); else archive(); }}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.archive}</svg>
              {archived ? 'Restore from archive' : 'Archive'}
            </button>
            {#if $projects.length > 1}
              <button type="button" class="menu-item" class:open={movePlace} bind:this={moveItemEl} aria-expanded={!!movePlace} on:click={toggleMoveList}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.moveTo}</svg>
                Move to project
                <svg class="menu-more" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
              </button>
            {/if}
            <button type="button" class="menu-item" on:click={() => { showActionsMenu = false; duplicate(); }}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.copy}</svg>
              Duplicate
            </button>
            <div class="menu-divider"></div>
            <button type="button" class="menu-item menu-item-danger" on:click={() => { showActionsMenu = false; softDelete(); }}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.trash}</svg>
              Delete
            </button>
          </div>
        {/if}
        {#if movePlace}
          <div class="move-list glass pop" bind:this={moveListEl} role="group" aria-label="Move to project" style:left="{movePlace.left}px" style:top="{movePlace.top}px">
            {#each projectGroups as g (g.id)}
              {#if g.name}<div class="move-space"><i style:background={g.dot}></i><span>{g.name}</span></div>{/if}
              {#each g.items as p (p._id)}
                <button type="button" class="menu-item" aria-pressed={p._id === project._id} on:click={() => moveToProject(p)}>
                  <span class="move-name">{p.name}</span>
                  {#if p._id === project._id}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>{/if}
                </button>
              {/each}
            {/each}
          </div>
        {/if}
      </div>
      <button class="close-btn" on:click={finish} aria-label="Close">
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>
      </button>
    </div>
    {#if duplicateTitleHint}<p class="dup-name-hint">{duplicateTitleHint}</p>{/if}

    <!-- Every status as a pill, the current one lifted; the last one is done. -->
    <div class="status-bar" class:fade-start={stFadeStart} class:fade-end={stFadeEnd} use:statusScroll role="group" aria-label="Status">
      {#each statusOptions as o (o.value)}
        <button type="button" class="st" class:on={column_id === o.value} aria-pressed={column_id === o.value} on:click={() => column_id = o.value}>{o.label}</button>
      {/each}
    </div>

    <!-- Rows show values, not labels; each still names itself for screen readers. -->
    <div class="rows">
      <div class="row">
        <span class="sr">Due date</span>
        <!-- Picker and shortcut pills share one row; the picker keeps a
             fixed-ish width so the pills have real room next to it. -->
        <div class="due-date-row">
          <CalendarPicker value={due_date} shortcuts={false} on:change={(e) => due_date = e.detail} />
          <div class="due-shortcuts">
            {#each DUE_SHORTCUTS as s}
              <button
                type="button"
                class="due-shortcut"
                class:active={due_date === dateFromToday(s.days, s.months, $today)}
                on:click={() => due_date = dateFromToday(s.days, s.months)}
              >{s.label}</button>
            {/each}
          </div>
        </div>
      </div>
      <div class="row">
        <span class="row-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.flag}</svg></span>
        <div class="prio-seg" role="group" aria-label="Priority">
          {#each priorityOptions as o (o.value)}
            <button type="button" class="prio-opt" class:on={priorityStr === o.value} aria-pressed={priorityStr === o.value} on:click={() => priorityStr = o.value}><i style:background={o.dotColor}></i>{o.label}</button>
          {/each}
        </div>
      </div>
      <div class="row row-tags">
        <span class="row-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.tag}</svg></span>
        <div class="tags-field">
          <span class="sr">Tags</span>
          <div class="tags-input-row">
            {#each tags as tag}
              <span class="tag-chip" style="background:color-mix(in srgb, {soften(resolveTagColor(tag, tagColorOverrides))} 45%, transparent)">
                {tag}
                <button class="tag-remove" on:click={() => removeTag(tag)} aria-label="Remove tag {tag}">×</button>
              </span>
            {/each}
            <input
              class="tag-input"
              aria-label="Add a tag"
              bind:value={tagInput}
              placeholder={tags.length ? '' : 'Add tag…'}
              enterkeyhint="done"
              on:keydown={onTagKey}
              on:blur={() => setTimeout(addTag, 150)}
            />
          </div>
          {#if tagSuggestions.length || otherTagSuggestions.length}
            <div class="tag-suggestions">
              {#each tagSuggestions as s}
                <!-- mousedown (not click) so it fires before the tag input's on:blur -->
                <button class="tag-suggestion" on:mousedown|preventDefault={() => { tags = [...tags, s]; tagInput = ''; }}>{s}</button>
              {/each}
              {#if tagSuggestions.length && otherTagSuggestions.length}
                <div class="tag-suggestions-divider">Other tags</div>
              {/if}
              {#each otherTagSuggestions as s}
                <button class="tag-suggestion tag-suggestion-other" on:mousedown|preventDefault={() => { tags = [...tags, s]; tagInput = ''; }}>{s}</button>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>

    <div class="notes-field">
      <span class="sr">Notes</span>
      <MarkdownEditor bind:value={body} placeholderText="Add notes…  **bold**, - list, # heading" onLink={openWebLink} />
      {#if body.length > NOTES_SOFT_LIMIT}<div class="notes-counter">{body.length} characters</div>{/if}
      {#if similarNotesHint}<p class="dup-name-hint">{similarNotesHint}</p>{/if}
    </div>

    <div class="collapsible-section">
      <button type="button" class="section-toggle extras-toggle" on:click={() => showExtras = !showExtras} aria-expanded={showExtras}>
        <span class="extras-title">More details</span>
        {#if !showExtras}
          <span class="details-summary">
            <span class="details-summary-line">{extrasSummaryLines[0]}</span>
            {#if extrasSummaryLines[1]}<span class="details-summary-line">{extrasSummaryLines[1]}</span>{/if}
          </span>
        {/if}
        <svg class="section-chevron" class:open={showExtras} viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,1 7,5 2,9"/></svg>
      </button>
      {#if showExtras}
        <div class="extras-panel" in:slide={revealIn} out:slide={revealOut}>

          <RepeatReminderBlock
            {task} bind:showRepeatReminder {recurrenceOptions} bind:recurrenceStr
            bind:recurrenceIntervalStr bind:recurrenceWeekdaysOnly {due_date}
            bind:reminder_at bind:remindOnDue {skipToNext}
          />

          <ChecklistBlock
            bind:showChecklistBlock {checklist} bind:checklistInput {duplicateChecklistItems}
            {toggleChecklistItem} {removeChecklistItem} {addChecklistItem} {onChecklistKey} {setChecklist}
          />

          {#if customFields.length > 0}
            <CustomFieldsBlock
              bind:showCustomFieldsBlock {customFields} {visibleFields}
              bind:customValues bind:showAllFields {VISIBLE_FIELD_CAP}
            />
          {/if}

          <RelatedBlock
            bind:showRelatedBlock {relatedTasks} bind:relatedInput {relatedSuggestions}
            {projectNameFor} {addRelated} {removeRelated}
            on:openRelated={(e) => dispatch('openRelated', e.detail)}
          />

          <BlockedByBlock
            bind:showBlockedByBlock {blockingTasks} {unresolvedBlockers} {lastColByProject}
            bind:blockedByInput {blockedBySuggestions} {projectNameFor}
            {addBlockedBy} {removeBlockedBy}
            on:openRelated={(e) => dispatch('openRelated', e.detail)}
          />

          <AttachmentsBlock
            bind:showAttachmentsBlock {attachments} {thumbnailUrls} {attachmentBusy}
            {attachmentError} {openAttachment} {saveAttachment} {removeAttachment} {onFilesPicked}
          />

        </div>
      {/if}
    </div>

    {#if showHistory && TaskHistoryPanelComp}
      <svelte:component this={TaskHistoryPanelComp} taskId={task._id} />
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
  .panel.dropping { outline: 2px dashed var(--accent); outline-offset: 4px; }
  .drop-hint {
    position: absolute; bottom: 32px; left: 50%; transform: translateX(-50%); pointer-events: none;
    padding: 8px 16px; border-radius: 999px; font-size: var(--fs-m); font-weight: 600;
    background: var(--inverse-surface); color: var(--on-inverse); box-shadow: var(--elev-2);
  }
  .panel-header { display: flex; gap: .15rem; align-items: flex-start; }
  .panel-header .title-input { margin-right: .4rem; }
  /* Centred on the title's first line, however many lines it wraps to. */
  .panel-header .menu-wrap, .panel-header .close-btn { margin-top: 1px; }
  .title-input {
    flex: 1; font-size: var(--fs-t); font-weight: 700; letter-spacing: -.01em;
    border: none; border-bottom: 1.5px solid transparent;
    background: transparent; padding: .2rem 0;
    color: var(--text); line-height: 1.3;
    resize: none; overflow: hidden; min-height: 1.7rem;
    font-family: inherit;
  }
  .title-input:focus { outline: none; border-bottom-color: var(--accent); }

  .close-btn {
    background: none; border: none; cursor: pointer;
    width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: var(--radius-sm);
    font-size: var(--fs-m); color: var(--faint); padding: 0;
    flex-shrink: 0; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .close-btn:hover { background: var(--hover); color: var(--text); }
  .extras-panel :global(.reminder-field) { display: flex; flex-direction: column; gap: .35rem; }
  /* flex-wrap:wrap, not nowrap + horizontal scroll: a scrollbar on a
     compact modal control row reads worse on mobile than
     .remind-on-due-row dropping to a full line below the date picker. */
  .extras-panel :global(.reminder-row) { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  /* The picker takes flex:1 so leftover row width goes to it; the
     checkbox sizes to its content instead (flex:0 0 auto, on
     .remind-on-due-row below). Giving the checkbox flex:1 stretches it
     past its own nowrap text and leaves visible dead space. */
  .extras-panel :global(.reminder-row .cal-field) { flex: 1; min-width: 150px; }
  /* Same gap as fields-row's Status/Priority pair (.5rem). The field is
     wider than before -- 150px only left the shortcuts a narrower share
     than 4 pills need, which pushed "1 month" into a horizontal-scroll
     clip the first time this was tried as a strict two-column grid. */
  .due-date-row { display: flex; align-items: center; gap: .5rem; }
  .due-date-row :global(.cal-field) { flex: 0 0 auto; width: 162px; }
  /* Packed tight and pushed to the row's own right edge -- the same right
     edge Priority's field ends at -- rather than left-packed with the
     dead space landing after "1 month" where the eye reads it as a
     mistake, not a stopping point. */
  /* The block padding gives the selected chip's glow room inside the scroll clip. */
  .due-shortcuts { display: flex; gap: 6px; flex-wrap: nowrap; margin-left: auto; overflow-x: auto; min-width: 0; padding: 10px; margin-block: -10px; margin-right: -10px; scrollbar-width: none; }
  .due-shortcuts::-webkit-scrollbar { display: none; }
  @media (max-width: 480px) {
    .due-date-row { flex-direction: column; align-items: stretch; }
    .due-date-row :global(.cal-field) { width: 100%; }
    .due-shortcuts { margin-left: 0; }
  }
  .due-shortcut {
    background: none; color: var(--muted); border: 0;
    border-radius: 999px; font-size: var(--fs-s); font-weight: 600; letter-spacing: normal;
    text-transform: none; font-family: 'Hanken Grotesk', sans-serif;
    height: 28px; padding: 0 10px; cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
    white-space: nowrap; flex-shrink: 0;
  }
  .due-shortcut:hover { background: var(--rail-hover); color: var(--text); }
  .due-shortcut.active { background: var(--surface); color: var(--text); box-shadow: var(--sel-ring); }

  .extras-panel :global(.reminder-hint) {
    font-size: var(--fs-xs); color: var(--faint); line-height: 1.35;
    background: var(--col-bg); border-radius: var(--radius-sm);
    padding: .4rem .55rem;
  }

  .extras-panel :global(.repeat-hint) {
    font-size: var(--fs-xs); color: var(--faint); font-weight: 500;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
    margin-top: .2rem; display: block;
  }

  /* Every control in the revealed row (select, number input, both pills)
     must share one explicit height (--repeat-ctrl-h); letting each size
     itself from its own padding/font-size renders them at three
     different heights. .repeat-block's bottom margin keeps this section
     from running straight into Reminder below it. */
  .extras-panel :global(.repeat-block) { --repeat-ctrl-h: 30px; margin-bottom: .5rem; }
  .extras-panel :global(.repeat-row) {
    display: flex; align-items: center; flex-wrap: wrap; gap: .25rem;
    font-size: var(--fs-s); color: var(--muted); font-weight: 500;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
  }
  /* Widths are tuned to the worst case (Day + Weekdays + Skip, every word
     shown) inside a 375px phone's ~260px modal content width, not the
     ~400px this looks roomy at on desktop. 86px fits only the short
     option words (Day/Week/Month) -- the default "Not repeating"
     truncates to "Not rep…" there, so .compact must apply only once a
     real option is chosen and the row needs the room back. */
  .extras-panel :global(.repeat-select-wrap) { width: 150px; flex-shrink: 0; height: var(--repeat-ctrl-h); }
  /* 74px, not 86px: "Month" (the longest option word) plus the chevron
     only needs about this much -- the extra 12px in the old value read as
     dead air inside the box, not padding, since .cs-value is flex:1 and
     soaks up anything left over between the word and the chevron. */
  .extras-panel :global(.repeat-select-wrap.compact) { width: 74px; }
  .extras-panel :global(.repeat-select-wrap .cs-trigger) {
    height: var(--repeat-ctrl-h); box-sizing: border-box; padding: 0 5px; font-size: var(--fs-s);
  }
  /* CustomSelect's .cs-panel is `left:0;right:0`, i.e. the full width of
     its trigger -- at this trigger's compact 86px that wraps "Not
     repeating" inside the option list. Widening just the panel (not the
     always-visible trigger) keeps the row compact and the dropdown
     readable. */
  .extras-panel :global(.repeat-select-wrap .cs-panel) { width: 150px; right: auto; }
  .extras-panel :global(.repeat-every-text), .extras-panel :global(.repeat-unit-text) { flex-shrink: 0; }
  .extras-panel :global(.repeat-interval-input) {
    width: 30px; height: var(--repeat-ctrl-h); box-sizing: border-box;
    text-align: center; flex-shrink: 0;
    border: 1px solid transparent; border-radius: var(--r-s);
    padding: 0 .15rem; font-size: var(--fs-s); color: var(--text);
    background: var(--field-bg); font-family: inherit;
  }
  .extras-panel :global(.repeat-interval-input:focus) { border-color: var(--accent); outline: none; }
  .extras-panel :global(.repeat-pill) {
    flex-shrink: 0; height: var(--repeat-ctrl-h); box-sizing: border-box;
    display: flex; align-items: center; justify-content: center;
    background: var(--surface); color: var(--muted);
    border: 1px solid var(--border-strong); border-radius: 999px;
    font-size: var(--fs-xs); font-weight: 600; padding: 0 8px; cursor: pointer;
    white-space: nowrap;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.repeat-pill:hover) { border-color: var(--accent); color: var(--text); }
  .extras-panel :global(.repeat-pill.active) { background: var(--sel-fill); color: var(--text); border-color: transparent; box-shadow: var(--sel-ring); }
  /* Skip is an action, not a state toggle like Weekdays-only -- accent
     outline, not accent fill, so it doesn't read as "currently on" the
     way .active does. */
  .extras-panel :global(.repeat-pill-accent) { border-color: var(--accent); color: var(--accent); }
  .extras-panel :global(.repeat-pill-accent:hover) { background: color-mix(in srgb, var(--accent) 12%, transparent); }
  /* A few extra px between the plain-text sentence and the first pill
     that follows it -- reads as "pill group starts here," instead of the
     row's uniform .25rem making the last word and the first pill blur
     into one run-on cluster. */
  .extras-panel :global(.repeat-every-text + .repeat-pill),
  .extras-panel :global(.repeat-unit-text + .repeat-pill) {
    margin-left: 6px;
  }
  /* Plain information, not an action -- var(--accent) here (matching
     Customize/Skip right next to it) would promise a click that does
     nothing. var(--muted) still reads as emphasized (the 600 weight)
     without the link color. */
  .extras-panel :global(.repeat-next-preview) {
    font-size: var(--fs-xs); color: var(--muted); font-weight: 600;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
    margin-top: .35rem; display: block;
  }

  /* flex:0 0 auto -- sizes to its own nowrap text and no further, so it
     leaves no dead space; the picker (flex:1 above) absorbs any leftover
     row width. nowrap keeps the full label ("Remind me on the due date at
     17:00") on one line rather than wrapping to two.
     The display/flex-direction !importants are required: the generic
     `label` rule above sets flex-direction:column and wins per-property
     over this more specific class otherwise. */
  .extras-panel :global(.remind-on-due-row) {
    display: flex !important; flex-direction: row !important; align-items: center;
    gap: .4rem; flex: 0 0 auto; white-space: nowrap;
    font-size: var(--fs-s); color: var(--muted); font-weight: 500;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
    padding: .3rem .55rem; border-radius: var(--radius-sm);
    background: var(--col-bg); cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.remind-on-due-row:has(input:checked)) { color: var(--text); background: color-mix(in srgb, var(--accent) 12%, var(--col-bg)); }
  .extras-panel :global(.remind-on-due-row:has(input:disabled)) { opacity: .55; cursor: default; }
  /* Drawn like the List view's column boxes, never the browser's own. */
  .extras-panel :global(.remind-on-due-row input[type=checkbox]) {
    appearance: none; -webkit-appearance: none; margin: 0; flex-shrink: 0;
    width: 15px; height: 15px; border-radius: 4px; position: relative; cursor: pointer;
    border: 1.5px solid var(--check-ring); background: color-mix(in srgb, var(--text) 3%, transparent);
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.remind-on-due-row:hover input[type=checkbox]:not(:checked):not(:disabled)) { border-color: var(--glass-edge-hover); }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]:checked) {
    background: var(--accent); border-color: var(--accent);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]::after) {
    content: ''; position: absolute; left: 3.5px; top: .5px; width: 3.5px; height: 7.5px;
    border: solid var(--on-accent); border-width: 0 1.75px 1.75px 0;
    transform: rotate(45deg) scale(0); transition: transform var(--dur-small) var(--ease-standard);
  }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]:checked::after) { transform: rotate(45deg) scale(1); }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]:disabled) { cursor: default; }
  :global(body.high-contrast) .extras-panel :global(.remind-on-due-row input[type=checkbox]) { border-color: var(--text); }
  .extras-panel :global(.reminder-enable-btn) {
    background: none; border: none; padding: 0; cursor: pointer;
    color: var(--accent); font-weight: 600; font-size: inherit;
    text-decoration: underline;
  }
  .tags-field { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .22rem; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* Every choice in this window (status, date, priority) is the same pill.
     The bar scrolls, so it clips: its padding keeps the chosen pill's ring
     inside, the negative margin keeps the pills on the window's left edge. */
  /* position: relative makes it the pills' offsetParent, which the
     centring in statusScroll() measures from. */
  .status-bar {
    flex-shrink: 0; /* a scroller would be squashed once the panel is full */
    position: relative; display: flex; gap: 4px; padding: 10px; margin: -7px -10px;
    overflow-x: auto; scrollbar-width: none;
  }
  .status-bar::-webkit-scrollbar { display: none; }
  .status-bar.fade-end { -webkit-mask-image: linear-gradient(to right, black calc(100% - 48px), transparent); mask-image: linear-gradient(to right, black calc(100% - 48px), transparent); }
  .status-bar.fade-start { -webkit-mask-image: linear-gradient(to left, black calc(100% - 48px), transparent); mask-image: linear-gradient(to left, black calc(100% - 48px), transparent); }
  .status-bar.fade-start.fade-end { -webkit-mask-image: linear-gradient(to right, transparent, black 48px, black calc(100% - 48px), transparent); mask-image: linear-gradient(to right, transparent, black 48px, black calc(100% - 48px), transparent); }
  .st {
    flex: 0 0 auto; height: 28px; padding: 0 10px; border: 0; border-radius: 999px; background: none; cursor: pointer;
    font: inherit; font-size: var(--fs-s); font-weight: 600; color: var(--muted); white-space: nowrap;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .st:hover { color: var(--text); background: var(--rail-hover); }
  .st.on, .st.on:hover { background: var(--surface); color: var(--text); box-shadow: var(--sel-ring); }
  /* One soft group of rows; fields inside it drop their own fill. */
  .notes-field :global(.md-editor) { background: none; border-color: var(--glass-edge); border-radius: var(--r-l); }
  .rows { border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
  .row { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 0; }
  .row + .row { background-image: linear-gradient(var(--line), var(--line)); background-size: 100% 1px; background-position: 0 0; background-repeat: no-repeat; }
  .row-tags { align-items: flex-start; }
  .row-tags .row-ic { margin-top: 9px; }
  .rows .tags-input-row { padding: 2px 0 0; min-height: 0; }
  .row-ic { display: flex; width: 16px; justify-content: center; color: var(--faint); flex-shrink: 0; }
  .rows :global(.cs-trigger), .rows :global(.cal-trigger), .rows .tags-input-row { background: transparent; }
  /* Priority: three small pills, only as wide as their words. */
  .prio-seg { display: flex; gap: 4px; }
  .prio-opt {
    display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 0; border-radius: 999px;
    background: none; cursor: pointer; font: inherit; font-size: var(--fs-s); font-weight: 600; color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .prio-opt i { width: 7px; height: 7px; border-radius: 50%; display: block; }
  .prio-opt:hover { background: var(--rail-hover); color: var(--text); }
  .prio-opt.on, .prio-opt.on:hover { background: var(--surface); color: var(--text); box-shadow: var(--sel-ring); }
  /* The fill and glow barely show under High contrast and vanish under
     Windows contrast themes, so the selected pill also gets an outline. */
  :global(body.high-contrast) .st.on, :global(body.high-contrast) .prio-opt.on { outline: 2px solid var(--text); outline-offset: -2px; }
  @media (forced-colors: active) { .st.on, .prio-opt.on { outline: 2px solid Highlight; outline-offset: -2px; } }
  /* The date picker's own icon sits in the icon column, like the rows below. */
  .rows :global(.cal-trigger) { padding-left: 0; }
  .rows .due-date-row { flex: 1; min-width: 0; }
  .rows .due-date-row :global(.cal-field) { width: 128px; }
  .rows .due-shortcuts { gap: 4px; }
  .extras-title { font-size: var(--fs-m); font-weight: 600; color: var(--muted); }
  .extras-panel :global(.custom-fields) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.custom-field-label) {
    display: flex; flex-direction: column; gap: .22rem;
    font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .05em;
    text-transform: uppercase; color: var(--faint);
  }
  .extras-panel :global(.custom-field-label input) {
    padding: .38rem .5rem; border: 1px solid transparent; border-radius: var(--radius-sm);
    background: var(--field-bg); color: var(--text); font-size: var(--fs-m); font-family: inherit;
    text-transform: none; letter-spacing: normal;
  }
  /* The native number-input spin buttons read as a stray unstyled OS
     control next to the other inputs, so they're hidden; the field stays
     type="number" (numeric keyboard on mobile, no behavior change). */
  /* standard `appearance` alongside the -moz- prefix: the prefixed one
     alone leaves non-Firefox engines on their default rendering. */
  .extras-panel :global(.custom-field-label input[type="number"]) { -moz-appearance: textfield; appearance: textfield; }
  .extras-panel :global(.custom-field-label input[type="number"]::-webkit-outer-spin-button),
  .extras-panel :global(.custom-field-label input[type="number"]::-webkit-inner-spin-button) {
    -webkit-appearance: none; margin: 0;
  }
  .extras-panel :global(.add-field-btn) {
    align-self: flex-start; background: none; border: none; cursor: pointer;
    color: var(--accent); font-size: var(--fs-s); font-weight: 500; padding: .15rem 0;
  }
  .extras-panel :global(.field-label) {
    font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .05em;
    text-transform: uppercase; color: var(--faint);
  }
  .tags-input-row {
    display: flex; flex-wrap: wrap; gap: 5px; align-items: center;
    padding: .35rem .5rem; border: 1px solid transparent;
    border-radius: var(--radius-sm); background: var(--field-bg); min-height: 34px;
    cursor: text;
  }
  .tags-input-row:focus-within { border-color: var(--accent); }
  /* The same pill as the choices above; its background is the tag's own
     colour (resolveTagColor), set inline. */
  .tag-chip {
    display: inline-flex; align-items: center; gap: 2px;
    border: 0; color: var(--text); border-radius: 999px;
    font-size: var(--fs-s); font-weight: 600; height: 28px; padding: 0 2px 0 10px;
  }
  /* 24x24 hit box, not a 24px glyph: the × glyph stays small and the chip
     keeps its height. Below 24 this fails WCAG 2.2's minimum target size
     (2.5.8). */
  .tag-remove {
    display: inline-flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; border-radius: 999px;
    cursor: pointer; font-size: var(--fs-l); line-height: 1; color: var(--muted);
    background: none; border: none;
    /* Box-centered math already puts it dead center of its own 24x24 --
       but a symbol glyph's own vertical center sits higher than a
       lowercase word's optical center, so dead-center reads as too low
       next to the tag text. Nudged up, not down. */
    padding: 0 0 2px;
    transition: color var(--dur-hover) var(--ease-hover);
  }
  .tag-remove:hover { color: var(--danger); }
  .tag-input {
    border: none; background: none; outline: none; min-height: 24px;
    font-size: var(--fs-m); color: var(--text); min-width: 80px; flex: 1;
  }
  .tag-input::placeholder { color: var(--faint); }

  .tag-suggestions, .extras-panel :global(.tag-suggestions) {
    display: flex; flex-wrap: wrap; gap: 5px; padding: 6px 2px;
  }
  .tag-suggestion, .extras-panel :global(.tag-suggestion) {
    background: var(--col-bg); color: var(--accent); border-radius: 5px;
    font-size: var(--fs-s); font-weight: 500; padding: 2px 9px; cursor: pointer;
    border: 1px solid var(--border); transition: background var(--dur-hover) var(--ease-hover);
  }
  .tag-suggestion:hover, .extras-panel :global(.tag-suggestion:hover) { background: var(--hover); }
  .tag-suggestion-other { color: var(--muted); }
  .tag-suggestions-divider {
    width: 100%; font-size: var(--fs-xs); color: var(--faint); font-weight: 600;
    text-transform: uppercase; letter-spacing: .04em; padding: 2px 2px 0;
  }

  .collapsible-section { display: flex; flex-direction: column; gap: .35rem; }

  .section-toggle {
    display: flex; align-items: center; gap: 8px;
    background: none; border: 1px solid var(--glass-edge); border-radius: var(--r-l);
    cursor: pointer; padding: .55rem .65rem; width: 100%; text-align: left;
    transition: border-color var(--dur-hover) var(--ease-hover);
  }
  .section-toggle:hover { border-color: var(--glass-edge-hover); }
  /* EXTRAS stays put on the left at its own width; the summary claims the
     rest of the row and right-aligns, ending flush with the chevron
     instead of trailing right after the label on the left. */
  .section-toggle .extras-title { flex: 0 0 auto; }
  /* Two pre-balanced lines (formatExtrasSummary splits by rendered length,
     not by the browser's own wrap point), not one long string left to
     wrap wherever it happens to fit -- that regularly left one line
     nearly full and the other a short, ragged trailer. */
  .details-summary {
    font-family: 'Hanken Grotesk', sans-serif; font-size: var(--fs-s);
    text-transform: none; letter-spacing: normal; color: var(--muted);
    flex: 1; display: flex; flex-direction: column; align-items: flex-end;
  }
  .details-summary-line { text-align: right; }
  .section-chevron, .extras-panel :global(.section-chevron) { color: var(--faint); flex-shrink: 0; transition: transform var(--dur-small) var(--ease-standard), color var(--dur-hover) var(--ease-hover); }
  .section-chevron.open, .extras-panel :global(.section-chevron.open) { transform: rotate(90deg); }
  .section-toggle:hover .section-chevron { color: var(--text); }
  .notes-field { display: flex; flex-direction: column; gap: .3rem; }
  .notes-counter {
    font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint);
    text-align: right; margin-top: 3px;
  }
  .dup-name-hint, .extras-panel :global(.dup-name-hint) { font-size: var(--fs-xs); color: var(--due-soon-ink); margin: 4px 0 0; line-height: 1.3; }

  /* .detail-block (the mandatory, always-visible Due date field) stays
     plain -- no card treatment, matching Status/Priority/Tags above. */

  /* The same lined rows as the fields above; a row opens in place. */
  .extras-panel {
    display: flex; flex-direction: column;
    border-top: 1px solid var(--line); border-bottom: 1px solid var(--line);
  }
  .extras-panel :global(.extra-block + .extra-block) {
    background-image: linear-gradient(var(--line), var(--line)); background-size: 100% 1px; background-position: 0 0; background-repeat: no-repeat;
  }
  .extras-panel :global(.extra-block-toggle) {
    display: flex; align-items: center; gap: 10px; width: 100%;
    background: none; border: none; cursor: pointer; text-align: left;
    min-height: 44px; padding: 0; color: var(--text);
  }
  .extras-panel :global(.xb-ic) { display: flex; width: 16px; justify-content: center; color: var(--faint); flex-shrink: 0; }
  .extras-panel :global(.extra-block-toggle .field-label) {
    font-family: inherit; font-size: var(--fs-m); letter-spacing: 0; text-transform: none; color: var(--text); font-weight: 500;
  }
  .extras-panel :global(.extra-block-body) { padding-left: 26px; }
  .extras-panel :global(.extra-block-toggle .field-label) { flex: 1; }
  .extras-panel :global(.extra-block-body) { display: flex; flex-direction: column; gap: .3rem; padding-bottom: .5rem; }

  .extras-panel :global(.related-field) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.related-row) { display: flex; align-items: center; gap: 7px; }
  .extras-panel :global(.related-title) { flex: 1; font-size: var(--fs-m); color: var(--text); }
  .extras-panel :global(.related-title-link) {
    background: none; border: none; padding: 0; text-align: left;
    cursor: pointer; font-family: inherit;
  }
  .extras-panel :global(.related-title-link:hover) { color: var(--accent); text-decoration: underline; }
  .extras-panel :global(.related-proj) {
    font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint);
    text-transform: uppercase; letter-spacing: .03em; white-space: nowrap;
  }
  .extras-panel :global(.related-deleted .related-title) { color: var(--faint); font-style: italic; }

  /* "Blocked by" reuses .related-row/.related-proj above — only the
     done/not-done status pill and the badge's active (still-blocking)
     tint are new. */
  .extras-panel :global(.blocked-status) {
    font-size: var(--fs-xs); font-weight: 700; white-space: nowrap;
    padding: 1px 7px; border-radius: 999px;
    color: color-mix(in srgb, var(--danger) 82%, var(--text)); background: color-mix(in srgb, var(--danger) 14%, transparent);
  }
  .extras-panel :global(.blocked-status-done) { color: var(--success-ink); background: color-mix(in srgb, var(--success) 14%, transparent); }
  .extras-panel :global(.blocked-badge-active) { color: var(--danger); }

  .extras-panel :global(.checklist-field) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.checklist-progress) { color: var(--faint); font-weight: 500; margin-left: 6px; }
  .extras-panel :global(.checklist-row) { display: flex; align-items: center; gap: 7px; }
  .extras-panel :global(.checklist-check) {
    flex-shrink: 0; width: 17px; height: 17px; border-radius: 50%;
    border: 1.5px solid var(--border-strong); background: var(--surface);
    display: flex; align-items: center; justify-content: center;
    font-size: var(--fs-xs); color: var(--on-accent); cursor: pointer; padding: 0;
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.checklist-check.done) { background: var(--accent); border-color: var(--accent); animation: check-pop var(--dur-small) var(--ease-standard); }
  @keyframes check-pop { from { transform: scale(.7); } to { transform: scale(1); } }
  .extras-panel :global(.checklist-text) { flex: 1; font-size: var(--fs-m); color: var(--text); transition: color var(--dur-hover) var(--ease-hover); }
  .extras-panel :global(.checklist-text.done) { color: var(--faint); text-decoration: line-through; }
  /* 24x24 hit box, not a 24px glyph: the x keeps its size and the row keeps
     its height. Below 24 this fails WCAG 2.2's minimum target size (2.5.8),
     and the same button removes a checklist item, a link, and an attachment
     -- that last one deletes the file permanently. */
  .extras-panel :global(.checklist-remove) {
    flex-shrink: 0; cursor: pointer; font-size: var(--fs-l); line-height: 1;
    color: var(--faint); opacity: .6; background: none; border: none; padding: 0;
    display: inline-flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; margin: -4px -2px;
    transition: color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  /* Quiet until its row is pointed at, but never hidden: touch has no hover. */
  .extras-panel :global(:hover > .checklist-remove), .extras-panel :global(.checklist-remove:focus-visible) { color: var(--muted); opacity: 1; }
  .extras-panel :global(.checklist-remove:hover) { color: var(--danger); opacity: 1; }
  .extras-panel :global(.checklist-input) {
    border: 1px solid transparent; border-radius: var(--radius-sm);
    background: var(--field-bg); outline: none;
    font-size: var(--fs-m); color: var(--text); padding: .35rem .5rem;
  }
  .extras-panel :global(.checklist-input:focus) { border-color: var(--accent); }
  .extras-panel :global(.checklist-input::placeholder) { color: var(--faint); }

  /* File attachments */
  .extras-panel :global(.attachments-field) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.attachment-row) { display: flex; align-items: center; gap: 7px; }
  .extras-panel :global(.attachment-open) {
    flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0;
    background: none; border: none; padding: .2rem 0; text-align: left; cursor: pointer;
    font-family: inherit; color: var(--text); border-radius: var(--r-s);
  }
  .extras-panel :global(.attachment-open:hover .attachment-name) { color: var(--accent); text-decoration: underline; }
  .extras-panel :global(.attachment-act) {
    flex-shrink: 0; cursor: pointer; color: var(--faint); background: none; border: 1px solid transparent;
    padding: 0; width: 26px; height: 26px; border-radius: var(--r-s);
    display: inline-flex; align-items: center; justify-content: center;
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.attachment-row:hover .attachment-act), .extras-panel :global(.attachment-act:focus-visible) { color: var(--muted); }
  .extras-panel :global(.attachment-act:hover) { color: var(--text); background: var(--hover); border-color: var(--glass-edge); }
  .extras-panel :global(.attachment-thumb) {
    width: 36px; height: 36px; border-radius: 7px; object-fit: cover;
    flex-shrink: 0; border: 1px solid var(--border);
  }
  .extras-panel :global(.attachment-file-icon) {
    width: 36px; height: 36px; border-radius: 7px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    background: var(--surface); border: 1px solid var(--border); color: var(--faint);
  }
  .extras-panel :global(.attachment-name) { flex: 1; font-size: var(--fs-m); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .extras-panel :global(.attachment-size) {
    font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint); flex-shrink: 0;
  }
  .extras-panel :global(.attach-file-btn) {
    align-self: flex-start; font-size: var(--fs-m); color: var(--accent); cursor: pointer;
    padding: .3rem .2rem; border-radius: var(--r-s); transition: background var(--dur-hover) var(--ease-hover);
    background: none; border: none; font-family: inherit;
  }
  .extras-panel :global(.attach-file-btn:hover) { background: var(--hover); }
  .extras-panel :global(.attach-file-btn:disabled) { color: var(--faint); cursor: default; }
  textarea {
    flex: 1; resize: vertical; min-height: 90px;
    padding: .55rem .65rem; border: 1px solid var(--border);
    border-radius: var(--radius-sm); background: var(--bg); color: var(--text);
    font-family: 'Hanken Grotesk', sans-serif; font-size: var(--fs-m); line-height: 1.5;
  }
  textarea:focus { outline: none; border-color: var(--accent); background: var(--surface); }
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong); cursor: pointer;
    background: var(--surface); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }

  .menu-wrap { position: relative; }
  .menu-trigger {
    display: flex; align-items: center; justify-content: center;
    width: 30px; height: 30px; padding: 0; flex-shrink: 0; border-radius: var(--radius-sm);
    background: none; border: none; color: var(--faint);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .menu-trigger:hover { background: var(--hover); color: var(--text); }
  .actions-menu {
    position: absolute; top: calc(100% + 6px); right: 0;
    width: 200px; border-radius: var(--r-l);
    padding: .35rem; display: flex; flex-direction: column; z-index: 10;
  }
  .menu-item {
    display: flex; align-items: center; gap: 9px;
    background: none; border: none; border-radius: var(--r-m);
    padding: .42rem .6rem; font-size: var(--fs-m); font-weight: 500;
    color: var(--text); cursor: pointer; text-align: left;
  }
  .menu-item:hover, .menu-item.open { background: var(--hover); }
  .menu-more { margin-left: auto; }
  .move-list {
    position: fixed; z-index: 11; width: 220px; max-height: min(420px, calc(100vh - 72px)); overflow-y: auto;
    border-radius: var(--r-l); padding: .35rem; display: flex; flex-direction: column;
  }
  .move-list .menu-item { flex-shrink: 0; }
  .move-space { display: flex; align-items: center; gap: 7px; flex-shrink: 0; padding: .35rem .6rem .1rem; font-size: var(--fs-s); font-weight: 600; color: var(--faint); }
  .move-space i { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .move-space span, .move-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .move-name { flex: 1; }
  .menu-item svg { flex-shrink: 0; color: var(--muted); }
  .menu-divider { height: 1px; background: var(--line); margin: .3rem .35rem; }
  .menu-item-danger { color: var(--danger); }
  .menu-item-danger svg { color: var(--danger); }
  .menu-item-danger:hover { background: var(--overdue-bg); }
</style>
