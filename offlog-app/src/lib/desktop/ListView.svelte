<script lang="ts">
  import { watch } from '../watch.svelte';
  import { ICON } from '../shared/iconPaths';
  import { onMount, tick } from 'svelte';
  import { slide } from 'svelte/transition';
  import { toastIn, toastOut, revealIn, revealOut, reflow } from '../motion';
  import { flip } from 'svelte/animate';
  import type { ProjectDoc, TaskDoc, CustomFieldDef } from '../types';
  import { completionSnapshot, type CompletionSnapshot } from '../completion';
  import { updateTask, archiveTask, unarchiveTask, undoDelete, getArchivedTasksForProject, getCustomFieldDefs, getTaskById, getTagColorOverrides, subscribe } from '../db';
  import { resolveTagColor, soften } from '../tagColors';
  import { reloadTasks, showError, projects } from '../store';
  import { PRIORITY_LABEL as PRIO_LABEL, PRIORITY_COLOR } from '../constants';
  import { dueLabel, dueInk, filterTasks, fmtDay, dayOf, type CustomFieldFilter } from '../utils';
  import { today } from '../today';
  import CardDetail from './CardDetail.svelte';
  import FilterBar from './FilterBar.svelte';
  import CustomSelect from './CustomSelect.svelte';
  import PinStar from './PinStar.svelte';
  import { hapticToggle } from '../haptics';
  import { confirmAction } from '../confirm';
  import { offerUndo } from '../undoToast';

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
  // Declared up here (not down by colLabel/isCustomCol below, where it's
  // also used) so cmpOne()/sortIcons above can reference it without a
  // temporal-dead-zone hazard: declaration order is
  // still real JS execution order, unlike function declarations.
  let customFields = $state.raw<CustomFieldDef[]>([]);

  const colName = (id: string) => project.columns.find(c => c.id === id)?.name ?? '—';
  const lastColId = () => project.columns.at(-1)?.id ?? '';

  // ── Multi-column sort ──────────────────────────────────────────────────
  // Plain click sorts by that column alone (resets any prior multi-sort).
  // Shift-click adds it as a secondary/tertiary tiebreaker instead of
  // replacing the sort — the standard spreadsheet pattern. Pinned-first is
  // an opt-in toggle rather than always-on, off by default, persisted
  // per-device like `cols`/`colOrder` below.
  // `string` rather than a literal union: a custom field's column key (its
  // own `id`, "field:<nanoid>") is only known at runtime, same reasoning
  // as ColKey below. cmpOne()'s `if` chain special-cases only the built-ins
  // by name; anything else falls through to the custom-field branch.
  type SortCol = string;
  // Default sort is priority descending (High → Medium → Low), matching
  // how the data is ordered/queried elsewhere. cmpOne('priority') returns
  // high-first with asc:true.
  let sortSpec = $state.raw<{ col: SortCol; asc: boolean }[]>([{ col: 'priority', asc: true }]);
  let pinnedFirst = $state(false);
  const PINNED_FIRST_KEY = 'offlog_list_pinned_first';
  function togglePinnedFirst() {
    pinnedFirst = !pinnedFirst;
    localStorage.setItem(PINNED_FIRST_KEY, JSON.stringify(pinnedFirst));
  }

  function cmpOne(col: SortCol, a: TaskDoc, b: TaskDoc): number {
    if (col === 'title')    return a.title.localeCompare(b.title);
    if (col === 'column')   return colName(a.column_id).localeCompare(colName(b.column_id));
    if (col === 'priority') return b.priority - a.priority;
    if (col === 'due')      return (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999');
    if (col === 'created')  return a.created_at.localeCompare(b.created_at);
    if (col === 'updated')  return a.updated_at.localeCompare(b.updated_at);
    if (col === 'source')   return a.source.localeCompare(b.source);
    if (col.startsWith('field:')) {
      const av = a.custom_values?.[col], bv = b.custom_values?.[col];
      // Missing/empty always sorts last regardless of direction -- an
      // unset field isn't "less than" a real value in either direction.
      if ((av ?? '') === '' && (bv ?? '') === '') return 0;
      if ((av ?? '') === '') return 1;
      if ((bv ?? '') === '') return -1;
      const isNumber = customFields.find(f => f.id === col)?.type === 'number';
      if (isNumber) return Number(av) - Number(bv);
      return String(av).localeCompare(String(bv));
    }
    return 0;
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
  // It's the only inline mark in this view — pinned shows via the row's
  // left accent instead.
  const TITLE_ICON_BUFFER = 24;

  function toggleSort(col: SortCol, additive: boolean) {
    const existing = sortSpec.find(s => s.col === col);
    if (additive) {
      if (existing) sortSpec = sortSpec.map(s => s.col === col ? { ...s, asc: !s.asc } : s);
      else sortSpec = [...sortSpec, { col, asc: true }];
    } else {
      sortSpec = existing && sortSpec.length === 1 ? [{ col, asc: !existing.asc }] : [{ col, asc: true }];
    }
  }

  // Only Overdue keeps its colour here; Today/Tomorrow read as plain dates.
  const listDueInk = (ink: string) => ink === 'var(--due-soon-ink)' ? 'var(--muted)' : ink;

  function sortIconFor(col: SortCol, spec: typeof sortSpec): string {
    const idx = spec.findIndex(s => s.col === col);
    if (idx === -1) return '↕';
    const arrow = spec[idx].asc ? '↑' : '↓';
    // Show which tiebreaker position this column is at (2nd, 3rd sort key)
    // when there's more than one active — otherwise a bare arrow is enough.
    return spec.length > 1 ? `${arrow}${idx + 1}` : arrow;
  }

  // The Filters button/popover + saved filters live in shared
  // FilterBar.svelte (also used by KanbanBoard.svelte); this view keeps
  // only the filter *values* (declared above), which filterTasks() and the
  // archived-tasks filter below both need directly.

  // ── Column selection + order ────────────────────────────────────────────
  // Title (and the mark-done circle) are always shown and always first —
  // everything else is optional and reorderable. Width map covers every
  // column key; order is a plain array so drag-reorder is just an array
  // splice.
  // ColKey covers the 7 built-ins plus, dynamically, one per global custom
  // field — a field's own `id` (already namespaced "field:<nanoid>", see
  // types.ts) doubles as its column key, so it can't collide with a
  // built-in. `string` rather than a strict union, since the set of custom
  // fields isn't known at compile time.
  type ColKey = string;
  const COL_LABELS: Record<string, string> = {
    status: 'Status', priority: 'Priority', due: 'Due', tags: 'Tags',
    created: 'Created', updated: 'Updated', source: 'Device',
  };
  const COL_WIDTH: Record<string, string> = {
    status: '120px', priority: '100px', due: '130px', tags: 'minmax(140px,200px)',
    created: '110px', updated: '110px', source: '90px',
  };
  const DEFAULT_ORDER: ColKey[] = ['status', 'priority', 'due', 'tags', 'created', 'updated', 'source'];
  const COLS_KEY = 'offlog_list_columns';
  const ORDER_KEY = 'offlog_list_col_order';

  function colLabel(key: ColKey): string { return COL_LABELS[key] ?? customFields.find(f => f.id === key)?.name ?? key; }
  function colWidth(key: ColKey): string { return COL_WIDTH[key] ?? '130px'; }
  function isCustomCol(key: ColKey): boolean { return key.startsWith('field:'); }

  // Priority column off by default: the row's left-edge color already
  // carries priority. It can be turned on via the column menu.
  // Priority shows by default: the column is the only place a row says it.
  let cols = $state.raw<Record<ColKey, boolean>>({ status: true, priority: true, due: true, tags: true, created: false, updated: false, source: false });
  let colOrder = $state.raw<ColKey[]>([...DEFAULT_ORDER]);
  let showColMenu = $state(false);
  let colMenuPos = $state.raw({ top: 0, left: 0 });
  function openColMenu(e: MouseEvent) {
    if (!showColMenu) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const menuWidth = 190;
      colMenuPos = { top: r.bottom + 6, left: Math.max(8, Math.min(r.right - menuWidth, window.innerWidth - menuWidth - 8)) };
    }
    showColMenu = !showColMenu;
  }
  // Drag state for column reordering. `dragOverCol`/`dragOverSide` drive
  // the visual insertion indicator (a highlighted edge on the header
  // being dragged over), showing whether dropping would place the column
  // to the left or right of the one under the cursor.
  let dragCol = $state.raw<ColKey | null>(null);
  let dragOverCol = $state.raw<ColKey | null>(null);
  let dragOverSide = $state.raw<'left' | 'right' | null>(null);

  // Tag dots use the same colours as the Board's.
  let tagColorOverrides = $state.raw<Record<string, string>>({});
  // A tag recoloured elsewhere (Tags panel, sync) arrives through the change feed.
  onMount(() => { const load = () => getTagColorOverrides().then(o => tagColorOverrides = o).catch(() => {}); load(); return subscribe(load); });

  onMount(async () => {
    // Fields are global (not per-project) — fetched once here so
    // their ids are known before reconciling saved column state against
    // them. New fields default OFF (opt-in), same as created/updated/source.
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
      // Reconcile against every currently-known key (built-in + custom
      // field) in case one was added or removed since this was saved —
      // never drop or silently lose a known key, never keep a stale one.
      const base = savedOrder ?? colOrder;
      colOrder = [...base.filter(k => knownKeys.includes(k)), ...knownKeys.filter(k => !base.includes(k))];
    } catch {}
    try {
      pinnedFirst = JSON.parse(localStorage.getItem(PINNED_FIRST_KEY) ?? 'false');
    } catch {}
  });

  function toggleCol(key: ColKey) {
    cols = { ...cols, [key]: !cols[key] };
    localStorage.setItem(COLS_KEY, JSON.stringify(cols));
  }

  function onColDragStart(key: ColKey) { dragCol = key; }

  function onColDragOver(e: DragEvent, targetKey: ColKey) {
    if (!dragCol || dragCol === targetKey) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dragOverCol = targetKey;
    dragOverSide = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right';
  }

  function onColDragLeave(targetKey: ColKey) {
    if (dragOverCol === targetKey) { dragOverCol = null; dragOverSide = null; }
  }

  function onColDrop(targetKey: ColKey) {
    const side = dragOverSide;
    dragOverCol = null; dragOverSide = null;
    if (!dragCol || dragCol === targetKey) { dragCol = null; return; }
    const next = colOrder.filter(k => k !== dragCol);
    let targetIdx = next.indexOf(targetKey);
    if (side === 'right') targetIdx += 1;
    next.splice(targetIdx, 0, dragCol);
    colOrder = next;
    localStorage.setItem(ORDER_KEY, JSON.stringify(colOrder));
    dragCol = null;
  }

  function onColDragEnd() { dragCol = null; dragOverCol = null; dragOverSide = null; }

  function onWindowClick(e: MouseEvent) {
    const t = e.target as HTMLElement;
    if (showColMenu && !t.closest('.col-menu-wrap')) showColMenu = false;
  }
  function onMenuKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !showColMenu || e.defaultPrevented) return;
    e.preventDefault();
    showColMenu = false;
    document.querySelector<HTMLElement>('.col-menu-wrap > button')?.focus();
  }

  // ── Horizontal scroll, no truncation ────────────────────────────────────
  // grid-template-columns is built from the fixed circle/title tracks plus
  // whichever optional columns are visible, in the user's chosen order.
  // The grid card scrolls horizontally (`.grid-scroll`) rather than
  // truncating or dropping columns on a narrow viewport — .grid-head/
  // .grid-row are `width: max-content`, so they size to their natural
  // (unclipped) content width and the scroll container takes over once
  // that's wider than the viewport. Title track is `titleColWidth`px
  // (computed above), not `max-content`, so every row shares the exact
  // same track sizes and columns line up instead of drifting per row.
  // The search box ends where the last column ends. Measured against the
  // header's own left edge, so a horizontally scrolled grid gives the same width.
  // Takes the template only so it re-runs whenever the columns change.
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

  // Checkboxes appear only once "Select" mode is explicitly turned on
  // (a toggle in the same action group as Filters/Archived/Columns);
  // there's deliberately no shift-click range-select. `selected` is
  // per-project-view state only, never persisted.
  let selectionMode = $state(false);
  let selected = $state.raw(new Set<string>());
  let bulkStatus = $state('');
  let bulkPriorityStr = $state('');
  let bulkTagAdd = $state('');
  let bulkBusy = $state(false);
  const bulkPriorityOptions = [
    { value: '', label: 'Priority…' },
    { value: '1', label: 'Low' },
    { value: '2', label: 'Medium' },
    { value: '3', label: 'High' },
  ];

  function toggleSelectionMode() {
    selectionMode = !selectionMode;
    if (!selectionMode) selected = new Set();
  }

  function toggleRowSelect(taskId: string) {
    const next = new Set(selected);
    if (next.has(taskId)) next.delete(taskId); else next.add(taskId);
    selected = next;
  }

  // Per task, not one try around the loop: one failure must not abort the
  // rest. Returns the ids whose write failed.
  async function eachSelected(write: (id: string) => Promise<unknown>): Promise<Set<string>> {
    const failed = new Set<string>();
    for (const id of selected) {
      try { await write(id); } catch { failed.add(id); }
    }
    return failed;
  }
  function reportFailed(failed: Set<string>, total: number) {
    if (failed.size) showError(`Could not update ${failed.size} of ${total} tasks. Please try again.`);
  }

  async function bulkMoveStatus() {
    if (!bulkStatus || !selected.size) return;
    bulkBusy = true;
    const total = selected.size;
    try {
      const failed = await eachSelected(id => updateTask(id, { column_id: bulkStatus }));
      await reloadTasks();
      selected = failed; // the ones that didn't move stay selected for a retry
      reportFailed(failed, total);
    } catch {
      showError('Could not update some tasks. Please try again.');
    } finally {
      bulkBusy = false;
      bulkStatus = '';
    }
  }

  async function bulkChangePriority() {
    if (!bulkPriorityStr || !selected.size) return;
    bulkBusy = true;
    const total = selected.size;
    try {
      const priority = Number(bulkPriorityStr) as 1 | 2 | 3;
      const failed = await eachSelected(id => updateTask(id, { priority }));
      await reloadTasks();
      selected = failed;
      reportFailed(failed, total);
    } catch {
      showError('Could not update some tasks. Please try again.');
    } finally {
      bulkBusy = false;
      bulkPriorityStr = '';
    }
  }

  async function bulkAddTag() {
    const tag = bulkTagAdd.trim().toLowerCase().replace(/\s+/g, '-');
    if (!tag || !selected.size) return;
    bulkBusy = true;
    const total = selected.size;
    try {
      const failed = await eachSelected(async id => {
        const t = sorted.find(x => x._id === id);
        if (t && !t.tags.includes(tag)) await updateTask(id, { tags: [...t.tags, tag] });
      });
      await reloadTasks();
      if (failed.size) reportFailed(failed, total);
      else bulkTagAdd = '';
    } catch {
      showError('Could not tag some tasks. Please try again.');
    } finally {
      bulkBusy = false;
    }
  }

  // One Undo for the whole batch. A delete goes through updateTask, not
  // deleteTask: that one offers its own Undo per task.
  async function bulkRemove(kind: 'archive' | 'delete') {
    if (!selected.size || bulkBusy) return;
    const ids = [...selected], many = (n: number) => `${n} task${n === 1 ? '' : 's'}`;
    if (kind === 'delete' && !(await confirmAction(`Move ${many(ids.length)} to the Recycle bin?`, { danger: true, confirmLabel: 'Delete' }))) return;
    const after = async () => { await reloadTasks(); archivedTasksRaw = await getArchivedTasksForProject(project._id); };
    bulkBusy = true;
    const done: string[] = [];
    try {
      for (const id of ids) {
        try { await (kind === 'archive' ? archiveTask(id) : updateTask(id, { deleted: true })); done.push(id); } catch { /* reported below */ }
      }
      selected = new Set(ids.filter(id => !done.includes(id)));
      if (done.length < ids.length) showError(`Could not ${kind} ${ids.length - done.length} of ${many(ids.length)}. Please try again.`);
      if (done.length) offerUndo(`bulk-${kind}:${done.join(',')}`, `${kind === 'archive' ? 'Archived' : 'Deleted'} ${many(done.length)}`,
        async () => { for (const id of done) await (kind === 'archive' ? unarchiveTask(id) : undoDelete(id)); await after(); });
      await after();
    } catch {
      showError('Could not refresh the list. Please try again.');
    } finally {
      bulkBusy = false;
    }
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
    const t = await getTaskById(id);
    if (!t) { showError('This task no longer exists.'); return; }
    const proj = $projects.find(p => p._id === t.project_id);
    if (!proj) { showError('Could not open this task right now.'); return; }
    detailOpenSession++;
    detailTask = t;
    detailProjectOverride = proj;
  }

  // Loaded regardless of showArchived (not just while the section is open)
  // so the toggle button itself can carry a count badge.
  let archivedTasksRaw = $state.raw<TaskDoc[]>([]);

  // Full date (month/day/year) — nothing truncates and the grid scrolls
  // horizontally, so there's no reason to abbreviate away the year.
  function fmtDate(iso: string): string {
    return fmtDay(iso.length === 10 ? dayOf(iso) : new Date(iso), { year: true });
  }

  // The mark-done circle is a single click with no confirmation, so the
  // task's prior state is remembered briefly and a mis-click can be undone
  // with one tap — same undo pattern as deletion (App.svelte's undo toast).
  // The snapshot is completion.ts's: a repeating task's date, reminder and
  // checklist change in the same write as its status.
  let undoMarkDone = $state.raw<{ id: string; title: string; before: CompletionSnapshot; timer: ReturnType<typeof setTimeout> } | null>(null);

  async function markDone(task: TaskDoc) {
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
  let filtered = $derived(filterTasks(tasks, search, filterCol, filterPrio, filterTag, customFieldFilters));
  let sorted = $derived([...filtered].sort((a, b) => {
    if (pinnedFirst && !!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
    for (const { col, asc } of sortSpec) {
      const cmp = cmpOne(col, a, b);
      const empty = (t: TaskDoc) => col.startsWith('field:') && (t.custom_values?.[col] ?? '') === '';
      if (cmp !== 0) return asc || empty(a) || empty(b) ? cmp : -cmp;
    }
    return 0;
  }));
  watch(() => sorted, () => { shown = sorted; });
  let allTags = $derived([...new Set(tasks.flatMap(t => t.tags))].sort());
  // The empty-state message needs to tell "no tasks at all" apart from
  // "filtered down to zero". Mirrors FilterBar.svelte's own activeFilters,
  // which only drives that popover's badge/clear-button, not this text.
  let activeFilters = $derived((search ? 1 : 0) + (filterCol ? 1 : 0) + (filterPrio ? 1 : 0) + (filterTag ? 1 : 0)
    + customFieldFilters.filter(f => f.fieldId && f.value).length);
  let titleColWidth = $derived(Math.min(480, Math.max(220, Math.ceil(
    Math.max(0, ...sorted.map(t => measureTextWidth(t.title, TITLE_FONT))) + TITLE_ICON_BUFFER
  ))));
  let sortIcons = $derived(Object.fromEntries(
    ['title', 'column', 'priority', 'due', 'created', 'updated', 'source', ...customFields.map(f => f.id)]
      .map(col => [col, sortIconFor(col, sortSpec)])
  ) as Record<string, string>);
  // Reactive, so the template repaints when the overrides arrive or change.
  let tagColor = $derived((tag: string) => soften(resolveTagColor(tag, tagColorOverrides)));
  let visibleOrder = $derived(colOrder.filter(k => cols[k]));
  let gridTemplate = $derived((selectionMode ? '20px ' : '') + `24px ${titleColWidth}px` + visibleOrder.map(k => ` ${colWidth(k)}`).join(''));
  watch(() => gridTemplate, () => fitSearch(gridTemplate));
  let bulkStatusOptions = $derived([{ value: '', label: 'Status…' }, ...project.columns.map(col => ({ value: col.id, label: col.name }))]);
  // Selection references task ids from whatever was visible when picked —
  // if a filter/sort change hides a previously-selected task, drop it
  // rather than silently bulk-acting on a task the user can no longer see.
  watch(() => [sorted, selected], () => { const visible = new Set(sorted.map(t => t._id!)); const next = new Set([...selected].filter(id => visible.has(id))); if (next.size !== selected.size) selected = next; });
  watch(() => project, () => { getArchivedTasksForProject(project._id).then(t => { archivedTasksRaw = t; }); });
  // The archived section honors the same active search/status/priority/tag
  // filters as the main list.
  let archivedTasks = $derived(filterTasks(archivedTasksRaw, search, filterCol, filterPrio, filterTag, customFieldFilters));
</script>

<svelte:window onclick={onWindowClick} onkeydown={onMenuKey} />

<div class="list-wrap">
  <!-- Toolbar + grid share one outer panel (single border/radius). The
       toolbar is one guaranteed-single-row strip at every viewport width:
       a flexible search box plus three fixed-size icon buttons (Filters /
       Archived / Columns). All filter controls (status, tag, priority,
       saved filters) live inside the Filters popover rather than inline —
       inline controls cannot fit one row on a phone without wrapping or
       horizontal scrolling, neither of which is acceptable here.
       The funnel button carries a count badge so active filters stay
       visible even though the controls themselves are collapsed. -->
  <div class="list-panel" bind:this={panelEl}>
  <div class="toolbar">
      <div class="search-box" bind:this={searchEl} style:width={searchWidth ? `${searchWidth}px` : null}>
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <circle cx="6.5" cy="6.5" r="4.5"/><line x1="10" y1="10" x2="14" y2="14"/>
        </svg>
        <input class="search-input" bind:value={search} placeholder="Search tasks…" />
        {#if search}<button class="clear-x" onclick={() => search = ''} aria-label="Clear search">×</button>{/if}
      </div>

    <div class="toolbar-actions">
      <FilterBar {project} {allTags} {tasks} {customFields} bind:search bind:filterCol bind:filterPrio bind:filterTag bind:customFieldFilters />

      <button class="action-btn" class:active={showArchived} onclick={() => showArchived = !showArchived} aria-label="Show archived tasks ({archivedTasksRaw.length})" title="Show archived tasks">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.archive}</svg>
        <span class="action-label">Archived{#if archivedTasksRaw.length > 0}{' · '}{archivedTasksRaw.length}{/if}</span>
      </button>

      <div class="col-menu-wrap">
        <button class="action-btn" class:active={showColMenu || selectionMode} onclick={openColMenu} aria-expanded={showColMenu} aria-label="View: select rows, order, columns" title="Select rows, pinned first, show or hide columns">
          <svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="3" y1="3" x2="3" y2="11"/><line x1="7" y1="3" x2="7" y2="11"/><line x1="11" y1="3" x2="11" y2="11"/>
          </svg>
          <span class="action-label">View</span>
        </button>
        {#if showColMenu}
          <!-- position:fixed (not the shared .col-menu's default absolute)
               since .list-panel has overflow:hidden to clip its rounded
               corners — an absolutely-positioned popover gets clipped by
               that same rule once its content is tall enough (e.g. several
               custom-field columns), even though it visually "should"
               float above everything. Fixed + JS-computed coordinates
               escapes that ancestor clipping entirely. -->
          <div class="col-menu col-menu--fixed glass pop" style="top:{colMenuPos.top}px; left:{colMenuPos.left}px;">
            <label class="col-menu-item select-rows-item">
              Select rows
              <button class="toggle-mini" class:on={selectionMode} onclick={toggleSelectionMode} role="switch" aria-checked={selectionMode} aria-label="Toggle row selection">
                <span class="toggle-mini-knob"></span>
              </button>
            </label>
            <label class="col-menu-item select-rows-item">
              Pinned first
              <button class="toggle-mini" class:on={pinnedFirst} onclick={togglePinnedFirst} role="switch" aria-checked={pinnedFirst} aria-label="Toggle pinned-first sorting">
                <span class="toggle-mini-knob"></span>
              </button>
            </label>
            <div class="menu-divider"></div>
            {#each colOrder as key (key)}
              <label class="col-menu-item">
                <input type="checkbox" class="col-check" checked={cols[key]} onchange={() => toggleCol(key)} />
                {colLabel(key)}
              </label>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>

  {#if selectionMode}
    <div class="bulk-bar">
      <span class="bulk-count">{selected.size} selected</span>
      <div class="bulk-sel-wrap">
        <CustomSelect options={bulkStatusOptions} bind:value={bulkStatus} onchange={bulkMoveStatus} disabled={bulkBusy || !selected.size} />
      </div>
      <div class="bulk-sel-wrap">
        <CustomSelect options={bulkPriorityOptions} bind:value={bulkPriorityStr} onchange={bulkChangePriority} disabled={bulkBusy || !selected.size} />
      </div>
      <input class="bulk-input" bind:value={bulkTagAdd} placeholder="Add tag…" onkeydown={(e) => e.key === 'Enter' && bulkAddTag()} disabled={bulkBusy || !selected.size} />
      {#if bulkTagAdd.trim()}<button class="bulk-btn" onclick={bulkAddTag} disabled={bulkBusy || !selected.size}>Add tag</button>{/if}
      <button class="bulk-btn" onclick={() => bulkRemove('archive')} disabled={bulkBusy || !selected.size}>Archive</button>
      <button class="bulk-btn bulk-danger" onclick={() => bulkRemove('delete')} disabled={bulkBusy || !selected.size}>Delete</button>
      <button class="bulk-btn bulk-clear" onclick={toggleSelectionMode} disabled={bulkBusy}>Done</button>
    </div>
  {/if}

  <!-- Data grid -->
  <div class="grid-scroll grid-scroll--main">
    <div class="grid-card grid-card--flush">
      <div class="grid-head" bind:this={headEl} style="grid-template-columns:{gridTemplate}">
        {#if selectionMode}
          {@const allSelected = sorted.length > 0 && selected.size === sorted.length}
          <button
            class="row-check head-check"
            class:checked={allSelected}
            role="checkbox"
            aria-checked={allSelected}
            aria-label="Select all visible tasks"
            onclick={() => { selected = allSelected ? new Set() : new Set(sorted.map(t => t._id!)); }}
          >
            {#if allSelected}<svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="var(--on-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6.5 5,9.5 10,3"/></svg>{/if}
          </button>
        {/if}
        <span class="head-spacer"></span>
        <button class="th-btn" title="Click to sort. Shift+click to add as a secondary sort." onclick={(e) => toggleSort('title', e.shiftKey)}>Title <span class="sort-icon" class:idle={sortIcons.title === '↕'}>{sortIcons.title}</span></button>
        {#each visibleOrder as key (key)}
          {@const sortKey = key === 'tags' ? null : (key === 'status' ? 'column' : key) as SortCol | null}
          <button
            class="th-btn"
            class:drag-over-left={dragOverCol === key && dragOverSide === 'left'}
            class:drag-over-right={dragOverCol === key && dragOverSide === 'right'}
            class:dragging={dragCol === key}
            draggable="true"
            ondragstart={() => onColDragStart(key)}
            ondragover={(e) => { e.preventDefault(); onColDragOver(e, key); }}
            ondragleave={() => onColDragLeave(key)}
            ondrop={() => onColDrop(key)}
            ondragend={onColDragEnd}
            onclick={(e) => sortKey && toggleSort(sortKey, e.shiftKey)}
            title={sortKey ? 'Drag to reorder. Click to sort. Shift+click to add as a secondary sort.' : 'Drag to reorder. Not sortable.'}
          >
            {colLabel(key)}
            {#if sortKey}<span class="sort-icon" class:idle={sortIcons[sortKey] === '↕'}>{sortIcons[sortKey]}</span>{/if}
          </button>
        {/each}
      </div>

      {#each sorted as task (task._id)}
        <div
          class="grid-row"
          class:row-selected={selected.has(task._id!)}
          style="grid-template-columns:{gridTemplate}"
          role="button"
          tabindex="0"
          onclick={() => selectionMode ? toggleRowSelect(task._id!) : openDetail(task)}
          onkeydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectionMode ? toggleRowSelect(task._id!) : openDetail(task); } }}
          in:slide={revealIn} out:slide={revealOut}
          animate:flip={reflow}
        >
          {#if selectionMode}
            <button
              class="row-check"
              class:checked={selected.has(task._id!)}
              role="checkbox"
              aria-checked={selected.has(task._id!)}
              aria-label="Select {task.title}"
              onclick={(e) => { e.stopPropagation(); toggleRowSelect(task._id!); }}
            >
              {#if selected.has(task._id!)}<svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="var(--on-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6.5 5,9.5 10,3"/></svg>{/if}
            </button>
          {/if}
          <button
            class="circle"
            class:done={task.column_id === lastColId()}
            title="Mark done"
            aria-label="Mark done"
            onclick={(e) => { e.stopPropagation(); markDone(task); }}
          >
            {#if task.column_id === lastColId()}
              <svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6.5 5,9.5 10,3"/></svg>
            {/if}
          </button>
          <span class="cell-title" title={task.title}>
            {task.title}
            {#if task.pinned}<span class="pin-mark" title="Pinned" role="img" aria-label="Pinned"><PinStar size={11} filled={false} stroked /></span>{/if}
            {#if task.recurrence}
              <span class="recur-mark" title="Repeats {task.recurrence}">
                <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.repeat}</svg>
              </span>
            {/if}
          </span>
          {#each visibleOrder as key (key)}
            {#if key === 'status'}
              <span class="cell-status">{colName(task.column_id)}</span>
            {:else if key === 'priority'}
              <span class="cell-prio" class:quiet={task.priority < 2} style:color={task.priority >= 2 ? PRIORITY_COLOR[task.priority] : null}>{PRIO_LABEL[task.priority]}</span>
            {:else if key === 'due'}
              {@const due = dueLabel(task.due_date, '—', task.column_id === lastColId(), $today)}
              <span class="cell-due" style="color:{listDueInk(dueInk(task.due_date, task.column_id === lastColId(), $today))}">{#if due.startsWith('Overdue · ')}Overdue<span class="due-date">{' · ' + due.slice('Overdue · '.length)}</span>{:else}{due}{/if}</span>
            {:else if key === 'tags'}
              <span class="cell-tags">
                {#each task.tags as tag}<span class="tag"><i style:background={tagColor(tag)}></i>{tag}</span>{/each}
              </span>
            {:else if key === 'created'}
              <span class="cell-date">{fmtDate(task.created_at)}</span>
            {:else if key === 'updated'}
              <span class="cell-date">{fmtDate(task.updated_at)}</span>
            {:else if key === 'source'}
              <span class="cell-date">{task.source}</span>
            {:else if isCustomCol(key)}
              <span class="cell-date">{task.custom_values?.[key] ?? '—'}</span>
            {/if}
          {/each}
        </div>
      {/each}

      {#if sorted.length === 0}
        <div class="empty">
          {#if activeFilters > 0}No tasks match the current filters.{:else}No tasks yet — add one from the Board view.{/if}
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
                    archivedTasksRaw = await getArchivedTasksForProject(project._id);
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
  /* One row, guaranteed, at every viewport width — no wrapping, no
     horizontal scrolling, no breakpoints. This only works because the
     row's content is minimal by construction: a shrinkable search box + three
     fixed-size icon buttons ≈ 220px minimum, which fits even a 320px
     phone. Everything else lives inside the Filters popover — don't add
     inline controls back into this row without re-checking that math. */
  .toolbar {
    position: relative;
    display: flex; flex-wrap: nowrap; align-items: center; gap: 8px;
    border-bottom: 1px solid var(--line); padding: 10px 14px;
  }
  .toolbar-actions { display: flex; align-items: center; gap: 2px; margin-left: auto; flex-shrink: 0; }

  .search-box {
    display: flex; align-items: center; gap: 7px;
    background: none; border: 1px solid var(--glass-edge);
    border-radius: 999px; height: 32px; box-sizing: border-box; padding: 0 12px;
    flex: 0 1 auto; width: 280px; min-width: 110px; max-width: 360px;
  }
  /* The input drops its own outline, so the box carries the focus ring. */
  .search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .search-box svg { color: var(--faint); flex-shrink: 0; }
  .search-input {
    border: none; background: none; font-size: var(--fs-m); color: var(--text);
    width: 100%; outline: none; min-width: 0;
  }
  .search-input::placeholder { color: var(--faint); }
  .clear-x {
    background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-m); padding: 0; line-height: 1;
    flex-shrink: 0;
  }
  .clear-x:hover { color: var(--text); }

  /* ── Icon-only action group (Filters/Archived/Columns) — fixed-size at
     every resolution, tooltips + aria-labels carry the names ── */
  .toolbar-actions { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
  .col-menu-wrap { position: relative; }
  .action-btn {
    position: relative;
    display: flex; align-items: center; justify-content: center; gap: 5px;
    height: 28px; box-sizing: border-box;
    background: none; border: none; border-radius: 999px;
    color: var(--muted); font-size: var(--fs-s); font-weight: 600;
    padding: 0 10px; cursor: pointer; white-space: nowrap;
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .action-btn:hover { color: var(--text); background: var(--rail-hover); }
  .action-btn.active { color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 10%, transparent); }

  .menu-divider { height: 1px; background: var(--line); margin: .3rem .35rem; }
  .col-menu {
    position: absolute; top: calc(100% + 6px); right: 0; z-index: 20;
    border-radius: var(--r-l); padding: .35rem; min-width: 150px;
    display: flex; flex-direction: column; gap: 2px;
    max-height: min(78vh, 520px); overflow-y: auto;
  }
  .col-menu--fixed { position: fixed; right: auto; z-index: 210; width: 190px; }
  .col-menu-item {
    display: flex; align-items: center; gap: 9px;
    padding: .42rem .6rem; border-radius: var(--r-m); font-size: var(--fs-m); font-weight: 500; color: var(--text); cursor: pointer;
  }
  .col-menu-item:hover { background: var(--hover); }
  /* Drawn, not the browser's box: on is the switches' own fill (--accent)
     with a soft glow; off is a faint ring (3:1, --check-ring). */
  .col-check {
    appearance: none; -webkit-appearance: none; margin: 0; flex-shrink: 0;
    width: 17px; height: 17px; border-radius: 5px; position: relative; cursor: pointer;
    border: 1.5px solid var(--check-ring); background: color-mix(in srgb, var(--text) 3%, transparent);
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .col-menu-item:hover .col-check:not(:checked) { border-color: var(--glass-edge-hover); }
  .col-check:checked {
    background: var(--accent); border-color: var(--accent);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .col-check::after {
    content: ''; position: absolute; left: 4.5px; top: 1px; width: 4px; height: 8.5px;
    border: solid var(--on-accent); border-width: 0 2px 2px 0;
    transform: rotate(45deg) scale(0); transition: transform var(--dur-small) var(--ease-standard);
  }
  .col-check:checked::after { transform: rotate(45deg) scale(1); }
  :global(body.high-contrast) .col-check { border-color: var(--text); }
  .select-rows-item { justify-content: space-between; cursor: default; }
  .select-rows-item:hover { background: none; }

  .toggle-mini {
    width: 30px; height: 17px; border-radius: var(--r-m); border: none; cursor: pointer;
    background: var(--switch-off); position: relative; transition: background var(--dur-hover) var(--ease-hover);
    flex-shrink: 0; padding: 0;
  }
  .toggle-mini.on { background: var(--accent); }
  .toggle-mini-knob {
    position: absolute; top: 2px; left: 2px;
    width: 13px; height: 13px; border-radius: 50%;
    background: var(--toggle-knob); transition: left var(--dur-small) var(--ease-standard); box-shadow: 0 1px 2px rgba(0,0,0,.2);
  }
  .toggle-mini.on .toggle-mini-knob { left: 15px; }

  /* ── Data grid ───────────────────────────────────────────────────────── */
  /* Horizontal scroll instead of hiding/truncating columns: the grid card
     sizes to its natural content width (`width: max-content` on head/row)
     and this wrapper scrolls once that's wider than the actual available
     space. Don't add a max-width here — it forces a scrollbar even when
     there's empty space to the right, since no track stretches to fill it.
     Only a title longer than its capped track (titleColWidth, 480px)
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

  .grid-head, .grid-row {
    display: grid;
    gap: 14px; align-items: center;
  }

  .grid-head {
    position: sticky; top: 0; z-index: 2;
    padding: 0 16px;
    background: var(--glass-solid); border-bottom: 1px solid var(--line);
  }
  .head-spacer { width: 24px; }
  .th-btn {
    font-family: inherit; font-size: var(--fs-s); font-weight: 500;
    color: var(--faint); text-align: left;
    background: none; border: none; cursor: grab; padding: 11px 0;
    display: flex; align-items: center; gap: 5px; transition: color var(--dur-hover) var(--ease-hover);
  }
  .th-btn:hover { color: var(--text); }
  .th-btn:active { cursor: grabbing; }
  .th-btn.dragging { opacity: .4; }
  /* Insertion-side indicator while dragging a column over another header —
     a colored edge shows whether dropping now would place the dragged
     column to the left or right of this one. */
  .th-btn.drag-over-left { box-shadow: inset 3px 0 0 var(--accent); }
  .th-btn.drag-over-right { box-shadow: inset -3px 0 0 var(--accent); }
  .sort-icon { font-size: var(--fs-2xs); opacity: .6; }
  /* An unsorted column's ↕ shows only on hover or keyboard focus. */
  .sort-icon.idle { visibility: hidden; }
  .th-btn:hover .sort-icon.idle, .th-btn:focus-visible .sort-icon.idle { visibility: visible; }

  .grid-row {
    position: relative;
    padding: 12px 16px;
    border-bottom: 1px solid var(--line);
    cursor: pointer; transition: background var(--dur-hover) var(--ease-hover);
  }
  .grid-row:last-child { border-bottom: none; }
  .grid-row:hover { background: var(--hover); }
  .grid-row.row-selected { background: var(--sel-fill); }
  /* Pinned: the same pushpin as a Board card and the phone, before the title. */
  .pin-mark { display: inline-flex; color: var(--faint); vertical-align: -1px; margin-left: 5px; }

  .row-check {
    width: 16px; height: 16px; padding: 0; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    border-radius: 5px; border: 1.6px solid var(--border-strong);
    background: var(--surface); transition: border-color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .row-check:hover { border-color: var(--accent); }
  .row-check.checked { background: var(--accent); border-color: var(--accent); }
  .head-check { margin: 0; }

  .bulk-bar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    /* The header controls' rail (app.css --rail-bg), white controls on it. */
    padding: 5px 6px 5px 12px; margin-bottom: 8px;
    background: var(--rail-bg); border-radius: 11px;
  }
  .bulk-count { font-size: var(--fs-s); font-weight: 600; color: var(--text); margin-right: 4px; }
  .bulk-sel-wrap { width: 116px; }
  .bulk-input {
    border: 1px solid transparent; border-radius: 8px;
    background: var(--surface); color: var(--text);
    font-size: var(--fs-s); padding: 5px 8px;
    width: 110px;
  }
  .bulk-btn {
    border: 1px solid transparent; border-radius: 8px;
    background: var(--surface); color: var(--text);
    font-size: var(--fs-s); font-weight: 500; padding: 5px 10px; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .bulk-btn:hover { background: color-mix(in srgb, var(--text) 6%, var(--surface)); }
  .bulk-btn:disabled { opacity: .5; cursor: not-allowed; }
  .bulk-danger { color: var(--danger); }
  .bulk-clear { margin-left: auto; }

  /* Fully transparent at every state: only the border and checkmark pick
     up accent color when done, never a fill. */
  .circle {
    width: 18px; height: 18px; border-radius: 50%;
    background: none; padding: 0;
    border: 1.5px solid var(--border-strong); flex-shrink: 0; cursor: pointer;
    transition: border-color var(--dur-hover) var(--ease-hover);
    display: flex; align-items: center; justify-content: center;
  }
  .circle:hover { border-color: var(--accent); }
  .circle.done { border-color: var(--accent); }
  /* An invisible 24px+ hit area around the small boxes (the pseudo-element
     is inset from the padding box, inside the border). The 14px grid gap
     keeps it off the neighbouring cell. */
  .circle, .row-check { position: relative; }
  .circle::before { content: ''; position: absolute; inset: -5px; }
  .row-check::before { content: ''; position: absolute; inset: -6px; }

  /* No truncation, anywhere in the grid — plain nowrap, never
     text-overflow: ellipsis. Long content makes the row (and the whole
     grid, via .grid-scroll) wider instead of hiding characters. */
  .cell-title { font-size: var(--fs-m); font-weight: 500; color: var(--text); white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .recur-mark { display: inline-flex; align-items: center; color: var(--muted); opacity: .75; vertical-align: middle; margin-left: 4px; }

  .cell-status { color: var(--muted); font-size: var(--fs-s); white-space: nowrap; }
  /* Same words and colours as the Board's cards; Low stays faint. */
  .cell-prio { font-size: var(--fs-s); font-weight: 600; color: var(--muted); white-space: nowrap; }
  .cell-prio.quiet { color: var(--faint); font-weight: 500; }
  .cell-due .due-date { color: var(--muted); }
  .cell-due { font-size: var(--fs-s); white-space: nowrap; }
  .cell-date { font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint); white-space: nowrap; text-transform: capitalize; }

  .cell-tags { display: flex; flex-wrap: wrap; gap: 5px; }
  .tag { display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-xs); color: var(--muted); white-space: nowrap; }
  .tag i { width: 6px; height: 6px; border-radius: 50%; display: block; }
  .cell-tags { column-gap: 12px; }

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
    .search-box { max-width: 100%; }
    /* Icon-only actions on phones — with labels the row's minimum width
       wouldn't be guaranteed to fit a 320px screen; icons + tooltips/
       aria-labels are. This is the only thing that changes between
       desktop and mobile: still the same single row. */
    .action-label { display: none; }
  }
  .archived-empty { padding: 1rem 0; }
</style>
