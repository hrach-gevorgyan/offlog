<script lang="ts">
  import { taskToOpen } from './openTask';
  import { ICON } from '../shared/iconPaths';
  import { onMount, tick, untrack } from 'svelte';
  import { prefersReducedMotion } from '../theme';
  import { watch } from '../watch.svelte';
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../motion';
  import { getAllTasksDue, updateTask, subscribe } from '../db';
  import { projects, spaces, showError } from '../store';
  import { calendarDots, calendarDotColor } from '../shared/calendarDots';
  import { PRIORITY_COLOR as PRIO_COLOR, PRIORITY_LABEL as PRIO_LABEL } from '../constants';
  import { dueLabelLong, dueRelative, dueDateShort, daysSinceWeekStart, localDateStr, fmtDay, dayOf } from '../utils';
  import { today as todayStore } from '../today';
  import { getWeekStartsMonday, WEEK_START_CHANGED } from '../../config';
  import CardDetail from './CardDetail.svelte';
  import type { TaskDoc, ProjectDoc } from '../types';
  import { completionSnapshot, finishOnce } from '../completion';
  import { hapticToggle } from '../haptics';
  import { offerUndo, shortTitle } from '../undoToast';
  import { movableToToday, moveAllToToday, completable, completeAll, undoBulk, BULK_TEXT, type BulkResult } from '../shared/overdueActions';

  interface Props {
    onmenu?: () => void;
    onsearch?: () => void;
    onaddTask?: (detail: string) => void;
  }

  let { onmenu, onsearch, onaddTask }: Props = $props();

  type DueTask = TaskDoc & { project_name?: string };

  let all = $state.raw<DueTask[]>([]);
  let detailTask = $state.raw<DueTask | null>(null);
  let detailProject = $state.raw<ProjectDoc | null>(null);
  // See KanbanBoard.svelte's identical detailOpenSession for why this
  // exists — {#key detailTask._id} alone doesn't change value on a fast
  // close-then-reopen of the same task.
  let detailOpenSession = $state(0);

  // Reactive, not a one-shot const: the desktop app is tray-resident, so
  // this view can stay mounted across midnight. Captured once, it would
  // keep yesterday's date and silently mis-group Overdue/Today/This week.
  let today = $derived($todayStore);

  // Agenda's second view mode alongside the flat list. Same underlying
  // getAllTasksDue() query, just re-laid out. Per-device preference
  // (localStorage), same as every other view-mode toggle.
  const VIEW_KEY = 'offlog_agenda_view';
  const storedMode = typeof localStorage !== 'undefined' ? localStorage.getItem(VIEW_KEY) : null;
  let mode = $state.raw<'list' | 'month'>(storedMode === 'month' ? 'month' : 'list');
  function setMode(m: 'list' | 'month') { mode = m; localStorage.setItem(VIEW_KEY, m); }

  let weekStartsMonday = $state.raw(getWeekStartsMonday());
  onMount(() => {
    const sync = () => (weekStartsMonday = getWeekStartsMonday());
    window.addEventListener(WEEK_START_CHANGED, sync);
    return () => window.removeEventListener(WEEK_START_CHANGED, sync);
  });
  function toDateStr(d: Date): string {
    return localDateStr(d);
  }
  // Grouped once per load, not filtered again for every cell.
  let tasksByDate = $derived(all.reduce<Record<string, DueTask[]>>((acc, t) => {
    if (t.due_date) (acc[t.due_date] ??= []).push(t);
    return acc;
  }, {}));

  // Month grid. Each cell shows a priority-colored dot per task always,
  // plus a short title chip on wider viewports only (see .month-titles
  // media query below) — real titles don't survive a narrow column at
  // this density, so month cells never try to fit titles below 700px;
  // tapping a day opens its tasks in the panel below the grid instead,
  // same interaction on every platform.
  // The month on show, by year and month; null follows today's. An offset
  // from today would jump ahead when the month turns.
  let shownMonth = $state.raw<{ y: number; m: number } | null>(null);
  let selectedDay = $state<string | null>(null);
  const DOW_MONDAY_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const DOW_SUNDAY_FIRST = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let orderedDayNames = $derived(weekStartsMonday ? DOW_MONDAY_FIRST : DOW_SUNDAY_FIRST);
  let monthAnchor = $derived((() => {
    if (shownMonth) return new Date(shownMonth.y, shownMonth.m, 1);
    const d = new Date(`${today}T12:00:00`);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  })());
  let onTodayMonth = $derived(`${monthAnchor.getFullYear()}-${String(monthAnchor.getMonth() + 1).padStart(2, '0')}` === today.slice(0, 7));
  let monthLabel = $derived(monthAnchor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
  let monthLeadDays = $derived(daysSinceWeekStart(monthAnchor, weekStartsMonday));
  let monthDaysInMonth = $derived(new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + 1, 0).getDate());
  let monthGridLength = $derived(Math.ceil((monthLeadDays + monthDaysInMonth) / 7) * 7);
  let monthGridStart = $derived((() => {
    const d = new Date(monthAnchor);
    d.setDate(d.getDate() - monthLeadDays);
    return d;
  })());
  let monthGridDays = $derived(Array.from({ length: monthGridLength }, (_, i) => {
    const d = new Date(monthGridStart);
    d.setDate(d.getDate() + i);
    return d;
  }));
  function inCurrentMonth(d: Date): boolean { return d.getMonth() === monthAnchor.getMonth(); }
  const stepMonth = (by: number) => { shownMonth = { y: monthAnchor.getFullYear(), m: monthAnchor.getMonth() + by }; };
  function monthPrev() { stepMonth(-1); }
  function monthNext() { stepMonth(1); }
  function goToTodayMonth() { shownMonth = null; selectedDay = today; }
  // Today picked yesterday is today after midnight, or a new task from the
  // day panel is dated yesterday.
  let seenToday = untrack(() => today);
  watch(() => today, () => { if (selectedDay === seenToday) selectedDay = today; seenToday = today; });
  function toggleSelectedDay(dStr: string) { selectedDay = selectedDay === dStr ? null : dStr; }
  // A picked day's tasks open under the month, out of sight in a short
  // window: they are brought up once there.
  let dayPanelEl = $state<HTMLElement>();
  const showDayPanel = () => dayPanelEl?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  watch(() => selectedDay, () => { if (selectedDay && dayPanelEl) tick().then(showDayPanel); });
  // "Add task" in the day panel — QuickAdd (opened at the App level)
  // prefills its due date from this, same as any other Quick Add open.
  // Accepts null because the call site reads `selectedDay` inside an
  // {#if selectedDay} block -- true at runtime, but Svelte can't narrow a
  // template guard into an event-handler closure, so the type stays
  // string|null there. Guarding here is honest; asserting non-null at the
  // call site would just be hiding it.
  function addCardOnDay(dStr: string | null) { if (dStr) onaddTask?.(dStr); }

  // From `today`, not the clock, so a view left open into a new week moves on with it.
  function endOfWeek(monday: boolean, day: string): string {
    const d = new Date(`${day}T12:00:00`);
    d.setDate(d.getDate() + (6 - daysSinceWeekStart(d, monday)));
    return localDateStr(d);
  }
  let weekEnd = $derived(endOfWeek(weekStartsMonday, today));

  async function load() { all = await getAllTasksDue(); }

  onMount(() => {
    load();
    const unsub = subscribe(() => load());
    return unsub;
  });

  let overdue   = $derived(all.filter(t => t.due_date! < today));
  let dueToday  = $derived(all.filter(t => t.due_date === today));
  let tomorrow = $derived((() => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() + 1); return localDateStr(d); })());
  let dueTomorrow = $derived(all.filter(t => t.due_date === tomorrow));
  let thisWeek  = $derived(all.filter(t => t.due_date! > tomorrow && t.due_date! <= weekEnd));
  let later     = $derived(all.filter(t => t.due_date! > tomorrow && t.due_date! > weekEnd));
  // "3 days overdue · Wed 25 Nov" → ["3 days overdue", " · Wed 25 Nov"]: only the
  // first part carries the overdue colour.
  function lateParts(due: string, day: string): [string, string] {
    const [lateBy, ...when] = dueLabelLong(due, day).split(' · ');
    return [lateBy, when.length ? ' · ' + when.join(' · ') : ''];
  }
  let summary = $derived([
    overdue.length && `${overdue.length} overdue`,
    dueToday.length && `${dueToday.length} today`,
    (dueTomorrow.length + thisWeek.length + later.length) && `${dueTomorrow.length + thisWeek.length + later.length} coming up`,
  ].filter(Boolean).join(', ') || 'Nothing due');

  function openDetail(t: DueTask) {
    detailOpenSession++;
    detailTask = t;
    detailProject = $projects.find(p => p._id === t.project_id) ?? null;
  }

  async function openRelatedTask(id: string) {
    const to = await taskToOpen(id);
    if (!to) return;
    detailOpenSession++;
    detailTask = to.task;
    detailProject = to.project;
  }

  // Overdue's Move all to today and Complete all (shared/overdueActions.ts,
  // the same as the phone's Overdue screen), each with Undo.
  let busyAll = $state(false), bulkRun = 0;
  let movableOverdue = $derived(movableToToday(overdue));
  let finishableOverdue = $derived(completable(overdue, $projects));
  async function runAll(action: keyof typeof BULK_TEXT, of: number, run: () => Promise<BulkResult>) {
    if (busyAll) return;
    busyAll = true;
    const text = BULK_TEXT[action];
    try {
      const { written, failed } = await run();
      if (written.length) offerUndo(`overdue-all:${++bulkRun}`, text.done(written.length, failed ? of : written.length), async () => {
        try { await undoBulk(written); } catch { showError(text.undoFail); }
        await load();
      });
      if (failed) showError(text.fail);
      await load();
    } catch {
      showError('Could not refresh the Agenda. Please try again.');
    } finally {
      busyAll = false;
    }
  }
  const moveAllOverdue = () => runAll('move', movableOverdue.length, () => moveAllToToday(movableOverdue, today));
  const finishAllOverdue = () => runAll('complete', finishableOverdue.length, () => completeAll(finishableOverdue, $projects));

  // A finished row leaves the list with the circle that held the keyboard:
  // it goes on to the circle that took its place.
  let rootEl = $state<HTMLElement>();
  const circles = () => [...(rootEl?.querySelectorAll<HTMLElement>('.circle') ?? [])];
  async function keepFocus(at: number) {
    if (at < 0) return;
    await tick();
    if (document.activeElement && document.activeElement !== document.body) return;
    const left = circles();
    left[Math.min(at, left.length - 1)]?.focus();
  }

  const markDone = (t: DueTask) => finishOnce(t, () => writeDone(t));
  async function writeDone(t: DueTask) {
    const proj = $projects.find(p => p._id === t.project_id);
    if (!proj) return;
    const lastCol = proj.columns.at(-1)?.id;
    if (!lastCol || t.column_id === lastCol) return;
    const id = t._id, before = completionSnapshot(t);
    const at = circles().indexOf(document.activeElement as HTMLElement);
    try {
      await updateTask(id!, { column_id: lastCol });
    } catch {
      showError('Could not update task. Please try again.');
      return;
    }
    hapticToggle();
    // A refresh failing after the write leaves the change saved: no error.
    await load().catch(() => {});
    await keepFocus(at);
    offerUndo(`done:${id}`, `Finished "${shortTitle(t.title)}"`, async () => { await updateTask(id!, before); await load(); });
  }
