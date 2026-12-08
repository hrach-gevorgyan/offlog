<script lang="ts">
  import { watch } from '../../watch.svelte';
  import { PRIORITY_COLOR, PRIORITY_LABEL } from '../../constants';
  // A card inside a project: date, steps, tags and markers under the title.
  // Tap opens the task; hold (or right-click) asks the parent for the card menu.
  import { onDestroy } from 'svelte';
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { resolveTagColor, soften } from '../../tagColors';
  import { holdTipOnTap, holdUsed } from '../holdTip';
  import { hapticDragStart } from '../../haptics';
  import { toggleDone, canFinish } from './actions';
  import { duePill } from '../format';
  import { today } from '../../today';
  import { I } from '../icons';

  interface Props {
    task: TaskDoc;
    project: ProjectDoc;
    blocked?: boolean;
    related?: boolean;
    tagColors?: Record<string, string>;
    onopen?: (detail: TaskDoc) => void;
    onmenu?: (detail: TaskDoc) => void;
  }

  let {
    task,
    project,
    blocked = false,
    related = false,
    tagColors = {},
    onopen,
    onmenu
  }: Props = $props();

  let busy = $state(false);
  // The check fills on the tap, before the write lands; the task coming
  // back from the store puts it to the real state.
  let pending = $state<boolean | null>(null);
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
    timer = setTimeout(() => { held = true; hapticDragStart(); holdUsed(); onmenu?.(task); }, HOLD_MS);
  }
  function move(e: PointerEvent) { if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 8) clearTimeout(timer); }
  function cancel() { clearTimeout(timer); }
  function click() { if (held) { held = false; return; } holdTipOnTap(); onopen?.(task); }
  function context(e: MouseEvent) {
    e.preventDefault();
    if (held) return; // the hold already opened it
    clearTimeout(timer);
    holdUsed();
    onmenu?.(task);
  }
  onDestroy(() => clearTimeout(timer));
  let done = $derived(task.column_id === project.columns.at(-1)?.id);
  let pill = $derived(duePill(task.due_date, done, $today));
  let steps = $derived(task.checklist ?? []);
  let stepsDone = $derived(steps.filter(s => s.done).length);
  let files = $derived(task.attachments?.length ?? 0);
  let shown = $derived(pending ?? done);
  watch(() => task, () => settle(task));
</script>

<div class="card" class:done>
  {#if canFinish(project)}<button class="chk" class:prio={task.priority >= 2 && !!PRIORITY_COLOR[task.priority]} style:--prio={task.priority >= 2 ? PRIORITY_COLOR[task.priority] ?? null : null} class:on={shown} onclick={finish} aria-label="{done ? 'Mark not done' : 'Finish'}: {task.title}" disabled={busy}><svg class="p-loop" viewBox="0 0 26 26" aria-hidden="true"><path pathLength="1" d="M13 1 A12 12 0 1 1 12.9 1 A12 12 0 0 1 19 2.6" /></svg></button>{/if}
  <button class="g" onclick={click} onpointerdown={down} onpointermove={move} onpointerup={cancel} onpointercancel={cancel} onpointerleave={cancel} oncontextmenu={context}>
    <span class="t">{task.title}{#if task.priority >= 2 && PRIORITY_LABEL[task.priority]}<span class="p-sr">, {PRIORITY_LABEL[task.priority].toLowerCase()} priority</span>{/if}</span>
    <!-- One line, fixed order on every card: pin, date, tags, then steps,
         repeat, links, files, blocked. -->
    {#if task.pinned || pill || task.tags.length || steps.length || blocked || related || files || task.recurrence}
      <span class="meta">
        {#if task.pinned}<span class="pin" role="img" aria-label="Pinned">{@html I.pin}</span>{/if}
        {#if pill}<span class="due {pill.tone}">{pill.text}</span>{/if}
        {#each task.tags as tag}
          {@const c = soften(resolveTagColor(tag, tagColors))}
          <span class="tag"><i style:background={c}></i>{tag}</span>
        {/each}
        {#if steps.length}<span class="mk">{@html I.steps}{stepsDone}/{steps.length}</span>{/if}
        {#if task.recurrence}<span class="mk" title="Repeats {task.recurrence}">{@html I.repeat}</span>{/if}
        {#if related}<span class="mk" title="Has related tasks">{@html I.link}</span>{/if}
        {#if files}<span class="mk" title="{files} attached">{@html I.clip}{files}</span>{/if}
        {#if blocked}<span class="mk blk">{@html I.block}Blocked</span>{/if}
      </span>
    {/if}
  </button>
</div>

<style>
  .card {
    position: relative; overflow: hidden; display: flex; align-items: flex-start; gap: 12px;
    background: var(--surface); border-radius: 12px; padding: 13px var(--p-in); margin-bottom: var(--p-gap-s);
    box-shadow: var(--p-shadow);
    transition: transform var(--dur-hover) var(--ease-hover);
    -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;
  }
  @media (orientation: landscape) and (max-height: 500px) { .card { padding: 10px 12px; gap: 10px; } }
  .card:active { transform: scale(.98); }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
  .g { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .t { font-size: var(--p-fs-l); font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 12px; margin-top: 3px; font-size: var(--p-fs-s); color: var(--faint); }
  .meta :global(svg.i) { width: 13px; height: 13px; }
  .tag, .mk { display: inline-flex; align-items: center; gap: 5px; }
  .tag i { width: 6px; height: 6px; border-radius: 50%; display: block; }
  .pin { color: var(--accent); display: inline-flex; margin-right: -4px; }
  .due.late { color: var(--overdue-ink); font-weight: 600; }
  /* Colour is for Overdue only; Today is bold text, as in List. */
  .due.today { color: var(--text); font-weight: 700; }
  .mk.blk { color: var(--overdue-ink); font-weight: 600; }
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
