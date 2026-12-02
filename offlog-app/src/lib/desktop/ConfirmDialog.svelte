<script lang="ts">
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../motion';
  import { confirmRequest } from '../confirm';
  import { closeOnBack } from '../modalStack';
  import { trapFocus } from '../focusTrap';

  // Mounted once, permanently, at the App.svelte root — unlike other
  // overlays it never mounts/unmounts per dialog, it just toggles
  // {#if $confirmRequest}. The back-button history layer (modalStack.ts)
  // must therefore be pushed/popped reactively, not at component init.
  // `pendingResult` carries which button was pressed through the async
  // history.back() -> popstate round-trip, since the promise resolves
  // inside the registered close callback, not synchronously in respond().
  let popLayer: (() => void) | null = null;
  let pendingResult = false;

  $: if ($confirmRequest && !popLayer) {
    // Reset per dialog: a dismissal (back, closeAll) must answer "no", never
    // the button pressed on a previous dialog.
    pendingResult = false;
    popLayer = closeOnBack(() => {
      const result = pendingResult;
      pendingResult = false;
      $confirmRequest?.resolve(result);
      confirmRequest.set(null);
      popLayer = null;
    });
  }

  function respond(v: boolean) {
    pendingResult = v;
    if (popLayer) popLayer();
    else { $confirmRequest?.resolve(v); confirmRequest.set(null); } // safety net, shouldn't normally hit
  }

  function onWindowKeydown(e: KeyboardEvent) {
    if (!$confirmRequest) return;
    if (e.key === 'Escape') { e.preventDefault(); respond(false); }
    if (e.key === 'Enter')  { e.preventDefault(); respond(true); }
  }
</script>

<svelte:window on:keydown={onWindowKeydown}/>

{#if $confirmRequest}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <div class="confirm-scrim" on:click|self={() => respond(false)} in:fade={scrimIn} out:fade={scrimOut}></div>
  <div class="confirm-panel" role="alertdialog" aria-modal="true" aria-labelledby="confirm-msg" use:trapFocus in:dialogIn out:dialogOut>
    <p class="confirm-msg" id="confirm-msg">{$confirmRequest.message}</p>
    {#if $confirmRequest.checkbox}
      <label class="confirm-check"><input type="checkbox" bind:checked={$confirmRequest.checkbox.checked} /> {$confirmRequest.checkbox.label}</label>
    {/if}
    <div class="confirm-actions">
      <button class="cancel-btn" on:click={() => respond(false)}>{$confirmRequest.cancelLabel}</button>
      <!-- svelte-ignore a11y-autofocus -->
      <button class="ok-btn" class:danger={$confirmRequest.danger} on:click={() => respond(true)} autofocus>
        {$confirmRequest.confirmLabel}
      </button>
    </div>
  </div>
{/if}

<style>
  .confirm-scrim {
    position: fixed; inset: 0; background: rgba(0,0,0,.45);
    z-index: 700;
  }

  .confirm-panel {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%,-50%);
    z-index: 701; width: min(360px, 90vw);
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--radius);
    box-shadow: var(--elev-3);
    padding: 1.35rem 1.5rem;
  }

  /* pre-line so a caller can lay out a list; runs of spaces still collapse. */
  .confirm-msg { margin: 0 0 1.2rem; font-size: var(--fs-l); color: var(--text); line-height: 1.5; white-space: pre-line; }

  .confirm-check { display: flex; align-items: center; gap: .5rem; margin: -.4rem 0 1.2rem; font-size: var(--fs-m); color: var(--muted); cursor: pointer; }
  .confirm-check input { accent-color: var(--text); margin: 0; }

  .confirm-actions { display: flex; justify-content: flex-end; gap: .6rem; }
  /* The app's dialog buttons: a plain pill to back out, an outlined pill a
     shade stronger for the action, red-tinted (never solid) when it deletes. */
  .cancel-btn, .ok-btn {
    height: 34px; padding: 0 16px; border-radius: 999px; font-size: var(--fs-m); font-weight: 600; cursor: pointer;
    border: 1px solid var(--glass-edge); background: none; color: var(--text);
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .cancel-btn:hover { border-color: var(--glass-edge-hover); background: color-mix(in srgb, var(--text) 4%, transparent); }
  .ok-btn { background: color-mix(in srgb, var(--text) 7%, transparent); border-color: color-mix(in srgb, var(--text) 24%, transparent); }
  .ok-btn:hover { background: color-mix(in srgb, var(--text) 11%, transparent); border-color: color-mix(in srgb, var(--text) 34%, transparent); }
  .ok-btn.danger { color: var(--danger); background: color-mix(in srgb, var(--danger) 10%, transparent); border-color: color-mix(in srgb, var(--danger) 42%, transparent); }
  .ok-btn.danger:hover { background: color-mix(in srgb, var(--danger) 16%, transparent); border-color: color-mix(in srgb, var(--danger) 62%, transparent); }
</style>
