<script lang="ts">
  import { taskToOpen } from './openTask';
  import { nonpassive } from '../touch';
  import { onMount, tick, untrack } from 'svelte';
  import { watch } from '../watch.svelte';
  import { fade, scale } from 'svelte/transition';
  import { itemIn, itemOut, reflow, formIn, formOut } from '../motion';
  import { flip } from 'svelte/animate';
  import type { ProjectDoc, TaskDoc } from '../types';
  import type { Slot } from '../db';
  import { createTask, addColumn, renameColumn, removeColumn, archiveColumnTasks, unarchiveTask, getTaskIdsWithRelatedLinks, getTaskIdsBlocked, getTagColorOverrides, ensureFreshTagColor, subscribe } from '../db';
  import { parseQuickAdd } from '../nlpParse';
  import { offerUndo } from '../undoToast';
  import { reloadTasks, showError } from '../store';
  import { confirmAction } from '../confirm';
  import CardDetail from './CardDetail.svelte';
  import ColumnGap from './kanban/ColumnGap.svelte';
  import ColumnHeader from './kanban/ColumnHeader.svelte';
  import CardList from './kanban/CardList.svelte';
  import { BoardDrag } from './kanban/boardDrag.svelte';
  import { filterTasks, shownColumnId, type CustomFieldFilter } from '../utils';
  import { columnTasks, stepSlot } from '../shared/cardOrder';
  import { resolveTagColor, soften } from '../tagColors';

  interface Props {
    project: ProjectDoc;
    tasks: TaskDoc[];
    // The Filters button/popover lives in App.svelte's shared board-header;
    // these are owned there and passed down. They only filter which cards
    // render per status — `tasks` itself is untouched, so drag/drop,
    // quick-add etc. still operate on the full set.
    search?: string;
    filterCol?: string;
    filterPrio?: number;
    filterTag?: string;
    customFieldFilters?: CustomFieldFilter[];
    onprojectUpdated?: (detail: ProjectDoc) => void;
  }

  let {
    project = $bindable(),
    tasks,
    search = '',
    filterCol = '',
    filterPrio = 0,
    filterTag = '',
    customFieldFilters = [],
    onprojectUpdated
  }: Props = $props();

  function sortTasks(ts: TaskDoc[]) {
    return [...ts].sort((a, b) => {
      if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
      return a.position - b.position;
    });
  }

  // What a status really holds, filters aside.
  const heldBy = (colId: string) => tasks.filter(t => shownColumnId(t, project.columns) === colId).length;
  const tasksIn = (colId: string) => tasksByCol[colId] ?? [];

  // Against every card of the status, past the neighbour the filters show.
  function stepPos(task: TaskDoc, dir: -1 | 1): Slot<TaskDoc> | null {
    const colId = shownColumnId(task, project.columns) ?? '';
    return stepSlot(columnTasks(tasks, colId, project.columns), task, dir, tasksIn(colId));
  }

  function applyProject(updated: ProjectDoc) {
    project = updated;
    onprojectUpdated?.(updated);
  }

  // Another project's statuses replace these at once: none slide in beside
  // the old ones on their way out.
  let settledProject = untrack(() => project._id);
  watch(() => project._id, () => { const id = project._id; setTimeout(() => { settledProject = id; }, 50); });
  const calm = (ms: number) => project._id === settledProject ? ms : 0;
  const colIn = { get duration() { return calm(itemIn.duration); }, start: itemIn.start, easing: itemIn.easing };
  const colOut = { get duration() { return calm(itemOut.duration); }, easing: itemOut.easing };
  const colMove = { get duration() { return calm(reflow.duration); }, easing: reflow.easing };

  const drag = new BoardDrag({ project: () => project, tasksIn, wholeIn: colId => columnTasks(tasks, colId, project.columns), heldBy, onreordered: applyProject });
  onMount(() => drag.attach());

  // ── Quick add ──────────────────────────────────────────────────────────────
  let quickAddCol = $state<string | null>(null);
  let quickAddTitle = $state('');
  let quickAdding = false;

  async function quickAdd(colId: string) {
    // A second Enter while the first add is in flight would add it twice.
    if (quickAdding) return;
    // Same date/priority/tag words as Quick Add. No project list: this form
    // adds to this status, so an @word stays part of the title.
    const parsed = parseQuickAdd(quickAddTitle.trim(), []);
    // Stay open on empty submit rather than closing as if Cancel had been
    // clicked -- Add doing nothing is more honest than Add silently acting
    // like Cancel.
    if (!parsed.title) return;
    quickAdding = true;
    try {
      // Sequential: each new tag must see the color the previous one claimed.
      for (const tag of parsed.tags) {
        try { await ensureFreshTagColor(tag, parsed.tags.filter(x => x !== tag)); }
        catch (e) { console.warn('tag color assignment failed', e); }
      }
      await createTask(project._id, project.space_id, colId, parsed.title, {
        priority: parsed.priority ?? undefined,
        due_date: parsed.due_date,
        reminder_at: parsed.reminder_at,
        tags: parsed.tags.length ? parsed.tags : undefined,
      });
      quickAddTitle = '';
      quickAddCol = null;
    } catch {
      showError('Could not add task. Please try again.');
      return;
    } finally {
      quickAdding = false;
    }
    try { await reloadTasks(); } catch { /* the task exists; lists catch up on the next change */ }
  }

  // ── Card detail ────────────────────────────────────────────────────────────
  let detailTask = $state.raw<TaskDoc | null>(null);
  // Bumped every time a card is opened, including reopening the *same*
  // card — {#key detailTask._id} alone doesn't change value on a
  // close-then-reopen of the same task, so a fast reopen can land while
  // Svelte's outro for the previous CardDetail instance is still
  // in-flight and get reversed into an intro on that same (already
  // closed-once) instance instead of a real remount. The revived
  // instance's closeOnBack() never re-runs, so its requestClose is a
  // stale, already-spent closure and the panel can never close again.
  // Any closeOnBack() consumer needs a key that changes on every open.
  let detailOpenSession = $state(0);
  // null = "use this board's own `project` prop" (the normal case, a task
  // from this board). Only set to a real ProjectDoc when a related-task
  // link opens a task belonging to a *different* project than this board.
  let detailProjectOverride = $state.raw<ProjectDoc | null>(null);
  function openDetail(task: TaskDoc) { detailOpenSession++; detailTask = task; detailProjectOverride = null; }

  async function openRelatedTask(id: string) {
    const to = await taskToOpen(id);
    if (!to) return;
    detailOpenSession++;
    detailTask = to.task;
    detailProjectOverride = to.project;
  }

  // ── Card menu ──────────────────────────────────────────────────────────────
  // At most one card's "⋯" menu is open. Same click-outside pattern as
  // CustomSelect.svelte and CardDetail's own menu.
  let openCardMenu = $state<string | null>(null);
  let cardMenuTriggerEl = $state.raw<HTMLButtonElement | null>(null);
  let cardMenuPanelEl = $state.raw<HTMLDivElement | null>(null);
  function onWindowClick(e: MouseEvent) {
    if (!openCardMenu) return;
    const t = e.target as Node;
    if (cardMenuTriggerEl?.contains(t) || cardMenuPanelEl?.contains(t)) return;
    openCardMenu = null;
  }
  // Escape closes an open card menu and hands focus back to its ⋯.
  function onCardMenuKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !openCardMenu || e.defaultPrevented) return;
    e.preventDefault();
    // Looked up, not cardMenuTriggerEl: that binding sits in the card loop,
    // so it holds the last card's ⋯, not the open one.
    const trigger = document.querySelector<HTMLElement>('.card-menu-trigger[aria-expanded="true"]');
    openCardMenu = null;
    trigger?.focus();
  }

  // ── Statuses ───────────────────────────────────────────────────────────────
  let editingColId = $state<string | null>(null);
  let editingColName = $state('');
  // The name the box opened with: closing it untouched must not write that
  // back over a rename another device made meanwhile.
  let editingColFrom = '';
  let newColName = $state('');
  let addingCol = $state(false);
  let addColBefore = $state<string | null>(null);

  async function archiveAll(col: { id: string; name: string }) {
    // Only what the filters show.
    const shown = (tasksByCol[col.id] ?? []).map(t => t._id!);
    const all = shown.length === heldBy(col.id) ? 'all ' : '', n = shown.length;
    if (!(await confirmAction(`Archive ${all}${n} ${all ? '' : 'shown '}task${n === 1 ? '' : 's'} in "${col.name}"?`, { confirmLabel: 'Archive' }))) return;
    let ids: string[];
    try {
      ids = await archiveColumnTasks(project._id, col.id, shown);
      await reloadTasks();
    } catch {
      showError('Could not archive tasks. Please try again.');
      return;
    }
    if (!ids.length) return;
    offerUndo(`archive-all:${ids.join(',')}`, `Archived ${ids.length} ${ids.length === 1 ? 'task' : 'tasks'} from "${col.name}"`,
      async () => { await Promise.all(ids.map(id => unarchiveTask(id))); await reloadTasks(); });
  }

  async function saveColRename(colId: string) {
    if (editingColId !== colId) return; // Escape: the blur that follows must not save
    const name = editingColName.trim();
    if (name && name !== editingColFrom && name !== project.columns.find(c => c.id === colId)?.name) {
      try {
        applyProject(await renameColumn(project._id, colId, name));
      } catch {
        showError('Could not rename status. Please try again.');
      }
    }
    // Enter took the editor away with the focus; a click elsewhere keeps its own.
    const lost = !document.activeElement || document.activeElement === document.body || !!document.activeElement.closest('.col-edit');
    editingColId = null;
    if (lost) focusStatus(name || project.columns.find(c => c.id === colId)?.name);
  }
  async function focusStatus(name: string | undefined) {
    await tick();
    if (name) [...drag.boardEl?.querySelectorAll<HTMLElement>('.col-rename') ?? []].find(b => b.getAttribute('aria-label') === `Rename or move ${name}`)?.focus();
  }

  let addingColBusy = false;
  async function doAddCol() {
    const name = newColName.trim();
    // Same reasoning as quickAdd() above -- stay open on empty submit, and a
    // second Enter while the first is saving would add the status twice.
    if (!name || addingColBusy) return;
    addingColBusy = true;
    try {
      applyProject(await addColumn(project._id, name, addColBefore ?? undefined));
      newColName = '';
      addingCol = false;
      addColBefore = null;
      focusStatus(name);
    } catch {
      showError('Could not add status. Please try again.');
    } finally {
      addingColBusy = false;
    }
  }

  async function doRemoveCol(colId: string) {
    const held = heldBy(colId);
    let msg = held
      ? `Remove status? ${held} task${held === 1 ? '' : 's'} will move to the first status.`
      : 'Remove this status?';
    // Removing the *last* status promotes the one before it, and "done"
    // is positional — so every task sitting in that now-last status
    // silently becomes complete: gone from Agenda, Dashboard and Focus,
    // with its reminders cancelled. The dialog must say that, not just
    // that cards move to the first status.
    if (project.columns.at(-1)?.id === colId && project.columns.length > 1) {
      const promoted = project.columns.at(-2)!;
      const affected = heldBy(promoted.id);
      msg += ` "${promoted.name}" then becomes the last status, so its ${affected} task${affected === 1 ? '' : 's'} will count as done.`;
    } else if (project.columns.length === 2 && held) {
      // One status left is the last one too: what moves there is done.
      msg += ` It is then the only status, so ${held === 1 ? 'it' : 'they'} will count as done.`;
    }
    if (!(await confirmAction(msg, { danger: true, confirmLabel: 'Remove' }))) return;
    try {
      applyProject(await removeColumn(project._id, colId));
      await reloadTasks();
    } catch {
      showError('Could not remove status. Please try again.');
    }
  }

  // ── Card indicators ────────────────────────────────────────────────────────
  // Card-level indicators (related-link / blocked / tag-color lookups) all
  // follow the same shape: one cheap whole-board query up front instead of
  // re-deriving per rendered card, re-run on any db change since the
  // underlying data can be edited from another project's card, off this
  // board. The `.catch` matters: these are read-only board decorations,
  // so a failed refresh must leave the last-known value in place and log,
  // never reject unhandled.
  function loadIndicator<T>(query: () => Promise<T>, apply: (value: T) => void) {
    const run = () => query().then(apply).catch(e => console.warn('board indicator refresh failed', e));
    run();
    return subscribe(run);
  }

  // Card-level "has related links" indicator.
  let relatedIds = $state.raw(new Set<string>());
  onMount(() => loadIndicator(getTaskIdsWithRelatedLinks, ids => relatedIds = ids));

  // An unresolved "blocked by" dependency shows a lock badge.
  let blockedIds = $state.raw(new Set<string>());
  onMount(() => loadIndicator(getTaskIdsBlocked, ids => blockedIds = ids));

  // Hash-to-palette fallback (tagColors.ts) plus any per-tag color set in
  // Settings -> Organize -> Tags, reloaded on any db change since an
  // override can be set from that panel while this board stays mounted.
  let tagColorOverrides = $state.raw<Record<string, string>>({});
  onMount(() => loadIndicator(getTagColorOverrides, o => tagColorOverrides = o));

  let visibleTasks = $derived(filterTasks(tasks, search, filterCol, filterPrio, filterTag, customFieldFilters, project.columns));
  let tasksByCol = $derived(Object.fromEntries(
    project.columns.map(col => [
      col.id,
      sortTasks(visibleTasks.filter(t => shownColumnId(t, project.columns) === col.id)),
    ])
  ));
  // Reactive, so the template repaints when the overrides arrive or change.
  let tagColor = $derived((tag: string): string => soften(resolveTagColor(tag, tagColorOverrides)));
