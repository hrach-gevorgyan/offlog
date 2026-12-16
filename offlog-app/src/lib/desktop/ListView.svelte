<script lang="ts">
  import { taskToOpen } from './openTask';
  import { watch } from '../watch.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { slide } from 'svelte/transition';
  import { toastIn, toastOut, revealIn, revealOut, reflow } from '../motion';
  import { flip } from 'svelte/animate';
  import type { ProjectDoc, TaskDoc, CustomFieldDef } from '../types';
  import { completionSnapshot, type CompletionSnapshot, finishOnce } from '../completion';
  import { updateTask, unarchiveTask, getArchivedTasksForProject, getCustomFieldDefs, getTagColorOverrides, subscribe } from '../db';
  import { resolveTagColor, soften } from '../tagColors';
  import { reloadTasks, showError } from '../store';
  import { filterTasks, type CustomFieldFilter } from '../utils';
  import CardDetail from './CardDetail.svelte';
  import { fabRoom } from './fabRoom';
  import { Grows } from '../shared/grows.svelte';
  import { hapticToggle } from '../haptics';
  import ListToolbar from './listview/ListToolbar.svelte';
  import BulkBar from './listview/BulkBar.svelte';
  import ListHead from './listview/ListHead.svelte';
  import ListRowCells from './listview/ListRowCells.svelte';
  import { BUILTIN_SORT_COLS, DEFAULT_SORT, nextSort, sortIconFor, sortTasks, type SortSpec } from './listview/listSort';
  import { DEFAULT_COLS, DEFAULT_ORDER, builtinLabel, colWidth, reconcileOrder, type ColKey } from './listview/listColumns';

  // A real data grid: saved filters, column selection and reordering,
  // native horizontal scroll (no truncation, ever), multi-column sort,
  // generous columns, plain colored text for dates instead of pill badges.
  // Every preference here is per-device (`localStorage`), never per-project
  // or synced — a phone and a PC may reasonably want different columns.

  interface Props {
    project: ProjectDoc;
    tasks: TaskDoc[];
    // Bound by App to print what is on screen.
    shown?: TaskDoc[];
    // The project's filter, shared with the Board: App holds it.
    search?: string;
    filterCol?: string;
    filterPrio?: number;
    filterTag?: string;
    customFieldFilters?: CustomFieldFilter[];
  }

  let {
    project,
    tasks,
    shown = $bindable([]),
    search = $bindable(''),
    filterCol = $bindable(''),
    filterPrio = $bindable(0),
    filterTag = $bindable(''),
    customFieldFilters = $bindable([])
  }: Props = $props();
  let showArchived = $state(false);
  let customFields = $state.raw<CustomFieldDef[]>([]);

  const colName = (id: string) => project.columns.find(c => c.id === id)?.name ?? '—';
  const lastColId = () => project.columns.at(-1)?.id ?? '';

  // Plain click sorts by one column; Shift-click adds a tiebreaker (the
  // spreadsheet pattern). Pinned-first is an opt-in toggle, per device.
  let sortSpec = $state.raw<SortSpec>(DEFAULT_SORT);
  let pinnedFirst = $state(false);
  const PINNED_FIRST_KEY = 'offlog_list_pinned_first';
  function togglePinnedFirst() {
    pinnedFirst = !pinnedFirst;
    localStorage.setItem(PINNED_FIRST_KEY, JSON.stringify(pinnedFirst));
  }

  // The title track must be a fixed pixel width, never `max-content`:
  // .grid-head and each .grid-row are independent CSS grids
  // (grid-template-columns is set per-element, not once on a shared
  // container), so `max-content` resolves per row against that row's own
  // title and the later columns land at different x-offsets row to row.
  // Measure the widest visible title once (canvas, matching .cell-title's
  // font) and give every row that same track width.
  let measureCanvas: HTMLCanvasElement | null = null;
  function measureTextWidth(text: string, font: string): number {
    if (!measureCanvas) measureCanvas = document.createElement('canvas');
    const ctx = measureCanvas.getContext('2d');
    if (!ctx) return text.length * 8;
    ctx.font = font;
    return ctx.measureText(text).width;
  }
  const TITLE_FONT = '500 14px "Hanken Grotesk", sans-serif';
  // Flat buffer for the recurrence mark that can trail the title inline.
  const TITLE_ICON_BUFFER = 24;

  const COLS_KEY = 'offlog_list_columns';
  const ORDER_KEY = 'offlog_list_col_order';
  function colLabel(key: ColKey): string { return builtinLabel(key) ?? customFields.find(f => f.id === key)?.name ?? key; }
  let cols = $state.raw<Record<ColKey, boolean>>({ ...DEFAULT_COLS });
  let colOrder = $state.raw<ColKey[]>([...DEFAULT_ORDER]);

  // Tag dots use the same colours as the Board's.
  let tagColorOverrides = $state.raw<Record<string, string>>({});
  // A tag recoloured elsewhere (Tags panel, sync) arrives through the change feed.
  onMount(() => { const load = () => getTagColorOverrides().then(o => tagColorOverrides = o).catch(() => {}); load(); return subscribe(load); });

  onMount(async () => {
    // Fields are global (not per-project): their ids must be known before
    // the saved column state is reconciled against them. A new field's
    // column starts off, like created/updated/source.
    try {
      customFields = await getCustomFieldDefs();
    } catch {
      showError('Could not load fields. Please try again.');
    }
    const knownKeys = [...DEFAULT_ORDER, ...customFields.map(f => f.id)];
    try {
      const saved = JSON.parse(localStorage.getItem(COLS_KEY) ?? 'null');
      if (saved) cols = { ...cols, ...saved };
    } catch {}
    for (const f of customFields) if (!(f.id in cols)) cols = { ...cols, [f.id]: false };
    try {
      const savedOrder = JSON.parse(localStorage.getItem(ORDER_KEY) ?? 'null') as ColKey[] | null;
      colOrder = reconcileOrder(savedOrder ?? colOrder, knownKeys);
    } catch {}
    try {
      pinnedFirst = JSON.parse(localStorage.getItem(PINNED_FIRST_KEY) ?? 'false');
    } catch {}
  });

  function toggleCol(key: ColKey) {
    cols = { ...cols, [key]: !cols[key] };
    localStorage.setItem(COLS_KEY, JSON.stringify(cols));
  }
  function reorderCols(order: ColKey[]) {
    colOrder = order;
    localStorage.setItem(ORDER_KEY, JSON.stringify(colOrder));
  }

  // The grid card scrolls horizontally (`.grid-scroll`) rather than
  // truncating or dropping columns: .grid-head/.grid-row are
  // `width: max-content`. The search box ends where the last column ends,
  // measured against the header's own left edge so a horizontally scrolled
  // grid gives the same width. Takes the template only so it re-runs
  // whenever the columns change.
  let panelEl = $state.raw<HTMLElement>()!, searchEl = $state<HTMLElement>()!, headEl = $state<HTMLElement>()!;
  let searchWidth = $state<number | null>(null);
  async function fitSearch(_template: string) {
    await tick();
    const last = headEl?.lastElementChild;
    if (!last || !searchEl) return;
    const w = last.getBoundingClientRect().right - headEl.getBoundingClientRect().left
      - (searchEl.getBoundingClientRect().left - panelEl.getBoundingClientRect().left);
    searchWidth = w > 0 ? Math.round(w) : null;
  }

  // Checkboxes appear only once "Select rows" is turned on in the View
  // menu; there's deliberately no shift-click range-select. `selected` is
  // per-project-view state only, never persisted.
  let selectionMode = $state(false);
  let selected = $state.raw(new Set<string>());
  let bulkTagAdd = $state('');

  function toggleSelectionMode() {
    selectionMode = !selectionMode;
    if (!selectionMode) selected = new Set();
  }

  function toggleRowSelect(taskId: string) {
    const next = new Set(selected);
    if (next.has(taskId)) next.delete(taskId); else next.add(taskId);
    selected = next;
  }

  let detailTask = $state.raw<TaskDoc | null>(null);
  // See KanbanBoard.svelte's identical detailOpenSession for why this
  // exists — {#key detailTask._id} alone doesn't change value on a fast
  // close-then-reopen of the same task.
  let detailOpenSession = $state(0);
  // null = "use this view's own `project` prop" (the normal case). Only
  // set to a real ProjectDoc when a related-task link opens a task
  // belonging to a *different* project than this list.
  let detailProjectOverride = $state.raw<ProjectDoc | null>(null);
  function openDetail(task: TaskDoc) { detailOpenSession++; detailTask = task; detailProjectOverride = null; }

  async function openRelatedTask(id: string) {
    const to = await taskToOpen(id);
    if (!to) return;
    detailOpenSession++;
    detailTask = to.task;
    detailProjectOverride = to.project;
  }

  // Loaded regardless of showArchived (not just while the section is open)
  // so the toggle button itself can carry a count badge.
  let archivedTasksRaw = $state.raw<TaskDoc[]>([]);
  async function reloadArchived() { archivedTasksRaw = await getArchivedTasksForProject(project._id); }

  // The mark-done circle is a single click with no confirmation, so the
  // task's prior state is remembered briefly and a mis-click can be undone
  // with one tap — same undo pattern as deletion (App.svelte's undo toast).
  // The snapshot is completion.ts's: a repeating task's date, reminder and
  // checklist change in the same write as its status.
  let undoMarkDone = $state.raw<{ id: string; title: string; before: CompletionSnapshot; timer: ReturnType<typeof setTimeout> } | null>(null);

  const markDone = (task: TaskDoc) => finishOnce(task, () => writeDone(task));
  async function writeDone(task: TaskDoc) {
    const before = completionSnapshot(task);
    // lastColId() falls back to '' on a project with no columns; writing
    // that would orphan the task into a column that doesn't exist (which
    // checkIntegrity then flags as invalid_column). Every path that moves a
    // task to the last column guards this.
    const target = lastColId();
    if (!target) { showError("This project has no statuses, so there's nowhere to mark this task done."); return; }
    try {
      await updateTask(task._id!, { column_id: target });
      await reloadTasks();
      hapticToggle();
    } catch {
      showError('Could not update task. Please try again.');
      return;
    }
    if (undoMarkDone) clearTimeout(undoMarkDone.timer);
    const timer = setTimeout(() => { undoMarkDone = null; }, 5000);
    undoMarkDone = { id: task._id!, title: task.title, before, timer };
  }

  async function undoLastMarkDone() {
    if (!undoMarkDone) return;
    const { id, before, timer } = undoMarkDone;
    clearTimeout(timer);
    undoMarkDone = null;
    try {
      await updateTask(id, before);
      await reloadTasks();
    } catch {
      showError('Could not undo. Please try again.');
    }
  }
  // Rows glide for something done to a task. While typing or filtering they
  // just appear: a list sliding on every key is hard to read.
  let query = $derived(JSON.stringify([search, filterCol, filterPrio, filterTag, customFieldFilters]));
  let settledQuery = untrack(() => query);
  watch(() => query, () => { const q = query; setTimeout(() => { settledQuery = q; }, 50); });
  const long = new Grows();
  watch(() => project._id, () => long.restart());
  const calm = (m: { readonly duration: number; easing: (t: number) => number }) => ({ get duration() { return !long.revealing && untrack(() => query) === settledQuery ? m.duration : 0; }, easing: m.easing });
  const rowIn = calm(revealIn), rowOut = calm(revealOut), rowMove = calm(reflow);
  let filtered = $derived(filterTasks(tasks, search, filterCol, filterPrio, filterTag, customFieldFilters));
  let sorted = $derived(sortTasks(filtered, sortSpec, pinnedFirst, colName, customFields));
  watch(() => sorted, () => { shown = sorted; });
  let allTags = $derived([...new Set(tasks.flatMap(t => t.tags))].sort());
  // The empty-state message needs to tell "no tasks at all" apart from
  // "filtered down to zero". Mirrors FilterBar.svelte's own activeFilters,
  // which only drives that popover's badge/clear-button, not this text.
  let activeFilters = $derived((search ? 1 : 0) + (filterCol ? 1 : 0) + (filterPrio ? 1 : 0) + (filterTag ? 1 : 0)
    + customFieldFilters.filter(f => f.fieldId && f.value).length);
  let titleNeeds = $derived(Math.ceil(Math.max(0, ...sorted.map(t => measureTextWidth(t.title, TITLE_FONT))) + TITLE_ICON_BUFFER));
  // Up to 480px in a narrow window; past that it takes only width the other
  // columns leave free, and no more than its longest title needs.
  let visibleOrder = $derived(colOrder.filter(k => cols[k]));
  let panelWidth = $state(0);
  // What is left for the title: the panel less the circle, the checkboxes, the
  // other columns (at their widest), the 14px gaps and the row's own padding.
  let titleRoom = $derived(panelWidth - 32 - 24 - (selectionMode ? 34 : 0) - visibleOrder.reduce((w, k) => w + 14 + Number(colWidth(k).match(/(\d+)px\)?$/)?.[1] ?? 130), 14));
  let titleCol = $derived(`${Math.min(Math.max(220, titleNeeds), Math.max(480, Math.floor(titleRoom)))}px`);
  let sortIcons = $derived(Object.fromEntries(
    [...BUILTIN_SORT_COLS, ...customFields.map(f => f.id)].map(col => [col, sortIconFor(col, sortSpec)])
  ) as Record<string, string>);
  // Reactive, so the template repaints when the overrides arrive or change.
  let tagColor = $derived((tag: string) => soften(resolveTagColor(tag, tagColorOverrides)));
  let gridTemplate = $derived((selectionMode ? '20px ' : '') + `24px ${titleCol}` + visibleOrder.map(k => ` ${colWidth(k)}`).join(''));
  watch(() => gridTemplate, () => fitSearch(gridTemplate));
  let allSelected = $derived(sorted.length > 0 && selected.size === sorted.length);
  // Selection references task ids from whatever was visible when picked —
  // if a filter/sort change hides a previously-selected task, drop it
  // rather than silently bulk-acting on a task the user can no longer see.
  watch(() => [sorted, selected], () => { const visible = new Set(sorted.map(t => t._id!)); const next = new Set([...selected].filter(id => visible.has(id))); if (next.size !== selected.size) selected = next; });
  watch(() => project, () => { getArchivedTasksForProject(project._id).then(t => { archivedTasksRaw = t; }); });
  // The archived section honors the same active search/status/priority/tag
  // filters as the main list.
  let archivedTasks = $derived(filterTasks(archivedTasksRaw, search, filterCol, filterPrio, filterTag, customFieldFilters));
