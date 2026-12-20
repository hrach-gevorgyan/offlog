<script lang="ts">
  import { watch } from '../watch.svelte';
  import { haptic } from '../haptics';
  // The phone's full-screen task. Every field saves the moment it changes;
  // there is no Save button. Recurrence advancing on finish, log entries and
  // reminder rescheduling all happen inside updateTask()/the store reload.
  import { onMount, onDestroy } from 'svelte';
  import type { TaskDoc, CustomFieldDef } from '../types';
  import type { TaskPlace } from '../db';
  import { COMPLETION_FIELDS } from '../completion';
  import {
    getTaskById, updateTask, saveTaskNote, deleteTask, archiveTask, unarchiveTask, duplicateTask, skipRecurrence, subscribe,
    getCustomFieldDefs, getTagColorOverrides, findTasksByTitleInProject, findSimilarNotes,
    getRelatedTasks, getBlockingTasks, isBlockerResolved, moveTaskToProject,
  } from '../db';
  import { projects, spaces, reloadTasks, showError } from '../store';
  import { resolveTagColor, soften } from '../tagColors';
  import { PRIORITY_COLOR, PRIORITY_LABEL } from '../constants';
  import { back, push, showToast, sealUndo } from './nav';
  import { shortTitle } from '../undoToast';
  import { duePill, shortDate, reminderWhen } from './format';
  import { today } from '../today';
  import { I } from './icons';
  import TopBar from './TopBar.svelte';
  import Sheet from './Sheet.svelte';
  import { loadNoteEditor } from './noteEditor';
  import { openLink } from './openLink';
  import TaskHistoryPanel from '../shared/TaskHistoryPanel.svelte';
  import Pick from './task/Pick.svelte';
  import ProjectPanel from './quickadd/ProjectPanel.svelte';
  import DueSheet from './task/DueSheet.svelte';
  import TagsSheet from './task/TagsSheet.svelte';
  import ReminderSheet from './task/ReminderSheet.svelte';
  import RepeatSheet from './task/RepeatSheet.svelte';
  import LinksSheet from './task/LinksSheet.svelte';
  import AttachmentsSheet from './task/AttachmentsSheet.svelte';
  import FieldsSheet from './task/FieldsSheet.svelte';
  import Steps from './task/Steps.svelte';
  import { dueDateToReminderInput } from '../shared/taskHelpers';
  import { copyText } from '../shared/settingsHelpers';

  interface Props {
    id: string;
  }

  let { id }: Props = $props();

  let task = $state.raw<TaskDoc | null>(null);
  let loaded = $state(false);
  let fields = $state.raw<CustomFieldDef[]>([]);
  let colors = $state.raw<Record<string, string>>({});
  let related = $state.raw<TaskDoc[]>([]);
  let blocking = $state.raw<TaskDoc[]>([]);

  // Local copies of the two free-text fields. A reload from the change feed
  // never overwrites the one being typed in.
  let title = $state('');
  let body = $state('');
  let titleFocused = $state(false);
  // Typed in, not only tapped: a rename synced in meanwhile must survive.
  let titleDirty = $state(false);
  let noteTimer: ReturnType<typeof setTimeout> | undefined;

  let loadSeq = 0;
  async function load() {
    const n = ++loadSeq;
    try {
      const [t, rel, blk] = await Promise.all([getTaskById(id), getRelatedTasks(id), getBlockingTasks(id)]);
      if (n !== loadSeq) return;
      related = rel;
      blocking = blk;
      // While a write is in flight the local task is ahead of the database;
      // the reload that follows the last write brings them back in line.
      if (pending) return;
      // Deleted elsewhere while a note was being typed: saved first, so
      // restoring the task brings the words back too.
      if (t?.deleted && noteDirty && task) { flushNote(); return; }
      // Deleted for good: nothing can hold the note any more, so it is said
      // once and handed over instead of retried.
      if (!t && noteDirty && task) { noteLost(); return; }
      task = t && !t.deleted ? t : null;
      if (task) {
        if (!titleFocused || !titleDirty) title = task.title;
        if (!noteTimer && !noteDirty) body = task.body ?? '';
      }
    } catch {
      showError('Could not load this task. Please try again.');
    } finally {
      if (n === loadSeq) loaded = true;
    }
  }

  async function loadColors() {
    try { colors = await getTagColorOverrides(); } catch { /* falls back to hashed colours */ }
  }

  let unsub: (() => void) | undefined;
  let NoteEditor = $state.raw<Awaited<ReturnType<typeof loadNoteEditor>>['default'] | null>(null);
  onMount(() => { loadNoteEditor().then(m => NoteEditor = m.default, () => showError('Could not open the note editor. Please reopen the task.')); });

  // Fields follow the change feed too: one removed on another device must
  // leave the Fields sheet, not take a value under it.
  async function loadFields() {
    try { fields = await getCustomFieldDefs(); } catch { /* the Fields row just stays hidden */ }
  }
  onMount(async () => {
    unsub = subscribe(() => { load(); loadFields(); });
    await load();
    loadColors();
    await loadFields();
  });

  // ── Writes ────────────────────────────────────────────────────────────────
  // Applied locally before the write, so a second quick edit (another step,
  // another tag) builds on the first instead of on the stale doc. A failed
  // write rolls back only the keys nothing has changed since.
  let pending = 0;
  // `undoable`: the caller offers Undo for this write; any other write seals
  // the Undo group (nav.ts sealUndo).
  async function save(changes: Partial<TaskDoc>, err = 'Could not save this change. Please try again.', undoable = false, write: (id: string) => Promise<unknown> = id => updateTask(id, changes)): Promise<boolean> {
    if (!task) return false;
    const tid = task._id;
    const prev: Partial<TaskDoc> = {};
    for (const k of Object.keys(changes) as (keyof TaskDoc)[]) (prev as Record<string, unknown>)[k] = task[k];
    task = { ...task, ...changes };
    pending++;
    try {
      await write(tid);
    } catch {
      pending--;
      if (task?._id === tid) {
        const undo: Partial<TaskDoc> = {};
        for (const k of Object.keys(prev) as (keyof TaskDoc)[]) {
          if (task[k] === changes[k]) (undo as Record<string, unknown>)[k] = prev[k];
        }
        task = { ...task, ...undo };
      }
      showError(err);
      if (!closed) load();
      return false;
    }
    pending--;
    if (!undoable) sealUndo();
    try { await reloadTasks(); } catch { /* the write landed; lists catch up on the next change */ }
    load();
    return true;
  }

  // Applies `changes`, then offers Undo that writes back what they replaced.
  // A status change can also advance a repeating task's date, reminder and
  // steps, so those are part of what Undo restores.
  async function saveUndoable(changes: Partial<TaskDoc>, text: string, err?: string) {
    if (!task) return;
    const keys = new Set(Object.keys(changes) as (keyof TaskDoc)[]);
    if (keys.has('column_id')) for (const k of COMPLETION_FIELDS) keys.add(k);
    const before: Partial<TaskDoc> = {};
    for (const k of keys) (before as Record<string, unknown>)[k] = task[k];
    const tid = task._id;
    if (await save(changes, err, true)) showToast(text, () => restore(tid, before));
  }

  // After a write that landed, a failed list refresh is no failure of the
  // write: the lists catch up on the next change.
  const refresh = () => reloadTasks().catch(() => {});
  async function restore(tid: string, before: Partial<TaskDoc>) {
    try {
      await updateTask(tid, before);
      await refresh();
      load();
    } catch {
      showError('Could not undo. Please try again.');
    }
  }

  // Finishing moves the task to its project's last status; un-finishing
  // sends it back to the first. There is no done flag.
  function toggleDone() {
    if (!task || !project) return;
    const target = done ? project.columns[0]?.id : lastCol;
    if (!target) return;
    haptic(done ? 'off' : 'confirm');
    saveUndoable({ column_id: target }, done ? `Moved "${shortTitle(task.title)}" to ${project.columns[0]?.name ?? ''}` : `Finished "${shortTitle(task.title)}"`, 'Could not update this task. Please try again.');
  }

  function setStatus(colId: string) {
    if (!task || !project || colId === task.column_id) return;
    const name = project.columns.find(c => c.id === colId)?.name ?? '';
    saveUndoable({ column_id: colId }, `Moved to ${name}`);
  }

  // Clearing the date also clears a repeat rule (it has nothing to advance
  // from). A reminder that follows the due date moves with it.
  function setDue(v: string) {
    if (!task || (task.due_date ?? '') === v) return;
    const changes: Partial<TaskDoc> = { due_date: v || null };
    if (v && task.remindOnDue) changes.reminder_at = new Date(dueDateToReminderInput(v)).toISOString();
    const err = 'Could not save the due date. Please try again.';
    if (!v && task.recurrence) saveUndoable({ ...changes, recurrence: null }, 'Date removed. It no longer repeats.', err);
    else save(changes, err);
  }

  function togglePin() {
    if (!task) return;
    saveUndoable({ pinned: !task.pinned }, task.pinned ? 'Unpinned' : 'Pinned');
  }

  function saveTitle() {
    if (!task || !title.trim() || !titleDirty) return;
    if (title !== task.title) save({ title }, 'Could not save the title. Please try again.');
  }
  function commitTitle() {
    titleFocused = false;
    const typed = titleDirty;
    titleDirty = false;
    if (!task) return;
    if (!typed) { title = task.title; return; }
    if (!title.trim()) { title = task.title; return; }
    if (title !== task.title) save({ title }, 'Could not save the title. Please try again.');
  }
  function onTitleKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLTextAreaElement).blur(); }
  }

  // noteDirty: the user typed. A remote edit that arrived while the note was
  // only focused must not be overwritten by the stale local text.
  // noteBase is the text it was typed over, for merging in such an edit.
  let noteDirty = false, noteBase = '';
  function queueNote(text: string) {
    if (!task || text === (task.body ?? '')) return;
    if (!noteDirty) noteBase = task.body ?? '';
    noteDirty = true;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(flushNote, 3000);
  }
  // The screen has gone: a failed save is reported, not retried.
  let closed = false;
  function noteLost() {
    clearTimeout(noteTimer);
    noteTimer = undefined;
    noteDirty = false;
    task = null;
    copyText(body).then(ok => showError(ok
      ? 'Could not save the note: the task was deleted on another device. The note is copied, so you can paste it elsewhere.'
      : 'Could not save the note: the task was deleted on another device.'), () => {});
  }
  function flushNote() {
    clearTimeout(noteTimer);
    noteTimer = undefined;
    if (!noteDirty) return;
    noteDirty = false;
    if (task && body !== (task.body ?? '')) {
      const base = noteBase, text = body;
      save({ body: text }, 'Could not save the note. Please try again.', false, tid => saveTaskNote(tid, base, text)).then(ok => { if (!ok && !closed && task) noteDirty = true; });
    }
  }

  function setSteps(next: { text: string; done: boolean }[]) {
    if (!task) return;
    const prev = task.checklist ?? [];
    const tid = task._id;
    save({ checklist: next }, 'Could not save the steps. Please try again.', next.length < prev.length).then(ok => {
      if (ok && next.length < prev.length) showToast('Step removed', () => restore(tid, { checklist: prev }));
    });
  }

  async function skip() {
    if (!task) return;
    const before = { due_date: task.due_date, reminder_at: task.reminder_at, checklist: task.checklist, repeat_day: task.repeat_day, snoozed_from: task.snoozed_from };
    const tid = task._id;
    try {
      const next = await skipRecurrence(tid);
      await refresh();
      load();
      showToast(next?.due_date ? `Next: ${shortDate(next.due_date)}` : 'Skipped', () => restore(tid, before));
    } catch {
      showError('Could not skip to the next one. Please try again.');
    }
  }

  async function duplicate() {
    if (!task) return;
    try {
      const copy = await duplicateTask(task._id);
      await refresh();
      push({ k: 'task', id: copy._id });
    } catch {
      showError('Could not duplicate this task. Please try again.');
    }
  }

  async function archive() {
    if (!task) return;
    const tid = task._id;
    try {
      await archiveTask(tid);
      await refresh();
      back();
      showToast('Archived', async () => {
        try { await unarchiveTask(tid); await refresh(); }
        catch { showError('Could not undo. Please try again.'); }
      });
    } catch {
      showError('Could not archive this task. Please try again.');
    }
  }

  // An archived task reached from search goes back where it was.
  async function restoreFromArchive() {
    if (!task) return;
    try {
      await unarchiveTask(task._id);
      await refresh();
      showToast('Restored from archive');
    } catch {
      showError('Could not restore this task. Please try again.');
    }
  }

  // Soft delete, no confirm: App shows its own Undo toast for it.
  async function remove() {
    if (!task) return;
    const tid = task._id;
    try {
      await deleteTask(tid);
      await refresh();
      back();
    } catch {
      showError('Could not delete this task. Please try again.');
    }
  }

  // ── Duplicate nudges (never block saving) ─────────────────────────────────
  let titleHint = $state('');
  let titleHintTimer: ReturnType<typeof setTimeout> | undefined;
  // A slow lookup must not overwrite the answer for newer text.
  let titleSeq = 0, noteSeq = 0;
  function checkTitle(t: string, projectId: string, excludeId: string) {
    clearTimeout(titleHintTimer);
    const mine = ++titleSeq;
    titleHintTimer = setTimeout(async () => {
      if (!t.trim()) { titleHint = ''; return; }
      try {
        const m = await findTasksByTitleInProject(projectId, t, excludeId);
        if (mine === titleSeq) titleHint = m.length ? `Another task in this project is called "${t.trim()}".` : '';
      } catch { if (mine === titleSeq) titleHint = ''; }
    }, 350);
  }

  let noteHint = $state('');
  let noteHintTimer: ReturnType<typeof setTimeout> | undefined;
  function checkNote(text: string, excludeId: string) {
    clearTimeout(noteHintTimer);
    const mine = ++noteSeq;
    noteHintTimer = setTimeout(async () => {
      try {
        const m = await findSimilarNotes(excludeId, text);
        if (mine === noteSeq) noteHint = m.length ? `Looks like the note on "${m[0].title}".` : '';
      } catch { if (mine === noteSeq) noteHint = ''; }
    }, 350);
  }

  function onHide() { if (!document.hidden) return; flushNote(); if (titleFocused) saveTitle(); }
  onMount(() => { document.addEventListener('visibilitychange', onHide); return () => document.removeEventListener('visibilitychange', onHide); });

  onDestroy(() => {
    unsub?.();
    clearTimeout(titleHintTimer); clearTimeout(noteHintTimer);
    flushNote();
    if (titleFocused) commitTitle();
    closed = true;
  });

  // ── Sheets ────────────────────────────────────────────────────────────────
  type SheetKind = 'add' | 'due' | 'prio' | 'tags' | 'reminder' | 'repeat' | 'blocked' | 'related' | 'files' | 'fields' | 'more' | 'history' | 'project';
  const SHEET_TITLE: Record<SheetKind, string> = {
    add: 'Add', due: 'Due', prio: 'Priority', tags: 'Tags', reminder: 'Reminder', repeat: 'Repeat',
    blocked: 'Blocked by', related: 'Related tasks', files: 'Attachments', fields: 'Fields', more: 'More', history: 'Task history', project: 'Move to project',
  };
  let sheet = $state.raw<SheetKind | null>(null);
  let sheetSession = $state(0);
  // Runs once the open sheet has finished closing, so a follow-up (another
  // sheet, a pushed screen, a confirm) never races the sheet's history entry.
  let afterClose: (() => void) | null = null;
  function openSheet(k: SheetKind) {
    sheet = k; sheetSession++;
  }
  async function moveToProject(projectId: string) {
    if (!task || projectId === task.project_id) return;
    const tid = task._id, name = $projects.find(p => p._id === projectId)?.name ?? '';
    const put = async (to: string, place?: TaskPlace) => {
      const was = await moveTaskToProject(tid, to, place);
      try { await reloadTasks(); } catch { /* the write landed; lists catch up on the next change */ }
      load();
      return was;
    };
    try {
      const was = await put(projectId);
      showToast(`Moved to ${name}`, async () => {
        try { await put(was.project_id, was); } catch { showError('Could not undo. Please try again.'); }
      });
    } catch {
      showError('Could not move this task. Please try again.');
    }
  }
  function afterClosing(close: () => void, fn: () => void) { afterClose = fn; close(); }
  function onSheetClosed() {
    const k = sheet;
    sheet = null;
    // Setting or clearing a value swaps its "+" chip for a row (or back), so
    // the control that opened the sheet may be gone; focus its replacement.
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      document.querySelector<HTMLElement>(`[data-kind="${k}"]`)?.focus();
    });
    const fn = afterClose;
    afterClose = null;
    fn?.();
  }

  // ── Row values ────────────────────────────────────────────────────────────
  const REPEAT_WORD = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
  const UNIT = { daily: 'days', weekly: 'weeks', monthly: 'months' };
  const reminderLabel = (iso: string, todayStr: string) => reminderWhen(iso, todayStr);
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  // Every detail that isn't set yet, in the order the Add sheet lists them.
  type AddKind = 'reminder' | 'repeat' | 'blocked' | 'related' | 'files' | 'fields';
  // Keeps the current status in view in a bar that scrolls sideways.
  function centre(node: HTMLElement, on: boolean) {
    const go = (yes: boolean) => { const bar = node.parentElement; if (yes && bar) bar.scrollLeft = node.offsetLeft - (bar.clientWidth - node.clientWidth) / 2; };
    go(on);
    return { update: go };
  }
  // Overflow cue: the bar's far edge fades while more statuses sit past it.
  let stFade = $state(false);
  function fadeCheck(bar: HTMLElement) {
    const set = () => { stFade = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1; };
    set(); bar.addEventListener('scroll', set, { passive: true });
    window.addEventListener('resize', set);
    return { destroy: () => { bar.removeEventListener('scroll', set); window.removeEventListener('resize', set); } };
  }

  // The bar shows the title once the title field has scrolled
  // under it (48px: the bar's height, --p-bar).
  let stuck = $state(false);
  function watchTitle(node: HTMLElement) {
    if (typeof IntersectionObserver === 'undefined') return;
    // A fast fling can batch several entries; the newest is the current state.
    const io = new IntersectionObserver(entries => { stuck = !entries[entries.length - 1].isIntersecting; },
      { root: node.closest('.screen'), rootMargin: '-48px 0px 0px 0px' });
    io.observe(node);
    return { destroy: () => io.disconnect() };
  }

  function autosize(node: HTMLTextAreaElement, _value: string) {
    const fit = () => { node.style.height = 'auto'; node.style.height = node.scrollHeight + 'px'; };
    fit();
    return { update: fit };
  }
  let project = $derived(task ? $projects.find(p => p._id === task!.project_id) : undefined);
  let space = $derived(task ? $spaces.find(s => s._id === task!.space_id) : undefined);
  let lastCol = $derived(project?.columns.at(-1)?.id);
  let done = $derived(!!task && !!lastCol && task.column_id === lastCol);
  // Notes save on blur, on leaving the screen, and after a long pause in
  // typing. Each save is a history entry, so not after every short pause.
  watch(() => body, () => queueNote(body));
  watch(() => [title, task], () => { if (task) checkTitle(title, task.project_id, task._id); });
  watch(() => [body, task], () => { if (task) checkNote(body, task._id); });
  let lastColByProject = $derived(Object.fromEntries($projects.map(p => [p._id, p.columns.at(-1)?.id])));
  let openBlockers = $derived(blocking.filter(b => !isBlockerResolved(b, lastColByProject)).length);
  let pill = $derived(task ? duePill(task.due_date, done, $today) : null);
  let reminderText = $derived(task?.reminder_at ? reminderLabel(task.reminder_at, $today) : '');
  let repeatText = $derived(!task?.recurrence ? ''
    : (task.recurrenceInterval ?? 1) > 1
      ? `Every ${task.recurrenceInterval} ${UNIT[task.recurrence]}` + (task.recurrence === 'daily' && task.recurrenceWeekdaysOnly ? ', weekdays' : '')
      : task.recurrence === 'daily' && task.recurrenceWeekdaysOnly ? 'Weekdays' : REPEAT_WORD[task.recurrence]);
  // The pill word, then the date, unless the date already starts with it
  // (a weekday pill "Wed" and the date "Wed 7 Oct").
  let fullDue = $derived(task?.due_date ? shortDate(task.due_date) : '');
  let dueText = $derived(!pill ? '' : !fullDue || fullDue === pill.text || fullDue.startsWith(pill.text + ' ') ? fullDue || pill.text : `${pill.text} · ${fullDue}`);
  let files = $derived(task?.attachments?.length ?? 0);
  let fieldsSet = $derived(fields.filter(f => { const v = task?.custom_values?.[f.id]; return v !== null && v !== undefined && v !== ''; }).length);
  let unset = $derived(([
    !reminderText && { kind: 'reminder', label: 'Reminder', word: 'reminder', icon: I.bell },
    !repeatText && { kind: 'repeat', label: 'Repeat', word: 'repeat', icon: I.repeat },
    !blocking.length && { kind: 'blocked', label: 'Blocked by', word: 'links', icon: I.block },
    !related.length && { kind: 'related', label: 'Related', word: 'links', icon: I.link },
    !files && { kind: 'files', label: 'Attachment', word: 'attachment', icon: I.clip },
    fields.length > 0 && !fieldsSet && { kind: 'fields', label: 'Field', word: 'fields', icon: I.field },
  ] as const).filter(Boolean) as { kind: AddKind; label: string; word: string; icon: string }[]);
  let addWords = $derived([...new Set(unset.map(u => u.word))]);
  let addText = $derived(`Add ${addWords.slice(0, 3).join(', ')}${addWords.length > 3 ? '…' : ''}`);
  let steps = $derived(task?.checklist ?? []);
  let tagColor = $derived((t: string) => soften(resolveTagColor(t, colors)));
  let canFinish = $derived((project?.columns.length ?? 0) > 1);
