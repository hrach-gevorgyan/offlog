<script lang="ts">
  // Changing or removing the App Lock PIN must prove knowledge of the
  // *current* PIN first — otherwise anyone holding an unlocked device
  // can silently disable the lock. Kept as its own component (rather
  // than inline SettingsPanel state) so the flow is unit-testable
  // without mounting the whole settings panel.
  import { onMount, tick } from 'svelte';
  import { verifyAppLockPin } from '../../config';
  import { pauseLeft, recordMiss, clearMisses, WAIT } from '../lockThrottle';

  interface Props {
    message: string;
    confirmLabel?: string;
    danger?: boolean;
    onverified?: () => void;
    oncancel?: () => void;
  }

  let { message, confirmLabel = 'Continue', danger = false, onverified, oncancel }: Props = $props();

  let pin = $state('');
  let error = $state('');
  let busy = $state(false);
  let inputEl = $state<HTMLInputElement>()!;

  onMount(async () => { await tick(); inputEl?.focus(); });

  function onPinInput(e: Event) {
    // Digits only, same filter as AppLock.svelte's lock screen.
    pin = (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 8);
    error = '';
  }

  async function submit() {
    if (busy || !pin) return;
    if (pauseLeft()) { error = WAIT; return; }
    busy = true;
    const ok = await verifyAppLockPin(pin);
    busy = false;
    if (!ok) {
      error = recordMiss() ? WAIT : "That isn't your PIN.";
      pin = '';
      await tick();
      inputEl?.focus();
      return;
    }
    clearMisses();
    onverified?.();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') submit();
    if (e.key === 'Escape') {
      // Stop it here -- SettingsPanel's own window-level Escape handler
      // would otherwise see the same keystroke after this dispatch
      // already backs out of the gate, and close the whole panel too.
      e.stopPropagation();
      oncancel?.();
    }
  }
</script>

<p class="gate-message">{message}</p>
<label class="gate-label">
  Current PIN
  <input
    bind:this={inputEl}
    type="password"
    inputmode="numeric"
    autocomplete="off"
    maxlength="8"
    placeholder="4–8 digits"
    value={pin}
    oninput={onPinInput}
    onkeydown={onKey}
    aria-label="Current PIN"
  />
</label>
{#if error}<p class="gate-error" role="alert">{error}</p>{/if}
<div class="gate-row">
  <button class="gate-btn" onclick={() => oncancel?.()}>Cancel</button>
  <button class="gate-btn" class:gate-btn-danger={danger} onclick={submit} disabled={!pin || busy}>
    {busy ? 'Checking…' : confirmLabel}
  </button>
</div>

<style>
  /* Mirrors SettingsPanel's .field-label/.export-btn look — scoped CSS
     doesn't cross the component boundary, so the tokens are restated. */
  .gate-message { font-size: var(--fs-s); color: var(--muted); line-height: 1.45; margin: 0 0 10px; }
  .gate-label {
    display: flex; flex-direction: column; gap: .35rem;
    font-size: var(--fs-s); font-weight: 600; color: var(--muted);
  }
  .gate-label input {
    padding: .5rem .9rem; border: 1px solid var(--glass-edge); border-radius: 999px;
    background: none; color: var(--text); font: inherit; font-size: var(--fs-m); font-weight: 400;
  }
  .gate-label input:focus { outline: none; border-color: var(--accent); }
  .gate-error { font-size: var(--fs-s); color: var(--danger); margin: 8px 0 0; }
  .gate-row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
  .gate-btn {
    padding: .4rem .95rem; border-radius: 999px;
    border: 1px solid var(--glass-edge); cursor: pointer;
    background: none; color: var(--text); font: inherit; font-size: var(--fs-s); font-weight: 600;
    white-space: nowrap;
  }
  .gate-btn:hover:not(:disabled) { background: var(--hover); }
  .gate-btn:disabled { opacity: .5; cursor: default; }
  .gate-btn-danger { border-color: var(--danger); color: var(--danger); }
  .gate-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--danger) 10%, transparent); }
</style>
