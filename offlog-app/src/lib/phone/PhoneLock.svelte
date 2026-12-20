<script lang="ts">
  import { needsInput } from '../shared/needsInput';
  let codeEl = $state<HTMLInputElement>();
  // The phone's lock screen: Offlog's own keypad, so no system keyboard rises
  // over it. Same rules as the desktop AppLock: no Back, Escape or scrim way
  // out, only the right PIN, biometrics, or the one-time recovery code.
  import { fade } from 'svelte/transition';
  import { scrimIn } from '../motion';
  import { onMount, onDestroy } from 'svelte';
  import { verifyAppLockPin, clearAppLockPin, getAppLockHint, verifyAppLockRecoveryCode, hasAppLockRecoveryCode, isAppLockBiometricEnabled, isNativePlatform } from '../../config';
  import { trapFocus } from '../focusTrap';
  import { MARK_PATHS } from '../shared/mark';
  import { pauseLeft, recordMiss, clearMisses } from '../lockThrottle';

  interface Props {
    onunlocked?: () => void;
  }

  let { onunlocked }: Props = $props();

  // Intro transitions only run on an update inside the component (see AppLock).
  let ready = $state(false);
  onMount(() => { ready = true; });

  const hint = getAppLockHint();
  const recoveryExists = hasAppLockRecoveryCode();
  const biometricEnabled = isNativePlatform() && isAppLockBiometricEnabled();

  let pin = $state('');
  let wrong = $state(false), shake = $state(false), cooldown = $state(false);
  let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
  // The digits last checked and found wrong: editing them away counts as a
  // wrong try too, or Backspace would allow guessing with no pause at all.
  let missed = '';
  let showHint = $state(false);
  let showRecovery = $state(false), recoveryCode = $state(''), recoveryError = $state(''), recoveryBusy = $state(false);
  let biometricBusy = $state(false);

  // The PIN length isn't stored, so the screen can't know when typing is
  // done: it unlocks the moment the digits match, and treats a pause (or the
  // 8-digit maximum) on a non-matching PIN as one wrong attempt.
  const PAUSE_MS = 1300;
  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  let checkSeq = 0;

  function unlock() { clearMisses(); onunlocked?.(); }

  function startPause(ms: number) {
    cooldown = true; pin = ''; missed = '';
    clearTimeout(pauseTimer); checkSeq++;
    clearTimeout(cooldownTimer);
    cooldownTimer = setTimeout(() => { cooldown = false; }, ms);
  }
  function countMiss() {
    missed = '';
    const ms = recordMiss();
    if (ms) startPause(ms);
  }

  async function check() {
    clearTimeout(pauseTimer);
    if (cooldown || pin.length < 4) return;
    const tried = pin, seq = ++checkSeq;
    if (await verifyAppLockPin(tried)) { if (seq === checkSeq) unlock(); return; }
    if (seq !== checkSeq || pin !== tried) return;
    missed = tried;
    if (tried.length >= 8) fail();
    else pauseTimer = setTimeout(() => { if (pin === tried) fail(); }, PAUSE_MS);
  }

  function fail() {
    clearTimeout(pauseTimer);
    checkSeq++;
    wrong = true; shake = true; pin = '';
    setTimeout(() => { shake = false; }, 400);
    // A light throttle on idle guessing, as on the desktop lock screen.
    countMiss();
  }

  function press(d: string) {
    if (cooldown || pin.length >= 8) return;
    pin += d; wrong = false;
    check();
  }
  function back() { if (pin) { if (pin === missed) countMiss(); if (!pin) return; pin = pin.slice(0, -1); wrong = false; checkSeq++; clearTimeout(pauseTimer); check(); } }

  function onKey(e: KeyboardEvent) {
    if (showRecovery) return;
    if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); back(); }
    else if (e.key === 'Enter' && pin.length >= 4) { e.preventDefault(); clearTimeout(pauseTimer); verifyAppLockPin(pin).then(ok => ok ? unlock() : fail()); }
  }

  async function tryBiometric() {
    if (biometricBusy) return;
    biometricBusy = true;
    try {
      const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
      const available = await NativeBiometric.isAvailable();
      if (!available.isAvailable) return;
      await NativeBiometric.verifyIdentity({ maxAttempts: 5, reason: 'Unlock Offlog', title: 'Unlock Offlog' });
      unlock();
    } catch { /* cancelled or failed: the keypad stays */ } finally {
      biometricBusy = false;
    }
  }
  onMount(() => {
    const left = pauseLeft();
    if (left) startPause(left);
    if (biometricEnabled) tryBiometric();
  });
  onDestroy(() => { clearTimeout(pauseTimer); clearTimeout(cooldownTimer); });

  // Recovery must need the one-time code; a plain confirm-and-clear would
  // be a bypass reachable with no knowledge at all.
  async function submitRecovery() {
    if (recoveryBusy || !recoveryCode.trim()) return;
    recoveryBusy = true;
    const ok = await verifyAppLockRecoveryCode(recoveryCode);
    recoveryBusy = false;
    if (!ok) { recoveryError = "That code doesn't match."; return; }
    clearAppLockPin();
    unlock();
  }

  let dots = $derived(Math.max(4, pin.length));
  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
