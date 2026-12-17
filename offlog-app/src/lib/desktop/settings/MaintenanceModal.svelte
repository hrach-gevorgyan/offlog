<script lang="ts">
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../../motion';
  import { trapFocus } from '../../focusTrap';
  import { confirmAction } from '../../confirm';
  import { showError } from '../../store';
  import { runMaintenanceSteps, type IntegrityIssue, type MaintStepResult } from '../../db';
  import { freshMaintSteps, summarizeIssues, type MaintStep } from '../../shared/settingsHelpers';

  // Lives in Advanced as a "Check and repair" modal rather than its own tab:
  // the step list/progress bar is the clearest case for Settings'
  // multi-step-flows-open-as-a-modal rule. Stays mounted while Settings is
  // open, so a run (and its result) outlives closing the dialog.
  interface Props {
    open: boolean;
    /** Storage figures change after a run. */
    onfinished: () => Promise<void>;
  }

  let { open = $bindable(), onfinished }: Props = $props();

  let maintRunning = $state(false);
  let maintSteps = $state.raw<MaintStep[]>(freshMaintSteps());
  let maintRemainingIssues = $state.raw<IntegrityIssue[]>([]);

  function setMaintStep(key: MaintStepResult['key'], patch: Partial<MaintStep>) {
    maintSteps = maintSteps.map(s => s.key === key ? { ...s, ...patch } : s);
  }

  // Step sequencing/message-formatting lives in db.ts's
  // runMaintenanceSteps() — testable directly against a
  // mocked db.ts, without mounting this whole file. This is just the thin
  // UI wiring: forward each emitted step into the reactive step list, and
  // handle the one thing that's genuinely this component's job (marking
  // whichever step was running when something threw).
  // Cancellation is cooperative: runMaintenanceSteps polls this between
  // steps, so whichever step is already in flight still finishes.
  let maintCancelled = $state(false);
  // What the check step found, kept so the modal can show it after the run
  // rather than only inside the confirm dialog the user already dismissed.
  let maintFoundIssues = $state.raw<IntegrityIssue[]>([]);

  async function runMaintenance() {
    maintRunning = true;
    maintCancelled = false;
    maintSteps = freshMaintSteps();
    maintRemainingIssues = [];
    maintFoundIssues = [];
    try {
      const { remainingIssues } = await runMaintenanceSteps(
        (step) => setMaintStep(step.key, { status: step.status, note: step.note }),
        {
          // Repair rewrites documents and drops conflicting revisions with
          // no undo, so it asks first rather than doing it on the way past --
          // and names what it found, since "12 problems" tells nobody what
          // is about to change.
          confirmRepair: (issues) => {
            maintFoundIssues = issues;
            const lines = summarizeIssues(issues)
              .map(g => `• ${g.text}${g.manual ? ' (needs your review — not fixed automatically)' : ''}`)
              .join('\n');
            return confirmAction(
              `Found ${issues.length} problem${issues.length === 1 ? '' : 's'}:\n\n${lines}\n\nRepair the ones that can be fixed safely? This rewrites those items and cannot be undone.`,
              { confirmLabel: 'Repair', cancelLabel: 'Skip' },
            );
          },
          isCancelled: () => maintCancelled,
        },
      );
      maintRemainingIssues = remainingIssues;
      await onfinished();
    } catch {
      const runningIdx = maintSteps.findIndex(s => s.status === 'running');
      if (runningIdx >= 0) setMaintStep(maintSteps[runningIdx].key, { status: 'error', note: 'Could not finish. Please try again.' });
      showError('Could not finish Check and repair. Please try again.');
    } finally {
      maintRunning = false;
      maintCancelled = false;
    }
  }

  let maintProgress = $derived(Math.round((maintSteps.filter(s => s.status === 'done' || s.status === 'skipped' || s.status === 'error').length / (maintSteps.length || 1)) * 100));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if open}
  <div class="mini-modal-scrim" onclick={(e) => { if (e.target === e.currentTarget) open = false; }} in:fade={scrimIn} out:fade={scrimOut}>
    <div class="mini-modal" use:trapFocus role="dialog" aria-modal="true" aria-label="Check and repair" in:dialogIn out:dialogOut>
      <div class="mini-modal-head">
        <span class="mini-modal-title">Check and repair</span>
        <button class="mini-modal-close" onclick={() => open = false} aria-label="Close">✕</button>
      </div>
      <div class="mini-modal-body">
        <p class="setting-hint">
          Runs a full check in order: looks for problems with your data, repairs what it safely can,
          clears old activity history (6+ months) and old Recycle bin items (3+ months), then frees up
          the space they were using.
        </p>

        <div class="progress-track"><div class="progress-fill" style="width:{maintProgress}%"></div></div>

        <div class="maint-steps">
          {#each maintSteps as step (step.key)}
            <div class="maint-step" class:running={step.status === 'running'}>
              <span class="maint-step-icon" class:done={step.status === 'done'} class:skipped={step.status === 'skipped'} class:error={step.status === 'error'} class:running={step.status === 'running'}>
                {#if step.status === 'done'}✓
                {:else if step.status === 'skipped'}–
                {:else if step.status === 'error'}✕
                {:else if step.status === 'running'}<span class="spinner"></span>
                {/if}
              </span>
              <span class="maint-step-label">{step.label}</span>
              {#if step.note}<span class="maint-step-note">{step.note}</span>{/if}
            </div>
          {/each}
        </div>

        {#if maintFoundIssues.length > 0}
          <div class="integrity-list">
            {#each summarizeIssues(maintFoundIssues) as group}
              <div class="integrity-row">{group.text}{group.manual ? ' — needs your review' : ''}</div>
            {/each}
          </div>
          <p class="setting-hint">What the check found.</p>
        {/if}

        {#if maintRemainingIssues.length > 0}
          <div class="integrity-list">
            {#each maintRemainingIssues.slice(0, 8) as issue}
              <div class="integrity-row">{issue.description}</div>
            {/each}
          </div>
          <p class="setting-hint">These need manual review — not safe to fix automatically.</p>
        {/if}
      </div>
      <div class="mini-modal-actions">
        {#if maintRunning}
          <button class="export-btn" onclick={() => maintCancelled = true} disabled={maintCancelled}
                  title={maintCancelled ? 'The step already running has to finish first' : 'Stop after the current step'}>
            {maintCancelled ? 'Stopping after this step…' : 'Cancel'}
          </button>
        {/if}
        <button class="btn-primary" onclick={runMaintenance} disabled={maintRunning}>
          {maintRunning ? 'Running…' : maintSteps.some(s => s.status === 'done') ? 'Check again' : 'Check and repair'}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* In the body's flex column a long result list squeezed the bar to nothing. */
  .progress-track { height: 6px; flex-shrink: 0; border-radius: 3px; background: var(--border); overflow: hidden; }
  .progress-fill { height: 100%; background: var(--accent); border-radius: 3px; transition: width var(--dur-small) var(--ease-standard); }

  .maint-steps { display: flex; flex-direction: column; gap: .5rem; }
  .maint-step { display: grid; grid-template-columns: 18px minmax(0, 1fr); align-items: center; gap: 1px .7rem; padding: .4rem .1rem; border-radius: var(--radius-sm); }
  .maint-step.running { background: color-mix(in srgb, var(--accent) 8%, transparent); }

  .maint-step-icon {
    width: 18px; height: 18px; flex-shrink: 0; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    font-size: var(--fs-xs); font-weight: 700; color: var(--faint);
    border: 1.5px solid var(--border-strong);
  }
  .maint-step-icon.done    { color: var(--success-ink); border-color: var(--success); background: color-mix(in srgb, var(--success) 14%, transparent); }
  .maint-step-icon.skipped { color: var(--faint); }
  .maint-step-icon.error   { color: color-mix(in srgb, var(--danger) 82%, var(--text)); border-color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); }
  .maint-step-icon.running { border-color: var(--accent); }

  .spinner {
    width: 9px; height: 9px; border-radius: 50%;
    border: 1.5px solid color-mix(in srgb, var(--accent) 30%, transparent);
    border-top-color: var(--accent);
    animation: spin .7s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  .maint-step-label { font-size: var(--fs-m); color: var(--text); }
  .maint-step-note { grid-column: 2; font-size: var(--fs-xs); color: var(--faint); }

  .integrity-list {
    display: flex; flex-direction: column; gap: 3px;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-sm);
    padding: .5rem .65rem; max-height: 140px; overflow-y: auto; flex-shrink: 0;
  }
  .integrity-row { font-size: var(--fs-s); color: var(--muted); line-height: 1.4; }
</style>
