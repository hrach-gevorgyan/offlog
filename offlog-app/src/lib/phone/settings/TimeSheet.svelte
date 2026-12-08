<script lang="ts">
  import { untrack } from 'svelte';
  // Picks a time of day as "HH:MM" on scroll wheels.
  import Sheet from '../Sheet.svelte';
  import TimeWheels from '../TimeWheels.svelte';

  interface Props {
    title: string;
    value: string;
    onpick?: (detail: string) => void;
    onclose?: () => void;
  }

  let { title, value, onpick, onclose }: Props = $props();

  let picked = $state.raw(untrack(() => value));
</script>

<Sheet {title} onclose={() => onclose?.()}>
  {#snippet children({ close })}
    <div class="ts">
      <TimeWheels {value} onchange={(v) => (picked = v)} />
      <button class="p-go" onclick={() => { onpick?.(picked); close(); }}>Done</button>
    </div>
  {/snippet}
</Sheet>

<style>
  .ts { display: flex; flex-direction: column; gap: 18px; padding-top: 4px; }
</style>
