<script lang="ts">
  import { watch } from '../../watch.svelte';
  import Empty from '../Empty.svelte';
  import { Grows } from '../../shared/grows.svelte';
  import { PRIORITY_COLOR, PRIORITY_LABEL } from '../../constants';
  // Dense rows with a search field, a sort, Pinned first and Select. In
  // Select mode a floating bar changes status, priority or tags in bulk, and
  // archives or deletes under More.
  import { onDestroy } from 'svelte';
  import { fly } from 'svelte/transition';
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { holdModal } from '../../modalHold';
  import { shownColumnId } from '../../utils';
  import { closeOnBack, isTopLayer, dropLayer } from '../../modalStack';
  import { picking } from '../nav';
  import { popIn, popOut, collapseIn, collapseOut } from '../../motion';
  import { leaves, returns } from '../rowMotion';
  import { duePill, repeatsLabel } from '../format';
  import { today } from '../../today';
  import { I } from '../icons';
  import { toggleDone, canFinish } from './actions';
  import { hapticDragStart } from '../../haptics';
  import { SORTS, type Sort } from './filter';
  import BulkSheet from './BulkSheet.svelte';
  import Sheet from '../Sheet.svelte';
  import Pick from '../task/Pick.svelte';

  interface Props {
    project: ProjectDoc;
    // Already filtered, search included.
    tasks: TaskDoc[];
    search?: string;
    sort?: Sort;
    // Whether any filter or search is narrowing ; picks the empty message.
    filtered?: boolean;
    // The project's ⋯ menu opens the field; its × closes it.
    searching?: boolean;
    onopen?: (detail: TaskDoc) => void;
    oncloseSearch?: () => void;
  }

  let {
    project,
    tasks,
    search = $bindable(''),
    sort = $bindable('Status'),
    filtered = false,
    searching = false,
    onopen,
    oncloseSearch
  }: Props = $props();

  // Per device, shared with the desktop list's own toggle.
  const PINNED_KEY = 'offlog_list_pinned_first';
  let pinnedFirst = $state(false);
  try { pinnedFirst = JSON.parse(localStorage.getItem(PINNED_KEY) ?? 'false') === true; } catch { /* default off */ }
  function togglePinned() {
    pinnedFirst = !pinnedFirst;
    try { localStorage.setItem(PINNED_KEY, JSON.stringify(pinnedFirst)); } catch { /* not kept */ }
  }

  let colIdx = $derived(Object.fromEntries(project.columns.map((c, i) => [c.id, i])));
  let lastCol = $derived(project.columns.at(-1)?.id);
  let finishable = $derived(canFinish(project));
  const byDue = (a: TaskDoc, b: TaskDoc) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || b.priority - a.priority;
  function cmp(s: Sort, a: TaskDoc, b: TaskDoc): number {
    if (s === 'Due') return byDue(a, b);
    if (s === 'Priority') return b.priority - a.priority || byDue(a, b);
    if (s === 'Newest') return b.created_at.localeCompare(a.created_at);
    if (s === 'Last changed') return b.updated_at.localeCompare(a.updated_at);
    if (s === 'Title') return a.title.localeCompare(b.title);
    return a.position - b.position;
  }
  const pinCmp = (on: boolean, a: TaskDoc, b: TaskDoc) => (on && !!b.pinned !== !!a.pinned ? (b.pinned ? 1 : -1) : 0);
  // Sorted by Status, rows sit under their status's heading (pinned first
  // within it), so a row needs no status label of its own.
  let groups = $derived(sort === 'Status'
    ? project.columns
      .map(c => ({ id: c.id, name: c.name, rows: tasks.filter(t => shownColumnId(t, project.columns) === c.id).sort((a, b) => pinCmp(pinnedFirst, a, b) || cmp(sort, a, b)) }))
      .filter(g => g.rows.length)
    : [{ id: '', name: '', rows: [...tasks].sort((a, b) => pinCmp(pinnedFirst, a, b) || cmp(sort, a, b)) }].filter(g => g.rows.length));
  let rows = $derived(groups.flatMap(g => g.rows));
  // One length for all the groups together: those past it wait their turn.
  const long = new Grows();
  let drawn = $derived.by(() => {
    let left = long.shown;
    return groups.map(g => { const rows = g.rows.slice(0, Math.max(0, left)); left -= rows.length; return { ...g, rows, count: g.rows.length }; }).filter(g => g.rows.length);
  });
  const statusOf = (t: TaskDoc) => project.columns[colIdx[t.column_id]]?.name ?? '';

  // The check fills on the tap, before the write lands.
  let pend = $state.raw<Record<string, boolean>>({});
  async function finish(t: TaskDoc) {
    // One write per row at a time: a double tap would toggle twice.
    if (t._id in pend) return;
    pend = { ...pend, [t._id]: t.column_id !== lastCol };
    await toggleDone(t, project);
    const next = { ...pend };
    delete next[t._id];
    pend = next;
  }

  // Select mode hides the Add button (modalOpen) so the bar has the bottom
  // edge, and owns a history entry so Android back leaves Select mode
  // rather than the project.
  let selecting = $state(false);
  let selected = $state.raw(new Set<string>());
  let release: (() => void) | undefined;
  let leaveSelect: (() => void) | null = null;
  export function startSelecting() {
    if (selecting) return;
    selecting = true;
    picking.set(true);
    selected = new Set();
    release = holdModal();
    leaveSelect = closeOnBack(endSelecting);
  }
  // Runs from the history entry's pop; on-screen exits call exitSelecting.
  function endSelecting() {
    if (!selecting) return;
    selecting = false;
    picking.set(false);
    selected = new Set();
    leaveSelect = null;
    release?.();
  }
  function exitSelecting() { leaveSelect?.(); }
  // Unmounted while selecting: if select mode is the top layer, pop it; if a
  // pushed screen now sits above it, just forget the entry — navigating back
  // would close that new screen instead.
  onDestroy(() => {
    if (!selecting) return;
    const leave = leaveSelect;
    endSelecting();
    if (leave && isTopLayer(leave)) leave(); else if (leave) dropLayer(leave);
  });
  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    selected = next;
  }
  // Holding a row enters Select mode with that row picked. The click that
  // follows the release lands on the select-mode row now under the finger,
  // so it is swallowed rather than unpicking it; the next press resets that.
  const HOLD_MS = 480;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let held = $state(false), hx = 0, hy = 0;
  function holdDown(e: PointerEvent, id: string) {
    held = false; hx = e.clientX; hy = e.clientY;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => hold(id), HOLD_MS);
  }
  function holdMove(e: PointerEvent) { if (Math.abs(e.clientX - hx) + Math.abs(e.clientY - hy) > 8) clearTimeout(holdTimer); }
  function holdCancel() { clearTimeout(holdTimer); }
  function hold(id: string) {
    held = true;
    hapticDragStart();
    startSelecting();
    toggle(id);
  }
  function context(e: MouseEvent, id: string) {
    e.preventDefault();
    if (held || selecting) return;
    clearTimeout(holdTimer);
    hold(id);
  }
  function openRow(t: TaskDoc) { if (held) { held = false; return; } onopen?.(t); }
  function pickRow(id: string) { if (held) { held = false; return; } toggle(id); }
  onDestroy(() => clearTimeout(holdTimer));

  // A task filtered out of view leaves the selection, so a bulk change
  // never reaches a task nobody can see.
  watch(() => [rows, selected], () => { const vis = new Set(rows.map(t => t._id)); if ([...selected].some(id => !vis.has(id))) selected = new Set([...selected].filter(id => vis.has(id))); });
  let allOn = $derived(rows.length > 0 && selected.size === rows.length);

  let bulk = $state.raw<'status' | 'prio' | 'tag' | 'more' | null>(null);
  let bulkSession = $state(0);
  function openBulk(k: 'status' | 'prio' | 'tag' | 'more') { bulkSession++; bulk = k; }

  // The sort sheet; {#key} bumped on every open (Sheet rule).
  let sorting = $state(false), sortSession = $state(0);
  let sortSheet = $state<Sheet>()!;
  export function openSort() { sortSession++; sorting = true; }
  function pickSort(v: string) { sort = v as Sort; sortSheet?.close(); }
  const focusNow = (node: HTMLInputElement) => { if (!search) node.focus({ preventScroll: true }); };

  function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && selecting && !bulk && !sorting) exitSelecting(); }
