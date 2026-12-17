<script lang="ts">
  import { ICON } from '../../shared/iconPaths';
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import type { TaskDoc } from '../../types';
  import { requestPermission, permissionState } from '../../notifications';
  import CalendarPicker from '../CalendarPicker.svelte';
  import CustomSelect from '../CustomSelect.svelte';
  import { getDefaultReminderTime, getNotificationsEnabled, isTauri } from '../../../config';
  import { fmtTime, advanceDate, fmtDay, dayOf } from '../../utils';

  interface Props {
    task: TaskDoc;
    showRepeatReminder: boolean;
    recurrenceOptions: { value: string; label: string }[];
    recurrenceStr: string;
    recurrenceIntervalStr: string;
    recurrenceWeekdaysOnly: boolean;
    due_date: string;
    reminder_at: string;
    remindOnDue: boolean;
    skipToNext: () => void;
  }

  let {
    task,
    showRepeatReminder = $bindable(),
    recurrenceOptions,
    recurrenceStr = $bindable(),
    recurrenceIntervalStr = $bindable(),
    recurrenceWeekdaysOnly = $bindable(),
    due_date,
    reminder_at = $bindable(),
    remindOnDue = $bindable(),
    skipToNext
  }: Props = $props();

  const UNIT_WORD: Record<string, string> = { daily: 'days', weekly: 'weeks', monthly: 'months' };
  const UNIT_WORD_SINGULAR: Record<string, string> = { daily: 'day', weekly: 'week', monthly: 'month' };

  // Things/Google Calendar/Apple's recurrence pickers all hide the "every
  // N" interval behind a secondary path -- the common case (every single
  // day/week/month, by far most real recurring tasks) reads as one plain
  // sentence, no number to parse. Only an already-customized interval
  // (set once, here or from a previous session) starts expanded; a fresh
  // "Weekly" pick stays collapsed until asked to be more specific.
  let customizingInterval = $state.raw(Number(recurrenceIntervalStr) > 1);

  // What the current controls actually resolve to, computed with the exact
  // same recurrence math a real save uses (advanceDate, shared with
  // db/entities/tasks.ts) -- a hand-rolled preview formula would drift from real
  // behaviour the moment either one changed without the other.
  let nextOccurrence = $derived(due_date && recurrenceStr
    ? advanceDate(due_date, recurrenceStr as 'daily' | 'weekly' | 'monthly', Number(recurrenceIntervalStr) || 1, recurrenceWeekdaysOnly, due_date === task.due_date ? task.repeat_day : undefined)
    : null);
  let nextOccurrenceLabel = $derived(nextOccurrence
    ? fmtDay(dayOf(nextOccurrence), { weekday: true, year: true })
    : '');
</script>

          <div class="extra-block">
            <button type="button" class="extra-block-toggle" onclick={() => showRepeatReminder = !showRepeatReminder} aria-expanded={showRepeatReminder}>
              <span class="xb-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.repeat}</svg></span><span class="field-label">Repeat &amp; reminder</span>
              <svg class="section-chevron" class:open={showRepeatReminder} viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,1 7,5 2,9"/></svg>
            </button>
            {#if showRepeatReminder}
              <div class="extra-block-body" in:slide={revealIn} out:slide={revealOut}>
                <div class="repeat-block">
                  <div class="repeat-row">
                    <div class="repeat-select-wrap" class:compact={!!recurrenceStr}>
                      <CustomSelect options={recurrenceOptions} bind:value={recurrenceStr} disabled={!due_date} />
                    </div>
                    {#if recurrenceStr && !customizingInterval}
                      <span class="repeat-every-text">every {UNIT_WORD_SINGULAR[recurrenceStr]}</span>
                      <button type="button" class="repeat-pill repeat-pill-accent" onclick={() => customizingInterval = true}>Customize</button>
                    {:else if recurrenceStr}
                      <!-- A visible word, not a bare "x" -- "x2" reads as
                           multiplication, not "every 2". -->
                      <span class="repeat-every-text">every</span>
                      <input type="number" min="1" max="365" class="repeat-interval-input" bind:value={recurrenceIntervalStr} aria-label="Number of {UNIT_WORD[recurrenceStr]} between repeats" />
                      <!-- The unit must be visible, not only in the input's
                           aria-label: sighted users otherwise see "Weekly [2]"
                           with nothing confirming "2" means weeks. -->
                      <span class="repeat-unit-text">{recurrenceIntervalStr === '1' ? UNIT_WORD_SINGULAR[recurrenceStr] : UNIT_WORD[recurrenceStr]}</span>
                    {/if}
                    {#if recurrenceStr}
                      {#if recurrenceStr === 'daily'}
                        <button type="button" class="repeat-pill" class:active={recurrenceWeekdaysOnly} aria-pressed={recurrenceWeekdaysOnly} onclick={() => recurrenceWeekdaysOnly = !recurrenceWeekdaysOnly} title="Skip weekends when this repeats">
                          Weekdays
                        </button>
                      {/if}
                      {#if task.recurrence}
                        <button type="button" class="repeat-pill repeat-pill-accent" onclick={skipToNext} title="Advance to the next occurrence without waiting for this one to be completed">
                          Skip
                        </button>
                      {/if}
                    {/if}
                  </div>
                  {#if !due_date}
                    <span class="repeat-hint">Set a due date to enable repeat</span>
                  {:else if nextOccurrenceLabel}
                    <span class="repeat-next-preview">Next: {nextOccurrenceLabel}</span>
                  {/if}
                </div>

                <div class="reminder-field">
                  <label>
                    Reminder
                    <div class="reminder-row">
                      <CalendarPicker value={reminder_at} withTime onchange={(v) => reminder_at = v} disabled={remindOnDue} />
                      <label class="remind-on-due-row">
                        <input type="checkbox" bind:checked={remindOnDue} disabled={!due_date} />
                        Remind me on the due date{#if due_date}&nbsp;at {fmtTime(new Date(remindOnDue && reminder_at ? reminder_at : `1970-01-01T${getDefaultReminderTime()}`))}{/if}
                      </label>
                    </div>
                  </label>
                  {#if reminder_at && !getNotificationsEnabled()}
                    <div class="reminder-hint">Reminders are off in Settings → Notifications, so this one won't pop up.</div>
                  {:else if reminder_at && $permissionState !== 'granted'}
                    <div class="reminder-hint">
                      {#if $permissionState === 'unsupported'}
                        Notifications aren't supported in this browser.
                      {:else if $permissionState === 'denied'}
                        Notifications are blocked — allow them for Offlog in {isTauri() ? 'Windows Settings → Notifications' : 'your browser settings'} so this reminder can notify you.
                      {:else}
                        Notifications aren't enabled yet —
                        <button type="button" class="reminder-enable-btn" onclick={() => requestPermission()}>enable them</button>
                        so this reminder can actually notify you.
                      {/if}
                    </div>
                  {/if}
                </div>
              </div>
            {/if}
          </div>

<style>
  /* Base element styles live here, not in CardDetail's :global block:
     a :global() element selector also matches nested components'
     internals (CustomSelect, CalendarPicker), which the scoped
     original never did. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong); cursor: pointer;
    background: var(--surface); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }
  label {
    display: flex; flex-direction: column; gap: .22rem;
    font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .05em;
    text-transform: uppercase; color: var(--faint);
  }
</style>
