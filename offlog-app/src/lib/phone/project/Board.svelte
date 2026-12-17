<script lang="ts">
  import { watch } from '../../watch.svelte';
  import { haptic } from '../../haptics';
  // One status at a time: pills on top, that status's cards below. A
  // sideways drag over the cards pulls the pane along and, let go far or
  // fast enough, pages to the next or previous status.
  import { tick } from 'svelte';
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { paneIn, paneOut, collapseIn, collapseOut } from '../../motion';
  import { prefersReducedMotion } from '../../theme';
  import { leaves, returns } from '../rowMotion';
  import { actions } from '../nav';
  import { columnTasks } from '../../shared/cardOrder';
  import { Grows } from '../../shared/grows.svelte';
  import { I } from '../icons';
  import { sideways } from '../sideways';
  import BoardCard from './BoardCard.svelte';

  interface Props {
    project: ProjectDoc;
    tasks: TaskDoc[];
    ci?: number;
    blockedIds?: any;
    relatedIds?: any;
    tagColors?: Record<string, string>;
    // A filter is on: an empty status then says where the matches are.
    filtered?: boolean;
    onopen?: (detail: TaskDoc) => void;
    onmenu?: (detail: TaskDoc) => void;
  }

  let {
    project,
    tasks,
    ci = $bindable(0),
    blockedIds = new Set<string>(),
    relatedIds = new Set<string>(),
    tagColors = {},
    filtered = false,
    onopen,
    onmenu
  }: Props = $props();

  let cols = $derived(project.columns);
  watch(() => [ci, cols], () => { if (ci > cols.length - 1) ci = Math.max(0, cols.length - 1); });
  const long = new Grows();
  watch(() => ci, () => long.restart());
  let col = $derived(cols[ci]);
  let shown = $derived(col ? columnTasks(tasks, col.id, cols) : []);
  let counts = $derived(Object.fromEntries(cols.map(c => [c.id, columnTasks(tasks, c.id, cols).length])));
  // Adding to the last status would create a task that is already finished.
  let lastPane = $derived(cols.length > 1 && ci === cols.length - 1);

  // The screen's side padding: a leaving pane travels this much further to
  // clear the screen edge.
  const GAP = 16;
  // dir and from are read by both panes' transitions when the key changes:
  // the side of travel, and where the drag left the panes.
  let dir = $state(0), from = $state(0);
  let pills = $state<HTMLDivElement>()!;
  const showPill = (smooth: boolean) =>
    pills?.querySelector('.on')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest', behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
  // Overflow cue: the row's far edge fades while more pills sit past it.
  let fadeEnd = $state(false);
  function updateFade() { fadeEnd = !!pills && pills.scrollLeft + pills.clientWidth < pills.scrollWidth - 1; }
  // The row comes and goes as the phone turns, so it is watched from its own mount.
  function watchPills(node: HTMLElement) {
    showPill(false); updateFade();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateFade);
    ro?.observe(node);
    return { destroy: () => ro?.disconnect() };
  }
  async function go(i: number, at = 0) {
    if (i < 0 || i >= cols.length || i === ci) return;
    dir = i > ci ? 1 : -1;
    from = at;
    dx = 0;
    ci = i;
    await tick();
    showPill(true);
  }

  // The axis is decided once the finger has moved 10px; a vertical one is
  // left to the page scroll. Touches starting in the system back-gesture
  // zone at either screen edge are ignored.
  const EDGE = 24, SLOP = 10;
  let body = $state<HTMLDivElement>()!;
  let sx = 0, sy = 0, st = 0, dx = $state(0);
  let axis: 'x' | 'y' | null = $state(null), tracking = false;
  let dragging = $derived(axis === 'x');
  function touchStart(e: TouchEvent) {
    const t = e.touches[0];
    tracking = e.touches.length === 1 && t.clientX >= EDGE && t.clientX <= window.innerWidth - EDGE;
    sx = t.clientX; sy = t.clientY; st = Date.now(); axis = null; dx = 0;
  }
  // Past either end the pane gives a third of the finger's travel.
  const resist = (d: number) => ((d > 0 && ci === 0) || (d < 0 && ci === cols.length - 1) ? d / 3 : d);
  function touchMove(e: TouchEvent) {
    if (!tracking) return;
    const t = e.touches[0];
    const mx = t.clientX - sx, my = t.clientY - sy;
    if (!axis) {
      if (Math.abs(mx) < SLOP && Math.abs(my) < SLOP) return;
      axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
    }
    if (axis !== 'x') return;
    dx = resist(mx);
    // Passing the point where letting go turns to the next status is felt
    // once each way; touchEnd uses the same distance.
    const w = body?.clientWidth ?? 0, next = ci + (mx < 0 ? 1 : -1);
    const over = w > 0 && Math.abs(mx) >= w * 0.35 && next >= 0 && next < cols.length;
    if (over !== overEdge) { overEdge = over; haptic(over ? 'edge' : 'unedge'); }
  }
  let overEdge = false;
  function touchEnd(e: TouchEvent) {
    if (!tracking) return;
    tracking = false;
    overEdge = false;
    const t = e.changedTouches[0];
    const mx = t.clientX - sx, my = t.clientY - sy;
    if (!axis && Math.abs(mx) > Math.abs(my)) axis = 'x';
    const was = axis;
    axis = null;
    if (was !== 'x') { dx = 0; return; }
    // Far enough on its own, or a quick flick.
    const w = body?.clientWidth ?? 0;
    const far = w > 0 && Math.abs(mx) >= w * 0.35;
    const flick = Math.abs(mx) >= 60 && Date.now() - st < 600;
    const next = ci + (mx < 0 ? 1 : -1);
    if ((far || flick) && next >= 0 && next < cols.length) go(next, dx);
    else dx = 0;
  }
  function touchCancel() { tracking = false; axis = null; dx = 0; overEdge = false; }
  // Turning the phone swaps the swipe area for the side-by-side view mid-swipe: its touchend never comes.
  watch(() => $sideways, touchCancel);
