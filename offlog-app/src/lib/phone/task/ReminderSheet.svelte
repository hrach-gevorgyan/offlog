<script lang="ts">
  import type { TaskDoc } from '../../types';
  import ReminderPicker from './ReminderPicker.svelte';
  import { requestPermission, permissionState } from '../../notifications';
  import { getDefaultReminderTime, getNotificationsEnabled } from '../../../config';
  import { fmtTime } from '../../utils';
  import { dueDateToReminderInput } from '../../shared/taskHelpers';

  interface Props {
    task: TaskDoc;
    save: (changes: Partial<TaskDoc>, err: string) => Promise<boolean>;
    ondone?: () => void;
  }

  let { task, save, ondone }: Props = $props();

  const ERR = 'Could not save the reminder. Please try again.';
  const defTime = getDefaultReminderTime();
  const timeLabel = (hhmm: string) => fmtTime(new Date(`1970-01-01T${hhmm}`));

  // `done`: a reminder was set or removed; the sheet can close.

  let onDue = $derived(!!task.remindOnDue);

  // The first reminder is the moment the permission makes sense, so that's
  // when Android is asked; never at launch.
  function askOnce() { if ($permissionState === 'default') requestPermission(); }

  async function setAt(iso: string) {
    if (iso) askOnce();
    if (await save(iso ? { reminder_at: iso } : { reminder_at: null, remindOnDue: false }, ERR)) ondone?.();
  }

  // On: the reminder follows the due date at the default reminder time.
  // Off: the last derived time stays as a plain reminder.
  function toggleOnDue() {
    if (!task.due_date) return;
    if (!onDue) askOnce();
    save(onDue
      ? { remindOnDue: false }
      : { remindOnDue: true, reminder_at: new Date(dueDateToReminderInput(task.due_date)).toISOString() }, ERR);
  }
</script>

<div class="rs">
<div class="p-group due">
  <button class="p-row" role="switch" aria-checked={onDue} disabled={!task.due_date} onclick={toggleOnDue}>
    <span class="p-k">
      <span>On the due date</span>
      <span class="p-sub">{task.due_date ? `At ${timeLabel(defTime)}, and it moves with the date` : 'Set a due date first'}</span>
    </span>
    <span class="p-sw" class:on={onDue}></span>
  </button>
</div>

{#if !onDue}
  <ReminderPicker value={task.reminder_at ?? null} onset={(v) => setAt(v)} />
{:else}
  <button class="clear" onclick={() => setAt('')}>No reminder</button>
{/if}

{#if task.reminder_at && !getNotificationsEnabled()}
  <p class="p-say">Reminders are off in Settings → Notifications, so this one won't pop up.</p>
{:else if task.reminder_at && $permissionState !== 'granted'}
  <p class="p-say">
    {#if $permissionState === 'unsupported'}
      Reminders can't pop up here.
    {:else if $permissionState === 'denied'}
      Android is blocking reminders, so this one won't pop up.
      <button class="p-tbtn" onclick={() => requestPermission()}>Allow</button>
    {:else}
      Reminders can't pop up yet.
      <button class="p-tbtn" onclick={() => requestPermission()}>Allow</button>
    {/if}
  </p>
{/if}
</div>

<style>
  .clear { display: block; width: 100%; height: 46px; border: 0; background: none; cursor: pointer; font: inherit; font-size: var(--p-fs-m); font-weight: 600; color: var(--muted); }
  /* Sideways: one grid with the picker's (ReminderPicker). */
  @media (orientation: landscape) and (max-height: 500px) {
    .rs:has(:global(.rp)) { display: grid; grid-template: repeat(7, auto) 1fr / minmax(0, 1fr) minmax(0, 1.35fr); column-gap: 14px; }
    .rs :global(.rp) { display: contents; }
    .due { margin-bottom: 8px; }
    .rs > .p-say { grid-column: 1 / -1; }
  }
</style>