</script>

<div class="list-wrap">
  <!-- Toolbar + grid share one outer panel (single border/radius). -->
  <div class="list-panel" bind:this={panelEl} bind:clientWidth={panelWidth}>
  <ListToolbar {project} {tasks} {allTags} {customFields} bind:search bind:filterCol bind:filterPrio bind:filterTag bind:customFieldFilters
    bind:showArchived archivedCount={archivedTasksRaw.length} {selectionMode} {pinnedFirst} {cols} {colOrder} {colLabel} {searchWidth} bind:searchEl
    ontoggleselection={toggleSelectionMode} ontogglepinned={togglePinnedFirst} ontogglecol={toggleCol} onreorder={reorderCols} />

  {#if selectionMode}
    <BulkBar {project} tasks={sorted} bind:selected bind:bulkTagAdd onarchivedchange={reloadArchived} ondone={toggleSelectionMode} />
  {/if}

  <!-- Data grid -->
  <div class="grid-scroll grid-scroll--main" use:fabRoom>
    <div class="grid-card grid-card--flush">
      <ListHead {gridTemplate} {selectionMode} {allSelected} {sortIcons} {colOrder} {visibleOrder} {colLabel} bind:headEl
        onselectall={() => { selected = allSelected ? new Set() : new Set(sorted.map(t => t._id!)); }}
        onsort={(col, additive) => { sortSpec = nextSort(sortSpec, col, additive); }}
        onreorder={reorderCols} />

      {#each long.of(sorted) as task (task._id)}
        <div
          class="grid-row"
          class:row-selected={selected.has(task._id!)}
          style="grid-template-columns:{gridTemplate}"
          in:slide={rowIn} out:slide={rowOut}
          animate:flip={rowMove}
        >
          <ListRowCells {task} {selectionMode} selected={selected.has(task._id!)} done={task.column_id === lastColId()} {visibleOrder} {colName} {tagColor}
            onopen={() => selectionMode ? toggleRowSelect(task._id!) : openDetail(task)} ontoggle={() => toggleRowSelect(task._id!)} onmarkdone={() => markDone(task)} />
        </div>
      {/each}

      {#if long.more(sorted)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}

      {#if sorted.length === 0}
        <div class="empty">
          {#if activeFilters > 0}No tasks match the current filters.{:else}No tasks yet. Click + to add the first one.{/if}
        </div>
      {/if}
    </div>
  </div>
  </div>

  {#if showArchived && archivedTasksRaw.length > 0}
    <div class="archived-section">
      <div class="archived-label">Archived ({archivedTasks.length}{archivedTasks.length !== archivedTasksRaw.length ? ` of ${archivedTasksRaw.length}` : ''})</div>
      {#if archivedTasks.length > 0}
        <div class="grid-scroll">
          <div class="grid-card">
            {#each archivedTasks as task (task._id)}
              <div class="archived-row">
                <span class="archived-title">{task.title}</span>
                <span class="cell-status">{colName(task.column_id)}</span>
                <button class="unarchive-btn" onclick={async () => {
                  try {
                    await unarchiveTask(task._id!);
                    await reloadTasks();
                    await reloadArchived();
                  } catch {
                    showError('Could not restore task. Please try again.');
                  }
                }}>Restore</button>
              </div>
            {/each}
          </div>
        </div>
      {:else}
        <div class="empty archived-empty">No archived tasks match the current filters.</div>
      {/if}
    </div>
  {:else if showArchived}
    <div class="empty archived-empty">No archived tasks in this project.</div>
  {/if}
</div>

{#if undoMarkDone}
  <div class="undo-toast" in:toastIn out:toastOut>
    <span>Marked "{undoMarkDone.title}" done</span>
    <button class="undo-btn" onclick={undoLastMarkDone}>Undo</button>
  </div>
{/if}

{#if detailTask}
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
  .list-wrap { flex: 1; overflow-y: auto; padding: 8px 28px 20px; }

  /* ── List panel — toolbar + grid share one outer border/radius so they
     read as a single structured surface instead of two floating cards ── */
  .list-panel {
    background: var(--glass-solid); border: 1px solid var(--glass-edge); box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow);
    border-radius: var(--r-l); overflow: hidden;
    /* Never taller than the view: the grid scrolls inside it, so the column
       header can stay pinned (sticky needs its own scroller to stick to). */
    display: flex; flex-direction: column; max-height: 100%;
  }
  /* Only above the archived list: on its own it would add to the full height
     and let the whole view scroll into empty space. */
  .list-panel:not(:last-child) { margin-bottom: 20px; }
  .grid-scroll--main { flex: 1; min-height: 0; overflow-y: auto; }

  /* ── Data grid ───────────────────────────────────────────────────────── */
  /* Horizontal scroll instead of hiding/truncating columns: the grid card
     sizes to its natural content width (`width: max-content` on head/row)
     and this wrapper scrolls once that's wider than the actual available
     space. Don't add a max-width here — it forces a scrollbar even when
     there's empty space to the right, since no track stretches to fill it.
     Only a title longer than its track (titleCol)
     ellipsizes, with the full title on hover; nothing else in the grid does. */
  .grid-scroll {
    overflow-x: auto;
    /* Scroll-shadow affordance (CSS-only) — see KanbanBoard.svelte's .board
       for the same technique; --surface here since .grid-card (the only
       child) is surface-colored, not page background. */
    background:
      linear-gradient(to right, var(--surface) 30%, transparent) 0 0,
      linear-gradient(to left, var(--surface) 30%, transparent) 100% 0,
      linear-gradient(to right, rgba(0,0,0,.1), transparent) 0 0,
      linear-gradient(to left, rgba(0,0,0,.1), transparent) 100% 0;
    background-repeat: no-repeat;
    background-size: 40px 100%, 40px 100%, 14px 100%, 14px 100%;
    background-attachment: local, local, scroll, scroll;
  }

  .grid-card {
    background: var(--surface); border: 1px solid transparent; border-radius: var(--r-l);
    overflow: hidden; width: max-content; min-width: 100%; box-shadow: var(--elev-1);
  }
  /* Nested inside .list-panel (the main grid) — panel already provides
     the border/radius/background, so the grid itself stays flush. */
  .grid-card--flush {
    background: none; border: none; border-radius: 0;
    /* No clip: overflow:hidden here would become the sticky header's scroller. */
    overflow: visible;
  }

  /* ListHead's .grid-head shares this grid (display, gap, alignment). */
  .grid-row {
    display: grid;
    gap: 14px; align-items: center;
    position: relative;
    padding: 12px 16px;
    border-bottom: 1px solid var(--line);
    cursor: pointer; transition: background var(--dur-hover) var(--ease-hover);
  }
  .grid-row:last-child { border-bottom: none; }
  .grid-row:hover { background: var(--hover); }
  .grid-row.row-selected { background: var(--sel-fill); }

  .cell-status { color: var(--muted); font-size: var(--fs-s); white-space: nowrap; }

  .empty { padding: 3rem; text-align: center; color: var(--faint); font-size: var(--fs-m); }

  /* ── Archived ────────────────────────────────────────────────────────── */
  .archived-section { padding: 16px 0 0; }
  .archived-label {
    font-family: var(--mono); font-size: var(--fs-2xs); text-transform: uppercase;
    letter-spacing: .08em; color: var(--faint); font-weight: 700;
    padding: 0 4px 8px;
  }
  .archived-row {
    display: flex; align-items: center; gap: 13px;
    padding: 12px 16px; border-bottom: 1px solid color-mix(in srgb, var(--text) 6%, transparent);
    opacity: .6;
  }
  .archived-row:last-child { border-bottom: none; }
  .archived-row:hover { opacity: .85; background: var(--hover); }
  .archived-title { flex: 1; min-width: 0; text-decoration: line-through; color: var(--muted); font-size: var(--fs-m); white-space: nowrap; }
  .unarchive-btn {
    background: var(--field-bg); border: 1px solid transparent; border-radius: var(--r-s);
    color: var(--muted); font-size: var(--fs-xs); padding: 3px 8px; cursor: pointer;
    white-space: nowrap; flex-shrink: 0; transition: color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .unarchive-btn:hover { color: var(--accent); border-color: var(--accent); }

  /* ── Undo toast — matches App.svelte's delete-undo toast ─────────────── */
  .undo-toast {
    position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
    display: flex; align-items: center; gap: 10px; z-index: 999;
    background: var(--text); color: var(--bg);
    padding: 11px 14px; border-radius: var(--r-m);
    font-size: var(--fs-m); font-weight: 500;
    box-shadow: var(--elev-2);
    white-space: nowrap;
  }
  .undo-btn {
    background: var(--accent); color: var(--on-accent); border: none; cursor: pointer;
    padding: 4px 10px; border-radius: var(--r-s); font-size: var(--fs-s); font-weight: 700;
    transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .undo-btn:hover { opacity: .85; }

  @media (max-width: 768px) {
    .list-wrap { padding: 14px 14px; }
  }
  .archived-empty { padding: 1rem 0; }
</style>
