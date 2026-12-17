<script lang="ts">
  import { fly } from 'svelte/transition';
  import { toastIn, toastOut, stackedToastIn, stackedToastOut, snackIn, snackOut } from '../motion';
  import { errorToast } from '../store';
  import { tick } from 'svelte';
  import { get } from 'svelte/store';
  import { watch } from '../watch.svelte';
  import { undoToasts, dismissUndo, runUndo, holdUndo, releaseUndo, setKeyboardInUse } from '../undoToast';
  import { isPhone } from '../phone/nav';

  // The error toast on both shells and the desktop's Undo toasts (the phone
  // shows its Undo in its own snackbar). On the phone errors drop in from the
  // top, clear of the + button and the navigation bar.

  // Screen readers announce only text that changes in a region already there,
  // so this one stays; the toasts come and go.
  let newest = $derived($undoToasts[0]);
  let keyboard = false, seen = '';
  function using(k: boolean) { keyboard = k; setKeyboardInUse(k); }
  // Deleting with the keyboard removes what had the focus. It goes to Undo
  // rather than the top of the page, once the closing menu or dialog has
  // given it back. Never for the mouse: focus would hold the toast open.
  watch(() => newest, async () => {
    const key = newest?.key ?? '';
    if (key === seen) return;
    seen = key;
    if (!key || !keyboard) return;
    await tick();
    setTimeout(() => {
      if (seen === key && (!document.activeElement || document.activeElement === document.body)) document.querySelector<HTMLElement>('.toast-undo')?.focus();
    }, 350);
  });
  // Undo or ✕ pressed from the keyboard takes its toast away: the keyboard
  // goes on to the next toast, else back to where it was before the toasts.
  let cameFrom: HTMLElement | null = null;
  function onFocusIn(e: FocusEvent) {
    const from = e.relatedTarget;
    if (from instanceof HTMLElement && !from.closest('.toast-stack')) cameFrom = from;
  }
  async function answer(key: string, act: (key: string) => unknown) {
    const i = get(undoToasts).findIndex(t => t.key === key);
    // Still on screen, and focused, while it slides away.
    const gone = document.activeElement?.closest('.toast');
    act(key);
    if (!keyboard) return;
    await tick();
    const now = document.activeElement;
    if (now && now !== document.body && !gone?.contains(now)) return;
    const left = get(undoToasts), next = left[i] ?? left[i - 1];
    const el = next && [...document.querySelectorAll<HTMLElement>('.toast-stack .toast')].find(t => t.dataset.key === next.key);
    (el?.querySelector<HTMLElement>('.toast-undo') ?? (cameFrom?.isConnected ? cameFrom : null))?.focus();
  }
  const phoneErrIn = { y: -16, get duration() { return snackIn.duration; }, easing: snackIn.easing };
  const phoneErrOut = { y: -16, get duration() { return snackOut.duration; }, easing: snackOut.easing };
</script>

{#if $errorToast}
  {#if $isPhone}
    <div class="error-toast" role="alert" in:fly={phoneErrIn} out:fly={phoneErrOut}>{$errorToast}</div>
  {:else}
    <div class="error-toast" role="alert" in:toastIn out:toastOut>{$errorToast}</div>
  {/if}
{/if}

<svelte:window onkeydowncapture={() => using(true)} onpointerdowncapture={() => using(false)} />
<div class="announce" role="status">{newest ? `${newest.msg}. Undo is available.` : ''}</div>
<!-- Always there, so the first toast rises in like the rest. -->
<div class="toast-stack">
  {#each $undoToasts as t (t.key)}
    <div class="toast glass" data-key={t.key} role="group" aria-label="Undo" onmouseenter={() => holdUndo(t.key, 'pointer')} onmouseleave={() => releaseUndo(t.key, 'pointer')} onfocusin={(e) => { onFocusIn(e); holdUndo(t.key, 'focus'); }} onfocusout={() => releaseUndo(t.key, 'focus')} in:fly={stackedToastIn} out:fly={stackedToastOut}>
      <span class="toast-msg">{t.msg}</span>
      <button class="toast-undo" onclick={() => answer(t.key, runUndo)}>Undo</button>
      <button class="toast-close" onclick={() => answer(t.key, dismissUndo)} aria-label="Dismiss">✕</button>
    </div>
  {/each}
</div>

<style>
  /* Fixed: after the page in the flow, one pixel of it would give the window a
     scrollbar. */
  .announce { position: fixed; top: 0; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .error-toast {
    position: fixed; bottom: 80px; left: 50%; transform: translateX(-50%);
    /* --on-accent, not hardcoded #fff — --danger is a light red-pink in
       dark mode, where #fff drops to 2.77:1 contrast. */
    background: var(--danger); color: var(--on-accent);
    padding: 11px 18px; border-radius: var(--r-m);
    font-size: var(--fs-m); font-weight: 500;
    box-shadow: var(--elev-2);
    z-index: 1000; white-space: nowrap;
  }

  :global(body.phone) .toast-stack { bottom: calc(96px + env(safe-area-inset-bottom, 0px)); }
  :global(body.phone) .error-toast {
    left: 12px; right: 12px; transform: none; white-space: normal; border-radius: var(--r-l); padding: 14px 16px;
    bottom: auto; top: calc(12px + env(safe-area-inset-top, 0px));
    pointer-events: none;
  }

  .toast-stack {
    position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
    display: flex; flex-direction: column; gap: 8px; z-index: 999;
    pointer-events: none;
  }
  .toast {
    display: flex; align-items: center; gap: 10px;
    color: var(--text);
    padding: 11px 14px; border-radius: var(--r-m);
    font-size: var(--fs-m); font-weight: 500;
    pointer-events: all;
    white-space: nowrap;
  }
  .toast-msg { flex: 1; }
  .toast-undo {
    background: var(--accent); color: var(--on-accent); border: none; cursor: pointer;
    padding: 4px 10px; border-radius: var(--r-s); font-size: var(--fs-s); font-weight: 700;
    transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .toast-undo:hover { opacity: .85; }
  .toast-close {
    background: none; border: none; cursor: pointer; color: inherit;
    opacity: .5; font-size: var(--fs-m); padding: 0 2px;
    transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .toast-close:hover { opacity: 1; }
</style>
