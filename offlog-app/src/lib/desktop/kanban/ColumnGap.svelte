<script lang="ts">
  import { scale } from 'svelte/transition';
  import { formIn, formOut } from '../../motion';
  import { prefersReducedMotion } from '../../theme';

  // The "+" in the gap left of a status, and the form it opens to add a
  // status there.
  interface Props {
    /** The status this gap sits before. */
    name: string;
    open: boolean;
    value: string;
    onopen: () => void;
    onadd: () => void;
    oncancel: () => void;
  }
  let { name, open, value = $bindable(), onopen, onadd, oncancel }: Props = $props();
  // Opened beside a status near the window's edge, it would sit half outside.
  const reveal = (el: HTMLElement) => { el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); };
</script>

<div class="col-gap">
  {#if open}
    <div class="gap-form glass pop" {@attach reveal} in:scale={formIn} out:scale={formOut}>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        autofocus
        class="col-name-input"
        bind:value
        placeholder="Status name…"
        onkeydown={(e) => { if (e.key === 'Enter') onadd(); if (e.key === 'Escape') oncancel(); }}
      />
      <div class="quick-add-actions">
        <button class="add-btn" onclick={() => onadd()}>Add</button>
        <button onclick={() => oncancel()}>Cancel</button>
      </div>
    </div>
  {:else}
    <button class="gap-add" title="Add status here" aria-label="Add status before {name}" onclick={() => onopen()}>
      <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M7 2.5v9M2.5 7h9"/></svg>
    </button>
  {/if}
</div>

<style>
  /* Spans the board's 1rem gap left of the column. The "+" shows on hover
     or keyboard focus, and stays visible on touch screens, which can't hover. */
  .col-gap {
    position: absolute; top: 0; bottom: 0; left: calc(-1rem - 1px); width: 1rem;
    display: flex; justify-content: center; z-index: 3;
  }
  /* The insertion line: marks where the new status will land. */
  .col-gap::before {
    content: ''; position: absolute; top: 46px; bottom: 16px; left: 50%; width: 1.5px;
    transform: translateX(-50%); border-radius: 2px;
    background: linear-gradient(to bottom, color-mix(in srgb, var(--accent) 40%, transparent), transparent);
    opacity: 0; transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .gap-add {
    position: relative; margin-top: 10px; width: 26px; height: 26px; padding: 0; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    border: 1px solid var(--glass-edge); border-radius: 50%;
    background: var(--glass-solid); box-shadow: inset 0 1px 0 var(--glass-hi), var(--elev-1);
    color: var(--muted); cursor: pointer; opacity: 0; transform: scale(.85);
    transition: opacity var(--dur-hover) var(--ease-hover), transform var(--dur-hover) var(--ease-hover),
                color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover),
                background var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .col-gap:hover::before, .col-gap:focus-within::before { opacity: 1; }
  .col-gap:hover .gap-add, .gap-add:focus-visible { opacity: 1; transform: none; }
  .gap-add:hover {
    color: var(--accent); border-color: color-mix(in srgb, var(--accent) 40%, transparent);
    background: color-mix(in srgb, var(--accent) 12%, var(--glass-solid));
    box-shadow: inset 0 1px 0 var(--glass-hi), 0 0 0 4px color-mix(in srgb, var(--accent) 10%, transparent), 0 0 14px color-mix(in srgb, var(--accent) 22%, transparent);
  }
  @media (hover: none) { .gap-add { opacity: .7; transform: none; } }
  .gap-form {
    position: absolute; top: 8px; left: 50%; transform: translateX(-50%);
    width: 220px; padding: .6rem; border-radius: var(--radius); z-index: 20;
    display: flex; flex-direction: column; gap: .45rem;
  }
  /* Copied from KanbanBoard, not shared through :global: a :global() element
     selector would also reach nested components' buttons. */
  .quick-add-actions button {
    padding: .35rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid transparent; cursor: pointer;
    background: var(--field-bg); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }
</style>
