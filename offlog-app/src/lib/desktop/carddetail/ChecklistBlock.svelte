<script lang="ts">
  import { nonpassive } from '../../touch';
  import { ICON } from '../../shared/iconPaths';
  // The phone's Steps.svelte, in this window's look: the circle ticks a step, its
  // text opens it for editing, dragging it moves it (Alt+↑/↓ from a keyboard).
  import { tick } from 'svelte';
  import { watch } from '../../watch.svelte';
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import { dropIndex, moveItem, findStep, saveStepEdit, type OpenStep } from '../../shared/stepOrder';

  interface Props {
    showChecklistBlock: boolean;
    checklist: { text: string; done: boolean }[];
    checklistInput: string;
    duplicateChecklistItems: string[];
    toggleChecklistItem: (i: number) => void;
    removeChecklistItem: (i: number) => void;
    addChecklistItem: () => void;
    onChecklistKey: (e: KeyboardEvent) => void;
    setChecklist: (next: { text: string; done: boolean }[]) => void;
  }

  let {
    showChecklistBlock = $bindable(),
    checklist,
    checklistInput = $bindable(),
    duplicateChecklistItems,
    toggleChecklistItem,
    removeChecklistItem,
    addChecklistItem,
    onChecklistKey,
    setChecklist
  }: Props = $props();

  // ── Edit in place ──
  let open = $state.raw<OpenStep | null>(null), editText = $state(''), editInput = $state<HTMLInputElement>();
  // The edited step's row now; if it went, the box stays where it was.
  let editing = $derived.by(() => {
    if (!open) return null;
    const i = findStep(checklist, open);
    return i >= 0 ? i : Math.min(open.at, checklist.length - 1);
  });
  // A row that moved is drawn anew; the cursor follows the box there.
  watch(() => editInput, () => { editInput?.focus(); });
  async function startEdit(i: number) {
    open = { ref: checklist[i], was: checklist[i].text, at: i }; editText = checklist[i].text;
    await tick();
    editInput?.focus();
  }
  // An emptied step keeps its old text; the × removes a step.
  function commitEdit() {
    if (!open) return;
    const next = saveStepEdit(checklist, open, editText.trim());
    open = null;
    if (next) setChecklist(next);
  }
  // Both keys are the step's alone: Escape would close the whole task.
  // The keyboard stays on the step, not on the page behind.
  async function onEditKey(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    const at = editing;
    if (e.key === 'Enter') commitEdit(); else { e.stopPropagation(); open = null; }
    await tick();
    if (at !== null) rows[at]?.querySelector<HTMLElement>('.checklist-text')?.focus();
  }
  // A removed step's place goes to the next one's ×, else the box for a new step.
  let addInput = $state<HTMLInputElement>();
  async function removeStep(i: number) {
    removeChecklistItem(i);
    await tick();
    (rows[i]?.isConnected ? rows[i].querySelector<HTMLElement>('.checklist-remove') : rows[i - 1]?.isConnected ? rows[i - 1].querySelector<HTMLElement>('.checklist-remove') : addInput)?.focus();
  }

  // ── Reorder ──
  let rows = $state<HTMLElement[]>([]);
  function move(from: number, to: number) {
    const next = moveItem(checklist, from, to);
    if (next) setChecklist(next);
    return !!next;
  }
  async function onLabelKey(e: KeyboardEvent, i: number) {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const to = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (!move(i, to)) return;
    await tick();
    rows[to]?.querySelector<HTMLElement>('.checklist-text')?.focus(); // stays on the step that moved
  }

  // A mouse drags as soon as it moves; a finger must hold first, or it scrolls.
  const HOLD_MS = 400, SLOP = 5;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let start = { x: 0, y: 0 }, pressed: number | null = null, dragging = $state<number | null>(null), target = $state<number | null>(null), dragged = false;
  function lift(el: HTMLElement, pointer: number, i: number) {
    if (checklist.length < 2) return;
    // The edit is saved before anything moves.
    commitEdit();
    dragging = i; target = i; dragged = true;
    try { el.setPointerCapture(pointer); } catch { /* the pointer already left */ }
  }
  function onDown(e: PointerEvent, i: number) {
    if (e.button !== 0) return;
    dragged = false; pressed = i;
    start = { x: e.clientX, y: e.clientY };
    const el = e.currentTarget as HTMLElement, id = e.pointerId;
    clearTimeout(holdTimer);
    if (e.pointerType === 'touch') holdTimer = setTimeout(() => lift(el, id, i), HOLD_MS);
  }
  function onMove(e: PointerEvent) {
    if (dragging === null) {
      if (pressed === null || Math.hypot(e.clientX - start.x, e.clientY - start.y) <= SLOP) return;
      clearTimeout(holdTimer);
      if (e.pointerType === 'touch') { pressed = null; return; }
      lift(e.currentTarget as HTMLElement, e.pointerId, pressed);
      if (dragging === null) return;
    }
    target = dropIndex(rows, checklist.length, e.clientY, dragging);
  }
  function onUp(e: PointerEvent) {
    clearTimeout(holdTimer);
    pressed = null;
    if (dragging === null) return;
    const from = dragging, to = e.type === 'pointerup' ? target ?? from : from;
    dragging = null; target = null;
    move(from, to);
  }
  // Escape drops a dragged step back where it was; the task window stays open.
  function onWindowKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || dragging === null) return;
    e.preventDefault();
    clearTimeout(holdTimer);
    pressed = null; dragging = null; target = null;
  }
  // A finished drag is not also a click that opens the editor.
  function onLabelClick(i: number) {
    if (dragged) { dragged = false; return; }
    startEdit(i);
  }
