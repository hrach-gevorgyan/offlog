<script lang="ts">
  import { onMount } from 'svelte';
  import { toastIn } from '../motion';
  import { storageState } from '../db';

  // Once storage has closed, every action fails until a restart (db/core.ts),
  // so this stays up instead of an error per action.
  let lost = $state(storageState.lost);
  onMount(() => {
    const seen = () => { lost = storageState.lost; };
    storageState.listeners.add(seen);
    seen();
    return () => { storageState.listeners.delete(seen); };
  });
</script>

{#if lost}
  <div class="storage-lost" role="alert" in:toastIn>
    <span>Offlog can't save right now, maybe because the disk is full. What's already saved is safe. Restart Offlog to carry on.</span>
    <button type="button" onclick={() => location.reload()}>Restart</button>
  </div>
{/if}

<style>
  .storage-lost {
    position: fixed; top: calc(12px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%);
    width: min(560px, calc(100vw - 24px)); box-sizing: border-box;
    display: flex; align-items: center; gap: 12px;
    background: var(--danger); color: var(--on-accent);
    padding: 12px 14px; border-radius: var(--r-m);
    font-size: var(--fs-m); font-weight: 500; line-height: 1.35;
    box-shadow: var(--elev-2);
    z-index: 10002;
  }
  .storage-lost span { flex: 1; min-width: 0; }
  button {
    flex: none; border: none; cursor: pointer;
    background: var(--on-accent); color: var(--danger);
    padding: 6px 12px; border-radius: var(--r-s);
    font-size: var(--fs-s); font-weight: 700;
    transition: opacity var(--dur-hover) var(--ease-hover);
  }
  button:hover { opacity: .85; }
</style>
