<script lang="ts">
  import { fmtLastSynced } from '../../utils';
  import { isNativePlatform } from '../../../config';
  import { openWebLink } from '../openWebLink';
  import { copyText } from '../../shared/settingsHelpers';
  import { FEEDBACK_URL, FEEDBACK_EMAIL } from '../../shared/privacyPoints';
  import { showError } from '../../store';

  export let isTauri: boolean;
  export let isTauriDebug: boolean;
  export let showMaintenanceModal: boolean;
  export let autoUpdateCheckEnabled: boolean;
  export let toggleAutoUpdateCheck: () => void;
  export let globalShortcutEnabled: boolean;
  export let toggleGlobalShortcut: () => void;
  export let quickShortcutEnabled: boolean;
  export let toggleQuickShortcut: () => void;
  export let appVersion: string;
  export let updateChecking: boolean;
  export let updateStatus: string;
  export let onCheckForUpdate: () => void;
  export let syncEnabled: boolean;
  export let syncUrl: string;
  export let credentialUser: string;
  export let credentialPass: string;
  export let syncError: string | null;
  export let lastErrorAt: string | null;
  export let resetBusy: boolean;
  export let resetPcTestData: () => void;

  let emailCopied = false;
  async function copyFeedbackEmail() {
    if (!(await copyText(FEEDBACK_EMAIL))) { showError('Could not copy the address. Please try again.'); return; }
    emailCopied = true;
    setTimeout(() => (emailCopied = false), 2000);
  }
</script>

              <div class="setting-group">
                <div class="setting-section-title">Maintenance</div>
                <button class="link-row link-row-compact" on:click={() => showMaintenanceModal = true}>
                  <span class="link-row-text"><span class="link-row-title">Run maintenance</span><span class="link-row-hint">Checks your data for problems, repairs what it safely can, and clears old history.</span></span>
                  <svg viewBox="0 0 8 14" width="7" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 7,7 1,13"/></svg>
                </button>
              </div>

              {#if isTauri}
                <div class="setting-group">
                  <div class="setting-section-title">Windows</div>
                  <div class="setting-row">
                    <span class="setting-label">Open Offlog with Ctrl+Alt+O from any app</span>
                    <button class="toggle-btn" class:on={globalShortcutEnabled} on:click={toggleGlobalShortcut} aria-label="Open Offlog with Ctrl+Alt+O from any app" role="switch" aria-checked={globalShortcutEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <div class="setting-row">
                    <span class="setting-label">Add a task with Ctrl+Alt+N from any app</span>
                    <button class="toggle-btn" class:on={quickShortcutEnabled} on:click={toggleQuickShortcut} aria-label="Add a task with Ctrl+Alt+N from any app" role="switch" aria-checked={quickShortcutEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <p class="setting-hint compact-hint">Turn one off if it types a letter on your keyboard (AltGr).</p>
                </div>
                <div class="setting-group">
                  <div class="setting-section-title">Software updates</div>
                  <div class="setting-row">
                    <span class="setting-label">Check automatically in the background</span>
                    <button class="toggle-btn" class:on={autoUpdateCheckEnabled} on:click={toggleAutoUpdateCheck} aria-label="Toggle automatic update checks" role="switch" aria-checked={autoUpdateCheckEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <div class="setting-row">
                    <span class="setting-label">Version {appVersion || '—'}</span>
                    <button class="export-btn" on:click={onCheckForUpdate} disabled={updateChecking}>
                      {updateChecking ? 'Checking…' : 'Check for updates'}
                    </button>
                  </div>
                  {#if updateStatus}<p class="setting-hint compact-hint">{updateStatus}</p>{/if}
                </div>
              {:else if isNativePlatform()}
                <div class="setting-group">
                  <div class="setting-section-title">About</div>
                  <div class="setting-row">
                    <span class="setting-label">Version</span>
                    <span class="setting-value">{appVersion || '—'}</span>
                  </div>
                  <p class="setting-hint">Updates on this platform come through the Play Store.</p>
                </div>
              {/if}

              <div class="setting-group">
                <div class="setting-section-title">Feedback</div>
                <div class="setting-row">
                  <span class="setting-label">Report a bug or idea on GitHub</span>
                  <button class="export-btn" on:click={() => openWebLink(FEEDBACK_URL)}>Open</button>
                </div>
                <div class="setting-row">
                  <span class="setting-label">Email <span class="fb-mail">{FEEDBACK_EMAIL}</span></span>
                  <button class="export-btn" on:click={copyFeedbackEmail}>{emailCopied ? 'Copied' : 'Copy'}</button>
                </div>
                <p class="setting-hint compact-hint">Nothing is sent from Offlog: these only open GitHub or copy the address.</p>
              </div>

              {#if syncEnabled}
                <div class="setting-group">
                  <div class="setting-section-title">Manual server connection (advanced)</div>
                  <p class="setting-hint">Only if you run your own sync server. Pairing a device doesn't need this. A server you enter here instead of the built-in one receives your tasks readable, not end-to-end encrypted.</p>
                  <label class="field-label">
                    Server address
                    <input bind:value={syncUrl} placeholder="http://192.168.1.100:5984/offlog" />
                  </label>
                  <label class="field-label">
                    Username
                    <input bind:value={credentialUser} placeholder="offlog" />
                  </label>
                  <label class="field-label">
                    Password
                    <input type="password" bind:value={credentialPass} />
                  </label>
                  {#if syncError && lastErrorAt}
                    <p class="setting-hint setting-hint-warn">Last error at {fmtLastSynced(lastErrorAt)}: {syncError}</p>
                  {/if}
                </div>
              {:else}
                <div class="setting-group">
                  <div class="setting-section-title">Manual server connection (advanced)</div>
                  <p class="setting-hint">Turn on Sync to configure this.</p>
                </div>
              {/if}

              {#if isTauriDebug}
                <div class="setting-group">
                  <div class="setting-section-title">Debug build only</div>
                  <p class="setting-hint">Wipes every task/project on this PC and restarts — for testing what a real first-run install looks like, never shown in a release build.</p>
                  <button class="export-btn export-btn-danger" on:click={resetPcTestData} disabled={resetBusy}>
                    {resetBusy ? 'Resetting…' : 'Reset test data'}
                  </button>
                </div>
              {/if}

<style>
  .fb-mail { color: var(--muted); font-weight: 400; margin-left: .35rem; user-select: text; }
</style>