</script>

<svelte:window onkeydown={onWindowKey} />

          <div class="extra-block">
            <button type="button" class="extra-block-toggle" onclick={() => showChecklistBlock = !showChecklistBlock} aria-expanded={showChecklistBlock}>
              <span class="xb-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.steps}</svg></span><span class="field-label">
                Steps{#if checklist.length} <span class="checklist-progress">{checklist.filter(i => i.done).length}/{checklist.length}</span>{/if}
              </span>
              <svg class="section-chevron" class:open={showChecklistBlock} viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,1 7,5 2,9"/></svg>
            </button>
            {#if showChecklistBlock}
              <div class="extra-block-body checklist-field" in:slide={revealIn} out:slide={revealOut}>
                {#each checklist as item, i}
                  <div class="checklist-row" class:lifted={dragging === i} class:gap-above={target === i && dragging !== null && dragging > i} class:gap-below={target === i && dragging !== null && dragging < i} bind:this={rows[i]}>
                    <button type="button" class="checklist-check" class:done={item.done} onclick={() => toggleChecklistItem(i)} aria-pressed={item.done} aria-label="{item.done ? 'Mark not done' : 'Mark done'}: {item.text}">
                      {#if item.done}✓{/if}
                    </button>
                    {#if editing === i}
                      <input class="checklist-edit" bind:this={editInput} bind:value={editText} onkeydown={onEditKey} onblur={commitEdit} aria-label="Edit step" />
                    {:else}
                      <button type="button" class="checklist-text" class:done={item.done} aria-label="Edit step: {item.text}" title="Click to edit. Drag, or Alt+↑ and Alt+↓, to move"
                        onclick={() => onLabelClick(i)} onkeydown={e => onLabelKey(e, i)}
                        onpointerdown={e => onDown(e, i)} onpointermove={onMove} onpointerup={onUp} onpointercancel={onUp}
                        {@attach nonpassive('touchmove', (e) => { if (dragging !== null) e.preventDefault(); })}>{item.text}</button>
                    {/if}
                    <button type="button" class="checklist-remove" onclick={() => removeStep(i)} aria-label="Remove step: {item.text}">×</button>
                  </div>
                {/each}
                <input
                  class="checklist-input"
                  bind:this={addInput}
                  bind:value={checklistInput}
                  placeholder="Add a step"
                  enterkeyhint="done"
                  onkeydown={onChecklistKey}
                  onblur={() => setTimeout(addChecklistItem, 150)}
                />
                {#if duplicateChecklistItems.length}
                  <p class="dup-name-hint">Repeated step{duplicateChecklistItems.length > 1 ? 's' : ''}: {duplicateChecklistItems.join(', ')}</p>
                {/if}
              </div>
            {/if}
          </div>

<style>
  /* Base element styles live here, not in CardDetail's :global block:
     a :global() element selector also matches nested components'
     internals (CustomSelect, CalendarPicker), which the scoped
     original never did. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--glass-edge); cursor: pointer;
    background: var(--sel-fill); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }
  .checklist-text { min-width: 0; background: none; border: 0; padding: 3px 0; font-family: inherit; font-weight: 400; text-align: left; overflow-wrap: anywhere; user-select: none; }
  .checklist-edit { flex: 1; min-width: 0; padding: 3px 0; border: 0; border-radius: 0; outline: none; background: none; color: var(--text); font: inherit; font-size: var(--fs-m); box-shadow: inset 0 -1.5px 0 var(--glass-edge-hover); }
  /* The step being moved lifts; a line marks where it will land. */
  .lifted { background: var(--surface); box-shadow: var(--elev-2); border-radius: var(--r-s); position: relative; z-index: 1; }
  .lifted .checklist-text { cursor: grabbing; }
  .gap-above { box-shadow: 0 -2px 0 var(--accent); }
  .gap-below { box-shadow: 0 2px 0 var(--accent); }
</style>
