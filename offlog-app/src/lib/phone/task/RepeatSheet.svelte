<script lang="ts">
  import type { TaskDoc } from '../../types';
  import { advanceDate } from '../../utils';
  import { shortDate } from '../format';
  import Pick from './Pick.svelte';

  interface Props {
    task: TaskDoc;
    save: (changes: Partial<TaskDoc>, err: string) => Promise<boolean>;
    onskip?: () => void;
  }

  let { task, save, onskip }: Props = $props();

  type Rec = 'daily' | 'weekly' | 'monthly';
  const ERR = 'Could not save the repeat. Please try again.';
  const UNIT: Record<Rec, string> = { daily: 'day', weekly: 'week', monthly: 'month' };
  const OPTIONS = [
    { value: '', label: 'No repeat' },
    { value: 'daily', label: 'Daily' },
    { value: 'weekdays', label: 'Weekdays' },
    { value: 'weekly', label: 'Weekly' },
    { value: 'monthly', label: 'Monthly' },
  ];

  function pick(v: string) {
    if (v === 'weekdays') save(rule('daily', every, true), ERR);
    else save(rule((v || null) as Rec | null, every, false), ERR);
  }

  // Interval and weekdays-only only mean something alongside a rule; without
  // one they are cleared, never left behind.
  function rule(r: Rec | null, n: number, wd: boolean): Partial<TaskDoc> {
    return { recurrence: r, recurrenceInterval: r ? n : undefined, recurrenceWeekdaysOnly: r === 'daily' ? wd : undefined };
  }

  function onEvery(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const n = Math.max(1, Math.min(365, parseInt(input.value, 10) || 1));
    input.value = String(n);
    if (rec && n !== every) save(rule(rec, n, weekdays), ERR);
  }
  let every = $derived(task.recurrenceInterval ?? 1);
  let unit = $derived((r: Rec) => UNIT[r] + (every === 1 ? '' : 's'));
  let rec = $derived((task.recurrence ?? null) as Rec | null);
  let weekdays = $derived(!!task.recurrenceWeekdaysOnly);
  // Weekdays is daily with weekdays-only set, so picking Daily clears that
  // flag and the switch under Daily stays the same setting.
  let current = $derived(rec === 'daily' && weekdays ? 'weekdays' : rec ?? '');
  // The same recurrence maths a real completion uses.
  let next = $derived(task.due_date && rec ? advanceDate(task.due_date, rec, every, rec === 'daily' && weekdays, task.repeat_day) : null);
</script>

{#if !task.due_date}<p class="p-say">Set a due date to make this repeat.</p>{/if}
<Pick options={OPTIONS} {current} disabled={!task.due_date} onpick={(v) => pick(v)} />

{#if rec}
  <div class="p-group">
    <label class="p-row every">
      <span class="p-k"><span>Every</span></span>
      <input type="number" min="1" max="365" inputmode="numeric" value={every} onchange={onEvery} aria-label="Number of {UNIT[rec]}s between repeats" />
      <span class="unit">{unit(rec)}</span>
    </label>
    {#if rec === 'daily'}
      <button class="p-row" role="switch" aria-checked={weekdays} onclick={() => save(rule(rec, every, !weekdays), ERR)}>
        <span class="p-k"><span>Weekdays only</span><span class="p-sub">Skips Saturday and Sunday</span></span>
        <span class="p-sw" class:on={weekdays}></span>
      </button>
    {/if}
    <button class="p-row acc" onclick={() => onskip?.()}>
      <span class="p-k"><span>Skip to the next one</span></span>
    </button>
  </div>
  {#if next}<p class="p-say">Next: {shortDate(next)}</p>{/if}
{/if}

<style>
  .every { cursor: default; }
  .every input {
    margin-left: auto; width: 64px; box-sizing: border-box; text-align: center; font: inherit; font-size: var(--p-fs-l);
    border: 0; border-radius: 8px; padding: 6px 8px; background: var(--col-bg); color: var(--text);
  }
  .every input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .unit { color: var(--muted); min-width: 56px; }
</style>
