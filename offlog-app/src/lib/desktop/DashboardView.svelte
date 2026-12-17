<script lang="ts">
  import { taskToOpen } from './openTask';
  import { ICON } from '../shared/iconPaths';
  import { soften } from '../tagColors';
  import { onMount } from 'svelte';
  import { getDashboardData, getTaskById, subscribe } from '../db';
  import { reloadTasks } from '../store';
  import { PRIORITY_COLOR } from '../constants';
  import PinStar from './PinStar.svelte';
  import { fmtDay, dayOf, daysDiff, overdueBy } from '../utils';
  import { today, onNewDay } from '../today';
  import type { TaskDoc, ProjectDoc } from '../types';
  import CardDetail from './CardDetail.svelte';
  import { fabRoom } from './fabRoom';
  import { loadFocusLock, focusDone, FOCUS_CHANGED, type FocusLock } from '../focusLock';

  interface Props {
    onopenProject?: (detail: string) => void;
    onmenu?: () => void;
    onfocus?: () => void;
    onsearch?: () => void;
    onagenda?: () => void;
  }

  let { onopenProject, onmenu, onfocus, onsearch, onagenda }: Props = $props();

  // Today and tomorrow by name; anything later by its day.
  function nextDueLabel(due: string, day: string): string {
    const days = daysDiff(due, day);
    return days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Next due ${fmtDay(dayOf(due), { weekday: true })}`;
  }

  // Dashboard is a glanceable overview, not a second task browser (that's
  // List/Agenda's job), so each list is capped. Today/Overdue "View all"
  // links out to Agenda; pinned tasks (listed under Today) have no
  // cross-project view anywhere else, so theirs expands in place.
  const TASK_CAP = 6;
  let pinnedExpanded = $state(false);

  let data = $state.raw<Awaited<ReturnType<typeof getDashboardData>> | null>(null);
  // A task shows once, in its most pressing place: the pinned rows under
  // Today leave out what Today and Overdue already show.
  let shownAbove = $derived(new Set(data ? [...data.todayTasks.slice(0, TASK_CAP), ...data.overdueTasks.slice(0, TASK_CAP)].map(t => t._id) : []));
  let pinnedRest = $derived(data ? data.pinnedAll.filter(t => !shownAbove.has(t._id)) : []);
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  function daySummary(today: number, overdue: number): string {
    if (today && overdue) return `${count(today, 'task')} due today and ${overdue} overdue.`;
    if (today) return `${count(today, 'task')} due today.`;
    if (overdue) return `Nothing due today, but ${overdue} overdue.`;
    return 'Nothing due today.';
  }
  function weekSummary(done: number, busiest: string | null): string {
    if (!done) return 'Nothing finished in the past 7 days.';
    return `${count(done, 'task')} finished in the past 7 days${busiest ? `, mostly in ${busiest}` : ''}.`;
  }
  // Projects that need attention now: something overdue, pinned, or due
  // within a week. The rest are one click away ("All N projects").
  let showAllProjects = $state(false);
  let attention = $derived(data ? data.allProjects.filter(p => {
    const st = data!.byProject[p._id];
    return !!st && (st.overdue > 0 || st.pinned > 0 || (!!st.nextDue && daysDiff(st.nextDue, $today) <= 7));
  }) : []);
  let shownProjects = $derived(data ? (showAllProjects || attention.length === 0 ? data.allProjects : attention) : []);
  let detailTask = $state.raw<TaskDoc | null>(null);
  let detailProject = $state.raw<ProjectDoc | null>(null);
  // See KanbanBoard.svelte's identical detailOpenSession for why this
  // exists -- {#key detailTask._id} alone doesn't change value on a fast
  // close-then-reopen of the same task.
  let detailOpenSession = $state(0);

  // "Daily Brief" card: surfaces Focus's daily commitment lock, the one
  // piece of state only Focus otherwise has. Deliberately doesn't re-show
  // Today/Pinned/Overdue — those are their own sections below.
  let focusLock = $state.raw<FocusLock | null>(null);
  let focusLockedTasks = $state.raw<TaskDoc[]>([]);

  function isFocusTaskDone(t: TaskDoc): boolean {
    const proj = data?.allProjects.find(p => p._id === t.project_id);
    return !!proj && focusDone(t, proj.columns.at(-1)?.id);
  }

  async function loadFocusSummary() {
    focusLock = loadFocusLock();
    if (!focusLock) { focusLockedTasks = []; return; }
    const fetched = await Promise.all(focusLock.taskIds.map(id => getTaskById(id)));
    // Same !deleted/!archived filter as FocusView.svelte's loadLockedTasks():
    // a task removed elsewhere while locked as one of today's 3 must not
    // still count here.
    focusLockedTasks = fetched.filter((t): t is TaskDoc => !!t && !t.deleted && !t.archived);
  }

  async function load() {
    data = await getDashboardData();
    await loadFocusSummary();
  }

  // Reload at midnight: the Today/Overdue groups come from getDashboardData()
  // and loadFocusLock() discards a stale lock, but neither re-runs on the
  // clock, so a tray-resident session left open past midnight would keep
  // yesterday's groups and Focus picks.
  onMount(() => {
    load();
    const unsub = subscribe(() => load());
    const unsubDay = onNewDay(() => load());
    window.addEventListener('focus', loadFocusSummary);
    window.addEventListener(FOCUS_CHANGED, loadFocusSummary);
    document.addEventListener('visibilitychange', loadFocusSummary);
    return () => {
      unsub();
      unsubDay();
      window.removeEventListener('focus', loadFocusSummary);
      window.removeEventListener(FOCUS_CHANGED, loadFocusSummary);
      document.removeEventListener('visibilitychange', loadFocusSummary);
    };
  });

  function openTask(t: TaskDoc) {
    detailOpenSession++;
    detailTask = t;
    detailProject = data?.allProjects.find(p => p._id === t.project_id) ?? null;
  }

  async function openRelatedTask(id: string) {
    const to = await taskToOpen(id);
    if (!to) return;
    detailOpenSession++;
    detailTask = to.task;
    detailProject = to.project;
  }
</script>

<div class="dash">
  <div class="fluid-stage over-scroll">
  <div class="dash-header fluid-panel view-head">
    <button class="hamburger" onclick={() => onmenu?.()} aria-label="Menu">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">{@html ICON.menu}</svg>
    </button>
    <div class="title-block">
      <h1 class="dash-title">{fmtDay(dayOf($today), { long: true })}</h1>
      {#if data}
        <p class="dash-sub">
          <span class="dash-day">{daySummary(data.todayOpenCount, data.overdueCount)}</span>
          <span class="dash-week">{weekSummary(data.completedLast7Days, data.busiestProjectName)}</span>
        </p>
      {/if}
    </div>
    <!-- Every full-page view needs a visible Command Palette entry point,
         not just the Ctrl+K shortcut — unreachable on mobile with no
         physical keyboard. -->
    <button class="palette-btn cmd-entry" onclick={() => onsearch?.()} title="Commands and search (Ctrl+K)" aria-label="Commands and search (Ctrl+K)">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">{@html ICON.palette}</svg>
    </button>
  </div>
  </div>

  {#if !data}
    <div class="loading"><span class="spinner"></span>Loading…</div>
  {:else}
    <div class="dash-body">
      <div class="brief glass" role="button" tabindex="0" onclick={() => onfocus?.()} onkeydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onfocus?.(); } }}>
        {#if focusLock}
          {@const doneCount = focusLockedTasks.filter(isFocusTaskDone).length}
          <div class="brief-head">
            <span class="brief-label">Today's Focus</span>
            <span class="brief-count">{doneCount} of {focusLockedTasks.length} done</span>
          </div>
          <div class="brief-tasks">
            {#each focusLockedTasks as t (t._id)}
              <span class="brief-task" class:done={isFocusTaskDone(t)}>{t.title}</span>
            {/each}
          </div>
        {:else}
          <div class="brief-row">
            <span class="brief-label">Today's Focus</span>
            <span class="brief-empty">No tasks picked for today yet.</span>
            <span class="brief-go">Choose in Focus ›</span>
          </div>
        {/if}
      </div>

      <div class="dash-cols">

        <!-- Left: Project cards -->
        <div class="col-projects">
          <div class="section-title proj-head">
            <span role="heading" aria-level="2">{showAllProjects || attention.length === 0 ? 'Projects' : 'Needs attention'}</span>
            {#if attention.length > 0 && attention.length < data.allProjects.length}
              <button class="proj-toggle" onclick={() => showAllProjects = !showAllProjects}>
                {showAllProjects ? 'Show fewer' : 'All ' + data.allProjects.length + ' projects ›'}
              </button>
            {/if}
          </div>
          <div class="project-grid">
            {#each shownProjects as proj (proj._id)}
              {@const stats = data.byProject[proj._id] ?? { total: 0, open: 0, pinned: 0, overdue: 0, nextDue: null }}
              {@const done = stats.total - stats.open}
              {@const space = data.allSpaces.find(s => s._id === proj.space_id)}
              <div
                class="proj-card glass"
                role="button"
                tabindex="0"
                onclick={() => onopenProject?.(proj._id)}
                onkeydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onopenProject?.(proj._id); } }}
              >
                <div class="proj-card-top">
                  {#if space}
                    <span class="space-dot" style="background:{soften(space.color)}"></span>
                    <span class="space-name">{space.name}</span>
                  {/if}
                </div>
                <div class="proj-name">{proj.name}</div>
                {#if stats.total}
                  <div class="proj-meta">
                    {#if stats.overdue}<span class="overdue-stat">{stats.overdue} overdue</span>
                    {:else if stats.nextDue}<span>{nextDueLabel(stats.nextDue, $today)}</span>{/if}
                  </div>
                  <div class="progress" role="img" aria-label="{done} of {stats.total} done" title="{done}/{stats.total} done"><span style="width:{Math.round(done / stats.total * 100)}%"></span></div>
                {:else}
                  <div class="proj-meta"><span>No tasks yet</span></div>
                {/if}
              </div>
            {/each}
            {#if data.allProjects.length === 0}
              <div class="no-projects">No projects yet — use "+ New project" in the sidebar to create your first one.</div>
            {/if}
          </div>
        </div>

        <!-- Right: Today (with pinned tasks) + Overdue -->
        <div class="col-tasks" use:fabRoom>
          {#if data.todayTasks.length > 0 || pinnedRest.length > 0}
            <section class="section">
              <div class="section-title" role="heading" aria-level="2">Today <span class="section-count">{data.todayOpenCount}</span></div>
              <div class="task-list glass">
                {#each data.todayTasks.slice(0, TASK_CAP) as t (t._id)}
                  <div
                    class="task-row"
                    role="button"
                    tabindex="0"
                    onclick={() => openTask(t)}
                    onkeydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTask(t); } }}
                  >
                    <span class="prio-bar" style="background:color-mix(in srgb, {PRIORITY_COLOR[t.priority]} 85%, transparent)"></span>
                    <div class="task-body">
                      <span class="task-title">{t.title}</span>
                      <span class="task-proj">{data.projCache[t.project_id] ?? '—'}</span>
                    </div>
                    {#if t.pinned}<span class="pin-mark" title="Pinned" role="img" aria-label="Pinned"><PinStar size={14} filled={false} stroked /></span>{/if}
                  </div>
                {/each}
                {#if data.todayTasks.length === 0}<div class="task-empty">Nothing due today</div>{/if}
                {#if pinnedRest.length > 0}<div class="list-divider">Pinned <span class="section-count">{pinnedRest.length}</span></div>{/if}
                {#each (pinnedExpanded ? pinnedRest : pinnedRest.slice(0, TASK_CAP)) as t (t._id)}
                  <div
                    class="task-row"
                    role="button"
                    tabindex="0"
                    onclick={() => openTask(t)}
                    onkeydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTask(t); } }}
                  >
                    <span class="prio-bar" style="background:color-mix(in srgb, {PRIORITY_COLOR[t.priority]} 85%, transparent)"></span>
                    <div class="task-body">
                      <span class="task-title">{t.title}</span>
                      <span class="task-proj">{data.projCache[t.project_id] ?? '—'}</span>
                    </div>
                    {#if t.pinned}<span class="pin-mark" title="Pinned" role="img" aria-label="Pinned"><PinStar size={14} filled={false} stroked /></span>{/if}
                  </div>
                {/each}
              </div>
              {#if data.todayOpenCount > TASK_CAP}
                <button class="view-all" onclick={() => onagenda?.()}>View all {data.todayOpenCount} in Agenda</button>
              {/if}
              {#if pinnedRest.length > TASK_CAP}
                <button class="view-all" onclick={() => pinnedExpanded = !pinnedExpanded}>
                  {pinnedExpanded ? 'Show fewer pinned' : 'View all ' + pinnedRest.length + ' pinned'}
                </button>
              {/if}
            </section>
          {/if}

          {#if data.overdueTasks.length > 0}
            <section class="section">
              <div class="section-title" role="heading" aria-level="2">Overdue <span class="section-count">{data.overdueCount}</span></div>
              <div class="task-list glass">
                {#each data.overdueTasks.slice(0, TASK_CAP) as t (t._id)}
                  <div
                    class="task-row"
                    role="button"
                    tabindex="0"
                    onclick={() => openTask(t)}
                    onkeydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTask(t); } }}
                  >
                    <span class="prio-bar" style="background:color-mix(in srgb, {PRIORITY_COLOR[t.priority]} 85%, transparent)"></span>
                    <div class="task-body">
                      <span class="task-title">{t.title}</span>
                      <span class="task-proj">{data.projCache[t.project_id] ?? '—'} <span class="task-due">· <span class="overdue">{overdueBy(-daysDiff(t.due_date!, $today))}</span> · {fmtDay(dayOf(t.due_date!), { weekday: true })}</span></span>
                    </div>
                  </div>
                {/each}
              </div>
              {#if data.overdueCount > TASK_CAP}
                <button class="view-all" onclick={() => onagenda?.()}>View all {data.overdueCount} in Agenda</button>
              {/if}
            </section>
          {/if}

          {#if data.todayTasks.length === 0 && pinnedRest.length === 0 && data.overdueTasks.length === 0}
            <div class="all-good">All caught up — nothing due today, pinned, or overdue.</div>
          {/if}
        </div>

      </div>
    </div>
  {/if}
</div>

{#if detailTask && detailProject}
  {#key detailTask._id + ':' + detailOpenSession}
    <CardDetail
      task={detailTask}
      project={detailProject}
      onclose={async () => { detailTask = null; detailProject = null; await reloadTasks(); await load(); }}
      onopenRelated={(v) => openRelatedTask(v)}
    />
  {/key}
{/if}

<style>
  .dash { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-height: 0; }

  .dash-header {
    /* flex-start, not center: centering against the whole title-block puts
       the hamburger at a different vertical spot depending on how many
       subtitle lines a page has (Dashboard's 3 vs Agenda/Focus's 1). Top
       alignment plus the hamburger's own small top margin lines it up with
       the title's first line on every page. */
    display: flex; align-items: flex-start; gap: 10px;
    flex-shrink: 0;
  }
  .title-block { min-width: 0; }
  .dash-title { margin: 0 0 8px; font-size: calc(var(--fs-t) * 1.3); font-weight: 700; letter-spacing: -.02em; line-height: 1.15; }
  .dash-sub { margin: 0; font-size: var(--fs-m); color: var(--text); opacity: .85; }
  .dash-week { color: var(--muted); }

  .hamburger {
    display: none;
    background: none; border: none; cursor: pointer;
    color: var(--text); padding: 4px; border-radius: var(--r-s); margin-top: 1px;
    flex-shrink: 0; align-items: center; justify-content: center;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .hamburger:hover { background: var(--hover); }

  .palette-btn {
    display: flex; align-items: center; justify-content: center;
    width: 34px; height: 34px; flex-shrink: 0;
    background: var(--rail-bg); border: 0; border-radius: 11px;
    margin-left: auto;
    color: var(--muted); cursor: pointer; transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
    /* header is align-items:flex-start, but this button sits centered
       against the row rather than pinned to the top like the (multi-line)
       title block. */
    align-self: center;
  }
  .palette-btn:hover { color: var(--text); background: color-mix(in srgb, var(--text) 12%, transparent); }

  .dash-body {
    flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable;
    /* Lets .col-tasks size itself to this scroller's height (cqh). */
    container-type: size;
    /* The bottom room clears the floating + button (App.svelte's .fab). */
    /* Spacing rhythm on this page: 8px within a group, 16px between items,
       32px between sections. The header panel's own 12px + 6px bottom make
       up the rest of the first 32. */
    padding: 14px 28px 96px;
    display: flex; flex-direction: column;
  }

  /* "Daily Brief" card, full-width above the two-column layout. */
  /* .brief, .proj-card and .task-row are .glass (app.css): fill, edge and
     highlight come from there, with its solid fallbacks. Hover brightens the
     edge, never a shadow or a solid fill. */
  .brief {
    border-radius: var(--r-l);
    padding: 12px 18px; margin-bottom: 32px; cursor: pointer;
    display: flex; flex-direction: column; gap: 8px;
    transition: border-color var(--dur-hover) var(--ease-hover);
  }
  .brief:hover { border-color: var(--glass-edge-hover); }
  .brief-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .brief-label { font-size: var(--fs-s); font-weight: 600; color: var(--faint); }
  .brief-count { font-size: var(--fs-xs); color: var(--accent); font-weight: 700; font-variant-numeric: tabular-nums; }
  .brief-empty { font-size: var(--fs-m); color: var(--muted); }
  .brief-row { display: flex; align-items: center; gap: 14px; }
  .brief-go { margin-left: auto; font-size: var(--fs-s); font-weight: 600; color: var(--muted); white-space: nowrap; }
  .brief-tasks { display: flex; flex-wrap: wrap; gap: 8px 16px; }
  .brief-task {
    font-size: var(--fs-m); color: var(--text); position: relative; padding-left: 16px;
  }
  .brief-task::before {
    content: ''; position: absolute; left: 0; top: 50%; transform: translateY(-50%);
    width: 8px; height: 8px; border-radius: 50%; border: 1.6px solid var(--border-strong);
  }
  .brief-task.done { color: var(--faint); text-decoration: line-through; }
  .brief-task.done::before { background: var(--success); border-color: var(--success); }

  /* Two-column layout: projects left, tasks right */
  .dash-cols {
    display: grid;
    grid-template-columns: 1fr 320px;
    gap: 32px;
    flex: 1;
  }

  .col-projects { display: flex; flex-direction: column; }
  /* Stays in view while a long project grid scrolls past; scrolls on its
     own only when it is taller than the page. */
  .col-tasks {
    display: flex; flex-direction: column; gap: 32px;
    position: sticky; top: 0; align-self: start;
    max-height: 100cqh; overflow-y: auto;
  }

  .section { display: flex; flex-direction: column; }

  /* Deliberately understated: a secondary "there's more" affordance, not a
     call to action competing with the task rows themselves. */
  .view-all {
    background: none; border: none; cursor: pointer;
    color: var(--faint);
    font-size: var(--fs-xs); padding: 8px 12px 0; text-align: left;
    transition: opacity var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .view-all:hover { opacity: 1; color: var(--muted); }

  .section-title { font-size: var(--fs-s); font-weight: 600; color: var(--faint); margin-bottom: 8px; }
  .proj-head { display: flex; align-items: baseline; }
  .proj-toggle {
    margin-left: auto; background: none; border: none; padding: 0; cursor: pointer;
    font: inherit; font-weight: 500; color: var(--muted);
    transition: color var(--dur-hover) var(--ease-hover);
  }
  .proj-toggle:hover { color: var(--text); }
  .section-count { font-weight: 400; margin-left: 4px; font-variant-numeric: tabular-nums; }
  /* Pinned/overdue are signalled through color alone here, matching every
     other view — no ★/⚠ glyphs. */

  .project-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 16px;
    align-content: start;
    /* Don't add align-items:start here. Cards must keep the default
       stretch so each row's cards match its tallest sibling — with an
       uneven number of stat badges per card, start-alignment gives a
       ragged grid. Title-height variance is already handled by
       .proj-name's min-height below. */
  }
  /* Apple-style glass: rounder, roomier, with a soft light from the top. */
  .proj-card {
    border-radius: var(--r-xl);
    padding: 16px 18px 18px; cursor: pointer;
    box-shadow: inset 0 1px 0 var(--glass-hi), inset 0 28px 36px -28px color-mix(in srgb, var(--text) 6%, transparent), var(--glass-shadow);
    transition: border-color var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover), transform var(--dur-hover) var(--ease-hover);
    display: flex; flex-direction: column; gap: 6px;
  }
  .proj-card:hover { border-color: var(--glass-edge-hover); transform: translateY(-1px); }

  .proj-card-top { display: flex; align-items: center; gap: 7px; height: 18px; }
  .space-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  /* Wrap, never truncate. min-width:0 is required for a flex child to wrap
     instead of overflowing its row (flex items default to a content-based
     min-width). The grid's grid-auto-rows: minmax(130px, auto) absorbs the
     resulting variable heights. */
  .space-name { font-size: var(--fs-s); font-weight: 500; color: var(--muted); min-width: 0; overflow-wrap: break-word; }
  /* min-height reserves 2 lines' worth of title height unconditionally, so
     every card budgets the same space whether or not its title wraps and
     the grid stays uniform without truncating 2-line titles. */
  .proj-name { font-size: var(--fs-l); font-weight: 500; line-height: 1.3; color: var(--text); overflow-wrap: break-word; margin-bottom: auto; padding-bottom: 6px; }
  .progress { height: 3px; border-radius: 3px; background: color-mix(in srgb, var(--text) 7%, transparent); overflow: hidden; }
  .progress span { display: block; height: 100%; border-radius: 4px; background: var(--success); }
  /* The bar is the progress (its label carries the count); the one text
     line is the due date or overdue, reserved even when empty so every card
     keeps the same height. */
  .proj-meta { min-height: 1.45em; line-height: 1.45; margin-bottom: 8px; font-size: var(--fs-s); color: var(--faint); }
  .overdue-stat { color: var(--overdue-ink); font-weight: 600; }

  /* One glass panel per section with lined rows, not a box per task. */
  .task-list { display: flex; flex-direction: column; border-radius: var(--r-l); overflow: hidden; }
  .task-row {
    display: flex; align-items: stretch; gap: 10px;
    padding: 10px 14px; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .task-row + .task-row { border-top: 1px solid var(--glass-edge); }
  .task-row:hover { background: color-mix(in srgb, var(--text) 4%, transparent); }
  /* The left stripe is priority everywhere in the app (Board cards too);
     stretched, not fixed, since titles wrap and rows vary in height. */
  /* Pinned rows share Today's panel but not its meaning or its count. */
  .list-divider {
    padding: 8px 14px 6px; font-size: var(--fs-xs); font-weight: 600; color: var(--faint);
    border-top: 1px solid var(--glass-edge);
  }
  .task-empty { padding: 10px 14px; font-size: var(--fs-s); color: var(--faint); }
  .pin-mark { margin-left: auto; align-self: center; color: var(--muted); display: inline-flex; flex-shrink: 0; }
  .prio-bar { width: 2px; align-self: stretch; margin: 3px 0; border-radius: 999px; flex-shrink: 0; }
  /* Title on one line, project/date on a second (primary/secondary list-row
     pattern) — cramming all three onto one line inside the 320px right
     column forces heavy truncation. */
  .task-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .task-title { font-size: var(--fs-m); font-weight: 400; color: var(--text); overflow-wrap: break-word; }
  .task-proj {
    font-size: var(--fs-xs); color: var(--faint);
    overflow-wrap: break-word;
  }
  .task-due { color: var(--muted); }
  .task-due .overdue { color: var(--danger); }

  .all-good { color: var(--faint); font-size: var(--fs-m); padding: 6px 0; }
  .no-projects { grid-column: 1 / -1; color: var(--faint); font-size: var(--fs-m); padding: 6px 0; }
  .loading { display: flex; align-items: center; justify-content: center; gap: 9px; padding: 3rem; color: var(--faint); font-size: var(--fs-s); }

  /* ── Responsive ── */
  @media (max-width: 900px) {
    /* minmax(0, 1fr), not bare 1fr — a bare fr track's implicit minimum
       is auto (= its content's max-content size), so it doesn't actually
       clamp to the container width — at a 375px viewport a bare 1fr track
       grows past its own container and clips the second card column with
       no way to reach it. */
    .dash-cols { grid-template-columns: minmax(0, 1fr); }
    .col-tasks { gap: 16px; position: static; max-height: none; overflow: visible; }
  }
  /* The same width as the hamburger's (and the project header's), so the
     title stays put from one view to the next. */
  @media (max-width: 768px), (max-height: 500px) and (orientation: landscape) {
    .hamburger { display: flex; }
    .dash-header { padding: 14px 16px 10px; }
  }
  @media (max-width: 600px) {
    .dash-body { padding: 14px 14px 32px; }
    .project-grid { grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; }
  }
</style>
