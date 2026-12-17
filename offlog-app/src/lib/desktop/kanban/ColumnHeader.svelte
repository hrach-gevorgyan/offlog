<script lang="ts">
  import { tick } from 'svelte';
  import { ICON } from '../../shared/iconPaths';
  import type { Column } from '../../types';

  // Inside a status's header (KanbanBoard's .col-header, the drag handle for
  // reordering statuses): its name or the rename editor, its actions and its
  // card count.
  interface Props {
    col: Column;
    /** Cards the status shows, filters applied. */
    count: number;
    editing: boolean;
    editName: string;
    onrename: () => void;
    onsave: () => void;
    oncancel: () => void;
    /** One place along the Board; an end has none. Absent with nothing to pass. */
    onmove?: { left?: () => Promise<void>; right?: () => Promise<void> };
    onarchive: () => void;
    onremove: () => void;
  }
  let { col, count, editing, editName = $bindable(), onrename, onsave, oncancel, onmove, onarchive, onremove }: Props = $props();

  // Moving takes the header out of the page and back, and can ask first; both
  // take the focus, which must not read as leaving the editor.
  let moving = false;
  async function move(e: MouseEvent, go: (() => Promise<void>) | undefined) {
    if (!go || moving) return;
    const btn = e.currentTarget as HTMLButtonElement, box = btn.parentElement;
    moving = true;
    await go();
    await tick();
    // At an end the arrow just used is off; the other one takes over.
    (btn.disabled ? box?.querySelector<HTMLElement>('button:not(:disabled)') : btn)?.focus();
    moving = false;
  }
  const onEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') oncancel(); };
  function onLeave(e: FocusEvent) {
    if (!moving && !(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) onsave();
  }
</script>

{#if editing}
  <!-- Dragging the header moves a status too; these do without a mouse. -->
  <div class="col-edit" role="group" aria-label="Edit status" onfocusout={onLeave}>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      class="col-name-input"
      autofocus
      aria-label="Status name"
      bind:value={editName}
      onkeydown={(e) => { if (e.key === 'Enter') onsave(); onEscape(e); }}
    />
    {#if onmove}
      <button class="col-move" disabled={!onmove.left} onkeydown={onEscape} onclick={(e) => move(e, onmove.left)} title="Move left" aria-label="Move {col.name} left">←</button>
      <button class="col-move" disabled={!onmove.right} onkeydown={onEscape} onclick={(e) => move(e, onmove.right)} title="Move right" aria-label="Move {col.name} right">→</button>
    {/if}
  </div>
{:else}
  <span class="col-name" role="heading" aria-level="2">{col.name}</span>
  <button class="col-rename" title="Rename or move status" aria-label="Rename or move {col.name}" onclick={(e) => { e.stopPropagation(); onrename(); }}>
    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.pen}</svg>
  </button>
  {#if count > 0}
    <button class="col-archive" title="Archive all tasks in this status" aria-label="Archive all tasks in {col.name}" onclick={() => onarchive()}>
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.archive}</svg>
    </button>
  {/if}
  <button class="col-remove" onclick={() => onremove()} title="Remove status" aria-label="Remove {col.name} status">
    <svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M2 2l10 10M12 2L2 12"/>
    </svg>
  </button>
{/if}
<div class="col-header-spacer"></div>
<span class="col-count">{count}</span>

<style>
  .col-name { font-weight: 600; font-size: var(--fs-l); color: var(--text); letter-spacing: -.005em; }
  .col-header-spacer { flex: 1; }
  .col-edit { display: flex; align-items: center; gap: 2px; min-width: 0; }
  .col-move {
    width: 24px; height: 24px; padding: 0; flex-shrink: 0; border: 0; border-radius: 5px; background: none;
    color: var(--muted); font: inherit; font-size: var(--fs-m); line-height: 1; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .col-move:hover { background: var(--hover); color: var(--text); }
  .col-move:disabled { opacity: .35; cursor: default; background: none; }
  /* min-width so 1- vs. 2-digit counts don't shift the column name's
     position. Opaque --surface rather than the translucent --hover layer:
     this pill has a rest fill of its own, and a state layer is for a
     transparent rest state. */
  .col-count {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 20px; height: 20px;
    font-family: var(--mono); font-size: var(--fs-xs); font-weight: 600;
    color: var(--muted); background: var(--surface);
    border-radius: var(--r-xl); padding: 0 .4rem;
  }
  /* All three action buttons share one fixed 24x24 flex box — mixing
     padding-only, font-size-driven and flex-box sizing here leaves them
     visibly misaligned. 24 is the WCAG 2.2 minimum target size (2.5.8);
     the glyph stays small, only the hit box is 24. */
  .col-rename, .col-archive, .col-remove {
    display: flex; align-items: center; justify-content: center;
    width: 24px; height: 24px;
    background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-xl); line-height: 1;
    border-radius: 5px; opacity: 0;
    transition: opacity var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .col-rename:hover { color: var(--accent); background: var(--hover); }
  .col-archive:hover { color: var(--accent); background: var(--hover); }
  .col-remove:hover { color: var(--danger); background: var(--hover); }
  .col-rename:focus-visible, .col-archive:focus-visible, .col-remove:focus-visible { opacity: 1; }
  /* Hover-revealed controls need another way in. By input, not width: a
     tablet gets these desktop views at full width and has no hover. Last on
     purpose: at equal specificity this must follow the opacity: 0 rule. */
  @media (hover: none) {
    .col-rename, .col-archive, .col-remove { opacity: .55; }
  }
</style>
