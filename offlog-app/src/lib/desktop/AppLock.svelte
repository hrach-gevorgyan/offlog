<script lang="ts">
  import { needsInput } from '../shared/needsInput';
  let codeEl = $state<HTMLInputElement>();
  import { fade } from 'svelte/transition';
  // No exit: a screen still fading out could be brought back by the next lock
  // with the right PIN already in its box.
  import { scrimIn } from '../motion';
  import { onMount, tick } from 'svelte';
  import { verifyAppLockPin, clearAppLockPin, getAppLockHint, verifyAppLockRecoveryCode, hasAppLockRecoveryCode, isAppLockBiometricEnabled, isNativePlatform } from '../../config';
  import { trapFocus } from '../focusTrap';
  import { MARK_PATHS } from '../shared/mark';
  import { pauseLeft, recordMiss, clearMisses, WAIT } from '../lockThrottle';

  interface Props {
    onunlocked?: () => void;
  }

  let { onunlocked }: Props = $props();
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = $state(false);
  onMount(() => { __introReady = true; });

  // Deliberately does NOT use modalStack.ts's closeOnBack(), and has no
  // Escape/scrim dismissal, unlike every other overlay: a lock screen
  // that closes on Escape isn't a lock. The only ways out are a correct
  // PIN or the recovery-code path below.

  let pin = $state('');
  let error = $state(false);
  // Stays until the next keystroke; the shake alone is easy to miss.
  let wrong = $state(false);
  let cooldown = $state(false);
  let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
  let inputEl = $state<HTMLInputElement>()!;
  let showHint = $state(false);
  let showRecovery = $state(false);
  let recoveryCode = $state('');
  let recoveryError = $state('');
  let recoverySaving = $state(false);
  const hint = getAppLockHint();
  const recoveryExists = hasAppLockRecoveryCode();
  const biometricEnabled = isNativePlatform() && isAppLockBiometricEnabled();
  let biometricBusy = $state(false);

  function unlock() { clearMisses(); onunlocked?.(); }
  function startPause(ms: number) {
    cooldown = true;
    clearTimeout(cooldownTimer);
    cooldownTimer = setTimeout(async () => { cooldown = false; await tick(); inputEl?.focus(); }, ms);
  }

  onMount(async () => {
    const left = pauseLeft();
    if (left) startPause(left);
    await tick();
    inputEl?.focus();
    if (biometricEnabled) tryBiometric();
  });

  // Fires automatically on mount, and again from the "Try again" link.
  // A cancelled/failed attempt is not a wrong PIN, so it never triggers
  // the shake/error state below. The PIN input stays usable throughout:
  // biometric is a faster path on top of it, never a replacement.
  async function tryBiometric() {
    if (biometricBusy) return;
    biometricBusy = true;
    try {
      const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
      const available = await NativeBiometric.isAvailable();
      if (!available.isAvailable) return;
      await NativeBiometric.verifyIdentity({ maxAttempts: 5, reason: 'Unlock Offlog', title: 'Unlock Offlog' });
      unlock();
    } catch {
      // Cancelled, failed, or lockout — fall through to the PIN screen.
    } finally {
      biometricBusy = false;
    }
  }

  async function submit() {
    if (cooldown || !pin) return;
    const ok = await verifyAppLockPin(pin);
    if (ok) {
      unlock();
      return;
    }
    error = true;
    wrong = true;
    pin = '';
    // A light throttle, not real rate-limiting: this gates a UI, not a
    // vault — data on disk is unencrypted either way. The point is to
    // slow idle guessing, not to withstand a determined attacker.
    // Counted in localStorage (lockThrottle.ts), so a restart doesn't reset it.
    const ms = recordMiss();
    if (ms) startPause(ms);
    setTimeout(() => { error = false; }, 400);
    await tick();
    inputEl?.focus();
  }

  function onKey(e: KeyboardEvent) {
    // Unlocking hands focus back to what had it (the window's X, after a close
    // to the tray); the same key press must not then click that.
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
  }

  function onPinInput(e: Event) {
    // Digits only — a PIN, not a general password field.
    pin = (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 8);
    wrong = false;
  }

  // The "Forgot PIN" path must require the one-time recovery code shown
  // at PIN setup (config.ts); never make it a plain confirm-and-clear,
  // since a bypass reachable with zero knowledge isn't a lock. With no
  // server or account to verify identity against, possession of a secret
  // shown exactly once is the strongest recovery available here.
  async function submitRecovery() {
    if (recoverySaving || !recoveryCode.trim()) return;
    recoverySaving = true;
    const ok = await verifyAppLockRecoveryCode(recoveryCode);
    recoverySaving = false;
    if (!ok) {
      recoveryError = "That code doesn't match.";
      return;
    }
    clearAppLockPin();
    unlock();
  }

  // The button just used is gone with its side; the other side's field, or its
  // one button, takes the focus.
  async function goRecovery(on: boolean) {
    showRecovery = on; recoveryError = ''; recoveryCode = '';
    await tick();
    document.querySelector<HTMLElement>('.lock-card input, .lock-card button')?.focus();
  }

  function onRecoveryKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); submitRecovery(); }
  }
</script>

