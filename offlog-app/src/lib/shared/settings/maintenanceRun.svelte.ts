import { showError } from '../../store';
import { runMaintenanceSteps, type IntegrityIssue, type MaintStepResult } from '../../db';
import { freshMaintSteps, type MaintStep } from '../settingsHelpers';

// One Check and repair run on both shells. Step sequencing and the step
// notes live in db.ts's runMaintenanceSteps(); this forwards each emitted
// step into the reactive list and marks whichever step was running when
// something threw. Lives as long as its screen, so a run (and its result)
// outlives closing the PC's dialog.
export class MaintenanceRun {
  running = $state(false);
  steps = $state.raw<MaintStep[]>(freshMaintSteps());
  remainingIssues = $state.raw<IntegrityIssue[]>([]);
  // Cooperative: runMaintenanceSteps polls this between steps, so whichever
  // step is already in flight still finishes.
  cancelled = $state(false);
  // What the check step found, kept so it still shows after the repair
  // question has been answered.
  foundIssues = $state.raw<IntegrityIssue[]>([]);
  private confirmRepair: (issues: IntegrityIssue[]) => Promise<boolean>;
  private onfinished: () => Promise<void>;

  /**
   * confirmRepair: Repair rewrites items and drops conflicting versions with
   * no undo, so the shell asks first (the PC's dialog, the phone's sheet).
   * onfinished: after a run that finished; storage figures change.
   */
  constructor(opts: { confirmRepair: (issues: IntegrityIssue[]) => Promise<boolean>; onfinished: () => Promise<void> }) {
    this.confirmRepair = opts.confirmRepair;
    this.onfinished = opts.onfinished;
  }

  private setStep(key: MaintStepResult['key'], patch: Partial<MaintStep>) {
    this.steps = this.steps.map(s => s.key === key ? { ...s, ...patch } : s);
  }

  run = async () => {
    this.running = true;
    this.cancelled = false;
    this.steps = freshMaintSteps();
    this.remainingIssues = [];
    this.foundIssues = [];
    try {
      const { remainingIssues } = await runMaintenanceSteps(
        (step) => this.setStep(step.key, { status: step.status, note: step.note }),
        {
          confirmRepair: (issues) => {
            this.foundIssues = issues;
            return this.confirmRepair(issues);
          },
          isCancelled: () => this.cancelled,
        },
      );
      this.remainingIssues = remainingIssues;
      await this.onfinished();
    } catch {
      const running = this.steps.find(s => s.status === 'running');
      if (running) this.setStep(running.key, { status: 'error', note: 'Could not finish. Please try again.' });
      showError('Could not finish Check and repair. Please try again.');
    } finally {
      this.running = false;
      this.cancelled = false;
    }
  };

  cancel = () => { this.cancelled = true; };
}