</script>

<!-- Order, top to bottom: title, note, fields, steps. The bar's heading
     shows the title only once the title field has scrolled under it. -->
{#if !task}
  <TopBar title="Task" />
  {#if loaded}<p class="p-empty">This task was deleted.</p>{/if}
{:else}
  <div class="tbar" class:stuck>
    <TopBar bare title={task.title}>
      <button class="ib" class:on={task.pinned} aria-pressed={!!task.pinned} aria-label={task.pinned ? 'Unpin' : 'Pin'} onclick={togglePin}>{@html I.pin}</button>
      <button class="ib" aria-label="More" onclick={() => openSheet('more')}>{@html I.more}</button>
    </TopBar>
    <div class="crumb">
      {#if space}<span class="p-dot" style:background={soften(space.color)}></span>{/if}<span class="where">{space ? `${space.name} · ` : ''}{project?.name ?? ''}</span>{#if task.archived}<span class="p-pill">Archived</span>{/if}
    </div>
  </div>

  <div class="ttl" use:watchTitle>
    {#if canFinish}<button class="chk" class:prio={task.priority >= 2 && !!PRIORITY_COLOR[task.priority]} style:--prio={task.priority >= 2 ? PRIORITY_COLOR[task.priority] ?? null : null} class:on={done} aria-label={done ? 'Mark not done' : 'Finish'} onclick={toggleDone}><svg class="p-loop" viewBox="0 0 26 26" aria-hidden="true"><path pathLength="1" d="M13 1 A12 12 0 1 1 12.9 1 A12 12 0 0 1 19 2.6" /></svg></button>{/if}
    <textarea rows="1" bind:value={title} use:autosize={title} oninput={() => titleDirty = true} aria-label="Title" placeholder="Task title"
      onfocus={() => titleFocused = true} onblur={commitTitle} onkeydown={onTitleKey}></textarea>
  </div>
  {#if titleHint}<p class="p-say hint" class:indent={canFinish}>{titleHint}</p>{/if}

  <div class="note" class:indent={canFinish} onfocusout={flushNote} role="group" aria-label="Note">
    {#if NoteEditor}<NoteEditor bind:value={body} placeholderText="Add a note" onLink={openLink} />{/if}
  </div>
  {#if noteHint}<p class="p-say hint" class:indent={canFinish}>{noteHint}</p>{/if}

  {#if project && project.columns.length > 1}
    <!-- The last status is done: picking it fills the ring like finishing. -->
    <div class="stbar" class:fade-end={stFade} use:fadeCheck role="group" aria-label="Status">
      {#each project.columns as c (c.id)}
        <button class:on={c.id === task.column_id} aria-pressed={c.id === task.column_id} use:centre={c.id === task.column_id} onclick={() => setStatus(c.id)}>{c.name}</button>
      {/each}
    </div>
  {/if}

  <!-- Rows show values, not labels; each still names itself for screen readers. -->
  <div class="p-group vals">
    <button class="p-row" aria-label="Due: {dueText || 'none'}" onclick={() => openSheet('due')}>
      <span class="p-ico">{@html I.date}</span>
      {#if pill}<span class="p-k {pill.tone}"><span>{dueText}</span></span>{:else}<span class="p-k empty"><span>Add due date</span></span>{/if}
    </button>
    {#if reminderText}
      <button class="p-row" data-kind="reminder" aria-label="Reminder: {reminderText}" onclick={() => openSheet('reminder')}>
        <span class="p-ico">{@html I.bell}</span><span class="p-k"><span>{reminderText}</span></span>
      </button>
    {/if}
    {#if repeatText}
      <button class="p-row" data-kind="repeat" aria-label="Repeat: {repeatText}" onclick={() => openSheet('repeat')}>
        <span class="p-ico">{@html I.repeat}</span><span class="p-k"><span>{repeatText}</span></span>
      </button>
    {/if}
    <button class="p-row" aria-label="{PRIORITY_LABEL[task.priority]} priority" onclick={() => openSheet('prio')}>
      <span class="p-ico">{@html I.flag}</span>
      <span class="p-k"><span><span class="p-dot" style:background={soften(PRIORITY_COLOR[task.priority])}></span>{PRIORITY_LABEL[task.priority]} priority</span></span>
    </button>
    <button class="p-row" aria-label="Tags: {task.tags.length ? task.tags.map(t => '#' + t).join(' ') : 'none'}" onclick={() => openSheet('tags')}>
      <span class="p-ico">{@html I.tag}</span>
      {#if task.tags.length}
        <span class="p-k tags">{#each [...new Set(task.tags)].slice(0, 3) as t (t)}<span class="p-tag plain" style="--tag:{tagColor(t)}">{t}</span>{/each}{#if task.tags.length > 3}<span class="more-tags">+{task.tags.length - 3}</span>{/if}</span>
      {:else}<span class="p-k empty"><span>Add tags</span></span>{/if}
    </button>
    {#if blocking.length}
      <button class="p-row" data-kind="blocked" aria-label="Blocked by: {openBlockers ? openBlockers + ' open' : blocking.length + ' done'}" onclick={() => openSheet('blocked')}>
        <span class="p-ico">{@html I.block}</span>
        <span class="p-k"><span>{#if openBlockers}<span class="blk">Blocked by {plural(openBlockers, 'open task')}</span>{:else}{plural(blocking.length, 'blocker')} done{/if}</span></span>
      </button>
    {/if}
    {#if related.length}
      <button class="p-row" data-kind="related" aria-label="Related: {related.length}" onclick={() => openSheet('related')}>
        <span class="p-ico">{@html I.link}</span><span class="p-k"><span>{plural(related.length, 'related task')}</span></span>
      </button>
    {/if}
    {#if files}
      <button class="p-row" data-kind="files" aria-label="Attachments: {files}" onclick={() => openSheet('files')}>
        <span class="p-ico">{@html I.clip}</span><span class="p-k"><span>{plural(files, 'attachment')}</span></span>
      </button>
    {/if}
    {#if fieldsSet}
      <button class="p-row" data-kind="fields" aria-label="Fields: {fieldsSet} set" onclick={() => openSheet('fields')}>
        <span class="p-ico">{@html I.field}</span><span class="p-k"><span>{plural(fieldsSet, 'field')} set</span></span>
      </button>
    {/if}
    {#if unset.length}
      <button class="p-row add" data-kind="add" onclick={() => openSheet('add')}>
        <span class="p-ico">{@html I.plus}</span><span class="p-k"><span>{addText}</span></span>
      </button>
    {/if}
  </div>

  <Steps items={steps} onchange={(v) => setSteps(v)} />
{/if}

{#if sheet}
  {#key sheetSession}
    <Sheet title={SHEET_TITLE[sheet]} onclose={onSheetClosed}>
      {#snippet children({ close })}
            {#if !task}
          <p class="p-empty">This task was deleted.</p>
        {:else if sheet === 'add'}
          <div class="p-group">
            {#each unset as u (u.kind)}
              <button class="p-row" aria-label="Add {u.label.toLowerCase()}" onclick={() => { const k = u.kind; afterClosing(close, () => openSheet(k)); }}>
                <span class="p-ico">{@html u.icon}</span><span class="p-k"><span>{u.label}</span></span>
              </button>
            {/each}
          </div>
        {:else if sheet === 'due'}
          <DueSheet value={task.due_date} onpick={(v) => { setDue(v); close(); }} />
        {:else if sheet === 'prio'}
          <Pick options={[3, 2, 1].map(p => ({ value: String(p), label: PRIORITY_LABEL[p], dot: soften(PRIORITY_COLOR[p]) }))} current={String(task.priority)}
            onpick={(v) => { save({ priority: Number(v) as 1 | 2 | 3 }, 'Could not save the priority. Please try again.'); close(); }} />
        {:else if sheet === 'tags'}
          <TagsSheet {task} {colors} {save} {saveUndoable} oncolors={loadColors} />
        {:else if sheet === 'reminder'}
          <ReminderSheet {task} {save} ondone={close} />
        {:else if sheet === 'repeat'}
          <RepeatSheet {task} {save} onskip={() => afterClosing(close, skip)} />
        {:else if sheet === 'blocked' || sheet === 'related'}
          <LinksSheet {task} mode={sheet} linked={sheet === 'blocked' ? blocking : related}
            onchanged={load} onopen={(v) => { const to = v; afterClosing(close, () => push({ k: 'task', id: to })); }} />
        {:else if sheet === 'files'}
          <AttachmentsSheet {task} onchanged={load} />
        {:else if sheet === 'fields'}
          <FieldsSheet {task} {fields} {save} />
        {:else if sheet === 'history'}
          <TaskHistoryPanel taskId={task._id} />
        {:else if sheet === 'project'}
          <ProjectPanel current={task.project_id} onpick={(v) => { const to = v; afterClosing(close, () => moveToProject(to)); }} />
        {:else if sheet === 'more'}
          <div class="p-group">
            <button class="p-row" onclick={() => afterClosing(close, () => openSheet('history'))}><span class="p-ico">{@html I.history}</span><span class="p-k"><span>History</span></span></button>
            {#if $projects.length > 1}<button class="p-row" onclick={() => afterClosing(close, () => openSheet('project'))}><span class="p-ico">{@html I.moveTo}</span><span class="p-k"><span>Move to project</span></span></button>{/if}
            <button class="p-row" onclick={() => afterClosing(close, duplicate)}><span class="p-ico">{@html I.copy}</span><span class="p-k"><span>Duplicate</span></span></button>
            {#if task.archived}
              <button class="p-row" onclick={() => afterClosing(close, restoreFromArchive)}><span class="p-ico">{@html I.arch}</span><span class="p-k"><span>Restore from archive</span></span></button>
            {:else}
              <button class="p-row" onclick={() => afterClosing(close, archive)}><span class="p-ico">{@html I.arch}</span><span class="p-k"><span>Archive</span></span></button>
            {/if}
          </div>
          <div class="p-group">
            <button class="p-row danger" onclick={() => afterClosing(close, remove)}><span class="p-ico">{@html I.trash}</span><span class="p-k"><span>Delete</span></span></button>
          </div>
        {/if}
                {/snippet}
        </Sheet>
  {/key}
{/if}

<style>
  /* In the bar between Back and the actions, where the title takes over once
     its field has scrolled under. */
  .crumb {
    position: absolute; top: 0; height: var(--p-bar); left: calc(var(--tp) + 38px); right: calc(var(--tp) + 94px); pointer-events: none;
    display: flex; align-items: center; gap: 6px; font-size: var(--p-fs-s); color: var(--faint);
    transition: opacity var(--dur-small) var(--ease-decelerate);
  }
  .stuck .crumb { opacity: 0; transition: opacity var(--dur-small-out) var(--ease-accelerate); }
  .where { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .crumb .p-pill { margin-left: 4px; }
  /* 22px ring + 2px margins + 8px gap = --p-lead: the title starts on the text line. The
     ring centres on the first line's capitals (margin-top on .chk), not its line box. */
  .ttl { display: flex; gap: 8px; align-items: flex-start; margin: 2px var(--p-in) 6px; }
  .ttl textarea {
    flex: 1; min-width: 0; border: 0; background: none; color: var(--text); resize: none; overflow: hidden;
    font: inherit; font-size: var(--p-fs-t); font-weight: 700; letter-spacing: -.015em; line-height: 1.22; padding: 0;
  }
  .ttl textarea { transition: box-shadow var(--dur-hover) var(--ease-hover); }
  .ttl textarea:focus { outline: none; box-shadow: 0 2px 0 var(--accent); }
  .ttl textarea::placeholder { color: var(--faint); }
  .chk {
    width: 22px; height: 22px; margin: 1px 2px 0; border-radius: 50%; flex-shrink: 0; position: relative; padding: 0; cursor: pointer;
    background: none; border: 1.5px solid var(--check-ring);
  }
  .chk::before { content: ''; position: absolute; inset: -12px; }
  .chk:not(.on):active { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  /* The fill and tick pop in (decelerate) and leave faster (accelerate). */
  .chk { transition: background var(--dur-small-out) var(--ease-accelerate), border-color var(--dur-small-out) var(--ease-accelerate); }
  .chk::after {
    content: ''; position: absolute; left: 6.5px; top: 3px; width: 5px; height: 10px;
    border: solid var(--on-accent); border-width: 0 2px 2px 0; transform: rotate(45deg) scale(.4); opacity: 0;
    transition: transform var(--dur-small-out) var(--ease-accelerate), opacity var(--dur-small-out) var(--ease-accelerate);
  }
  .chk.prio { border-color: color-mix(in srgb, var(--prio) 60%, var(--check-ring)); }
  .chk.on { background: var(--accent); border-color: var(--accent); transition: background var(--dur-small) var(--ease-decelerate), border-color var(--dur-small) var(--ease-decelerate); }
  .chk.on::after { transform: rotate(45deg) scale(1); opacity: 1; transition: transform var(--dur-small) var(--ease-decelerate), opacity var(--dur-small) var(--ease-decelerate); }
  /* The fill and tick wait for the loop (phone.css .p-loop) to close. */
  .chk.on, .chk.on::after { transition-delay: var(--dur-large); }
  .tbar {
    --tp: 16px;
    position: sticky; top: 0; z-index: 3; margin: 0 calc(-1 * var(--tp)); padding: 0 var(--tp);
  }
  /* The screen's own background, with no edge (TopBar's .stick). */
  .tbar::before { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none; background: var(--wash) 0 var(--wash-y) / 100% var(--wash-h) no-repeat var(--bg); -webkit-mask-image: linear-gradient(black calc(100% - 10px), transparent); mask-image: linear-gradient(black calc(100% - 10px), transparent); }
  .tbar :global(h1) { font-size: var(--p-fs-xl); opacity: 0; transition: opacity var(--dur-small-out) var(--ease-accelerate); }
  .tbar.stuck :global(h1) { opacity: 1; transition: opacity var(--dur-small) var(--ease-decelerate); }
  .hint { color: var(--faint); }
  .p-say.indent, .note.indent { margin-left: calc(var(--p-in) + var(--p-lead)); }
  .more-tags { font-size: var(--p-fs-s); color: var(--muted); }
  .blk { color: var(--overdue-ink); font-weight: 600; }
  /* A quiet line under the title that grows with its text; no box. */
  .note { margin: 0 var(--p-in) var(--p-gap-m); }
  .note :global(.md-editor), div.note:focus-within :global(.md-editor) { border: 0; border-radius: 0; background: none; min-height: 0; }
  /* .note doubled: the editor loads later and its own .md-editor padding
     would otherwise win, pushing the note off the title's text line. */
  .note.note :global(.md-content) { font-size: var(--p-fs-m); padding: 4px 0; }
  /* 5px padding: room inside the scroll clip for the selected glow. */
  /* The desktop task window's status pills: no track around them. */
  .stbar { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; margin: 0 -10px 11px; padding: 5px 10px; scroll-behavior: var(--scroll, smooth); }
  .stbar::-webkit-scrollbar { display: none; }
  .stbar.fade-end {
    -webkit-mask-image: linear-gradient(to right, black calc(100% - 48px), transparent);
    mask-image: linear-gradient(to right, black calc(100% - 48px), transparent);
  }
  .stbar button { flex: 0 0 auto; padding: 8px var(--p-in); border: 0; border-radius: 999px; background: none; cursor: pointer; white-space: nowrap;
    font: inherit; font-size: var(--p-fs-s); font-weight: 600; color: var(--muted); transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover); }
  .stbar button.on { background: var(--pick-fill); color: var(--pick-ink); box-shadow: none; }
  /* Related rows: the line starts at the text, after the icon. */
  .p-group.vals :global(.p-row + .p-row) { border-top: 0; background-image: linear-gradient(var(--line), var(--line)); background-size: calc(100% - 50px) 1px; background-position: 50px 0; background-repeat: no-repeat; }
  .p-group.vals :global(.p-row) { min-height: var(--p-row); padding-block: 12px; }
  .vals :not(.add) > .p-k > span { display: flex; align-items: center; gap: 6px; }
  .vals .p-k.late, .vals .p-k.today { font-weight: 600; }
  .vals .p-k.late { color: var(--overdue-ink); }
  /* Colour is for Overdue only; Today is bold text, as on the Board cards. */
  .vals .p-k.today { color: var(--text); }
  .vals .p-k.empty, .vals .add { color: var(--faint); }
  /* An extra, not the screen's point: grey like the empty rows above it. */
  .vals .add { color: var(--muted); font-weight: 500; }
  .vals .add .p-ico { color: var(--faint); }
  .vals .tags { flex-direction: row; flex-wrap: wrap; gap: 6px 14px; align-items: center; }
  /* Row-sized, like the other details: the cards' small tag style is for cards. */
  .vals .tags .p-tag.plain { font-size: inherit; color: var(--text); gap: 7px; }
  /* Sideways the page's gutter widens (PhoneApp): the bar spans just the column. */
  @media (orientation: landscape) and (max-height: 500px) {
    .tbar { --tp: 0px; }
    .crumb { left: 38px; right: 84px; }
    .tbar :global(.acts) { margin-right: -10px; }
    .ttl textarea { font-size: 20px; }
    .chk { margin-top: 0; }
    .note { margin-bottom: 2px; }
    .stbar { margin-bottom: 6px; }
    .p-group.vals :global(.p-row) { min-height: 44px; padding-block: 7px; }
  }
</style>
