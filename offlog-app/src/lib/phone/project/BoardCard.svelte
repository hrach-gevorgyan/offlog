<script lang="ts">
  import { PRIORITY_COLOR, PRIORITY_LABEL } from '../../constants';
  // A card inside a project: date, steps, tags and markers under the title.
  // Tap opens the task; hold (or right-click) asks the parent for the card menu.
  import { createEventDispatcher, onDestroy } from 'svelte';
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { resolveTagColor, soften } from '../../tagColors';
  import { holdTipOnTap, holdUsed } from '../holdTip';
  import { hapticDragStart } from '../../haptics';
  import { toggleDone, canFinish } from './actions';
  import { duePill } from '../format';
  import { today } from '../../today';
  import { I } from '../icons';

  export let task: TaskDoc;
  export let project: ProjectDoc;
  export let blocked = false;
  export let related = false;
  export let tagColors: Record<string, string> = {};

  const dispatch = createEventDispatcher<{ open: TaskDoc; menu: TaskDoc }>();

  $: done = task.column_id === project.columns.at(-1)?.id;
  $: pill = duePill(task.due_date, done, $today);
  $: steps = task.checklist ?? [];
  $: stepsDone = steps.filter(s => s.done).length;
  $: files = task.attachments?.length ?? 0;
  let busy = false;
  // The check fills on the tap, before the write lands; the task coming
  // back from the store puts it to the real state.
  let pending: boolean | null = null;
  $: shown = pending ?? done;
  $: settle(task);
  function settle(_t: TaskDoc) { pending = null; }

  async function finish() {
    if (busy) return;
    busy = true;
    pending = !done;
    try { if (!(await toggleDone(task, project))) pending = null; } finally { busy = false; }
  }

  // Long press: a held pointer that hasn't moved opens the menu, and the
  // click that follows the release is swallowed so it doesn't also open the task.
  const HOLD_MS = 480;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false, sx = 0, sy = 0;
  function down(e: PointerEvent) {
    held = false; sx = e.clientX; sy = e.clientY;
    clearTimeout(timer);
    timer = setTimeout(() => { held = true; hapticDragStart(); holdUsed(); dispatch('menu', task); }, HOLD_MS);
  }
  function move(e: PointerEvent) { if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 8) clearTimeout(timer); }
  function cancel() { clearTimeout(timer); }
  function click() { if (held) { held = false; return; } holdTipOnTap(); dispatch('open', task); }
  function context(e: MouseEvent) {
    e.preventDefault();
    if (held) return; // the hold already opened it
    clearTimeout(timer);
    holdUsed();
    dispatch('menu', task);
  }
  onDestroy(() => clearTimeout(timer));
</script>