</script>

<svelte:window onclick={onWindowClick} onkeydown={onCardMenuKey} />

{#if tasks.length === 0}
  <div class="board-empty-hint">No tasks yet — click "+ Add task" under any status to add one.</div>
{/if}
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="board" bind:this={drag.boardEl} {@attach nonpassive('touchmove', drag.onTouchMove)} ontouchend={drag.onTouchEnd} ontouchcancel={drag.onTouchCancel} ondragover={drag.onBoardDragOver} ondragleave={drag.onBoardDragLeave}>
  {#each project.columns as col, colIdx (col.id)}
    <div
      class="column glass flat"
      class:col-drag-over={drag.overCol === col.id}
      ondragover={(e) => drag.onColDragOver(e, col.id)}
      ondrop={(e) => drag.onColDrop(e, col.id)}
      ondragend={drag.onColDragEnd}
      in:scale={colIn}
      out:fade={colOut}
      animate:flip={colMove}
    >
      <!-- Lives inside the column, over the gap to its left: animate:flip
           needs the column to be the each block's only child. -->
      {#if colIdx > 0}
        <ColumnGap
          name={col.name}
          open={addColBefore === col.id}
          bind:value={newColName}
          onopen={() => { addColBefore = col.id; addingCol = false; newColName = ''; }}
          onadd={doAddCol}
          oncancel={() => addColBefore = null}
        />
      {/if}
      <!-- Column header — this is the drag handle for reordering columns -->
      <div
        class="col-header"
        draggable={editingColId === col.id ? 'false' : 'true'}
        ondragstart={(e) => drag.onColHeaderDragStart(e, col.id)}
      >
        <ColumnHeader
          {col}
          count={tasksByCol[col.id]?.length ?? 0}
          editing={editingColId === col.id}
          bind:editName={editingColName}
          onrename={() => { editingColId = col.id; editingColName = editingColFrom = col.name; }}
          onsave={() => saveColRename(col.id)}
          oncancel={() => editingColId = null}
          onmove={colIdx === 0 && project.columns.length === 1 ? undefined : {
            left: colIdx > 0 ? () => drag.moveStatus(col.id, project.columns[colIdx - 1].id) : undefined,
            right: colIdx < project.columns.length - 1 ? () => drag.moveStatus(col.id, project.columns[colIdx + 1].id) : undefined,
          }}
          onarchive={() => archiveAll(col)}
          onremove={() => doRemoveCol(col.id)}
        />
      </div>
      <CardList
        {col}
        cards={tasksByCol[col.id] ?? []}
        columns={project.columns}
        {drag}
        {relatedIds}
        {blockedIds}
        {tagColor}
        {tasksIn}
        {stepPos}
        openMenu={openCardMenu}
        bind:menuTriggerEl={cardMenuTriggerEl}
        bind:menuPanelEl={cardMenuPanelEl}
        quickOpen={quickAddCol === col.id}
        bind:quickTitle={quickAddTitle}
        onmenu={(id) => openCardMenu = id}
        onmenukey={onCardMenuKey}
        onopen={openDetail}
        onquickopen={() => quickAddCol = col.id}
        onquickadd={() => quickAdd(col.id)}
        onquickclose={() => quickAddCol = null}
      />
    </div>
  {/each}

  <!-- Add column: only while there is no gap between two statuses to add
       from; the gaps' "+" covers every other case. -->
  {#if project.columns.length < 2}
  <div class="add-col-area">
    {#if addingCol}
      <div class="add-col-form" in:scale={formIn} out:scale={formOut}>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          autofocus
          class="col-name-input"
          bind:value={newColName}
          placeholder="Status name…"
          onkeydown={(e) => { if (e.key === 'Enter') doAddCol(); if (e.key === 'Escape') addingCol = false; }}
        />
        <div class="quick-add-actions">
          <button class="add-btn" onclick={doAddCol}>Add</button>
          <button onclick={() => addingCol = false}>Cancel</button>
        </div>
      </div>
    {:else}
      <button class="add-col-btn" onclick={() => { addingCol = true; newColName = ''; }}>+ Status</button>
    {/if}
  </div>
  {/if}
</div>

{#if detailTask}
  <!-- {#key} forces a full remount if `task` changes to a different task
       while still open, so CardDetail's per-task `let` state
       (collapsible-section flags, etc.) can't carry over stale. It must
       also include detailOpenSession so reopening the *same* task quickly
       remounts too: _id alone doesn't change value then, and Svelte
       reverses the in-flight outro into an intro on the already-closed
       instance, whose closeOnBack() is spent. -->
  {#key detailTask._id + ':' + detailOpenSession}
    <CardDetail
      task={detailTask}
      project={detailProjectOverride ?? project}
      onclose={async () => { detailTask = null; detailProjectOverride = null; await reloadTasks(); }}
      onopenRelated={(v) => openRelatedTask(v)}
    />
  {/key}
{/if}

<style>
  .board-empty-hint {
    color: var(--faint); font-size: var(--fs-m); padding: .75rem 1.75rem 0;
  }
  .board {
    display: flex;
    gap: 1rem;
    padding: 8px 1.75rem 1.5rem;
    overflow-x: auto;
    align-items: flex-start;
    min-height: 0;
    flex: 1;
    -webkit-overflow-scrolling: touch;
    /* No background of its own: the window's one light (--ambient) shows
       through, as it does behind every view. */
  }
  @media (max-width: 768px) {
    .board { padding: 1rem; gap: .75rem; }
    .column { width: 260px; }
  }
  /* A .glass panel like the sidebar; its cards are .glass-inner, a lighter
     glass that needs no blur of its own (app.css). */
  .column {
    position: relative;
    border-radius: var(--radius);
    width: 286px;
    min-width: 240px;
    flex: 1;
    display: flex;
    flex-direction: column;
    transition: border-color var(--dur-hover) var(--ease-hover);
  }
  .column.col-drag-over { border-color: var(--accent); }

  .col-header {
    display: flex;
    align-items: center;
    gap: .45rem;
    padding: .85rem .85rem .55rem;
    cursor: grab;
    user-select: none;
  }
  .col-header:active { cursor: grabbing; }
  .col-header:hover :global(.col-rename) { opacity: 1; }
  .col-header:hover :global(.col-archive), .col-header:hover :global(.col-remove) { opacity: 1; }

  /* Shared by the inline forms here and in kanban/ (status name, Add/Cancel). */
  .board :global(.col-name-input) {
    flex: 1; font-weight: 600; font-size: var(--fs-l);
    border: none; border-bottom: 1.5px solid var(--border-strong);
    background: transparent; color: var(--text); padding: 0;
  }
  .board :global(.col-name-input:focus) { outline: none; border-bottom-color: var(--text); }
  .board :global(.quick-add-actions) { display: flex; gap: .4rem; }
  .board :global(.add-btn) { background: var(--text) !important; color: var(--bg) !important; border-color: var(--text) !important; }
  /* Copied into each kanban/ form, not shared through :global: a :global()
     element selector would also reach nested components' buttons. */
  .quick-add-actions button {
    padding: .35rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid transparent; cursor: pointer;
    background: var(--field-bg); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }

  .add-col-area { flex-shrink: 0; flex-grow: 0; display: flex; flex-direction: column; }
  .add-col-form { display: flex; flex-direction: column; gap: .45rem; width: 220px; }
  .add-col-btn {
    background: var(--glass-solid); border: 1px solid var(--glass-edge); box-shadow: inset 0 1px 0 var(--glass-hi);
    border-radius: var(--radius); color: var(--muted); cursor: pointer;
    padding: .5rem 1.1rem; font-size: var(--fs-m); font-weight: 500; white-space: nowrap;
    transition: border-color var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .add-col-btn:hover { border-color: var(--glass-edge-hover); color: var(--text); }
</style>
