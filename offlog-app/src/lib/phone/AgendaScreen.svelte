<script lang="ts">
  import { watch } from '../watch.svelte';
  import Empty from './Empty.svelte';
  import { onMount, onDestroy, untrack } from 'svelte';
  import type { TaskDoc } from '../types';
  import { getAllTasksDue, subscribe } from '../db';
  import { showError, spaces } from '../store';
  import { calendarDots, calendarDotColor } from '../shared/calendarDots';
  import { localDateStr } from '../utils';
  import { onNewDay } from '../today';
  import { getWeekStartsMonday, WEEK_START_CHANGED } from '../../config';
  import { actions, memo, switchTab } from './nav';
  import { shortDate } from './format';
  import { I } from './icons';
  import { agendaDay, monthGrid, endOfWeek } from './agenda/month';
  import TopBar from './TopBar.svelte';
  import TaskCard from './TaskCard.svelte';
  import TaskMenu from './TaskMenu.svelte';
  import { axisIn, collapseIn, collapseOut } from '../motion';
  import { leaves, returns } from './rowMotion';
  import { Grows } from '../shared/grows.svelte';

  type Row = TaskDoc & { project_name?: string };

  // Shared with the desktop Agenda: one per-device view preference.
  const VIEW_KEY = 'offlog_agenda_view';
  function readMode(): 'list' | 'month' {
    try { return localStorage.getItem(VIEW_KEY) === 'month' ? 'month' : 'list'; } catch { return 'list'; }
  }
  let mode = $state.raw(readMode());
  let top = $state<HTMLElement>();
  function setMode(m: 'list' | 'month') {
    mode = m;
    // The calendar sits at the top; the list's scroll would hide it.
    const scr = top?.closest('.screen');
    if (scr) scr.scrollTop = 0;
    try { localStorage.setItem(VIEW_KEY, m); } catch { /* preference only */ }
  }

  let all = $state.raw<Row[]>([]);
  let loaded = $state(false);
  async function load() {
    try {
      all = await getAllTasksDue();
      loaded = true;
    } catch {
      showError('Could not load the agenda. Please try again.');
    }
  }

  const monthsApart = (from: string, to: string) => (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + +to.slice(5, 7) - +from.slice(5, 7);
  // Re-read so a screen left open past midnight regroups.
  let today = $state.raw(localDateStr(new Date()));
  function refreshToday() {
    const t = localDateStr(new Date());
    if (t === today) return;
    // Only today in this month follows the clock; any other month on show
    // stays, its offset moved back by the months that passed.
    if (selected !== today || offset !== 0) offset -= monthsApart(today, t);
    if (selected === today) selected = t;
    today = t;
  }

  let mondayFirst = $state.raw(getWeekStartsMonday());
  onMount(() => {
    const sync = () => (mondayFirst = getWeekStartsMonday());
    window.addEventListener(WEEK_START_CHANGED, sync);
    return () => window.removeEventListener(WEEK_START_CHANGED, sync);
  });
  const byDue = (a: Row, b: Row) => (a.due_date ?? '').localeCompare(b.due_date ?? '') || b.priority - a.priority;

  let tomorrow = $derived((() => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() + 1); return localDateStr(d); })());
  let weekEnd = $derived(endOfWeek(mondayFirst, new Date(today + 'T12:00:00')));
  // `date`: the one day a group stands for, so its rows drop the repeated pill.
  // Overdue and today have their own tab; the list starts tomorrow, with one
  // row pointing back there so they are not out of sight.
  let todayCount = $derived(all.filter(t => t.due_date === today).length);
  let lateCount = $derived(all.filter(t => t.due_date! < today).length);
  let groups = $derived([
    { label: 'Tomorrow', date: tomorrow, tasks: all.filter(t => t.due_date === tomorrow) },
    { label: 'This week', tasks: all.filter(t => t.due_date! > tomorrow && t.due_date! <= weekEnd) },
    { label: 'Later', tasks: all.filter(t => t.due_date! > tomorrow && t.due_date! > weekEnd) },
  ].map(g => ({ ...g, late: false, tasks: g.tasks.sort(byDue) })).filter(g => g.tasks.length));

  // One length for all the groups together: those past it wait their turn.
  const long = new Grows();
  let listed = $derived(groups.flatMap(g => g.tasks));
  let drawn = $derived.by(() => {
    let left = long.shown;
    return groups.map(g => { const rows = g.tasks.slice(0, Math.max(0, left)); left -= rows.length; return { ...g, rows }; }).filter(g => g.rows.length);
  });

  let byDate = $derived(all.reduce<Record<string, Row[]>>((acc, t) => {
    if (t.due_date) (acc[t.due_date] ??= []).push(t);
    return acc;
  }, {}));

  // Month and day survive opening a task and coming back.
  // Today picked on an earlier day comes back as today.
  const m = memo({ offset: 0, selected: untrack(() => today), day: untrack(() => today) });
  const following = m.selected === m.day && m.offset === 0;
  let offset = $state.raw(following ? 0 : m.offset - monthsApart(m.day, untrack(() => today)));
  let selected = $state.raw(m.selected === m.day ? untrack(() => today) : m.selected);
  watch(() => offset, () => { m.offset = offset; });
  watch(() => [selected, today], () => { m.selected = selected; m.day = today; });
  let grid = $derived(monthGrid(offset, mondayFirst, new Date(today + 'T12:00:00')));
  let monthLabel = $derived(grid.anchor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
  let dayTasks = $derived((byDate[selected] ?? []).slice().sort(byDue));
  // The same month as the date picker (Month.svelte): header inside the
  // card, two-letter days, round days.
  const WD_MON = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  const WD_SUN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  let weekdays = $derived(mondayFirst ? WD_MON : WD_SUN);

  // The new month slides in from the side it lies on.
  let monthDir = $state(0);
  function shiftMonth(n: number) {
    monthDir = Math.sign(n);
    offset += n;
    selected = offset === 0 ? today : localDateStr(grid.anchor);
  }
  function thisMonth() { monthDir = -Math.sign(offset); offset = 0; selected = today; }

  // The card menu; {#key} bumped on every open (Sheet rule).
  let menuTask = $state.raw<Row | null>(null), menuSession = $state(0);
  function openMenu(t: Row) { menuTask = t; menuSession++; }

  watch(() => [mode, selected], () => agendaDay.set(mode === 'month' ? selected : null));
  onDestroy(() => agendaDay.set(null));

  onMount(() => {
    load();
    const unsub = subscribe(() => load());
    const unsubDay = onNewDay(refreshToday);
    document.addEventListener('visibilitychange', refreshToday);
    return () => {
      unsub();
      unsubDay();
      document.removeEventListener('visibilitychange', refreshToday);
    };
  });
</script>

<TopBar panel title="Agenda" root>
  <div class="p-seg mode" bind:this={top} role="group" aria-label="Agenda view" style="--n:2;--i:{mode === 'list' ? 0 : 1}">
    <button aria-pressed={mode === 'list'} class:on={mode === 'list'} onclick={() => setMode('list')}>List</button>
    <button aria-pressed={mode === 'month'} class:on={mode === 'month'} onclick={() => setMode('month')}>Month</button>
  </div>
</TopBar>

{#if mode === 'month'}
  <div class="month">
    <div class="mh">
      <button class="nav" onclick={() => shiftMonth(-1)} aria-label="Previous month">{@html I.back}</button>
      <span class="mc"><span class="ml">{monthLabel}</span>{#if offset !== 0}<button class="p-tbtn" onclick={thisMonth}>Today</button>{/if}</span>
      <button class="nav" onclick={() => shiftMonth(1)} aria-label="Next month">{@html I.chev}</button>
    </div>
    <div class="wds">{#each weekdays as w, i (i)}<span class="wd">{w}</span>{/each}</div>
    {#key offset}
    <div class="days" in:axisIn={{ dir: monthDir }}>
    {#each grid.days as d (d.iso)}
      {@const n = byDate[d.iso] ?? []}
      <button
        class:out={!d.inMonth} class:today={d.iso === today} class:sel={d.iso === selected}
        aria-label="{shortDate(d.iso)}, {n.length} due" aria-pressed={d.iso === selected}
        onclick={() => (selected = d.iso)}
      >
        <span class="n">{d.day}</span>
        <!-- Up to three dots; past that a count, so three and six differ. -->
        <span class="dots" class:late={d.iso < today}>{#if n.length > 3}<b>{n.length}</b>{:else}{#each n as t (t._id)}<i style:background={calendarDotColor(t, $calendarDots, $spaces)}></i>{/each}{/if}</span>
      </button>
    {/each}
    </div>
    {/key}
  </div>
  <div class="p-sec" role="heading" aria-level="2">{selected === today ? 'Today' : shortDate(selected)} <span class="p-n">{dayTasks.length}</span></div>
  {#each dayTasks as t (t._id)}
    <div in:collapseIn={{ on: returns(t._id) }} out:collapseOut={{ on: leaves(t._id) }}><TaskCard slim task={t} sectionDate={selected >= today ? selected : null} menu onopen={() => actions.openTask(t)} onchanged={load} onmenu={() => openMenu(t)} /></div>
  {:else}
    <div class="none">
      <p class="p-empty">Nothing due.</p>
      <button class="p-tbtn" onclick={() => actions.quickAdd(selected)}>Add task</button>
    </div>
  {/each}
{:else if loaded && !all.length}
  <Empty title="Nothing scheduled" text="Tasks with a date show up here." />
{:else}
  {#if todayCount || lateCount}
    <button class="today-row" onclick={() => switchTab('today')}>
      {#if todayCount}<span class="n" aria-hidden="true">{todayCount}</span>{/if}
      <span class="lbl">Today{#if lateCount}<span class="late">{' · '}{lateCount} overdue</span>{/if}</span>{@html I.chev}
    </button>
  {/if}
  {#if !groups.length}<p class="p-empty">Nothing due after today.</p>{/if}
  <!-- Finishing a group's only task takes the whole group with it, heading
       included, so the group collapses as one. -->
  {#each drawn as g (g.label)}
    <div in:collapseIn={{ on: g.tasks.some(t => returns(t._id)) }} out:collapseOut={{ on: g.tasks.some(t => leaves(t._id)) }}>
      <div class="p-sec" role="heading" aria-level="2" class:late={g.late}>{g.label} <span class="p-n">{g.tasks.length}</span></div>
      {#each g.rows as t (t._id)}
        <div in:collapseIn={{ on: returns(t._id) }} out:collapseOut={{ on: leaves(t._id) }}><TaskCard slim task={t} sectionDate={g.date ?? null} menu onopen={() => actions.openTask(t)} onchanged={load} onmenu={() => openMenu(t)} /></div>
      {/each}
    </div>
  {/each}
  {#if long.more(listed)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}
{/if}

{#key menuSession}
  {#if menuTask}<TaskMenu task={menuTask} onclose={() => (menuTask = null)} />{/if}
{/key}

<style>
  /* In the title bar, on a soft track; each half still has a 44px tap area. */
  .p-seg.p-seg.mode { width: 144px; align-self: center; margin: 0; background: var(--rail-bg); }
  .p-seg.mode button { position: relative; }
  .p-seg.mode button::before { content: ''; position: absolute; inset: -5px 0; }
  .today-row {
    display: flex; align-items: center; width: 100%; gap: 8px; margin: 0 0 var(--p-gap-s); padding: 0 var(--p-in); min-height: 46px;
    background: var(--surface); color: var(--text); border: 0; border-radius: 14px; box-shadow: var(--p-shadow);
    font: inherit; font-size: var(--p-fs-l); font-weight: 600; text-align: left; cursor: pointer;
    transition: transform var(--dur-hover) var(--ease-hover);
  }
  .today-row .n { min-width: 26px; height: 26px; padding: 0 7px; box-sizing: border-box; border-radius: 13px; background: var(--accent); color: var(--on-accent); font-size: var(--p-fs-s); font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .today-row:active { transform: scale(.98); }
  .today-row .lbl { flex: 1; }
  .today-row .late { color: var(--overdue-ink); font-weight: 600; }
  .today-row :global(svg) { width: 16px; height: 16px; color: var(--faint); }
  .month {
    padding: 8px 8px 6px; margin-bottom: 6px; overflow: hidden;
    background: var(--surface); border-radius: 16px; box-shadow: var(--p-shadow);
  }
  .mh { display: flex; align-items: center; justify-content: space-between; padding: 0 2px 4px; }
  .mc { display: flex; align-items: center; gap: 4px; }
  .ml { font-weight: 700; font-size: var(--p-fs-l); }
  .mc .p-tbtn { font-size: var(--p-fs-s); }
  .month .nav { width: 44px; height: 44px; flex: none; border-radius: 50%; color: var(--muted); }
  .month .nav:active { background: var(--col-bg); }
  .wds, .days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
  .wd { font-size: var(--p-fs-xs); font-weight: 600; color: var(--faint); text-align: center; padding: 4px 0; }
  .month button {
    display: flex; align-items: center; justify-content: center;
    border: 0; background: none; padding: 0; cursor: pointer; font: inherit; color: var(--text);
  }
  .days button { height: 42px; flex-direction: column; gap: 1px; }
  .n { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    font-size: var(--p-fs-m); font-variant-numeric: tabular-nums;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover); }
  .days button:not(.sel):active .n { background: var(--col-bg); }
  .days button.out { color: var(--faint); }
  .days button.today .n { box-shadow: inset 0 0 0 1.5px var(--accent); color: var(--accent-ink); }
  .days button.sel .n { background: var(--accent); color: var(--on-accent); font-weight: 700; box-shadow: none; }
  .dots { display: flex; align-items: center; gap: 2px; height: 9px; color: var(--accent); }
  .dots.late { color: var(--overdue-ink); }
  .dots i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
  .dots b { font-size: 9px; font-weight: 700; line-height: 1; }
  .none { display: flex; flex-direction: column; align-items: center; padding: 0 0 12px; }
  .none .p-empty { padding-bottom: 6px; }
  @media (orientation: landscape) and (max-height: 500px) {
    /* The whole month on one screen. */
    .month { padding-block: 2px; }
    .month .nav { height: 36px; }
    .mh { padding-bottom: 0; }
    .wd { padding: 2px 0; }
    .days button { height: 36px; }
    .days .n { width: 28px; height: 26px; border-radius: 13px; }
    .p-seg.p-seg.mode { height: 34px; box-sizing: border-box; }
    .p-seg.p-seg.mode button { height: 28px; min-height: 0; padding: 0; line-height: 28px; }
  }
</style>