</script>

{#if $sideways}
<!-- The one view that gains from width: every status side by side. -->
<div class="cols">
  {#each cols as c (c.id)}
    {@const own = columnTasks(tasks, c.id, cols)}
    <section aria-label={c.name}>
      <h2>{c.name} <i>{counts[c.id]}</i></h2>
      {#each long.of(own) as t (t._id)}
        <div in:collapseIn={{ on: returns(t._id) }} out:collapseOut={{ on: leaves(t._id) }}>
          <BoardCard task={t} {project} {tagColors} blocked={blockedIds.has(t._id)} related={relatedIds.has(t._id)}
            onopen={() => onopen?.(t)} onmenu={() => onmenu?.(t)} />
        </div>
      {/each}
      {#if long.more(own)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}
    </section>
  {/each}
</div>
{#if filtered && !tasks.length}<div class="empty"><p>No tasks match the filter.</p></div>{/if}
{:else}
<div class="pills" class:fade-end={fadeEnd} bind:this={pills} use:watchPills onscroll={updateFade} role="tablist" aria-label="Statuses">
  {#each cols as c, i (c.id)}
    <button role="tab" aria-selected={i === ci} class:on={i === ci} onclick={() => go(i)}>{c.name} <i>{counts[c.id]}</i></button>
  {/each}
</div>

<div class="body" bind:this={body} ontouchstart={touchStart} ontouchmove={touchMove} ontouchend={touchEnd} ontouchcancel={touchCancel}
  role="tabpanel" tabindex="-1" aria-label={col?.name}>
  {#if col}
    <div class="track">
      {#key col.id}
        <div class="pane" class:dragging style:transform={dx ? `translateX(${dx}px)` : null}
          in:paneIn={{ dir, from, gap: GAP }} out:paneOut={{ dir, from, gap: GAP }}>
          {#each long.of(shown) as t (t._id)}
            <div in:collapseIn={{ on: returns(t._id) }} out:collapseOut={{ on: leaves(t._id) }}>
              <BoardCard task={t} {project} {tagColors} blocked={blockedIds.has(t._id)} related={relatedIds.has(t._id)}
                onopen={() => onopen?.(t)} onmenu={() => onmenu?.(t)} />
            </div>
          {:else}
            <div class="empty">
              {#if filtered}
                <p>{tasks.length ? `No matches here: ${tasks.length} in other status${tasks.length === 1 ? '' : 'es'}.` : 'No tasks match the filter.'}</p>
              {:else if lastPane}
                <p class="hint"><span class="tick">{@html I.check}</span>Tick a task to finish it.</p>
              {:else}
                <p>Nothing in {col.name}.</p>
                <button class="p-tbtn" onclick={() => actions.quickAdd()}>Add task</button>
              {/if}
            </div>
          {/each}
          {#if long.more(shown)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}
        </div>
      {/key}
    </div>
  {/if}
</div>
{/if}

<style>
  /* Block padding: room inside the scroll clip for the selected pill's glow. */
  .pills { display: flex; gap: 6px; margin: -8px calc(-1 * var(--p-edge)) var(--p-gap-s); padding: 8px var(--p-edge); overflow-x: auto; scrollbar-width: none; }
  .pills::-webkit-scrollbar { display: none; }
  .pills.fade-end {
    -webkit-mask-image: linear-gradient(to right, black calc(100% - 56px), transparent);
    mask-image: linear-gradient(to right, black calc(100% - 56px), transparent);
  }
  .pills button {
    position: relative; flex-shrink: 0; display: flex; align-items: center; gap: 6px; padding: 8px var(--p-in); min-height: 36px; border-radius: 999px; border: 0; cursor: pointer;
    font: inherit; font-size: var(--p-fs-s); font-weight: 600; background: none; color: var(--muted);
    box-shadow: inset 0 0 0 1px var(--glass-edge);
    transition: background var(--dur-small) var(--ease-standard), color var(--dur-small) var(--ease-standard);
  }
  .pills button::before { content: ''; position: absolute; left: 0; right: 0; top: -4px; bottom: -4px; }
  .pills button.on { background: var(--p-on); color: var(--text); box-shadow: var(--sel-ring); }
  .pills button:not(.on):active { background: var(--col-bg); }
  .pills i { font-style: normal; font-size: var(--p-fs-xs); }
  /* pan-y: the browser keeps vertical scrolling, horizontal moves come here. */
  .body { min-height: 45vh; touch-action: pan-y; }
  /* Both panes share one cell while one leaves and the next arrives. */
  .track { display: grid; }
  .pane { grid-area: 1 / 1; min-width: 0; transition: transform var(--dur-medium) var(--ease-standard); }
  .pane.dragging { transition: none; }
  .empty { text-align: center; color: var(--faint); padding: 28px 0 8px; font-size: var(--p-fs-m); }
  .empty p { margin: 0 0 6px; }
  .hint { display: flex; align-items: center; justify-content: center; gap: 8px; }
  .tick { width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--success) 22%, transparent); color: var(--text); }
  .tick :global(svg.i) { width: 14px; height: 14px; }
  /* Runs to the screen's right edge, so a cut-off column says there is more. */
  .cols { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(212px, 1fr); gap: 12px; margin: 0 calc(-1 * var(--p-edge)) 0 calc(-1 * var(--p-edge)); padding: 0 var(--p-edge) 6px var(--p-edge); overflow-x: auto; scroll-snap-type: x proximity; scroll-padding-inline: var(--p-edge); scrollbar-width: none; }
  .cols::-webkit-scrollbar { display: none; }
  .cols section { min-width: 0; scroll-snap-align: start; }
  .cols h2 { margin: 0; padding: 2px 4px 8px; font-size: var(--p-fs-s); font-weight: 600; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cols h2 i { font-style: normal; font-size: var(--p-fs-xs); }
</style>
