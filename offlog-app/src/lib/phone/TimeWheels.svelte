<script lang="ts">
  import { untrack } from 'svelte';
  // Hour and minute wheels on one band, plus AM/PM when the 12-hour setting
  // is on. Emits the time as "HH:MM" whenever a wheel settles.
  import { getTimeFormat24h } from '../../config';
  import { dayHalves } from '../utils';
  import Wheel from './Wheel.svelte';

  interface Props {
    value: string;
    onchange?: (detail: string) => void;
  }

  let { value, onchange }: Props = $props();

  const h24 = getTimeFormat24h();
  const pad = (n: number) => String(n).padStart(2, '0');

  let hour = $state.raw(untrack(() => Number(value.slice(0, 2)) || 0));
  let minute = $state.raw(untrack(() => Number(value.slice(3, 5)) || 0));

  const HOURS24 = Array.from({ length: 24 }, (_, i) => ({ value: i, label: pad(i) }));
  const HOURS12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(h => ({ value: h, label: String(h) }));
  const MINUTES = Array.from({ length: 60 }, (_, i) => ({ value: i, label: pad(i) }));
  const HALVES = dayHalves().map((label, value) => ({ value, label }));

  // The 12-hour wheels edit the same 0–23 hour.
  let h12 = $derived(hour % 12 || 12);
  let half = $derived(hour >= 12 ? 1 : 0);
  function emit() { onchange?.(`${pad(hour)}:${pad(minute)}`); }
  function setHour(h: number) { hour = h; emit(); }
  function set12(h: number) { hour = (h % 12) + (half ? 12 : 0); emit(); }
  function setHalf(p: number) { hour = (hour % 12) + (p ? 12 : 0); emit(); }
  function setMinute(m: number) { minute = m; emit(); }
</script>

<div class="wheels">
  <div class="band" aria-hidden="true"></div>
  {#if h24}
    <div class="col"><Wheel items={HOURS24} value={hour} label="Hour" onchange={(v) => setHour(v)} /></div>
  {:else}
    <div class="col"><Wheel items={HOURS12} value={h12} label="Hour" onchange={(v) => set12(v)} /></div>
  {/if}
  <span class="colon" aria-hidden="true">:</span>
  <div class="col"><Wheel items={MINUTES} value={minute} label="Minute" onchange={(v) => setMinute(v)} /></div>
  {#if !h24}
    <div class="col ampm"><Wheel items={HALVES} value={half} label="AM or PM" onchange={(v) => setHalf(v)} /></div>
  {/if}
</div>

<style>
  .wheels { position: relative; display: flex; justify-content: center; align-items: center; gap: 6px; }
  .band { position: absolute; left: 0; right: 0; top: 50%; height: 46px; transform: translateY(-50%); border-radius: 12px; background: var(--surface); box-shadow: var(--p-shadow); }
  .col { position: relative; width: 88px; }
  .col.ampm { width: 70px; margin-left: 8px; }
  .colon { position: relative; font-size: 28px; font-weight: 600; margin-top: -3px; }
</style>
