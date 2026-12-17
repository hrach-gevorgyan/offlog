<script lang="ts">
  import { fade, scale } from 'svelte/transition';
  import { scrimIn, scrimOut, centredIn, centredOut } from '../motion';
  import { trapFocus } from '../focusTrap';
  import { isTauri, invokeTauri } from '../../config';
  import { watch } from '../watch.svelte';

  // The "?" list. Its back-button layer and Escape live in App.svelte, which
  // owns the open state. Always mounted: an intro on the root of a component
  // being created does not play (motion.md).
  let { open, onclose }: { open: boolean; onclose: () => void } = $props();

  // The keys that work from any app are listed only while switched on in
  // Settings; read at each open, as they are changed there.
  let anyApp = $state.raw({ front: false, quick: false });
  watch(() => open, () => {
    if (!open || !isTauri()) return;
    Promise.all([false, true].map(quick => invokeTauri<boolean>('get_global_shortcut_enabled', { quick }).catch(() => false)))
      .then(([front, quick]) => { anyApp = { front, quick }; });
  });
</script>

{#if open}
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="scrim" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }} in:fade={scrimIn} out:fade={scrimOut}>
  <div class="shortcuts-panel" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" use:trapFocus in:scale={centredIn} out:scale={centredOut}>
    <div class="shortcuts-head">
      <h3 id="shortcuts-title">Keyboard shortcuts</h3>
      <button class="shortcuts-close" onclick={onclose} aria-label="Close">✕</button>
    </div>
    <div class="shortcuts-list">
      <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>K</kbd><span class="shortcut-desc">Commands and search</span></div>
      <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>F</kbd><span class="shortcut-desc">Search (same as Ctrl+K)</span></div>
      <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>N</kbd><span class="shortcut-desc">Add a task (Quick Add)</span></div>
      {#if anyApp.front}<div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>Alt</kbd><span>+</span><kbd>O</kbd><span class="shortcut-desc">Bring Offlog to the front, from any app</span></div>{/if}
      {#if anyApp.quick}<div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>Alt</kbd><span>+</span><kbd>N</kbd><span class="shortcut-desc">Quick Add, from any app</span></div>{/if}
      {#if isTauri()}<div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>+</kbd><kbd>−</kbd><kbd>0</kbd><span class="shortcut-desc">Larger, smaller or normal size</span></div>{/if}
      <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>P</kbd><span class="shortcut-desc">Print the open project</span></div>
      <div class="shortcut-row"><kbd>?</kbd><span class="shortcut-desc">Show this list</span></div>
      <div class="shortcut-row"><kbd>Esc</kbd><span class="shortcut-desc">Close any open panel</span></div>
      <div class="shortcut-row"><kbd>Enter</kbd><span class="shortcut-desc">Open a focused card, save a rename</span></div>
    </div>
  </div>
</div>
{/if}

<style>
  .scrim { display: flex; align-items: center; justify-content: center; }
  .shortcuts-panel {
    position: relative; z-index: 401;
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--radius);
    padding: 1.25rem 1.4rem; width: min(360px, 90vw);
    box-shadow: var(--elev-3);
  }
  .shortcuts-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: .9rem; }
  .shortcuts-head h3 { margin: 0; font-size: var(--fs-xl); letter-spacing: -.01em; }
  .shortcuts-close {
    background: var(--hover); border: none; cursor: pointer;
    width: 26px; height: 26px; border-radius: var(--r-s); color: var(--muted); font-size: var(--fs-s);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .shortcuts-close:hover { background: var(--border-strong); color: var(--text); }
  .shortcuts-list { display: flex; flex-direction: column; gap: .6rem; }
  .shortcut-row { display: flex; align-items: center; gap: .3rem; font-size: var(--fs-m); color: var(--text); }
  .shortcut-row kbd {
    font-family: var(--mono); font-size: var(--fs-s); background: var(--col-bg);
    border: 1px solid var(--border-strong); border-radius: 5px; padding: .15rem .4rem;
  }
  .shortcut-desc { margin-left: .5rem; color: var(--muted); }
</style>
