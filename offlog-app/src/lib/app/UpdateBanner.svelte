<script lang="ts">
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut } from '../motion';
  import { updateState, showUpdateModal } from '../desktop/updateChecker';

  // Windows app only (App.svelte gates it). The version a dismissed banner
  // stays hidden for until a different update is found: background checks
  // re-run every ~6h (updateChecker.ts) and would re-show it on every check.
  let dismissedUpdateVersion = $state<string | null>(null);
</script>

{#if $updateState.phase === 'available' && $updateState.version !== dismissedUpdateVersion && !$showUpdateModal}
  <div class="update-banner" in:fade={scrimIn} out:fade={scrimOut}>
    <span>Offlog {$updateState.version} is available</span>
    <div class="update-banner-actions">
      <button class="update-banner-dismiss" onclick={() => dismissedUpdateVersion = $updateState.version ?? null}>Dismiss</button>
      <button class="update-banner-view" onclick={() => showUpdateModal.set(true)}>View</button>
    </div>
  </div>
{/if}

<style>
  .update-banner {
    position: fixed; bottom: 24px; left: 24px; z-index: 300;
    display: flex; align-items: center; gap: .9rem;
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--radius);
    box-shadow: var(--elev-3);
    padding: .7rem 1rem; font-size: var(--fs-m); color: var(--text);
  }
  .update-banner-actions { display: flex; gap: .5rem; flex-shrink: 0; }
  .update-banner-dismiss, .update-banner-view {
    padding: .35rem .7rem; border-radius: var(--radius-sm); font-size: var(--fs-s); font-weight: 600; cursor: pointer;
    border: 1px solid transparent; background: var(--field-bg); color: var(--text);
  }
  .update-banner-view { background: var(--text); border-color: var(--text); color: var(--bg); }
  .update-banner-dismiss:hover { background: var(--hover); }
  .update-banner-view:hover { opacity: .88; }
</style>