<div class="card" class:done>
  {#if canFinish(project)}<button class="chk" class:prio={task.priority >= 2 && !!PRIORITY_COLOR[task.priority]} style:--prio={task.priority >= 2 ? PRIORITY_COLOR[task.priority] ?? null : null} class:on={shown} on:click={finish} aria-label="{done ? 'Mark not done' : 'Finish'}: {task.title}" disabled={busy}><svg class="p-loop" viewBox="0 0 26 26" aria-hidden="true"><path pathLength="1" d="M13 1 A12 12 0 1 1 12.9 1 A12 12 0 0 1 19 2.6" /></svg></button>{/if}
  <button class="g" on:click={click} on:pointerdown={down} on:pointermove={move} on:pointerup={cancel} on:pointercancel={cancel} on:pointerleave={cancel} on:contextmenu={context}>
    <span class="t">{task.title}{#if task.priority >= 2 && PRIORITY_LABEL[task.priority]}<span class="p-sr">, {PRIORITY_LABEL[task.priority].toLowerCase()} priority</span>{/if}</span>
    {#if task.tags.length}
      <span class="tags">
        {#each task.tags as tag}
          {@const c = soften(resolveTagColor(tag, tagColors))}
          <span class="tag"><i style:background={c}></i>{tag}</span>
        {/each}
      </span>
    {/if}
    <!-- Fixed order, every card: pin · date on the left; steps, repeat,
         links, files, blocked on the right. -->
    {#if task.pinned || pill || steps.length || blocked || related || files || task.recurrence}
      <span class="foot">
        {#if task.pinned}<span class="pin" role="img" aria-label="Pinned">{@html I.pin}</span>{/if}
        {#if pill}<span class="due {pill.tone}">{@html I.date}{pill.text}</span>{/if}
        <span class="marks">
          {#if steps.length}<span class="mk">{@html I.steps}{stepsDone}/{steps.length}</span>{/if}
          {#if task.recurrence}<span class="mk" title="Repeats {task.recurrence}">{@html I.repeat}</span>{/if}
          {#if related}<span class="mk" title="Has related tasks">{@html I.link}</span>{/if}
          {#if files}<span class="mk" title="{files} attached">{@html I.clip}{files}</span>{/if}
          {#if blocked}<span class="mk blk">{@html I.block}Blocked</span>{/if}
        </span>
      </span>
    {/if}
  </button>
</div>

<style>
  .card {
    position: relative; overflow: hidden; display: flex; align-items: flex-start; gap: 12px;
    background: var(--surface); border-radius: 12px; padding: var(--p-in); margin-bottom: var(--p-gap-s);
    box-shadow: var(--p-shadow);
    transition: transform var(--dur-hover) var(--ease-hover);
    -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;
  }
  .card:active { transform: scale(.98); }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
  .g { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .t { font-size: var(--p-fs-l); font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .tags { display: flex; flex-wrap: wrap; gap: 3px 12px; margin-top: 5px; }
  .tag { display: inline-flex; align-items: center; gap: 5px; font-size: var(--p-fs-s); color: var(--muted); }
  .tag i { width: 6px; height: 6px; border-radius: 50%; display: block; }
  /* The footer runs under the title column, from the ring's right to the card's edge. */
  .foot {
    display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
    margin: 10px calc(-1 * var(--p-in)) calc(-1 * var(--p-in)) 0; padding: 8px var(--p-in) 9px 0;
    border-top: 1px solid color-mix(in srgb, var(--text) 7%, transparent);
    font-size: var(--p-fs-xs); color: var(--faint);
  }
  .foot :global(svg.i) { width: 13px; height: 13px; }
  .pin { color: var(--accent); display: inline-flex; }
  .due { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: var(--muted); }
  .due.late { color: var(--overdue-ink); }
  /* Colour is for Overdue only; Today is bold text, as in List. */
  .due.today { color: var(--text); }
  .marks { margin-left: auto; display: inline-flex; align-items: center; gap: 10px; }
  .mk { display: inline-flex; align-items: center; gap: 6px; font-size: var(--p-fs-xs); font-weight: 600; color: var(--faint); }
  .mk :global(svg.i) { width: 13px; height: 13px; }
  .mk.blk { color: var(--overdue-ink); }
  .done .t { color: var(--faint); text-decoration: line-through; }
  .done { opacity: .75; }
  .chk {
    width: 18px; height: 18px; border-radius: 50%; flex-shrink: 0; position: relative; margin: 3px 2px 2px;
    border: 1.5px solid var(--check-ring);
  }
  .chk::before { content: ''; position: absolute; inset: -13px; }
  .chk:not(.on):active { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  /* The fill and tick pop in on finishing (decelerate) and leave faster
     (accelerate); the base rule holds the leaving values. */
  .chk { transition: background var(--dur-small-out) var(--ease-accelerate), border-color var(--dur-small-out) var(--ease-accelerate); }
  .chk::after {
    content: ''; position: absolute; left: 4.75px; top: 1.5px; width: 4.5px; height: 9px;
    border: solid var(--on-accent); border-width: 0 1.75px 1.75px 0; transform: rotate(45deg) scale(.4); opacity: 0;
    transition: transform var(--dur-small-out) var(--ease-accelerate), opacity var(--dur-small-out) var(--ease-accelerate);
  }
  /* Priority shows as a faint tint of the ring only, never a fill: the rings
     stay calm and the colour is a hint, not a badge. */
  .chk.prio { border-color: color-mix(in srgb, var(--prio) 60%, var(--check-ring)); }
  .chk.on { background: var(--accent); border-color: var(--accent); transition: background var(--dur-small) var(--ease-decelerate), border-color var(--dur-small) var(--ease-decelerate); }
  .chk.on::after { transform: rotate(45deg) scale(1); opacity: 1; transition: transform var(--dur-small) var(--ease-decelerate), opacity var(--dur-small) var(--ease-decelerate); }
  /* The fill and tick wait for the loop (phone.css .p-loop) to close. */
  .chk.on, .chk.on::after { transition-delay: var(--dur-large); }
</style>
