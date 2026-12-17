<script lang="ts">
  import { watch } from '../../watch.svelte';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../../motion';
  import { trapFocus } from '../../focusTrap';
  import { copyText } from '../../shared/settingsHelpers';

  // Shown once, right after setAppLockPin() actually generates a new one
  // (only the very first time a PIN is set — see config.ts) — the
  // plaintext code is never persisted anywhere, so this is the only
  // chance the user gets to see and save it. Continue sets `code` to null.
  interface Props {
    code: string | null;
  }

  let { code = $bindable() }: Props = $props();

  let savedAck = $state(false);
  let copied = $state(false);
  watch(() => code, () => { if (code) { savedAck = false; copied = false; } });

  // The code is dense and easy to mistype when re-copied by hand, so it
  // is copied via Clipboard. Falls back to
  // navigator.clipboard on web/desktop, where @capacitor/clipboard's web
  // implementation already wraps it.
  async function copyRecoveryCode() {
    if (!code || !(await copyText(code))) return;
    copied = true;
    setTimeout(() => { copied = false; }, 2000);
  }
</script>

{#if code}
  <!-- No click-outside-to-close (no click on the scrim) and Escape is
       blocked in SettingsPanel's onWindowKeydown — this can ONLY be
       dismissed via the explicit checkbox + button below. The code is shown
       exactly once; there's no "view it again later" since only its hash is
       ever stored (config.ts). -->
  <div class="mini-modal-scrim" in:fade={scrimIn} out:fade={scrimOut}>
    <div class="mini-modal recovery-modal" use:trapFocus role="dialog" aria-modal="true" aria-label="Save your recovery code" in:dialogIn out:dialogOut>
      <div class="mini-modal-head">
        <span class="mini-modal-title">Save your recovery code</span>
      </div>
      <div class="mini-modal-body">
        <p class="setting-hint">
          If you forget your PIN, this code is the only way back into Offlog — there's no
          account to reset it through. Save it somewhere safe now (a password manager, a note,
          written down). It will not be shown again.
        </p>
        <div class="recovery-code">{code}</div>
        <button class="export-btn recovery-copy-btn" onclick={copyRecoveryCode}>{copied ? 'Copied' : 'Copy'}</button>
        <p class="setting-hint">Copied text can be read by other apps and stays in Windows' clipboard history, so paste it where it belongs straight away.</p>
        <label class="recovery-ack-row">
          <input type="checkbox" bind:checked={savedAck} />
          I've saved this code somewhere safe
        </label>
      </div>
      <div class="mini-modal-actions">
        <button class="btn-primary" onclick={() => code = null} disabled={!savedAck}>Continue</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .recovery-modal { max-width: 420px; }
  .recovery-code {
    font-family: var(--mono); font-size: var(--fs-t); font-weight: 700; letter-spacing: .08em;
    text-align: center; color: var(--accent); background: var(--col-bg);
    border: 1px solid var(--border-strong); border-radius: var(--radius-sm);
    padding: .8rem; margin: .6rem 0;
  }
  .recovery-copy-btn { display: block; margin: 0 auto .8rem; }
  .recovery-ack-row {
    display: flex !important; flex-direction: row !important; align-items: center; gap: .5rem;
    font-size: var(--fs-m); color: var(--text); text-transform: none; letter-spacing: normal;
    font-family: 'Hanken Grotesk', sans-serif; cursor: pointer;
  }
  .recovery-ack-row input[type=checkbox] { appearance: none; flex-shrink: 0; cursor: pointer; width: 18px; height: 18px; margin: 0; border: 1.5px solid var(--check-ring); border-radius: 6px; display: grid; place-items: center; }
  .recovery-ack-row input[type=checkbox]:checked { background: var(--accent); border-color: var(--accent); }
  .recovery-ack-row input[type=checkbox]:checked::after { content: ''; width: 9px; height: 5px; margin-top: -3px; border: solid var(--on-accent); border-width: 0 0 2px 2px; transform: rotate(-45deg); }
</style>
