<script lang="ts">
  // Picks a due date: one-tap shortcuts, then any day on the month. Used by
  // the task screen's Due sheet and quick add's Date panel.
  import { dueShortcuts } from '../presets';
  import { today } from '../../today';
  import Month from '../Month.svelte';

  interface Props {
    value: string | null;
    onpick?: (detail: string) => void;
  }

  let { value, onpick }: Props = $props();

  // '' means "no date". Rebuilt at midnight: a sheet left open overnight
  // must not offer yesterday as Today.
  let shortcuts = $derived.by(() => { void $today; return dueShortcuts(); });
</script>

<div class="due">
<div class="p-chips sc" role="group" aria-label="Shortcuts">
  {#each shortcuts as s (s.date)}
    <button class="p-chip" class:on={value === s.date} aria-pressed={value === s.date} onclick={() => onpick?.(s.date)}>{s.label}</button>
  {/each}
</div>
<div class="m"><Month value={value ?? ''} {onpick} /></div>
{#if value}
  <button class="clear" onclick={() => onpick?.('')}>No date</button>
{/if}
</div>

<style>
  .sc { margin: -7px 0 6px; }
  .clear { display: block; width: 100%; height: 46px; margin-top: 6px; border: 0; background: none; cursor: pointer; font: inherit; font-size: var(--p-fs-m); font-weight: 600; color: var(--muted); }
  /* Sideways: the shortcuts stand beside the month, so all of it fits. */
  @media (orientation: landscape) and (max-height: 500px) {
    .due { display: grid; grid-template: "sc m" auto "clear m" 1fr / auto minmax(0, 1fr); gap: 0 14px; align-items: start; }
    .p-chips.sc { grid-area: sc; flex-direction: column; align-items: stretch; overflow: visible; margin: 0; padding: 2px 0; }
    .sc .p-chip { justify-content: center; }
    .m { grid-area: m; }
    .clear { grid-area: clear; height: 44px; margin-top: 2px; }
  }
</style>
