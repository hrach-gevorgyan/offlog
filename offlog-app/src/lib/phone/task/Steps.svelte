<script lang="ts">
  import { nonpassive } from '../../touch';
  // A task's checklist, flat. The circle ticks a step; its text opens it for
  // editing; holding the text and dragging moves it (Alt+↑/↓ from a keyboard).
  import { tick, onDestroy } from 'svelte';
  import { watch } from '../../watch.svelte';
  import { findDuplicateChecklistItems } from '../../utils';
  import { dropIndex, moveItem, findStep, saveStepEdit, type OpenStep } from '../../shared/stepOrder';
  import { haptic } from '../../haptics';
  import { I } from '../icons';

  type Step = { text: string; done: boolean };
  interface Props {
    items: Step[];
    onchange?: (detail: Step[]) => void;
  }

  let { items, onchange }: Props = $props();

  let draft = $state('');

  let doneCount = $derived(items.filter(s => s.done).length);
  let dupes = $derived(findDuplicateChecklistItems(items));

  function toggle(i: number) {
    haptic(items[i]?.done ? 'off' : 'on');
    onchange?.(items.map((s, j) => (j === i ? { ...s, done: !s.done } : s)));
  }
  function remove(i: number) { onchange?.(items.filter((_, j) => j !== i)); }
  function add() {
    const text = draft.trim();
    draft = '';
    if (text) onchange?.([...items, { text, done: false }]);
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); add(); }
  }

  // ── Edit in place ──
  let open = $state.raw<OpenStep | null>(null), editText = $state(''), editInput = $state<HTMLInputElement>();
  // The edited step's row now; if it went, the box stays where it was.
  let editing = $derived.by(() => {
    if (!open) return null;
    const i = findStep(items, open);
    return i >= 0 ? i : Math.min(open.at, items.length - 1);
  });
  // A row that moved is drawn anew; the cursor follows the box there.
  watch(() => editInput, () => { editInput?.focus(); });
  async function startEdit(i: number) {
    open = { ref: items[i], was: items[i].text, at: i }; editText = items[i].text;
    await tick();
    editInput?.focus();
  }
  // An emptied step keeps its old text; the × removes a step.
  function commitEdit() {
    if (!open) return;
    const next = saveStepEdit(items, open, editText.trim());
    open = null;
    if (next) onchange?.(next);
  }
  function onEditKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); open = null; }
  }

  // ── Reorder ──
  function move(from: number, to: number) {
    const next = moveItem(items, from, to);
    if (next) onchange?.(next);
  }
  function onLabelKey(e: KeyboardEvent, i: number) {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    move(i, i + (e.key === 'ArrowUp' ? -1 : 1));
  }

  // A hold starts a drag only if the finger stayed put; moving first is a
  // scroll. While dragging, the page must not scroll (touchmove below).
  const HOLD_MS = 400, SLOP = 8;
  let rows = $state<HTMLElement[]>([]);
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let start = { x: 0, y: 0 }, dragging = $state<number | null>(null), target = $state<number | null>(null), dragged = false;
  function onDown(e: PointerEvent, i: number) {
    dragged = false;
    start = { x: e.clientX, y: e.clientY };
    const el = e.currentTarget as HTMLElement, id = e.pointerId;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      if (items.length < 2) return;
      // The edit is saved before anything moves.
      commitEdit();
      dragging = i; target = i; dragged = true;
      try { el.setPointerCapture(id); } catch { /* the pointer already left */ }
      haptic('pickup');
    }, HOLD_MS);
  }
  function onMove(e: PointerEvent) {
    if (dragging === null) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP) clearTimeout(holdTimer);
      return;
    }
    fingerY = e.clientY;
    aim(dropIndex(rows, items.length, fingerY, dragging));
    if (!edgeFrame) edgeFrame = requestAnimationFrame(edgeScroll);
  }
  // A finger held near the top or bottom of the screen scrolls the list under
  // it, faster the closer it is to the edge.
  const EDGE = 64, EDGE_SPEED = 14;
  let fingerY = 0, edgeFrame = 0;
  function scrollerOf(el: HTMLElement | undefined): HTMLElement | null {
    for (let p = el?.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    return null;
  }
  function edgeScroll() {
    edgeFrame = 0;
    if (dragging === null) return;
    const box = scrollerOf(rows[dragging]);
    if (!box) return;
    const r = box.getBoundingClientRect();
    const into = fingerY < r.top + EDGE ? fingerY - (r.top + EDGE) : fingerY > r.bottom - EDGE ? fingerY - (r.bottom - EDGE) : 0;
    if (!into) return;
    box.scrollTop += Math.sign(into) * Math.ceil(EDGE_SPEED * Math.min(1, Math.abs(into) / EDGE));
    aim(dropIndex(rows, items.length, fingerY, dragging));
    edgeFrame = requestAnimationFrame(edgeScroll);
  }
  // Each new place the step would land on is felt as a small tick.
  function aim(next: number) {
    if (next !== target) haptic('slot');
    target = next;
  }
  function endDrag() {
    clearTimeout(holdTimer);
    cancelAnimationFrame(edgeFrame);
    edgeFrame = 0;
  }
  function onUp() {
    endDrag();
    if (dragging === null) return;
    const from = dragging, to = target ?? from;
    dragging = null; target = null;
    if (to !== from) { haptic('drop'); move(from, to); }
  }
  onDestroy(endDrag);
  // The system took the pointer (a call, a gesture): nothing moves.
  function onCancel() {
    endDrag();
    dragging = null; target = null;
  }
  // A finished drag is not also a tap that opens the editor.
  function onLabelClick(i: number) {
    if (dragged) { dragged = false; return; }
    startEdit(i);
  }
</script>

<div class="p-sec" role="heading" aria-level="2">Steps{#if items.length}<span class="p-n">{doneCount} of {items.length}</span>{/if}</div>
<div class="p-group">
  {#each items as s, i}
    <div class="step" class:done={s.done} class:lifted={dragging === i} class:gap-above={target === i && dragging !== null && dragging > i} class:gap-below={target === i && dragging !== null && dragging < i} bind:this={rows[i]}>
      <button class="tog" onclick={() => toggle(i)} aria-pressed={s.done} aria-label="{s.done ? 'Mark not done' : 'Mark done'}: {s.text}">
        <span class="chk" class:on={s.done}></span>
      </button>
      {#if editing === i}
        <input class="edit" bind:this={editInput} bind:value={editText} onkeydown={onEditKey} onblur={commitEdit} enterkeyhint="done" aria-label="Edit step" />
      {:else}
        <button class="lbl" aria-label="Edit step: {s.text}" title="Tap to edit, hold to move"
          onclick={() => onLabelClick(i)} onkeydown={e => onLabelKey(e, i)}
          onpointerdown={e => onDown(e, i)} onpointermove={onMove} onpointerup={onUp} onpointercancel={onCancel}
          {@attach nonpassive('touchmove', (e) => { if (dragging !== null) e.preventDefault(); })}
          oncontextmenu={(e) => e.preventDefault()}>{s.text}</button>
      {/if}
      <button class="x" onclick={() => remove(i)} aria-label="Remove step: {s.text}">{@html I.x}</button>
    </div>
  {/each}
  <div class="addrow" class:first={!items.length}>
    <span class="plus" aria-hidden="true">{@html I.plus}</span>
    <input class="add" bind:value={draft} onkeydown={onKey} onblur={add} placeholder="Add a step" enterkeyhint="done" aria-label="Add a step" />
  </div>
</div>
{#if dupes.length}<p class="p-say warn">Repeated step{dupes.length > 1 ? 's' : ''}: {dupes.join(', ')}</p>{/if}

<style>
  .step { display: flex; align-items: center; padding: 0 6px 0 0; transition: box-shadow var(--dur-small) var(--ease-decelerate); }
  .step + .step { background-image: linear-gradient(var(--line), var(--line)); background-size: calc(100% - 50px) 1px; background-position: 50px 0; background-repeat: no-repeat; }
  .tog { transition: background var(--dur-hover) var(--ease-hover); flex-shrink: 0; display: flex; align-items: center; padding: 12px 12px 12px 16px; min-height: var(--p-row); background: none; border: 0; cursor: pointer; }
  .tog:active, .lbl:active { background: var(--col-bg); }
  .lbl { transition: background var(--dur-hover) var(--ease-hover); flex: 1; min-width: 0; min-height: var(--p-row); padding: 12px 0; overflow-wrap: anywhere; font: inherit; font-size: var(--p-fs-l); color: var(--text); background: none; border: 0; text-align: left; cursor: pointer; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
  .edit { flex: 1; min-width: 0; min-height: var(--p-row); box-sizing: border-box; border: 0; background: none; color: var(--text); outline: none; font: inherit; font-size: var(--p-fs-l); padding: 12px 0; box-shadow: inset 0 -2px 0 var(--accent); }
  .done .lbl { color: var(--faint); text-decoration: line-through; }
  /* The step being moved lifts; a line marks where it will land. */
  .lifted { background: var(--surface); box-shadow: var(--elev-2); border-radius: 12px; position: relative; z-index: 1; }
  .gap-above { box-shadow: inset 0 2px 0 var(--accent); }
  .gap-below { box-shadow: inset 0 -2px 0 var(--accent); }
  .chk { width: 20px; height: 20px; border-radius: 50%; flex-shrink: 0; position: relative; box-sizing: border-box; border: 2px solid var(--check-ring); }
  /* The fill and tick pop in (decelerate) and leave faster (accelerate). */
  .chk { transition: background var(--dur-small-out) var(--ease-accelerate), border-color var(--dur-small-out) var(--ease-accelerate); }
  .chk::after { content: ''; position: absolute; left: 5px; top: 1.5px; width: 4.5px; height: 9px; border: solid var(--on-accent); border-width: 0 2px 2px 0; transform: rotate(45deg) scale(.4); opacity: 0; transition: transform var(--dur-small-out) var(--ease-accelerate), opacity var(--dur-small-out) var(--ease-accelerate); }
  .chk.on { background: var(--accent); border-color: var(--accent); transition: background var(--dur-small) var(--ease-decelerate), border-color var(--dur-small) var(--ease-decelerate); }
  .chk.on::after { transform: rotate(45deg) scale(1); opacity: 1; transition: transform var(--dur-small) var(--ease-decelerate), opacity var(--dur-small) var(--ease-decelerate); }
  .x { transition: background var(--dur-hover) var(--ease-hover); width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; color: var(--faint); border-radius: 50%; flex-shrink: 0; background: none; border: 0; padding: 0; cursor: pointer; }
  /* Small and faint, so the steps don't read as a column of buttons; the
     44px target stays. */
  .x { opacity: .7; }
  .x :global(svg.i) { width: 13px; height: 13px; }
  .x:active { background: var(--col-bg); }
  /* The + sits where a step's check circle does, so typed text lines up with the step labels. */
  .addrow { position: relative; background-image: linear-gradient(var(--line), var(--line)); background-size: calc(100% - 50px) 1px; background-position: 50px 0; background-repeat: no-repeat; }
  .addrow.first { background-image: none; }
  .plus { position: absolute; left: 16px; top: 50%; width: 20px; height: 20px; margin-top: -10px; display: flex; align-items: center; justify-content: center; color: var(--faint); pointer-events: none; }
  .plus :global(svg.i) { width: 18px; height: 18px; }
  .add { width: 100%; box-sizing: border-box; border: 0; background: none; color: var(--text); outline: none; font: inherit; font-size: var(--p-fs-l); padding: 13px 14px 13px 48px; }
  .add::placeholder { color: var(--faint); }
  /* The ring follows the group's rounded corners (its radius less the 1px edge);
     a square ring there is cut off where the group clips it. */
  .add { border-radius: 0 0 calc(var(--r-l) - 1px) calc(var(--r-l) - 1px); }
  .addrow.first .add { border-radius: calc(var(--r-l) - 1px); }
  .add:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
  .warn { color: var(--overdue-ink); margin-top: -6px; }
</style>
