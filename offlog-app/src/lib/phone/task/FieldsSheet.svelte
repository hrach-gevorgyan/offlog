<script lang="ts">
  import { shortDate } from '../format';
  // Field definitions are managed in Settings; here a task only fills values,
  // keyed by field id so a rename never orphans them. Every type shares one
  // row: name left, value right, a muted "—" when empty.
  import type { TaskDoc, CustomFieldDef } from '../../types';
  import Month from '../Month.svelte';
  import { I } from '../icons';

  interface Props {
    task: TaskDoc;
    fields: CustomFieldDef[];
    save: (changes: Partial<TaskDoc>, err: string) => Promise<boolean>;
  }

  let { task, fields, save }: Props = $props();

  let values = $derived(task.custom_values ?? {});
  // What is being typed in a text or number box: a change from another
  // device to the same value must not replace it mid-word.
  let drafts = $state<Record<string, string>>({});
  // The select or date field open under its row.
  let choosing = $state<string | null>(null);

  function set(id: string, v: string | number | null) {
    if ((values[id] ?? null) === v) return;
    // Only fields that still exist are written; a value kept for a removed one
    // would come back if the field were ever added again.
    const known = new Set(fields.map(f => f.id));
    const next = Object.fromEntries(Object.entries({ ...values, [id]: v }).filter(([k]) => known.has(k)));
    save({ custom_values: next }, 'Could not save the field. Please try again.');
  }

  function choose(id: string, v: string | null) {
    choosing = null;
    set(id, v);
  }

  function fromInput(f: CustomFieldDef, raw: string): string | number | null {
    if (!raw.trim()) return null;
    if (f.type === 'number') { const n = Number(raw); return Number.isFinite(n) ? n : null; }
    return raw.trim();
  }
</script>

<div class="p-group fields">
  {#each fields as f (f.id)}
    {#if f.type === 'date'}
      {@const d = (values[f.id] as string) ?? ''}
      <button class="p-row" aria-expanded={choosing === f.id} onclick={() => choosing = choosing === f.id ? null : f.id}>
        <span class="p-k"><span>{f.name}</span></span>
        <span class="p-v" class:set={!!d}>{d ? shortDate(d) : '—'}</span>
      </button>
      {#if choosing === f.id}
        <div class="mo"><Month value={d} onpick={(v) => choose(f.id, v)} /></div>
        {#if d}
          <button class="p-row opt" onclick={() => choose(f.id, null)}><span class="p-k"><span>Clear</span></span></button>
        {/if}
      {/if}
    {:else if f.type === 'select'}
      {@const v = (values[f.id] as string) ?? ''}
      <button class="p-row" aria-expanded={choosing === f.id} onclick={() => choosing = choosing === f.id ? null : f.id}>
        <span class="p-k"><span>{f.name}</span></span>
        <span class="p-v" class:set={!!v}>{v || '—'}</span>
      </button>
      {#if choosing === f.id}
        {#each f.options ?? [] as o}
          <button class="p-row opt" aria-pressed={o === v} onclick={() => choose(f.id, o)}>
            <span class="p-k"><span>{o}</span></span>
            {#if o === v}<span class="p-tick">{@html I.check}</span>{/if}
          </button>
        {/each}
        {#if v}
          <button class="p-row opt" onclick={() => choose(f.id, null)}><span class="p-k"><span>Clear</span></span></button>
        {/if}
      {/if}
    {:else}
      <label class="p-row">
        <span class="p-k"><span>{f.name}</span></span>
        <input class="val" type={f.type === 'number' ? 'number' : 'text'} inputmode={f.type === 'number' ? 'decimal' : undefined}
          value={drafts[f.id] ?? values[f.id] ?? ''} placeholder="—"
          oninput={e => (drafts[f.id] = e.currentTarget.value)}
          onchange={e => { delete drafts[f.id]; set(f.id, fromInput(f, e.currentTarget.value)); }} />
      </label>
    {/if}
  {/each}
</div>
<p class="p-say">Fields are added and renamed in Settings.</p>

<style>
  .fields { overflow: visible; }
  .fields label.p-row { cursor: default; padding-top: 4px; padding-bottom: 4px; }
  .opt { padding-left: 32px; font-size: var(--p-fs-m); }
  .val {
    margin-left: auto; width: 52%; min-width: 0; min-height: 44px; box-sizing: border-box; text-align: right;
    font: inherit; font-size: var(--p-fs-m); font-weight: 500; color: var(--text); background: none; border: 0; padding: 6px 0;
  }
  .val::placeholder { color: var(--faint); font-weight: 400; }
  .val:focus { outline: none; box-shadow: 0 2px 0 var(--accent); }
  .mo { padding: 4px 8px 8px; background: var(--bg); }
</style>