</script>

<svelte:window onkeydown={onKey} />

{#if ready}
<div class="lock" use:trapFocus in:fade={scrimIn}>
  <div class="head">
    <svg class="mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path d={d} />{/each}</svg>
    <h1>{showRecovery ? 'Enter your recovery code' : 'Offlog is locked'}</h1>
    {#if !showRecovery}
      <p class="sub" aria-live="polite">
        {#if cooldown}Too many tries. Wait a few seconds.{:else if wrong}<span class="err">That isn't your PIN.</span>{:else if showHint && hint}Hint: {hint}{:else}Enter your PIN{/if}
      </p>
    {/if}
  </div>

  {#if !showRecovery}
    <div class="dots" class:shake role="img" aria-label="{pin.length} of up to 8 digits entered">
      {#each Array(dots) as _, i}<span class="dot" class:on={i < pin.length}></span>{/each}
    </div>

    <div class="pad">
      {#each KEYS as k}<button class="key" onclick={() => press(k)} disabled={cooldown} aria-label={k}>{k}</button>{/each}
      {#if biometricEnabled}
        <button class="key" onclick={tryBiometric} disabled={biometricBusy} aria-label="Unlock with fingerprint or face">
          <svg class="big" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg>
        </button>
      {:else}<span></span>{/if}
      <button class="key" onclick={() => press('0')} disabled={cooldown} aria-label="0">0</button>
      <button class="key del" onclick={back} disabled={!pin} aria-label="Delete a digit">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6H9.5L4 12l5.5 6H20a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/></svg>
      </button>
    </div>

    <div class="foot">
      {#if hint && !showHint}<button class="link" onclick={() => { showHint = true; wrong = false; }}>Show hint</button>{/if}
      <button class="link" onclick={() => { showRecovery = true; recoveryError = ''; recoveryCode = ''; }}>Forgot PIN?</button>
    </div>
  {:else}
    <div class="rec">
      {#if recoveryExists}
        <p class="say">It's the code you saved when you set your PIN. It removes the PIN lock; your tasks stay as they are, and you can set a new PIN in Settings.</p>
        <!-- svelte-ignore a11y_autofocus -->
        <input class="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX" aria-label="Recovery code" autofocus
          bind:this={codeEl} bind:value={recoveryCode} oninput={() => (recoveryError = '')} onkeydown={(e) => { if (e.key === 'Enter') submitRecovery(); }} />
        {#if recoveryError}<p class="err" role="alert">{recoveryError}</p>{/if}
        <button class="go" use:needsInput={{ why: !recoveryCode.trim() && 'Type your recovery code first', field: () => codeEl }} onclick={submitRecovery} disabled={recoveryBusy}>Unlock with code</button>
      {:else}
        <p class="say">No recovery code was saved on this phone, so the PIN lock can't be removed without the PIN. Try the hint, if you set one.</p>
      {/if}
      <button class="link" onclick={() => (showRecovery = false)}>Back to PIN</button>
    </div>
  {/if}
</div>
{/if}

<style>
  .lock {
    position: fixed; inset: 0; z-index: 10001; background: var(--bg); color: var(--text);
    display: flex; flex-direction: column; align-items: center;
    padding: calc(env(safe-area-inset-top, 0px) + 56px) 24px calc(env(safe-area-inset-bottom, 0px) + 20px);
    overflow-y: auto;
  }
  .head { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; }
  .mark { width: 52px; height: 52px; fill: var(--accent); }
  h1 { margin: 6px 0 0; font-size: 22px; font-weight: 600; }
  .sub { margin: 0; min-height: 22px; font-size: 15px; color: var(--faint); }
  .err { color: var(--danger); }
  .dots { display: flex; gap: 18px; margin: 30px 0 38px; }
  .dot { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--text); transition: background var(--dur-small) var(--ease-standard); }
  .dot.on { background: var(--text); }
  .dots.shake { animation: shake var(--dur-large) var(--ease-standard); }
  @keyframes shake {
    10%, 90% { transform: translateX(-2px); }
    20%, 80% { transform: translateX(4px); }
    30%, 50%, 70% { transform: translateX(-8px); }
    40%, 60% { transform: translateX(8px); }
  }
  .pad { display: grid; grid-template-columns: repeat(3, 76px); gap: 16px 28px; }
  .key {
    width: 76px; height: 76px; border-radius: 50%; border: 0; padding: 0; cursor: pointer;
    background: var(--surface); color: var(--text); box-shadow: var(--elev-1);
    font: inherit; font-size: 30px; font-weight: 500; display: flex; align-items: center; justify-content: center;
    -webkit-tap-highlight-color: transparent; transition: background var(--dur-hover) var(--ease-hover);
  }
  .key:active:not(:disabled) { background: color-mix(in srgb, var(--text) 12%, var(--surface)); }
  .key:disabled { opacity: .45; cursor: default; }
  /* Fingerprint and delete are keys like the digits, so the row reads as one pad. */
  .key.del:disabled { opacity: 1; color: var(--faint); }
  .key svg.big { width: 34px; height: 34px; stroke-width: 1.7; }
  .key svg { width: 28px; height: 28px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .foot { margin-top: auto; padding-top: 24px; display: flex; gap: 28px; }
  .link { background: none; border: 0; padding: 10px 4px; cursor: pointer; font: inherit; font-size: 15px; font-weight: 600; color: var(--accent); }
  .rec { width: 100%; max-width: 360px; margin-top: 22px; display: flex; flex-direction: column; align-items: stretch; gap: 14px; }
  .say { margin: 0; font-size: 15px; line-height: 1.5; color: var(--muted); text-align: center; }
  .code {
    width: 100%; box-sizing: border-box; border: 0; outline: none; border-radius: 14px; padding: 14px;
    background: var(--surface); color: var(--text); box-shadow: inset 0 0 0 1px var(--border);
    font: inherit; font-size: 20px; letter-spacing: .12em; text-align: center; text-transform: uppercase;
  }
  .code:focus { box-shadow: inset 0 0 0 2px var(--accent); }
  .rec .err { margin: -4px 0 0; text-align: center; font-size: 14px; }
  .go {
    border: 0; border-radius: 14px; padding: 14px; cursor: pointer; font: inherit; font-size: 16px; font-weight: 700;
    background: var(--text); color: var(--bg);
  }
  .go:disabled { opacity: .45; cursor: default; }
  .rec .link { align-self: center; }

  /* Sideways there is no room for the keypad under the title: the title,
     dots and links take the left, the keypad (or the recovery form) the right. */
  @media (orientation: landscape) and (max-height: 500px) {
    .lock {
      display: grid; grid-template-columns: minmax(0, 320px) auto; grid-template-rows: 1fr auto auto auto 1fr;
      column-gap: 56px; justify-content: center; align-content: center;
      padding: calc(env(safe-area-inset-top, 0px) + 12px) calc(env(safe-area-inset-right, 0px) + 24px) calc(env(safe-area-inset-bottom, 0px) + 12px) calc(env(safe-area-inset-left, 0px) + 24px);
    }
    .head { grid-column: 1; grid-row: 2; gap: 8px; }
    .mark { width: 40px; height: 40px; }
    .dots { grid-column: 1; grid-row: 3; justify-content: center; margin: 18px 0 8px; }
    .foot { grid-column: 1; grid-row: 4; margin-top: 0; padding-top: 0; justify-content: center; }
    .pad { grid-column: 2; grid-row: 1 / 6; align-self: center; grid-template-columns: repeat(3, 60px); gap: 10px 22px; }
    .key { width: 60px; height: 60px; font-size: 24px; }
    .rec { grid-column: 2; grid-row: 1 / 6; align-self: center; width: 340px; margin-top: 0; }
  }
</style>
