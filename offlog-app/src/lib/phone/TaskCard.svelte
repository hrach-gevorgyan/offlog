<script lang="ts">
  import { watch } from '../watch.svelte';
  import { PRIORITY_COLOR, PRIORITY_LABEL } from '../constants';
  // A task row in a cross-project list. Tap opens the task; hold (or
  // right-click) asks the parent for the card menu when `menu` is set.
  import { soften } from '../tagColors';
  import { onDestroy } from 'svelte';
  import type { TaskDoc } from '../types';
  import { projects, spaces } from '../store';
  import { holdTipOnTap, holdUsed } from './holdTip';
  import { hapticDragStart } from '../haptics';
  import { duePill } from './format';
  import { today } from '../today';
  import { I } from './icons';
  import { toggleDone, canFinish } from './project/actions';

  interface Props {
    task: TaskDoc & { project_name?: string };
    // The date the surrounding section stands for; a date repeating it is hidden.
    sectionDate?: string | null;
    menu?: boolean;
    // A long list of tasks: less padding, more on one screen.
    slim?: boolean;
    // A row inside someone else's card.
    flat?: boolean;
    // A repeating task already finished today (Focus): shown done, not finished again.
    finished?: boolean;
    // Search text to mark in the title.
    highlight?: string;
    // A line under the title saying where a search matched: the matched text
    // with its hit marked, or just the place ("Matched in steps").
    note?: { pre: string; hit?: string; post?: string } | null;
    onopen?: (detail: TaskDoc) => void;
    onchanged?: () => void;
    onmenu?: (detail: TaskDoc) => void;
  }

  let {
    task,
    sectionDate = null,
    menu = false,
    slim = false,
    flat = false,
    finished = false,
    highlight = '',
    note = null,
    onopen,
    onchanged,
    onmenu
  }: Props = $props();

  function split(t: string, q: string): [string, string, string] | null {
    const i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
    return i < 0 ? null : [t.slice(0, i), t.slice(i, i + q.length), t.slice(i + q.length)];
  }
  let busy = $state(false);
  // The check fills on the tap, before the write lands; a fresh task from
  // the list (or a failed write) puts it back to the real state.
  let pending = $state<boolean | null>(null);
  function settle(_t: TaskDoc) { pending = null; }

  // The project list's path, so haptic, toast, Undo and errors match it.
  async function finish() {
    if (!project || busy || finished) return;
    busy = true;
    pending = !done;
    try {
      if (await toggleDone(task, project)) onchanged?.();
      else pending = null;
    } finally {
      busy = false;
    }
  }

  // Long press: a held pointer that hasn't moved opens the menu, and the
  // click that follows the release is swallowed so it doesn't also open the task.
  const HOLD_MS = 480;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false, sx = 0, sy = 0;
  function down(e: PointerEvent) {
    if (!menu) return;
    held = false; sx = e.clientX; sy = e.clientY;
    clearTimeout(timer);
    timer = setTimeout(() => { held = true; hapticDragStart(); holdUsed(); onmenu?.(task); }, HOLD_MS);
  }
  function move(e: PointerEvent) { if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 8) clearTimeout(timer); }
  function cancel() { clearTimeout(timer); }
  function click() { if (held) { held = false; return; } if (menu) holdTipOnTap(); onopen?.(task); }
  function context(e: MouseEvent) {
    if (!menu) return;
    e.preventDefault();
    if (held) return; // the hold already opened it
    clearTimeout(timer);
    holdUsed();
    onmenu?.(task);
  }
  onDestroy(() => clearTimeout(timer));
  let project = $derived($projects.find(p => p._id === task.project_id));
  let space = $derived($spaces.find(s => s._id === task.space_id));
  let done = $derived(finished || !!project && task.column_id === project.columns.at(-1)?.id);
  let pill = $derived(task.due_date === sectionDate ? null : duePill(task.due_date, done, $today));
  let steps = $derived(task.checklist ?? []);
  let hit = $derived(split(task.title, highlight.trim()));
  let shown = $derived(pending ?? done);
  watch(() => task, () => settle(task));
</script>

<div class="card" class:slim class:flat class:done>
  {#if project && canFinish(project)}<button class="chk" class:prio={task.priority >= 2 && !!PRIORITY_COLOR[task.priority]} style:--prio={task.priority >= 2 ? PRIORITY_COLOR[task.priority] ?? null : null} class:on={shown} onclick={finish} aria-label="{done ? 'Mark not done' : 'Finish'}: {task.title}" disabled={busy}><svg class="p-loop" viewBox="0 0 26 26" aria-hidden="true"><path pathLength="1" d="M13 1 A12 12 0 1 1 12.9 1 A12 12 0 0 1 19 2.6" /></svg></button>{/if}
  <button class="g" onclick={click} onpointerdown={down} onpointermove={move} onpointerup={cancel} onpointercancel={cancel} onpointerleave={cancel} oncontextmenu={context}>
    <span class="t">{#if hit}{hit[0]}<mark>{hit[1]}</mark>{hit[2]}{:else}{task.title}{/if}{#if task.priority >= 2 && PRIORITY_LABEL[task.priority]}<span class="p-sr">, {PRIORITY_LABEL[task.priority].toLowerCase()} priority</span>{/if}</span>
    <span class="s">
      <span class="pn">{#if space}<span class="dot" style="background:{soften(space.color)}"></span>{/if}{task.project_name ?? project?.name ?? ''}</span>
      {#if task.recurrence}<span class="ic">· {@html I.repeat}</span>{/if}
      {#if steps.length}<span>· {steps.filter(s => s.done).length}/{steps.length}</span>{/if}
    </span>
    {#if note}<span class="n" class:where={!note.hit}>{note.pre}{#if note.hit}<mark>{note.hit}</mark>{note.post}{/if}</span>{/if}
  </button>
  {#if pill}<span class="pill {pill.tone}">{pill.text}</span>{/if}
</div>

<style>
  .card {
    position: relative; overflow: hidden; display: flex; align-items: center; gap: 12px;
    background: var(--surface); border-radius: 12px; padding: var(--p-in); margin-bottom: var(--p-gap-s);
    box-shadow: var(--p-shadow);
    transition: transform var(--dur-hover) var(--ease-hover);
    -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;
  }
  .card.slim { padding-block: 11px; }
  @media (orientation: landscape) and (max-height: 500px) { .card, .card.slim { padding-block: 9px; } }
  .card.flat { background: none; box-shadow: none; border-radius: 0; margin: 0; padding: 10px 0; }
  .card:active { transform: scale(.98); }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
  .g { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .t { font-size: var(--p-fs-l); font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .s { font-size: var(--p-fs-s); color: var(--faint); margin-top: 3px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  /* The space dot stays with the project name when the line wraps. */
  .pn { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .n { font-size: var(--p-fs-xs); color: var(--muted); margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .n.where { color: var(--accent); font-weight: 600; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .ic :global(svg) { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 1.8; vertical-align: -2px; }
  mark { background: color-mix(in srgb, var(--accent) 22%, transparent); color: inherit; border-radius: 3px; }
  .done .t { color: var(--faint); text-decoration: line-through; }
  .chk {
    width: 18px; height: 18px; margin: 2px; border-radius: 50%; flex-shrink: 0; position: relative;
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
  /* The date as text, like a card footer: Today accent, overdue red. */
  .pill { font-size: var(--p-fs-s); font-weight: 600; color: var(--muted); white-space: nowrap; }
  .pill.today { color: var(--accent-ink); }
  .pill.late { color: var(--overdue-ink); }
</style>
