<script lang="ts">
  import { ICON } from '../../shared/iconPaths';
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import type { CustomFieldDef } from '../../types';
  import CalendarPicker from '../CalendarPicker.svelte';
  import CustomSelect from '../CustomSelect.svelte';

  interface Props {
    showCustomFieldsBlock: boolean;
    customFields: CustomFieldDef[];
    visibleFields: CustomFieldDef[];
    customValues: Record<string, string | number | null>;
    showAllFields: boolean;
    VISIBLE_FIELD_CAP: number;
  }

  let {
    showCustomFieldsBlock = $bindable(),
    customFields,
    visibleFields,
    customValues = $bindable(),
    showAllFields = $bindable(),
    VISIBLE_FIELD_CAP
  }: Props = $props();

  // Replaced, never changed in place: the parent holds it as raw state.
  function setValue(id: string, v: string | number | null) { customValues = { ...customValues, [id]: v }; }

  // Every other extra-block badge counts things actually present (2/4
  // checklist items, 1 related task) -- the equivalent here is fields
  // that actually hold a value, not how many field definitions exist
  // (that count never changes as you fill the card in, so it wouldn't
  // tell you anything the way the others do).
  let filledCount = $derived(customFields.filter(f => {
    const v = customValues[f.id];
    return v !== null && v !== undefined && String(v).trim() !== '';
  }).length);
</script>

            <div class="extra-block">
              <button type="button" class="extra-block-toggle" onclick={() => showCustomFieldsBlock = !showCustomFieldsBlock} aria-expanded={showCustomFieldsBlock}>
                <span class="xb-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.field}</svg></span><span class="field-label">
                  Fields{#if filledCount} <span class="checklist-progress">{filledCount}</span>{/if}
                </span>
                <svg class="section-chevron" class:open={showCustomFieldsBlock} viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,1 7,5 2,9"/></svg>
              </button>
              {#if showCustomFieldsBlock}
                <div class="extra-block-body custom-fields" in:slide={revealIn} out:slide={revealOut}>
                  {#each visibleFields as field (field.id)}
                    <label class="custom-field-label">
                      {field.name}
                      {#if field.type === 'select'}
                        <CustomSelect
                          options={[{ value: '', label: '—' }, ...(field.options ?? []).map(o => ({ value: o, label: o }))]}
                          value={(customValues[field.id] as string) ?? ''}
                          onchange={(v) => setValue(field.id, v || null)}
                        />
                      {:else if field.type === 'date'}
                        <CalendarPicker value={(customValues[field.id] as string) ?? ''} onchange={(v) => setValue(field.id, v || null)} />
                      {:else}
                        <input
                          type={field.type === 'number' ? 'number' : 'text'}
                          bind:value={() => customValues[field.id], (v) => setValue(field.id, v)}
                          onblur={() => { const v = customValues[field.id]; if (typeof v === 'string' && v !== v.trim()) setValue(field.id, v.trim() || null); }}
                        />
                      {/if}
                    </label>
                  {/each}
                  {#if customFields.length > VISIBLE_FIELD_CAP}
                    <button type="button" class="add-field-btn" onclick={() => showAllFields = !showAllFields}>
                      {showAllFields ? 'Show fewer fields' : `Show ${customFields.length - VISIBLE_FIELD_CAP} more field${customFields.length - VISIBLE_FIELD_CAP > 1 ? 's' : ''}`}
                    </button>
                  {/if}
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
