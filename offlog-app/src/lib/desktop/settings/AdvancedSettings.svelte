<script lang="ts">
  import { fmtLastSynced } from '../../utils';
  import { isNativePlatform } from '../../../config';
  import { openWebLink } from '../openWebLink';
  import { copyText } from '../../shared/settingsHelpers';
  import { FEEDBACK_URL, FEEDBACK_EMAIL } from '../../shared/privacyPoints';
  import { showError } from '../../store';
  import { collectDiagnostics } from '../../diagnostics';

  interface Props {
    isTauri: boolean;
    isTauriDebug: boolean;
    showMaintenanceModal: boolean;
    autoUpdateCheckEnabled: boolean;
    toggleAutoUpdateCheck: () => void;
    globalShortcutEnabled: boolean;
    toggleGlobalShortcut: () => void;
    quickShortcutEnabled: boolean;
    toggleQuickShortcut: () => void;
    appVersion: string;
    updateChecking: boolean;
    updateStatus: string;
    onCheckForUpdate: () => void;
    syncEnabled: boolean;
    syncUrl: string;
    credentialUser: string;
    credentialPass: string;
    syncError: string | null;
    lastErrorAt: string | null;
    resetBusy: boolean;
    resetPcTestData: () => void;
  }

  let {
    isTauri,
    isTauriDebug,
    showMaintenanceModal = $bindable(),
    autoUpdateCheckEnabled,
    toggleAutoUpdateCheck,
    globalShortcutEnabled,
    toggleGlobalShortcut,
    quickShortcutEnabled,
    toggleQuickShortcut,
    appVersion,
    updateChecking,
    updateStatus,
    onCheckForUpdate,
    syncEnabled,
    syncUrl = $bindable(),
    credentialUser = $bindable(),
    credentialPass = $bindable(),
    syncError,
    lastErrorAt,
    resetBusy,
    resetPcTestData
  }: Props = $props();

  let diagCopied = $state(false);
  async function copyDiagnostics() {
    if (!(await copyText(await collectDiagnostics()))) { showError('Could not copy the diagnostics. Please try again.'); return; }
    diagCopied = true;
    setTimeout(() => (diagCopied = false), 2000);
  }

  let emailCopied = $state(false);
  async function copyFeedbackEmail() {
    if (!(await copyText(FEEDBACK_EMAIL))) { showError('Could not copy the address. Please try again.'); return; }
    emailCopied = true;
    setTimeout(() => (emailCopied = false), 2000);
  }
</script>

              {#if isTauri}
                <div class="setting-group">
                  <div class="setting-row">
                    <span class="setting-label">Check for updates automatically</span>
                    <button class="toggle-btn" class:on={autoUpdateCheckEnabled} onclick={toggleAutoUpdateCheck} aria-label="Toggle automatic update checks" role="switch" aria-checked={autoUpdateCheckEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <div class="setting-row">
                    <span class="setting-label">Version {appVersion || '—'}</span>
                    <button class="export-btn" onclick={onCheckForUpdate} disabled={updateChecking}>
                      {updateChecking ? 'Checking…' : 'Check for updates'}
                    </button>
                  </div>
                  {#if updateStatus}<p class="setting-hint compact-hint">{updateStatus}</p>{/if}
                </div>
                <div class="setting-group">
                  <div class="setting-section-title">Shortcuts</div>
                  <div class="setting-row">
                    <span class="setting-label">Open Offlog with Ctrl+Alt+O from any app</span>
                    <button class="toggle-btn" class:on={globalShortcutEnabled} onclick={toggleGlobalShortcut} aria-label="Open Offlog with Ctrl+Alt+O from any app" role="switch" aria-checked={globalShortcutEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <div class="setting-row">
                    <span class="setting-label">Add a task with Ctrl+Alt+N from any app</span>
                    <button class="toggle-btn" class:on={quickShortcutEnabled} onclick={toggleQuickShortcut} aria-label="Add a task with Ctrl+Alt+N from any app" role="switch" aria-checked={quickShortcutEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <p class="setting-hint compact-hint">Turn one off if it types a letter on your keyboard (AltGr).</p>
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
                <button class="link-row link-row-compact" onclick={() => showMaintenanceModal = true}>
                  <span class="link-row-text"><span class="link-row-title">Check and repair</span><span class="link-row-hint">Finds problems in your data, fixes what it safely can, and clears old history.</span></span>
                  <svg viewBox="0 0 8 14" width="7" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 7,7 1,13"/></svg>
                </button>
              </div>

              <div class="setting-group">
                <div class="setting-section-title">Feedback</div>
                <div class="setting-row">
                  <span class="setting-label">Report a bug or idea on GitHub</span>
                  <button class="export-btn" onclick={() => openWebLink(FEEDBACK_URL)}>Open</button>
                </div>
                <div class="setting-row">
                  <span class="setting-label">Email <span class="fb-mail">{FEEDBACK_EMAIL}</span></span>
                  <button class="export-btn" onclick={copyFeedbackEmail}>{emailCopied ? 'Copied' : 'Copy'}</button>
                </div>
                <div class="setting-row">
                  <span class="setting-label">Diagnostics for a problem report</span>
                  <button class="export-btn" onclick={copyDiagnostics} aria-label="Copy diagnostics">{diagCopied ? 'Copied' : 'Copy'}</button>
                </div>
                <p class="setting-hint compact-hint">Nothing is sent from Offlog: these only open GitHub or copy text. Diagnostics hold versions, counts, recent errors and the end of Offlog's log, never your tasks, notes or passwords. Paste them into your report.</p>
              </div>

              {#if syncEnabled}
                <div class="setting-group">
                  <div class="setting-section-title">Your own server</div>
                  <p class="setting-hint">Only if you run one; connecting a phone doesn't need it. Your tasks reach it readable, not encrypted.</p>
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
              {/if}

              {#if isTauriDebug}
                <div class="setting-group">
                  <div class="setting-section-title">Debug build only</div>
                  <p class="setting-hint">Wipes every task/project on this PC and restarts — for testing what a real first-run install looks like, never shown in a release build.</p>
                  <button class="export-btn export-btn-danger" onclick={resetPcTestData} disabled={resetBusy}>
                    {resetBusy ? 'Resetting…' : 'Reset test data'}
                  </button>
                </div>
              {/if}

<style>
  .fb-mail { color: var(--muted); font-weight: 400; margin-left: .35rem; user-select: text; }
</style>
