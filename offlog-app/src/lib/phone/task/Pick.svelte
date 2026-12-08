<script lang="ts">
  // A single-choice list for a sheet: one row per option, a tick on the
  // current one.
  import { I } from '../icons';

  interface Props {
    options: { value: string; label: string; dot?: string; hint?: string }[];
    current?: string | null;
    disabled?: boolean;
    onpick?: (detail: string) => void;
  }

  let { options, current = null, disabled = false, onpick }: Props = $props();

</script>

<div class="p-group">
  {#each options as o (o.value)}
    <button class="p-row" {disabled} aria-pressed={o.value === current} onclick={() => onpick?.(o.value)}>
      {#if o.dot}<span class="p-dot" style:background={o.dot}></span>{/if}
      <span class="p-k"><span>{o.label}</span></span>
      {#if o.hint}
        <span class="p-v">{o.hint}{#if o.value === current}<span class="tick">{@html I.check}</span>{/if}</span>
      {:else if o.value === current}<span class="p-tick">{@html I.check}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .tick { color: var(--text); display: flex; }
</style>
