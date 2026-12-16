<script lang="ts">
  import CustomSelect from './CustomSelect.svelte';
  import { getTimeFormat24h } from '../../config';
  import { dayHalves } from '../utils';

  // Themed replacement for native <input type="time">, which renders as
  // the unstyleable OS picker on Android and ignores the app's own
  // 12h/24h setting. Built from two (three in 12h mode) CustomSelect
  // dropdowns. Value and emitted format are always 'HH:MM' (24h,
  // zero-padded); only the *displayed* hour dropdown and the AM/PM
  // toggle follow getTimeFormat24h(). Keep it that way — a nicer-looking

  // What the time is for ("Quiet hours start"), so each part is announced

  const part = (p: string) => (label ? `${label}, ${p}` : undefined);
  // Forwarded to each CustomSelect: a picker near the bottom of a

  interface Props {
    // scroll wheel or a picker library costs either fidelity or ~100KB.
    value?: string;
    disabled?: boolean;
    // as "…, hour" rather than a bare "10".
    label?: string;
    // scrollable panel must open upward or its dropdown renders clipped.
    placement?: 'up' | 'down';
    onchange?: (detail: string) => void;
  }

  let {
    value = '09:00',
    disabled = false,
    label = '',
    placement = 'down',
    onchange
  }: Props = $props();

  const pad = (n: number) => String(n).padStart(2, '0');
  const HOURS_24 = Array.from({ length: 24 }, (_, h) => ({ value: pad(h), label: pad(h) }));
  // Clock order (12, 1, 2, ... 11), not numeric — matches how a 12h
  // dropdown is normally read.
  const HOURS_12 = [12, ...Array.from({ length: 11 }, (_, i) => i + 1)].map(h => ({ value: pad(h), label: String(h) }));
  const [AM, PM] = dayHalves();
  const PERIODS = [{ value: 'AM', label: AM }, { value: 'PM', label: PM }];
  // Every minute, not 5-minute steps — coarser steps can't express an
  // exact minute.
  const MINUTES = Array.from({ length: 60 }, (_, m) => ({ value: pad(m), label: pad(m) }));

  let is24h = $derived(getTimeFormat24h());
  let [h, m] = $derived(value.split(':'));
  let hour24 = $derived(+(h ?? '09'));
  let period = $derived(hour24 < 12 ? 'AM' : 'PM');
  let hour12 = $derived(pad(hour24 % 12 === 0 ? 12 : hour24 % 12));

  function onHour24(v: string) { onchange?.(`${v}:${m ?? '00'}`); }
  function onMinute(v: string) { onchange?.(`${pad(hour24)}:${v}`); }

  function to24(hour12Val: number, p: string): number {
    const base = hour12Val % 12; // 12 -> 0
    return p === 'PM' ? base + 12 : base;
  }
  function onHour12(v: string) {
    onchange?.(`${pad(to24(+v, period))}:${m ?? '00'}`);
  }
  function onPeriod(v: string) {
    onchange?.(`${pad(to24(+hour12, v))}:${m ?? '00'}`);
  }
</script>

<div class="time-picker">
  {#if is24h}
    <CustomSelect options={HOURS_24} value={pad(hour24)} {disabled} {placement} ariaLabel={part('hour')} onchange={onHour24} />
    <span class="time-sep">:</span>
    <CustomSelect options={MINUTES} value={m ?? '00'} {disabled} {placement} ariaLabel={part('minute')} onchange={onMinute} />
  {:else}
    <CustomSelect options={HOURS_12} value={hour12} {disabled} {placement} ariaLabel={part('hour')} onchange={onHour12} />
    <span class="time-sep">:</span>
    <CustomSelect options={MINUTES} value={m ?? '00'} {disabled} {placement} ariaLabel={part('minute')} onchange={onMinute} />
    <CustomSelect options={PERIODS} value={period} {disabled} {placement} ariaLabel={part('AM or PM')} onchange={onPeriod} />
  {/if}
</div>

<style>
  .time-picker { display: flex; align-items: center; gap: 4px; }
  .time-picker :global(.custom-select) { width: 66px; }
  .time-picker :global(.custom-select:nth-of-type(n + 3)) { width: 76px; } /* AM or PM */
  .time-sep { color: var(--faint); font-weight: 600; }
</style>
