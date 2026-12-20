<script lang="ts">
  import { watch } from '../watch.svelte';
  import { haptic } from '../haptics';
  import Empty from './Empty.svelte';
  import { onMount } from 'svelte';
  import type { TaskDoc } from '../types';
  import { getOpenTasksForFocusPicker, getTaskById, subscribe } from '../db';
  import { projects, showError } from '../store';
  import { PRIORITY_LABEL } from '../constants';
  import { today, loadFocusLock, saveFocusLock, focusDone, repeatDoneToday, FOCUS_CHANGED, type FocusLock } from '../focusLock';
  import { onNewDay } from '../today';
  import { focusCardBlocked, focusCardEnabled, focusCardOn, showFocusCard, stopFocusCard } from '../focusCard';
  import { openAppSettings } from '../localNetwork';
  import { actions, showToast, memo, sealUndo } from './nav';
  import { rankPicker, type Reason } from '../shared/focusRank';
  import { I } from './icons';
  import TopBar from './TopBar.svelte';
  import TaskCard from './TaskCard.svelte';
  import { Grows } from '../shared/grows.svelte';

  // A daily commitment of up to 3 tasks, kept in focusLock.ts. Picking is a
  // two-step choose-then-commit, as on desktop; a committed task stays until
  // it is removed, the lock is reset, or the day rolls over.
  const MAX = 3;
  type Row = TaskDoc & { project_name?: string };

  let lock = $state.raw<FocusLock | null>(null);
  let locked = $state.raw<TaskDoc[]>([]);
  let suggested = $state.raw<{ task: Row; reason: Reason }[]>([]);
  let rest = $state.raw<Row[]>([]);
  // Picks not yet committed live on the stack entry, so opening a task
  // and coming back keeps them.
  const mem = memo({ selected: [] as string[] });
  let selected = $state.raw<string[]>(mem.selected);
  watch(() => selected, () => { mem.selected = selected; });
  let showAll = $state(false);
  const long = new Grows();
  let loaded = $state(false);

  // One tie-break per task for the life of the screen, so the suggestions
  // hold still while the user is picking from them.
  const seeds = new Map<string, number>();
  const seed = (t: TaskDoc) => {
    let r = seeds.get(t._id ?? '');
    if (r === undefined) { r = Math.random(); seeds.set(t._id ?? '', r); }
    return r;
  };

  // Refreshes overlap (every change re-runs one); only the newest may land.
  let refreshSeq = 0;
  async function refresh() {
    const mine = ++refreshSeq;
    try {
      const l = loadFocusLock();
      let lk: TaskDoc[] = [];
      if (l) {
        const got = await Promise.all(l.taskIds.map(id => getTaskById(id)));
        lk = got.filter((t): t is TaskDoc => !!t && !t.deleted && !t.archived);
      }
      let r: ReturnType<typeof rankPicker> | null = null;
      if (lk.length < MAX) {
        const ids = new Set(lk.map(t => t._id));
        r = rankPicker((await getOpenTasksForFocusPicker()).filter(t => !ids.has(t._id)), today(), MAX - lk.length, seed);
      }
      if (mine !== refreshSeq) return;
      lock = l;
      locked = lk;
      if (r) {
        suggested = r.suggested;
        rest = r.rest;
        selected = selected.filter(id => [...suggested.map(s => s.task), ...rest].some(t => t._id === id));
      } else { suggested = []; rest = []; selected = []; }
      loaded = true;
    } catch {
      if (mine === refreshSeq) showError('Could not load Focus. Please try again.');
    }
  }

  // A lock whose tasks were all deleted or archived is no lock at all.
  let active = $derived(!!lock && locked.length > 0);
  let isDone = $derived((t: TaskDoc) => {
    const p = $projects.find(x => x._id === t.project_id);
    return !!p && focusDone(t, p.columns.at(-1)?.id);
  });
  let doneN = $derived(locked.filter(isDone).length);
  let allDone = $derived(active && doneN === locked.length);
  let room = $derived(MAX - (active ? locked.length : 0));

  function save(ids: string[]) {
    return write(ids.length ? { date: today(), taskIds: ids } : null);
  }
  function write(l: FocusLock | null) {
    try {
      saveFocusLock(l);
    } catch {
      showError('Could not save your focus. Please try again.');
      return false;
    }
    return true;
  }

  function toggle(id: string) {
    if (selected.includes(id)) { selected = selected.filter(x => x !== id); haptic('off'); }
    else if (selected.length < room) { selected = [...selected, id]; haptic('on'); }
  }

  async function commit() {
    if (!selected.length) return;
    const ids = [...(active ? locked.map(t => t._id!) : []), ...selected].slice(0, MAX);
    if (!save(ids)) return;
    sealUndo();
    selected = [];
    showAll = false;
    await refresh();
  }

  // Dropping and resetting act at once; Undo puts the previous lock back.
  function undoTo(prev: FocusLock | null) {
    return async () => { if (write(prev)) await refresh(); };
  }

  async function drop(t: TaskDoc) {
    const prev = lock;
    if (!save(locked.map(x => x._id!).filter(x => x !== t._id))) return;
    haptic('off');
    showToast('Removed from focus', undoTo(prev));
    await refresh();
  }

  async function reset() {
    const prev = lock;
    if (!save([])) return;
    selected = [];
    showToast('Focus reset', undoTo(prev));
    await refresh();
  }

  async function toggleCard() {
    try {
      if ($focusCardOn) await stopFocusCard();
      else await showFocusCard();
    } catch { showError('Could not change the lock screen. Please try again.'); }
  }

  function why(s: { task: Row; reason: Reason }): string {
    if (s.reason === 'pinned') return 'Pinned';
    if (s.reason === 'overdue') return 'Overdue';
    if (s.reason === 'due_soon') return s.task.due_date === today() ? 'Due today' : 'Due soon';
    return `${PRIORITY_LABEL[s.task.priority] ?? 'Low'} priority`;
  }

  onMount(() => {
    refresh();
    const unsub = subscribe(() => refresh());
    // The lock is per day; re-read it so a screen left open past midnight
    // drops yesterday's commitment.
    const unsubDay = onNewDay(() => refresh());
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener(FOCUS_CHANGED, refresh);
    return () => {
      unsub();
      unsubDay();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener(FOCUS_CHANGED, refresh);
    };
  });

  // The day's three places: committed tasks, then this pick, then empty ones.
  let lockedN = $derived(active ? locked.length : 0);
  let pool = $derived([...suggested.map(x => x.task), ...rest]);
  let picks = $derived(selected.map(id => pool.find(t => t._id === id)).filter((t): t is Row => !!t));

  let sub = $derived(active ? `${doneN} of ${locked.length} done` : 'Pick up to three for today');