{#if __introReady}
<div class="lock-screen" use:trapFocus in:fade={scrimIn}>
  {#if showRecovery}
    <div class="lock-card glass flat" class:shake={!!recoveryError}>
      <div class="lock-title">Enter your recovery code</div>
      {#if recoveryExists}
        <div class="lock-sub lock-sub-wide">
          This is the code you saved when you first set your PIN. Entering it correctly removes
          the PIN lock — your tasks are not affected, and you can set a new PIN afterward in
          Settings.
        </div>
        <input
          type="text"
          autocomplete="off"
          class="lock-input lock-input-code"
          placeholder="XXXXX-XXXXX"
          bind:this={codeEl}
          bind:value={recoveryCode}
          oninput={() => (recoveryError = '')}
          onkeydown={onRecoveryKey}
          aria-label="Recovery code"
        />
        {#if recoveryError}<div class="lock-hint lock-hint-error" role="alert">{recoveryError}</div>{/if}
        <div class="lock-confirm-row">
          <button class="lock-cancel" onclick={() => goRecovery(false)}>Cancel</button>
          <button class="lock-submit" use:needsInput={{ why: !recoveryCode.trim() && 'Type your recovery code first', field: () => codeEl }} onclick={submitRecovery} disabled={recoverySaving}>Continue</button>
        </div>
      {:else}
        <div class="lock-sub lock-sub-wide">
          This device has no recovery code, so only your PIN opens Offlog.
        </div>
        <button class="lock-cancel" onclick={() => goRecovery(false)}>Back</button>
      {/if}
    </div>
  {:else}
    <div class="lock-card glass flat" class:shake={error}>
      <svg class="lock-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg>
      <div class="lock-title">Offlog is locked</div>
      <div class="lock-sub">Enter your PIN to continue</div>

      <input
        bind:this={inputEl}
        type="password"
        inputmode="numeric"
        autocomplete="off"
        class="lock-input"
        placeholder="PIN"
        value={pin}
        oninput={onPinInput}
        onkeydown={onKey}
        disabled={cooldown}
        aria-label="PIN"
      />

      {#if cooldown}
        <div class="lock-hint lock-hint-error" role="alert">{WAIT}</div>
      {:else if wrong}
        <div class="lock-hint lock-hint-error" role="alert">That isn't your PIN.</div>
      {/if}

      <button class="lock-submit" onclick={submit} disabled={!pin || cooldown}>Unlock</button>

      {#if hint && showHint}<div class="lock-hint">Hint: {hint}</div>{/if}
      <div class="lock-links">
        {#if biometricEnabled}
          <button class="lock-forgot" onclick={tryBiometric} disabled={biometricBusy}>Try biometrics again</button>
        {/if}
        {#if hint && !showHint}
          <button class="lock-forgot" onclick={() => showHint = true}>Show hint</button>
        {/if}
        <button class="lock-forgot" onclick={() => goRecovery(true)}>Forgot PIN?</button>
      </div>
    </div>
  {/if}
</div>
{/if}

<style>
  .lock-screen {
    position: fixed; inset: 0; z-index: 10001;
    background: var(--ambient), var(--bg); display: flex; align-items: center; justify-content: center;
    padding: 24px;
  }
  .lock-card {
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    width: min(380px, 100%); padding: 32px 32px 20px; border-radius: var(--r-xl);
  }
  .lock-card.shake { animation: shake var(--dur-large) var(--ease-standard); }
  @keyframes shake {
    10%, 90% { transform: translateX(-2px); }
    20%, 80% { transform: translateX(4px); }
    30%, 50%, 70% { transform: translateX(-8px); }
    40%, 60% { transform: translateX(8px); }
  }
  .lock-mark { width: 40px; height: 40px; fill: var(--accent); margin-bottom: 10px; }
  .lock-title { font-size: var(--fs-t); font-weight: 700; color: var(--text); }
  .lock-sub { font-size: var(--fs-m); color: var(--muted); margin-bottom: 18px; }
  .lock-input {
    width: 100%; text-align: center; letter-spacing: .4em;
    font-size: var(--fs-t); padding: .6rem .7rem;
    border: 1px solid transparent; border-radius: var(--radius-sm);
    background: var(--field-bg); color: var(--text); outline: none;
    transition: border-color var(--dur-hover) var(--ease-hover);
    /* text-align:center centers the typed dots but leaves the caret
       jumping around mid-field as you type, which reads as broken.
       Hiding the caret is the standard fix for centered PIN/OTP inputs;
       the dots remain the visible feedback. */
    caret-color: transparent;
  }
  .lock-input:focus { border-color: var(--accent); }
  .lock-input:disabled { opacity: .6; }
  .lock-input-code { letter-spacing: .1em; font-size: var(--fs-xl); text-transform: uppercase; font-family: var(--mono); }
  .lock-hint { font-size: var(--fs-s); margin-top: 10px; text-align: center; }
  .lock-hint-error { color: var(--danger); }
  .lock-submit {
    width: 100%; margin-top: 14px; padding: .6rem; border: none; border-radius: var(--radius-sm);
    background: var(--text); color: var(--bg); font-size: var(--fs-l); font-weight: 600;
    cursor: pointer; transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .lock-submit:disabled { opacity: .45; cursor: default; }
  .lock-submit:not(:disabled):hover { opacity: .88; }
  .lock-links { display: flex; justify-content: center; gap: 4px; margin-top: 10px; }
  .lock-forgot {
    padding: 6px 10px; background: none; border: none; border-radius: var(--r-s); cursor: pointer;
    font-size: var(--fs-s); color: var(--muted);
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .lock-forgot:hover { color: var(--text); background: var(--hover); }

  .lock-sub-wide { max-width: 280px; line-height: 1.5; margin-bottom: 22px; }
  .lock-confirm-row { display: flex; gap: 10px; width: 100%; }
  .lock-confirm-row .lock-submit { flex: 1; margin-top: 0; }
  .lock-cancel {
    flex: 1; padding: .6rem; border: 1px solid transparent; border-radius: var(--radius-sm);
    background: var(--field-bg); color: var(--text); font-size: var(--fs-l); font-weight: 600;
    cursor: pointer; transition: background var(--dur-hover) var(--ease-hover);
  }
  .lock-cancel:hover { background: var(--hover); }
</style>