</script>

<svelte:window onkeydown={onKey} />

{#if searching}
  <div class="sfield">
    {@html I.search}<input bind:value={search} use:focusNow placeholder="Search tasks…" autocomplete="off" enterkeyhint="search" aria-label="Search tasks" />
    <button class="sx" onclick={() => oncloseSearch?.()} aria-label="Close search">{@html I.x}</button>
  </div>
{/if}

{#each drawn as g (g.id)}
  {#if g.name}<div class="p-lab gh">{g.name}<span>{g.count}</span></div>{/if}
  <div class="rows">
    {#each g.rows as t (t._id)}
      {@const done = t.column_id === lastCol}
      {@const pill = duePill(t.due_date, done, $today)}
      <div class="rw" in:collapseIn={{ on: returns(t._id) }} out:collapseOut={{ on: leaves(t._id) }}>
      {#if selecting}
        <button class="row" class:done class:picked={selected.has(t._id)} role="checkbox" aria-checked={selected.has(t._id)} aria-label={t.title} onpointerdown={() => (held = false)} onclick={() => pickRow(t._id)}>
          <span class="box"></span>
          <span class="main">
            <span class="t">{t.title}</span>
            {#if !g.name}<span class="st">{statusOf(t)}</span>{/if}
          </span>
          {#if pill}<span class="p-pill {pill.tone}">{pill.text}</span>{/if}
        </button>
      {:else}
        <div class="row" class:done>
          {#if finishable}<button class="chk" class:prio={t.priority >= 2 && !!PRIORITY_COLOR[t.priority]} style:--prio={t.priority >= 2 ? PRIORITY_COLOR[t.priority] ?? null : null} class:on={pend[t._id] ?? done} aria-label="{done ? 'Mark not done' : 'Finish'}: {t.title}" onclick={() => finish(t)}><svg class="p-loop" viewBox="0 0 26 26" aria-hidden="true"><path pathLength="1" d="M13 1 A12 12 0 1 1 12.9 1 A12 12 0 0 1 19 2.6" /></svg></button>{/if}
          <button class="open" onclick={() => openRow(t)} onpointerdown={e => holdDown(e, t._id)} onpointermove={holdMove}
            onpointerup={holdCancel} onpointercancel={holdCancel} onpointerleave={holdCancel} oncontextmenu={e => context(e, t._id)}>
            <span class="main">
              <span class="t"><span class="tt">{t.title}</span>{#if t.pinned}<span class="pin" aria-hidden="true">{@html I.pin}</span>{/if}{#if t.priority >= 2 && PRIORITY_LABEL[t.priority]}<span class="p-sr">, {PRIORITY_LABEL[t.priority].toLowerCase()} priority</span>{/if}{#if t.recurrence}<span class="rep" title={repeatsLabel(t)}>{@html I.repeat}</span>{/if}</span>
              {#if !g.name}<span class="st">{statusOf(t)}</span>{/if}
            </span>
            {#if pill}<span class="p-pill {pill.tone}">{pill.text}</span>{/if}
          </button>
        </div>
      {/if}
      </div>
    {/each}
  </div>
{:else}
  {#if filtered}<Empty title="Nothing matches" text="Try another filter or search." />{:else}<Empty title="No tasks yet" text="Tap + to add the first one." />{/if}
{/each}
{#if long.more(rows)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}

{#if selecting}
  <div class="bulkbar glass pop p-float" role="toolbar" aria-label="Selected tasks" in:fly={popIn} out:fly={popOut}>
    <button class="x" aria-label="Exit selection" onclick={exitSelecting}>{@html I.x}</button>
    <b>{selected.size} <span class="p-sr">selected</span></b>
    <div class="acts">
    <button onclick={() => (selected = allOn ? new Set() : new Set(rows.map(t => t._id)))}>{allOn ? 'None' : 'All'}</button>
    <button disabled={!selected.size} onclick={() => openBulk('status')}>Status</button>
    <button disabled={!selected.size} onclick={() => openBulk('prio')}>Priority</button>
    <button disabled={!selected.size} onclick={() => openBulk('tag')}>Tag</button>
    </div>
    <button class="x" disabled={!selected.size} onclick={() => openBulk('more')} aria-label="More for selected tasks">{@html I.more}</button>
  </div>
{/if}

{#if bulk}
  {#key bulkSession}
    <BulkSheet kind={bulk} {project} tasks={rows.filter(t => selected.has(t._id))}
      onclose={() => (bulk = null)} ondone={(v) => { if (v.clear) selected = new Set(); }} />
  {/key}
{/if}

{#if sorting}
  {#key sortSession}
    <Sheet bind:this={sortSheet} title="Sort by" onclose={() => (sorting = false)}>
      <Pick options={SORTS.map(s => ({ value: s, label: s }))} current={sort} onpick={(v) => pickSort(v)} />
      <div class="p-group">
        <button class="p-row" role="switch" aria-checked={pinnedFirst} onclick={togglePinned}><span class="p-k"><span>Pinned first</span></span><span class="p-sw" class:on={pinnedFirst}></span></button>
      </div>
    </Sheet>
  {/key}
{/if}

<style>
  .sfield { display: flex; align-items: center; gap: 8px; background: var(--surface); border-radius: 12px; padding: 0 4px 0 var(--p-in); margin: 0 0 var(--p-gap-m); min-height: 44px; color: var(--faint); box-shadow: var(--p-shadow); }
  .sfield input { flex: 1; min-width: 0; border: 0; outline: none; background: none; font: inherit; font-size: var(--p-fs-l); color: var(--text); }
  .sfield:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  .sx { width: 40px; height: 40px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--faint); cursor: pointer; }
  .sx :global(svg.i) { width: 17px; height: 17px; }
  .p-lab.gh { display: flex; gap: 6px; margin: var(--p-gap-l) var(--p-in) var(--p-gap-s); }
  .gh span { font-weight: 600; }
  .rows { background: var(--surface); border-radius: 14px; box-shadow: var(--p-shadow); overflow: hidden; }
  .rows + .rows { margin-top: 10px; }
  .row { position: relative; width: 100%; display: flex; align-items: center; gap: 12px; padding: 0 var(--p-in); min-height: 48px; font: inherit; font-size: var(--p-fs-m); color: var(--text); background: none; border: 0; text-align: left; transition: background var(--dur-hover) var(--ease-hover); -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }
  button.row { cursor: pointer; }
  /* From the text, as on the task screen: the circles stay one clear column. */
  .rw + .rw .row::before { content: ''; position: absolute; top: 0; right: 0; left: calc(var(--p-in) + var(--p-lead)); height: 1px; background: var(--line); }
  .row:active, .open:active { background: var(--col-bg); }
  .open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; align-self: stretch; font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 6px 0; }
  .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
  /* The marks sit after the title, outside what gets cut. */
  .t:has(> .tt) { display: flex; align-items: center; min-width: 0; }
  .tt { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  /* After the title, so every title starts at the same place. */
  .pin { flex-shrink: 0; color: var(--accent); display: inline-flex; vertical-align: -2px; margin-left: 5px; }
  .pin :global(svg.i) { width: 13px; height: 13px; }
  .rep { flex-shrink: 0; color: var(--faint); margin-left: 5px; display: inline-flex; vertical-align: -2px; }
  .rep :global(svg.i) { width: 13px; height: 13px; }
  .done .t { color: var(--faint); text-decoration: line-through; }
  .st { font-size: var(--p-fs-xs); color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 1px; }
  .chk, .box { width: 22px; height: 22px; flex-shrink: 0; position: relative; border: 2px solid var(--check-ring); background: none; padding: 0; cursor: pointer; }
  .chk { width: 18px; height: 18px; margin: 2px; border-width: 1.5px; border-radius: 50%; }
  .chk::before { content: ''; position: absolute; inset: -13px; }
  .chk::after { left: 4.75px; top: 1.5px; width: 4.5px; height: 9px; border-width: 0 1.75px 1.75px 0; }
  .box { border-radius: 7px; }
  .chk:not(.on):active { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  /* The fill and tick pop in (decelerate) and leave faster (accelerate);
     the base rule holds the leaving values. */
  .chk, .box { transition: background var(--dur-small-out) var(--ease-accelerate), border-color var(--dur-small-out) var(--ease-accelerate); }
  .chk::after, .box::after {
    content: ''; position: absolute; left: 6px; top: 2.5px; width: 5px; height: 10px;
    border: solid var(--on-accent); border-width: 0 2px 2px 0; transform: rotate(45deg) scale(.4); opacity: 0;
    transition: transform var(--dur-small-out) var(--ease-accelerate), opacity var(--dur-small-out) var(--ease-accelerate);
  }
  /* Priority shows as a faint tint of the ring only, never a fill: the rings
     stay calm and the colour is a hint, not a badge. */
  .chk.prio { border-color: color-mix(in srgb, var(--prio) 60%, var(--check-ring)); }
  .chk.on, .picked .box { background: var(--accent); border-color: var(--accent); transition: background var(--dur-small) var(--ease-decelerate), border-color var(--dur-small) var(--ease-decelerate); }
  .chk.on::after, .picked .box::after { transform: rotate(45deg) scale(1); opacity: 1; transition: transform var(--dur-small) var(--ease-decelerate), opacity var(--dur-small) var(--ease-decelerate); }
  /* The fill and tick wait for the loop (phone.css .p-loop) to close. */
  .chk.on, .chk.on::after { transition-delay: var(--dur-large); }
  .row.picked { background: var(--sel-fill); }
  .row.picked:active { background: color-mix(in srgb, var(--text) 12%, transparent); }
  /* In the tab menu's place, and its shape. */
  .bulkbar {
    position: absolute; left: 12px; right: 12px; bottom: var(--menu-y); z-index: 11; box-sizing: border-box; max-width: 440px; height: var(--menu-h); margin-inline: auto;
    display: flex; align-items: center; gap: 2px; padding: 0 8px; border-radius: calc(var(--menu-h) / 2);
    background: var(--glass-solid); color: var(--text);
  }
  .bulkbar b { font-size: var(--p-fs-m); margin-right: auto; padding-left: 2px; white-space: nowrap; }
  /* With large text these scroll; leaving and Archive/Delete always show. */
  .bulkbar .acts { display: flex; align-items: center; gap: 2px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .bulkbar .acts::-webkit-scrollbar { display: none; }
  .bulkbar .acts button { flex-shrink: 0; white-space: nowrap; }
  .bulkbar button { font: inherit; font-size: var(--p-fs-s); font-weight: 600; color: inherit; background: none; border: 0; padding: 0 9px; min-height: 44px; border-radius: 22px; cursor: pointer; }
  .bulkbar .x { width: 44px; flex-shrink: 0; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 50%; }
  .bulkbar .x :global(svg.i) { width: 18px; height: 18px; }
  .bulkbar button:disabled { opacity: .45; cursor: default; }
  .bulkbar button:active { background: var(--press); }
</style>