</script>

<TopBar title="Focus" {sub}>
  {#if active}<button class="p-tbtn" onclick={reset}>Reset</button>{/if}
</TopBar>

{#if loaded && (active || suggested.length || rest.length)}
  <!-- The day's three places in one card: committed, then this pick, then free. -->
  <div class="meter p-card">
    <div class="mt"><b>Today's three</b><span>{allDone ? 'All done for today' : `${lockedN + picks.length} of ${MAX} picked`}</span></div>
    <div class="bars" aria-hidden="true">
      {#each Array(MAX) as _, i}<i class:on={i < doneN && active} class:full={i < lockedN} class:pend={i >= lockedN && i < lockedN + picks.length}></i>{/each}
    </div>
    {#if active}
      {#each locked as t (t._id)}
        <div class="lk">
          <div class="c"><TaskCard flat task={t} finished={repeatDoneToday(t)} onopen={() => actions.openTask(t)} onchanged={refresh} /></div>
          <button class="p-ib" onclick={() => drop(t)} aria-label="Remove from focus: {t.title}">{@html I.x}</button>
        </div>
      {/each}
    {/if}
    {#each picks as t (t._id)}
      <button class="chip" onclick={() => toggle(t._id ?? '')} aria-label="Take {t.title} out of this pick"><span>{t.title}</span>{@html I.x}</button>
    {/each}
    {#if picks.length}
      <button class="p-go go" onclick={commit}>
        {active ? `Add ${selected.length} to focus` : `Let's focus on ${selected.length} task${selected.length > 1 ? 's' : ''}`}
      </button>
    {:else if room > 0 && (suggested.length || rest.length)}
      <p class="mhint">Add {room === MAX ? 'up to three' : room === 1 ? 'one more' : `up to ${room} more`} from below.</p>
    {/if}
    {#if active && !allDone && !picks.length && $focusCardEnabled}
      {#if $focusCardOn && $focusCardBlocked}
        <p class="mhint">Android is hiding this from the lock screen. Allow notifications for Offlog, and its Focus notifications.</p>
        <button class="p-tbtn more" onclick={openAppSettings}>Open Android settings</button>
      {:else}
        <button class="p-tbtn more" aria-pressed={$focusCardOn} onclick={toggleCard}>{$focusCardOn ? 'Remove from lock screen' : 'Show on lock screen'}</button>
      {/if}
    {/if}
  </div>
{/if}

{#if loaded && room > 0}
  {#if suggested.length || rest.length}
    <div class="p-sec" role="heading" aria-level="2">Suggested</div>
    <div class="rows p-card">
      {#each suggested as s (s.task._id)}
        {@const on = selected.includes(s.task._id ?? '')}
        <button class="lrow" class:picked={on} aria-pressed={on} onclick={() => toggle(s.task._id ?? '')}>
          <span class="t">{s.task.title}<span class="pj">{s.task.project_name ?? ''} · <span class="why {s.reason}">{why(s)}</span></span></span>
          <span class="add">{on ? 'Added' : 'Add'}{@html on ? I.check : I.plus}</span>
        </button>
      {/each}
    </div>
    {#if rest.length}
      {#if showAll}
        <div class="p-sec" role="heading" aria-level="2">Other open tasks <span class="p-n">{rest.length}</span></div>
        <div class="rows p-card">
          {#each long.of(rest) as t (t._id)}
            {@const on = selected.includes(t._id ?? '')}
            <button class="lrow" class:picked={on} aria-pressed={on} onclick={() => toggle(t._id ?? '')}>
              <span class="t">{t.title}<span class="pj">{t.project_name ?? ''}</span></span>
              <span class="add">{on ? 'Added' : 'Add'}{@html on ? I.check : I.plus}</span>
            </button>
          {/each}
        </div>
        {#if long.more(rest)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}
      {:else}
        <button class="p-tbtn more" onclick={() => (showAll = true)}>Show all {rest.length + suggested.length} open tasks</button>
      {/if}
    {/if}
  {:else if !active}
    <Empty title="Nothing to pick" text="Add a few tasks first, then choose up to three." />
  {/if}
{/if}

<style>
  .lk { display: flex; align-items: center; gap: 4px; margin-right: -12px; }
  .lk .c { flex: 1; min-width: 0; }
  .lk + .lk, .lk + .chip, .chip + .chip { border-top: 1px solid var(--line); }
  .lk .p-ib { color: var(--faint); }
  .lk .p-ib :global(svg.i) { width: 18px; height: 18px; }
  /* One card of rows, as in every other list. */
  .rows { border-radius: var(--r-l); overflow: hidden; }
  .lrow {
    width: 100%; display: flex; align-items: center; gap: 12px; padding: 10px var(--p-in); min-height: var(--p-row-2);
    font: inherit; font-size: var(--p-fs-l); color: var(--text); background: none; border: 0; text-align: left; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .lrow + .lrow { box-shadow: inset 0 1px 0 var(--line); }
  .lrow:active { background: var(--col-bg); }
  .lrow .t { flex: 1; min-width: 0; display: flex; flex-direction: column; font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .pj { font-size: var(--p-fs-s); color: var(--faint); font-weight: 400; margin-top: 1px; }
  .lrow.picked, .lrow.picked:active { background: var(--sel-fill); }
  .why { font-weight: 600; color: var(--faint); }
  .why.pinned { color: var(--accent-ink); }
  .why.overdue { color: var(--overdue-ink); }
  .why.due_soon { color: var(--due-soon-ink); }
  .add { flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px; font-size: var(--p-fs-s); font-weight: 700; color: var(--accent-ink); }
  .add :global(svg.i) { width: 16px; height: 16px; stroke-width: 2.2; }
  .picked .add { background: var(--pick-fill); color: var(--pick-ink); padding: 3px 8px 3px 10px; border-radius: 999px; }
  .picked .pj { color: var(--muted); }
  @media (orientation: landscape) and (max-height: 500px) { .meter.meter { padding-block: 10px; margin-bottom: var(--p-gap-m); } .mt.mt { margin-bottom: 8px; } .lrow.lrow { min-height: 48px; } }
  .meter { border-radius: var(--r-l); padding: 14px var(--p-in); margin: 0 0 var(--p-gap-l); }
  .mt { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 10px; font-size: var(--p-fs-m); }
  .mt span { color: var(--muted); font-size: var(--p-fs-s); }
  .bars { display: flex; gap: 6px; }
  .bars { margin-bottom: 8px; }
  .bars i { flex: 1; height: 6px; border-radius: 3px; background: color-mix(in srgb, var(--text) 10%, transparent); transition: background var(--dur-small) var(--ease-decelerate); }
  /* Picked is a hint, done is the full colour. */
  .bars i.full, .bars i.pend { background: color-mix(in srgb, var(--accent) 38%, transparent); }
  .bars i.on { background: var(--accent); }
  .chip { width: 100%; display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 0; border: 0; background: none; cursor: pointer; text-align: left;
    font: inherit; font-size: var(--p-fs-l); font-weight: 600; color: var(--text); }
  .chip span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip :global(svg.i) { width: 18px; height: 18px; color: var(--faint); }
  .mhint { margin: 10px 0 0; font-size: var(--p-fs-s); color: var(--faint); }
  .go { margin-top: 8px; }
  .more { display: block; margin: 10px auto 0; min-height: 44px; }
</style>
