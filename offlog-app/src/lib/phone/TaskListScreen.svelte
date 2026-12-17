<script lang="ts">
  import Empty from './Empty.svelte';
  import { onMount, onDestroy } from 'svelte';
  import type { TaskDoc } from '../types';
  import { getAllTasksDue, getDashboardData, subscribe } from '../db';
  import { movableToToday, moveAllToToday, completable, completeAll, undoBulk, BULK_TEXT, type BulkResult } from '../shared/overdueActions';
  import { showError, reloadTasks, projects } from '../store';
  import { localDateStr } from '../utils';
  import { onNewDay } from '../today';
  import { actions, push, showToast } from './nav';
  import { I } from './icons';
  import { shortDate } from './format';
  import TopBar from './TopBar.svelte';
  import Sheet from './Sheet.svelte';
  import TaskCard from './TaskCard.svelte';
  import TaskMenu from './TaskMenu.svelte';
  import { collapseIn, collapseOut } from '../motion';
  import { leaves, returns } from './rowMotion';
  import { Grows } from '../shared/grows.svelte';

  interface Props {
    // today: a tab root (also pushed from Home's hero); late/pinned: pushed from Home's tiles.
    kind: 'today' | 'late' | 'pinned';
    root?: boolean;
  }

  let { kind, root = false }: Props = $props();
  const long = new Grows();

  type Row = TaskDoc & { project_name?: string };
  let sections = $state.raw<{ label: string; date?: string; tasks: Row[] }[]>([]);
  let count = $state(0);
  // Today shows overdue tasks as one row at the top that opens the Overdue screen.
  let lateCount = $state(0);
  let loaded = $state(false);
  let today = $state.raw(localDateStr(new Date()));
  const byDue = (a: Row, b: Row) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9') || b.priority - a.priority;

  async function load() {
    try {
      if (kind === 'pinned') {
        const d = await getDashboardData();
        const rows = d.pinnedAll.map(t => ({ ...t, project_name: d.projCache[t.project_id] })).sort(byDue);
        sections = [{ label: '', tasks: rows }];
        count = rows.length;
      } else {
        const due = await getAllTasksDue();
        const late = due.filter(t => t.due_date! < today).sort(byDue);
        if (kind === 'late') { sections = [{ label: '', tasks: late }]; count = late.length; }
        else {
          const now = due.filter(t => t.due_date === today).sort(byDue);
          sections = [{ label: 'Due today', date: today, tasks: now }];
          count = now.length;
          lateCount = late.length;
        }
      }
      loaded = true;
    } catch {
      showError('Could not load these tasks. Please try again.');
    }
  }

  let unsub: (() => void) | undefined;
  onMount(() => { load(); unsub = subscribe(load); });
  function onVisible() { if (!document.hidden) { today = localDateStr(new Date()); load(); } }
  onMount(() => { document.addEventListener('visibilitychange', onVisible); return () => document.removeEventListener('visibilitychange', onVisible); });
  onMount(() => onNewDay(d => { today = d; load(); }));
  onDestroy(() => unsub?.());

  const TITLE = { today: 'Today', late: 'Overdue', pinned: 'Pinned' };
  const EMPTY = {
    today: { title: 'Nothing due today', text: 'A clear day. Plan ahead in Agenda, or add something.' },
    late: { title: 'Nothing overdue', text: "You're on time with everything." },
    pinned: { title: 'Nothing pinned', text: 'Hold a task, or tap the pin on its page, to pin it.' },
  };
  // The card menu; {#key} bumped on every open (Sheet rule).
  let menuTask = $state.raw<Row | null>(null), menuSession = $state(0);
  function openMenu(t: Row) { menuTask = t; menuSession++; }

  // Late: Move all to today and Complete all (shared/overdueActions.ts, the
  // desktop Agenda's Overdue group runs the same), each with Undo.
  let busyAll = $state(false);
  let lateRows = $derived(kind === 'late' ? (sections[0]?.tasks ?? []) : []);
  let movable = $derived(movableToToday(lateRows));
  let finishable = $derived(completable(lateRows, $projects));
  async function runAll(action: keyof typeof BULK_TEXT, of: number, run: () => Promise<BulkResult>) {
    if (busyAll) return;
    busyAll = true;
    const text = BULK_TEXT[action];
    try {
      const { written, failed } = await run();
      const undo = async () => {
        try { await undoBulk(written); } catch { showError(text.undoFail); }
        load(); reloadTasks().catch(() => {});
      };
      if (written.length) showToast(text.done(written.length, failed ? of : written.length), undo);
      if (failed) showError(text.fail);
    } finally {
      busyAll = false;
      load();
      reloadTasks().catch(() => {});
    }
  }
  let showAll = $state(false), allSession = $state(0), allSheet = $state<Sheet>();
  function openAll() { showAll = true; allSession++; }
  function pickAll(run: () => void) { allSheet?.close(); run(); }
  const moveAll = () => runAll('move', movable.length, () => moveAllToToday(movable, today));
  const finishAll = () => runAll('complete', finishable.length, () => completeAll(finishable, $projects));

  let sub = $derived(kind === 'today' ? `${shortDate(today)} · ${count} due` : kind === 'late' ? `${count} past ${count === 1 ? 'its' : 'their'} date` : `${count} pinned`);
