<script lang="ts">
  import CustomSelect from '../CustomSelect.svelte';
  import ConfirmPinGate from '../ConfirmPinGate.svelte';
  import { isNativePlatform } from '../../../config';

  // A dropdown, not the segmented control Theme/Week-starts-on use —
  // those read fine at 2-3 short options, but 4 numeric ones ("1m 5m 15m
  // 30m") in a row are cramped.
  const LOCK_TIMEOUT_OPTIONS = [
    { value: '0', label: 'Immediately' },
    { value: '1', label: '1 minute' },
    { value: '5', label: '5 minutes' },
    { value: '15', label: '15 minutes' },
    { value: '30', label: '30 minutes' },
  ];

  interface Props {
    appLockEnabled: boolean;
    showPinForm: boolean;
    openPinForm: () => void;
    newPin: string;
    confirmPin: string;
    pinHint: string;
    pinError: string;
    pinSaving: boolean;
    savePin: () => void;
    pinGateMode: 'change' | 'remove' | null;
    onPinGateVerified: () => void;
    lockTimeoutStr: string;
    onLockTimeoutChange: (v: string) => void;
    biometricEnabled: boolean;
    biometricBusy: boolean;
    biometricError: string;
    biometricNoneEnrolled: boolean;
    toggleBiometric: () => void;
    openBiometricEnrollment: () => void;
    privacyScreenEnabled: boolean;
    togglePrivacyScreen: () => void;
  }

  let {
    appLockEnabled,
    showPinForm = $bindable(),
    openPinForm,
    newPin = $bindable(),
    confirmPin = $bindable(),
    pinHint = $bindable(),
    pinError,
    pinSaving,
    savePin,
    pinGateMode = $bindable(),
    onPinGateVerified,
    lockTimeoutStr = $bindable(),
    onLockTimeoutChange,
    biometricEnabled,
    biometricBusy,
    biometricError,
    biometricNoneEnrolled,
    toggleBiometric,
    openBiometricEnrollment,
    privacyScreenEnabled,
    togglePrivacyScreen
  }: Props = $props();

  // Matches ConfirmPinGate's own onPinInput -- that re-auth field already
  // strips non-digits live; this, the primary entry form for the same PIN
  // value, only rejected them on Save, so a stray letter went unnoticed
  // until after Confirm PIN and the hint were filled in too.
  function onNewPinInput(e: Event) { newPin = (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 8); }
  function onConfirmPinInput(e: Event) { confirmPin = (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 8); }

  // Previously all four checks in savePin() (length, digits, match, hint)
  // ran only on click -- a mismatched Confirm PIN surfaced only after
  // filling in the hint too. This one is worth catching live: it's the
  // check most likely to trip on a simple typo, and the earliest point a
  // typo becomes checkable is the moment Confirm PIN is at least as long
  // as New PIN (before that, of course it doesn't match yet).
  let confirmMismatch = $derived(confirmPin.length >= newPin.length && confirmPin.length > 0 && confirmPin !== newPin);
  const PIN_INTRO = "Asked for when Offlog opens. It isn't encryption, so keep this device's own lock on too.";
</script>