</script>

<div class="agenda" bind:this={rootEl}>
  <div class="fluid-stage over-scroll">
  <div class="agenda-header fluid-panel view-head">
    <button class="hamburger" onclick={() => onmenu?.()} aria-label="Menu">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">{@html ICON.menu}</svg>
    </button>
    <div class="title-block">
      <h1 class="agenda-title">Agenda</h1>
      <span class="agenda-count">{summary}</span>
    </div>
    <div class="agenda-header-actions">
      <!-- Same Command Palette button/icon as List view's top bar; Agenda
           has its own header rather than the shared board-header. -->
      <button class="palette-btn cmd-entry" onclick={() => onsearch?.()} title="Commands and search (Ctrl+K)" aria-label="Commands and search (Ctrl+K)">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">{@html ICON.palette}</svg>
      </button>
      <div class="mode-toggle">
        <button class="mode-btn" class:active={mode === 'list'} class:is-selected={mode === 'list'} aria-pressed={mode === 'list'} onclick={() => setMode('list')}>List</button>
        <button class="mode-btn" class:active={mode === 'month'} class:is-selected={mode === 'month'} aria-pressed={mode === 'month'} onclick={() => setMode('month')}>Month</button>
      </div>
    </div>
  </div>
  </div>

  {#if mode === 'month'}
    <div class="month-nav">
      <div class="month-nav-center">
        <button class="cal-nav-btn" onclick={monthPrev} aria-label="Previous month">‹</button>
        <span class="cal-label" aria-live="polite">{monthLabel}</span>
        <button class="cal-nav-btn" onclick={monthNext} aria-label="Next month">›</button>
      </div>
      {#if !onTodayMonth}
        <button class="month-today-btn" onclick={goToTodayMonth}>Today</button>
      {/if}
    </div>
    <div class="month-scroll" class:fill={!selectedDay}>
      <div class="month-grid glass flat">
        {#each orderedDayNames as dow}<div class="month-dow">{dow}</div>{/each}
        {#each monthGridDays as day (day.toISOString())}
          {@const dStr = toDateStr(day)}
          {@const dayTasks = tasksByDate[dStr] ?? []}
          <button
            class="month-cell"
            class:today={dStr === today}
            class:out-month={!inCurrentMonth(day)}
            class:selected={dStr === selectedDay}
            aria-pressed={dStr === selectedDay}
            aria-current={dStr === today ? 'date' : undefined}
            aria-label="{fmtDay(day, { long: true })}{dayTasks.length ? `, ${dayTasks.length} due` : ''}"
            onclick={() => toggleSelectedDay(dStr)}
          >
            <div class="month-daynum-row">
              <span class="month-daynum">{day.getDate()}</span>
              {#if dayTasks.length}
                <span class="month-dots">
                  {#each dayTasks.slice(0, 4) as t (t._id)}
                    <span class="month-dot" style:background={calendarDotColor(t, $calendarDots, $spaces)}></span>
                  {/each}
                </span>
              {/if}
            </div>
            {#if dayTasks.length}
              <span class="month-titles">
                {#each dayTasks.slice(0, 2) as t (t._id)}
                  <span class="month-title-chip">{#if $calendarDots === 'space'}<span class="month-dot" style:background={calendarDotColor(t, 'space', $spaces)}></span>{/if}{t.title}</span>
                {/each}
                {#if dayTasks.length > 2}<span class="month-more">+{dayTasks.length - 2} more</span>{/if}
              </span>
            {/if}
          </button>
        {/each}
      </div>
      {#if selectedDay}
        <div class="month-day-panel glass flat" bind:this={dayPanelEl} in:slide={revealIn} out:slide={revealOut} onintroend={showDayPanel}>
          <div class="month-day-panel-head">
            <span>{fmtDay(dayOf(selectedDay), { weekday: true })}</span>
            <button class="month-day-close" onclick={() => selectedDay = null} aria-label="Close">×</button>
          </div>
          {#if (tasksByDate[selectedDay] ?? []).length === 0}
            <div class="empty">No tasks due this day.</div>
          {:else}
            {#each tasksByDate[selectedDay] as t (t._id)}
              <div
                class="task-row"
                title={PRIO_LABEL[t.priority]}
              >
                <button class="circle" onclick={() => markDone(t)} title="Mark done" aria-label="Mark done: {t.title}"></button>
                <div class="task-body">
                  <button class="task-title" onclick={() => openDetail(t)}>{t.title}</button>
                  <span class="proj-badge">{t.project_name ?? '—'}</span>
                </div>
                {#if t.priority >= 2 && PRIO_LABEL[t.priority]}<span class="row-prio" style:color={PRIO_COLOR[t.priority]}>{PRIO_LABEL[t.priority]}</span>{/if}
              </div>
            {/each}
          {/if}
          <button class="month-add-card-btn" onclick={() => addCardOnDay(selectedDay)}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <line x1="8" y1="2" x2="8" y2="14"/><line x1="2" y1="8" x2="14" y2="8"/>
            </svg>
            Add task
          </button>
        </div>
      {/if}
    </div>
  {:else}
  <div class="agenda-body">
    {#if all.length === 0}
      <div class="empty">No tasks with due dates yet. Give a task a due date and it shows up here.</div>
    {:else}

      {#if overdue.length}
        <section class="glass flat">
          <div class="group-label overdue-label" role="heading" aria-level="2">Overdue <span class="badge-count">{overdue.length}</span>{#if movableOverdue.length || finishableOverdue.length}<span class="group-acts">{#if movableOverdue.length}<button class="group-act" onclick={moveAllOverdue} disabled={busyAll}>Move all to today</button>{/if}{#if finishableOverdue.length}<button class="group-act" onclick={finishAllOverdue} disabled={busyAll}>Complete all</button>{/if}</span>{/if}</div>
          {#each overdue as t (t._id)}
            <div
              class="task-row"
              title={PRIO_LABEL[t.priority]}
            >
              <button class="circle" onclick={() => markDone(t)} title="Mark done" aria-label="Mark done: {t.title}"></button>
              <div class="task-body">
                <button class="task-title" onclick={() => openDetail(t)}>{t.title}</button>
                <span class="proj-badge">{t.project_name ?? '—'}</span>
              </div>
              {#if t.priority >= 2 && PRIO_LABEL[t.priority]}<span class="row-prio" style:color={PRIO_COLOR[t.priority]}>{PRIO_LABEL[t.priority]}</span>{/if}
              <span class="due-chip overdue">{lateParts(t.due_date!, today)[0]}<span class="due-date">{lateParts(t.due_date!, today)[1]}</span></span>
            </div>
          {/each}
        </section>
      {/if}

      {#if dueToday.length}
        <section class="glass flat">
          <div class="group-label" role="heading" aria-level="2">Today <span class="badge-count">{dueToday.length}</span></div>
          {#each dueToday as t (t._id)}
            <div
              class="task-row"
              title={PRIO_LABEL[t.priority]}
            >
              <button class="circle" onclick={() => markDone(t)} title="Mark done" aria-label="Mark done: {t.title}"></button>
              <div class="task-body">
                <button class="task-title" onclick={() => openDetail(t)}>{t.title}</button>
                <span class="proj-badge">{t.project_name ?? '—'}</span>
              </div>
              {#if t.priority >= 2 && PRIO_LABEL[t.priority]}<span class="row-prio" style:color={PRIO_COLOR[t.priority]}>{PRIO_LABEL[t.priority]}</span>{/if}
            </div>
          {/each}
        </section>
      {/if}

      {#if dueTomorrow.length}
        <section class="glass flat">
          <div class="group-label" role="heading" aria-level="2">Tomorrow <span class="badge-count">{dueTomorrow.length}</span></div>
          {#each dueTomorrow as t (t._id)}
            <div
              class="task-row"
              title={PRIO_LABEL[t.priority]}
            >
              <button class="circle" onclick={() => markDone(t)} title="Mark done" aria-label="Mark done: {t.title}"></button>
              <div class="task-body">
                <button class="task-title" onclick={() => openDetail(t)}>{t.title}</button>
                <span class="proj-badge">{t.project_name ?? '—'}</span>
              </div>
              {#if t.priority >= 2 && PRIO_LABEL[t.priority]}<span class="row-prio" style:color={PRIO_COLOR[t.priority]}>{PRIO_LABEL[t.priority]}</span>{/if}
            </div>
          {/each}
        </section>
      {/if}

      {#if thisWeek.length}
        <section class="glass flat">
          <div class="group-label" role="heading" aria-level="2">This week <span class="badge-count">{thisWeek.length}</span></div>
          {#each thisWeek as t (t._id)}
            <div
              class="task-row"
              title={PRIO_LABEL[t.priority]}
            >
              <button class="circle" onclick={() => markDone(t)} title="Mark done" aria-label="Mark done: {t.title}"></button>
              <div class="task-body">
                <button class="task-title" onclick={() => openDetail(t)}>{t.title}</button>
                <span class="proj-badge">{t.project_name ?? '—'}</span>
              </div>
              {#if t.priority >= 2 && PRIO_LABEL[t.priority]}<span class="row-prio" style:color={PRIO_COLOR[t.priority]}>{PRIO_LABEL[t.priority]}</span>{/if}
              <span class="due-chip week">{dueRelative(t.due_date!, today)} · {dueDateShort(t.due_date!)}</span>
            </div>
          {/each}
        </section>
      {/if}

      {#if later.length}
        <section class="glass flat">
          <div class="group-label" role="heading" aria-level="2">Later <span class="badge-count">{later.length}</span></div>
          {#each later as t (t._id)}
            <div
              class="task-row"
              title={PRIO_LABEL[t.priority]}
            >
              <button class="circle" onclick={() => markDone(t)} title="Mark done" aria-label="Mark done: {t.title}"></button>
              <div class="task-body">
                <button class="task-title" onclick={() => openDetail(t)}>{t.title}</button>
                <span class="proj-badge">{t.project_name ?? '—'}</span>
              </div>
              {#if t.priority >= 2 && PRIO_LABEL[t.priority]}<span class="row-prio" style:color={PRIO_COLOR[t.priority]}>{PRIO_LABEL[t.priority]}</span>{/if}
              <span class="due-chip later">{dueLabelLong(t.due_date!, today)}</span>
            </div>
          {/each}
        </section>
      {/if}

    {/if}
  </div>
  {/if}
</div>

{#if detailTask && detailProject}
  {#key detailTask._id + ':' + detailOpenSession}
    <CardDetail
      task={detailTask}
      project={detailProject}
      onclose={async () => { detailTask = null; detailProject = null; await load(); }}
      onopenRelated={(v) => openRelatedTask(v)}
    />
  {/key}
{/if}

<style>
  .agenda { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-height: 0; }

  .agenda-header {
    /* flex-start, not center — see DashboardView.svelte's .dash-header
       comment: keeps the hamburger at the same position across pages with
       different numbers of subtitle lines. */
    display: flex; align-items: flex-start; gap: 10px;
    flex-shrink: 0;
  }
  .title-block { min-width: 0; }
  .agenda-title { margin: 0 0 3px; font-size: var(--fs-t); font-weight: 700; letter-spacing: -.015em; }
  .agenda-count { font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint); }

  .hamburger {
    display: none;
    background: none; border: none; cursor: pointer;
    color: var(--text); padding: 4px; border-radius: var(--r-s); margin-top: 1px;
    flex-shrink: 0; align-items: center; justify-content: center;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .hamburger:hover { background: var(--hover); }

  .agenda-header-actions {
    display: flex; align-items: center; gap: 8px;
    flex-shrink: 0; margin-left: auto;
    /* header is align-items:flex-start — this control cluster sits
       centered against the row, not pinned to the top like the title
       block. */
    align-self: center;
  }
  .palette-btn {
    display: flex; align-items: center; justify-content: center;
    width: 34px; height: 34px; flex-shrink: 0;
    background: var(--rail-bg); border: 0; border-radius: 11px;
    color: var(--muted); cursor: pointer; transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .palette-btn:hover { color: var(--text); background: color-mix(in srgb, var(--text) 12%, transparent); }
  /* Same rail as the board header's Board/List; no overflow clip, which
     would cut off the selected button's glow. */
  .mode-toggle { display: inline-flex; align-items: center; height: 34px; box-sizing: border-box; padding: 3px; gap: 2px; border-radius: 11px; background: var(--rail-bg); flex-shrink: 0; }
  .mode-btn {
    display: flex; align-items: center; justify-content: center;
    height: 26px; box-sizing: border-box; padding: 0 12px;
    border: none; border-radius: 8px; background: transparent; color: var(--muted);
    font-size: var(--fs-s); font-weight: 600; cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .mode-btn:hover { background: var(--rail-hover); color: var(--text); }
  .mode-btn.active, .mode-btn.active:hover { background: var(--surface); color: var(--text); }

  /* Shared by any calendar-style nav bar (currently just Month's) --
     prev/next arrows plus a centered period label. */
  .cal-nav-btn {
    background: none; border: 1px solid var(--glass-edge); border-radius: 999px; cursor: pointer;
    color: var(--muted); font-size: var(--fs-xl); line-height: 1; padding: 3px 10px;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .cal-nav-btn:hover { background: var(--hover); color: var(--text); }
  .cal-label { font-size: var(--fs-m); font-weight: 700; color: var(--text); }

  .month-nav {
    display: flex; align-items: center; justify-content: center; position: relative;
    padding: 12px 28px 4px; flex-shrink: 0;
  }
  .month-nav-center { display: flex; align-items: center; gap: 14px; }
  /* A real button pinned to the nav bar's right edge, out of the centered
     prev/label/next group. Only rendered once you've navigated away from
     the current month — no point offering a jump to where you already are. */
  .month-today-btn {
    /* An explicit `top` is required: as the only absolutely-positioned
       child pulled out of a `justify-content: center` flex row, omitting
       it leaves the browser to use the ambiguous "static position"
       fallback and the button can drift out of .month-nav entirely.
       right: 38px is .month-scroll's right padding plus its 10px scrollbar
       gutter, so this button's right edge lines up with the grid's.
       top is 50% + 4px, not plain 50%: .month-nav's padding is asymmetric
       (12px top, 4px bottom) and `top` percentages resolve against the
       full padded box, so plain 50% sits 4px above where
       .month-nav-center's flex-centered content actually falls. */
    position: absolute; top: calc(50% + 4px); right: 38px; transform: translateY(-50%);
    background: var(--field-bg); border: 1px solid transparent; border-radius: var(--r-s);
    color: var(--accent); font-size: var(--fs-s); font-weight: 600;
    padding: 4px 12px; cursor: pointer; transition: background var(--dur-hover) var(--ease-hover);
  }
  .month-today-btn:hover { background: color-mix(in srgb, var(--accent) 12%, transparent); }

  /* flex:1 + overflow-y:auto belong on this scroll container, not the grid
     itself — the grid sizes to its own content (6 rows max), and
     stretching a short grid to fill leftover flex space leaves a blank gap
     before the day panel below it. With no day open (.fill) the weeks
     share the whole height instead. Same side edges as the header; the
     stable gutter keeps the right edge still when the day panel scrolls. */
  .month-scroll { flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; padding: 0 28px 16px; }
  .month-scroll.fill { display: flex; flex-direction: column; }
  /* Never shrinks below its weeks: a short window scrolls instead of hiding
     the last week. */
  .month-scroll.fill .month-grid { flex: 1 0 auto; grid-auto-rows: minmax(78px, 1fr); }
  /* grid-auto-rows keeps every week row the same fixed height regardless
     of content — with normal grid "stretch to tallest cell" behavior the
     whole calendar appears to resize while browsing between months. A
     day's content is capped by construction (day number + up to 4 dots +
     2 title chips + one "+N more" line), so the fixed height fits the
     busiest real case; overflow:hidden on the cell is a safety net. */
  .month-grid {
    /* grid-template-rows: auto covers ONLY the explicit first row (the
       day-of-week header, .month-dow x7); grid-auto-rows then sizes every
       row after it (the day cells). grid-auto-rows alone would size the
       header row too, forcing MON/TUE/... into a tall band instead of
       hugging its own small content. */
    display: grid; grid-template-columns: repeat(7, minmax(0, 1fr));
    grid-template-rows: auto; grid-auto-rows: 78px;
    border-radius: var(--r-l); overflow: hidden;
    margin: 12px 0;
  }
  .month-dow {
    font-family: var(--mono); font-size: var(--fs-2xs); text-transform: uppercase; letter-spacing: .06em;
    color: var(--faint); text-align: center; padding: 6px 4px;
    border-bottom: 1px solid var(--line);
  }
  .month-cell {
    display: flex; flex-direction: column; align-items: flex-start; gap: 3px;
    height: 100%; overflow: hidden; padding: 5px 6px; text-align: left;
    background: none; border: none; cursor: pointer;
    border-right: 1px solid var(--line); border-bottom: 1px solid var(--line);
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .month-cell:hover { background: var(--hover); }
  .month-cell:nth-child(7n) { border-right: none; }
  .month-cell.out-month { background: color-mix(in srgb, var(--text) 2.5%, transparent); color: var(--faint); }
  .month-cell.out-month .month-daynum { color: var(--faint); }
  /* Same markers as the phone's Month: today is a ring on the number, the
     selected day a solid dot, its cell the Fluid selected fill. */
  .month-cell.selected { background: var(--sel-fill); }
  /* Today's whole cell carries the faint accent glow, so it is found at a glance. */
  .month-cell.today:not(.selected) { background: var(--glow); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 22%, transparent); }
  /* min-height:20px (and the flex centering) must apply to EVERY day, not
     just "today": the fixed-size circle badge below only changes today's
     cell, so without it every other day's plain-text number is shorter and
     dots align against a different height depending on the day — on both
     the desktop row layout and the mobile column layout. */
  .month-daynum {
    display: flex; align-items: center; justify-content: center;
    min-height: 20px; font-size: var(--fs-s); font-weight: 700; color: var(--text);
  }
  .month-cell.today .month-daynum, .month-cell.selected .month-daynum { border-radius: 50%; width: 20px; height: 20px; font-size: var(--fs-xs); }
  .month-cell.today .month-daynum { color: var(--accent-ink); box-shadow: inset 0 0 0 1.5px var(--accent); }
  .month-cell.selected .month-daynum { color: var(--on-accent); background: var(--accent); box-shadow: none; }
  /* Desktop: day number top-left, dots pinned to the cell's top-right
     corner. Mobile stacks them — overridden back to column in the 700px
     media query below.
     min-height:20px matches .month-cell.today .month-daynum's fixed 20x20
     circle badge: without it "today"'s row is taller than every other
     day's (plain text has no fixed box), so align-items:center centers
     each day's dots within a different row height and they land at
     different y-coordinates across the week. */
  .month-daynum-row { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 20px; }
  .month-dots { display: flex; gap: 3px; flex-wrap: wrap; }
  .month-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
  /* Title chips are a desktop-only enhancement — real titles don't
     survive a narrow column, so below 700px cells fall back to
     dots-only + tap-to-open, same interaction everywhere, just less
     crammed into the cell itself. */
  .month-titles { display: flex; flex-direction: column; gap: 1px; width: 100%; }
  .month-title-chip {
    font-size: var(--fs-xs); color: var(--muted); width: 100%;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .month-title-chip .month-dot { display: inline-block; width: 5px; height: 5px; margin-right: 4px; vertical-align: middle; }
  .month-more { font-size: var(--fs-2xs); color: var(--muted); }

  .month-day-panel { border-radius: var(--r-l); padding: 12px 16px; margin-top: 4px; }
  .month-day-panel-head {
    display: flex; align-items: center; justify-content: space-between;
    font-size: var(--fs-m); font-weight: 700; color: var(--text); margin-bottom: 10px;
  }
  .month-day-close {
    background: none; border: none; color: var(--faint); font-size: var(--fs-xl);
    line-height: 1; cursor: pointer; padding: 2px 6px; border-radius: var(--r-s);
  }
  .month-day-close:hover { background: var(--hover); color: var(--text); }

  .month-add-card-btn {
    display: flex; align-items: center; gap: 6px;
    width: 100%; margin-top: 6px; padding: 9px 10px;
    border: 1px solid var(--border-strong); border-radius: var(--r-m);
    background: none; color: var(--muted); font-size: var(--fs-m); font-weight: 500;
    cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .month-add-card-btn:hover { background: var(--hover); color: var(--accent); border-color: var(--accent); }

  @media (max-width: 700px) {
    .month-titles { display: none; }
    /* Dots stay left-aligned directly under the day number rather than
       centered against the full cell width, which visually disconnects
       them from the number they belong to. */
    .month-daynum-row { flex-direction: column; align-items: flex-start; gap: 6px; width: 100%; }
    .month-grid { grid-auto-rows: 60px; }
    .month-cell { padding: 4px 3px; }
    .month-scroll { padding: 0 12px 12px; }
    .month-nav { padding: 10px 12px 4px; }
    .month-today-btn { right: 12px; font-size: var(--fs-xs); padding: 4px 9px; }
  }

  .agenda-body {
    flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable;
    padding: 8px 28px 40px;
    width: 100%; box-sizing: border-box;
  }

  .empty { color: var(--faint); font-size: var(--fs-m); padding: 12px 0; }

  /* One glass panel per group, its tasks lined rows inside. */
  section { border-radius: var(--r-l); padding: 12px 16px 4px; margin-bottom: 16px; }

  /* Same heading as the Dashboard's sections: quiet, sentence case, a plain
     count. Only Overdue keeps a touch of colour. */
  .group-label {
    font-size: var(--fs-s); font-weight: 600; color: var(--faint);
    display: flex; align-items: baseline; gap: 6px;
    margin-bottom: 4px;
  }
  .overdue-label { color: var(--overdue-ink); }
  /* Quiet text actions on the label's right; only hover brings them up. */
  /* The last action's text ends where the rows' dates end (rows sit 2px in,
     the button pads 8px); the negative block margin keeps the label's height. */
  .group-acts { margin: -3px -6px -3px auto; display: flex; gap: 2px; align-self: center; }
  .group-act {
    background: none; border: 0; padding: 3px 8px; border-radius: var(--r-s); cursor: pointer;
    font: inherit; font-size: var(--fs-xs); font-weight: 500; color: var(--faint);
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .group-act:hover { color: var(--muted); background: var(--hover); }
  .group-act:disabled { opacity: .5; cursor: default; }
  .badge-count { font-weight: 400; font-variant-numeric: tabular-nums; }

  .task-row {
    /* Flex, not a grid: rows without a date keep priority at the right edge. */
    display: flex;
    align-items: center; gap: 12px;
    min-height: 44px; padding: 0 2px; border-top: 1px solid var(--line);
    cursor: pointer; transition: background var(--dur-hover) var(--ease-hover); position: relative;
  }
  .task-row:hover { background: var(--hover); }
  .row-prio { font-size: var(--fs-s); font-weight: 700; white-space: nowrap; }

  /* Same round done circle as ListView.svelte's. */
  .circle {
    width: 18px; height: 18px; border-radius: 50%;
    background: none; padding: 0;
    border: 1.5px solid var(--check-ring); flex-shrink: 0; cursor: pointer; position: relative; z-index: 1;
    transition: border-color var(--dur-hover) var(--ease-hover); display: block;
  }
  /* A wider tap area than the circle looks, as in List. */
  .circle::before { content: ''; position: absolute; inset: -10px -8px; }
  .circle:hover { border-color: var(--accent); }

  /* Title, then the project on the same line: one short row per task. */
  .task-body { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 10px; }
  /* The row's one way in, stretched over it; the circle sits above. */
  .task-title::after { content: ''; position: absolute; inset: 0; }
  /* The project gives way first; the title is cut only when it alone is too
     long for the row. */
  .task-title {
    flex-shrink: 0; max-width: 100%;
    padding: 0; border: 0; background: none; font-family: inherit; text-align: left; cursor: pointer;
    font-size: var(--fs-m); font-weight: 500; color: var(--text);
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }

  .proj-badge {
    flex-shrink: 1; min-width: 0; font-size: var(--fs-s); color: var(--faint);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  /* Dates as text, like a card's footer: only overdue takes a colour. */
  .due-chip { font-size: var(--fs-s); font-weight: 600; color: var(--muted); white-space: nowrap; }
  .due-chip.overdue { color: var(--overdue-ink); }
  .due-chip .due-date { color: var(--muted); }

  /* The same width as the hamburger's (and the project header's), so the
     title stays put from one view to the next. */
  @media (max-width: 768px), (max-height: 500px) and (orientation: landscape) {
    .hamburger { display: flex; }
    .agenda-header { padding: 14px 16px 10px; }
  }

  @media (max-width: 700px) {
    .agenda-body   { padding: 14px 14px 32px; }
    .agenda-title  { font-size: var(--fs-xl); }
  }

  /* Small — collapse chip to short form */
  @media (max-width: 440px) {
    .task-row  { gap: 8px; }
    .task-title { font-size: var(--fs-m); }
    .due-chip  { font-size: var(--fs-2xs); padding: 2px 6px; }
  }
</style>