</script>

<TopBar panel title={TITLE[kind]} {sub} {root}>
  {#if kind === 'late' && (movable.length || finishable.length)}<button class="ib" onclick={openAll} disabled={busyAll} aria-label="Overdue actions">{@html I.more}</button>{/if}
</TopBar>
{#if kind === 'today' && lateCount}
  <button class="late-row" onclick={() => push({ k: 'late' })} aria-label="{lateCount} Overdue tasks">
    <span class="n" aria-hidden="true">{lateCount}</span><span class="lbl">Overdue tasks</span>{@html I.chev}
  </button>
{/if}
{#each sections as s}
  {#if s.label && s.tasks.length}
    <!-- Its last task finishing takes the heading along with the row. -->
    <div out:collapseOut={{ on: true }}><div class="p-sec" role="heading" aria-level="2">{s.label} <span class="p-n">{s.tasks.length}</span></div></div>
  {/if}
  {#each long.of(s.tasks) as t (t._id)}
    <div in:collapseIn={{ on: returns(t._id) }} out:collapseOut={{ on: leaves(t._id) }}><TaskCard slim task={t} sectionDate={s.date ?? null} menu onopen={() => actions.openTask(t)} onchanged={load} onmenu={() => openMenu(t)} /></div>
  {:else}
    {#if loaded}
      <Empty title={EMPTY[kind].title} text={EMPTY[kind].text}>
        {#if kind !== 'pinned'}<button class="p-tbtn" onclick={() => actions.quickAdd()}>Add task</button>{/if}
      </Empty>
    {/if}
  {/each}
  {#if long.more(s.tasks)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}
{/each}

<!-- Overdue's bulk actions; {#key} bumped on every open (Sheet rule). -->
{#key allSession}
  {#if showAll}
    <Sheet bind:this={allSheet} title="Overdue" onclose={() => (showAll = false)}>
      <div class="p-group">
        {#if movable.length}<button class="p-row" onclick={() => pickAll(moveAll)}>Move all to today<span class="p-v">{movable.length}</span></button>{/if}
        {#if finishable.length}<button class="p-row" onclick={() => pickAll(finishAll)}>Complete all<span class="p-v">{finishable.length}</span></button>{/if}
      </div>
    </Sheet>
  {/if}
{/key}

{#key menuSession}
  {#if menuTask}<TaskMenu task={menuTask} onclose={() => (menuTask = null)} />{/if}
{/key}

<style>
  /* A card like the tasks below it; only the count carries the late colour. */
  .late-row {
    display: flex; align-items: center; width: 100%; gap: 12px; margin: 0 0 10px; padding: 12px 12px 12px 14px;
    background: var(--surface); color: var(--text); border: 0; border-radius: 14px; box-shadow: var(--p-shadow);
    font: inherit; font-size: var(--p-fs-l); font-weight: 600; text-align: left; cursor: pointer;
    transition: transform var(--dur-hover) var(--ease-hover);
  }
  .late-row .n { min-width: 26px; height: 26px; padding: 0 7px; box-sizing: border-box; border-radius: 13px; background: var(--danger); color: var(--on-accent); font-size: var(--p-fs-s); font-weight: 700; display: flex; align-items: center; justify-content: center; }
  @media (orientation: landscape) and (max-height: 500px) { .late-row { padding-block: 8px; margin-bottom: 8px; } }
  .late-row:active { transform: scale(.98); }
  .late-row .lbl { flex: 1; }
  .late-row :global(svg) { width: 16px; height: 16px; color: var(--faint); }
</style>