{#snippet pinForm()}
                <label class="field-label">
                  New PIN
                  <input type="password" inputmode="numeric" autocomplete="off" maxlength="8" value={newPin} oninput={onNewPinInput} placeholder="4–8 digits" />
                </label>
                <label class="field-label">
                  Confirm PIN
                  <input type="password" inputmode="numeric" autocomplete="off" maxlength="8" value={confirmPin} oninput={onConfirmPinInput} placeholder="4–8 digits" />
                </label>
                {#if confirmMismatch && !pinError}<p class="setting-hint setting-hint-warn compact-hint">Doesn't match yet</p>{/if}
                <label class="field-label">
                  Hint (optional)
                  <input type="text" maxlength="60" bind:value={pinHint} placeholder="A reminder only you'd understand" />
                </label>
                {#if pinError}<p class="setting-hint setting-hint-warn">{pinError}</p>{/if}
                <div class="setting-row set-end">
                  <button class="export-btn" onclick={() => showPinForm = false}>Cancel</button>
                  <button class="export-btn" onclick={savePin} disabled={pinSaving}>{pinSaving ? 'Saving…' : 'Save PIN'}</button>
                </div>
{/snippet}

              <div class="setting-group">
                {#if !appLockEnabled && !showPinForm}
                  <div class="setting-row">
                    <span class="set-text"><span class="setting-label">PIN</span><span class="setting-hint">{PIN_INTRO}</span></span>
                    <button class="export-btn" onclick={openPinForm}>Set a PIN</button>
                  </div>
                {/if}

                {#if !appLockEnabled}
                  {#if showPinForm}
                    {@render pinForm()}
                  {/if}
                {:else if pinGateMode}
                  <ConfirmPinGate
                    message={pinGateMode === 'remove'
                      ? 'Turn off the PIN lock? Offlog will no longer require a PIN to open. Enter your current PIN to confirm.'
                      : 'Enter your current PIN to change it.'}
                    confirmLabel={pinGateMode === 'remove' ? 'Turn off' : 'Continue'}
                    danger={pinGateMode === 'remove'}
                    onverified={onPinGateVerified}
                    oncancel={() => pinGateMode = null}
                  />
                {:else if !showPinForm}
                  <div class="setting-row">
                    <span class="set-text"><span class="setting-label">PIN is set</span><span class="setting-hint">{PIN_INTRO}</span></span>
                    <button class="export-btn" onclick={() => pinGateMode = 'change'}>Change PIN</button>
                    <button class="export-btn" onclick={() => pinGateMode = 'remove'}>Remove PIN</button>
                  </div>
                {:else}
                  {@render pinForm()}
                {/if}
              </div>

              {#if appLockEnabled}
                <div class="setting-group">
                  <div class="setting-row">
                    <span class="set-text"><span class="setting-label">Lock again after</span><span class="setting-hint">Closing Offlog always locks it.</span></span>
                    <div class="set-select"><CustomSelect options={LOCK_TIMEOUT_OPTIONS} bind:value={lockTimeoutStr} ariaLabel="Lock again after" onchange={(v) => onLockTimeoutChange(v)} /></div>
                  </div>
                </div>
              {/if}

              {#if isNativePlatform() && appLockEnabled}
                <div class="setting-group">
                  <div class="setting-section-title">Biometric unlock</div>
                  <div class="setting-row">
                    <div class="setting-label">Unlock with fingerprint or face</div>
                    <button class="toggle-btn" class:on={biometricEnabled} onclick={toggleBiometric} disabled={biometricBusy} aria-label="Unlock with fingerprint or face" role="switch" aria-checked={biometricEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <p class="setting-hint">A faster path on top of your PIN, not a replacement — the PIN still works, and is still the only way to change or recover the lock.</p>
                  {#if biometricError}<p class="setting-hint setting-hint-error">{biometricError}</p>{/if}
                  {#if biometricNoneEnrolled}
                    <button class="export-btn" onclick={openBiometricEnrollment}>Open enrollment settings</button>
                  {/if}
                </div>

                <div class="setting-group">
                  <div class="setting-section-title">Privacy screen</div>
                  <div class="setting-row">
                    <div class="setting-label">Hide Offlog in recent apps</div>
                    <button class="toggle-btn" class:on={privacyScreenEnabled} onclick={togglePrivacyScreen} aria-label="Hide Offlog in recent apps" role="switch" aria-checked={privacyScreenEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <p class="setting-hint">Extra privacy, beyond the PIN lock: when on, nobody can see your tasks in the recent-apps switcher or in a screenshot — Android blocks both at the same time, there's no way to have one without the other. Off by default since blocking screenshots is a real tradeoff (you can't screenshot your own tasks either), not just a cosmetic choice.</p>
                </div>
              {/if}

