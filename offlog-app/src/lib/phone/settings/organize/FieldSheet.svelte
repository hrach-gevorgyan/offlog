<script lang="ts">
  import { needsInput } from '../../../shared/needsInput';
  let optionsEl = $state<HTMLInputElement>();
  // One custom field: name, type, options, remove — or a new one (field null).
  import { onMount, untrack } from 'svelte';
  import { addCustomFieldDef, updateCustomFieldDef, removeCustomFieldDef, getCustomFieldUsageCount } from '../../../db';
  import { showError } from '../../../store';
  import { confirmAction } from '../../../confirm';
  import type { CustomFieldDef } from '../../../types';
  import Sheet from '../../Sheet.svelte';
  import { showToast } from '../../nav';
  import { shortTitle } from '../../../undoToast';

  interface Props {
    field: CustomFieldDef | null;
    onclose?: () => void;
    onchanged?: () => void;
  }

  let { field, onclose, onchanged }: Props = $props();

  let sheet = $state<Sheet>()!;
  const TYPES: [CustomFieldDef['type'], string][] = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['select', 'Select']];

  const editing = untrack(() => !!field);
  let name = $state.raw(untrack(() => field?.name ?? ''));
  let type = $state.raw<CustomFieldDef['type']>(untrack(() => field?.type ?? 'text'));
  let options = $state.raw(untrack(() => (field?.options ?? []).join(', ')));
  const parse = (s: string) => s.split(',').map(o => o.trim()).filter(Boolean);

  let input = $state<HTMLInputElement>()!;
  onMount(() => { if (!editing) input?.focus(); });

  let busy = $state(false);
  async function save() {
    const n = name.trim();
    if (!n || busy) return;
    const opts = type === 'select' ? parse(options) : undefined;
    // A Select field with no options offers nothing to pick.
    if (opts && !opts.length) return;
    busy = true;
    try {
      if (field) {
        const now = await updateCustomFieldDef(field.id, { name: n, type, options: opts }, field.options);
        // Removed on another device meanwhile: saying "saved" would be false.
        if (!now.some(f => f.id === field.id)) { showError('Could not save the field: it was removed on another device.'); sheet?.close(); onchanged?.(); return; }
      } else await addCustomFieldDef(n, type, opts);
    } catch {
      busy = false;
      showError(field ? 'Could not update field. Please try again.' : 'Could not add field. Please try again.');
      return;
    }
    sheet?.close();
    onchanged?.();
    if (field) {
      const old = field;
      showToast('Field saved', async () => {
        try { await updateCustomFieldDef(old.id, { name: old.name, type: old.type, options: old.options }); }
        catch { showError('Could not update field. Please try again.'); }
      });
    }
  }

  async function remove() {
    const f = field;
    if (!f || busy) return;
    busy = true;
    try {
      const n = await getCustomFieldUsageCount(f.id);
      const usage = n > 0 ? ` Its value is erased from ${n} task${n === 1 ? '' : 's'}.` : '';
      if (!(await confirmAction(`Remove “${f.name}”?${usage}`, { danger: true, confirmLabel: 'Remove' }))) return;
      await removeCustomFieldDef(f.id);
    } catch {
      showError('Could not remove field. Please try again.');
      return;
    } finally {
      busy = false;
    }
    sheet?.close();
    onchanged?.();
    showToast(`Deleted "${shortTitle(f.name)}"`);
  }
</script>

<Sheet bind:this={sheet} title={editing ? 'Field' : 'New field'} onclose={() => onclose?.()}>
  <input class="p-fld" bind:this={input} bind:value={name} placeholder="Field name" aria-label="Field name" enterkeyhint="done"
    onkeydown={e => e.key === 'Enter' && save()} />

  <div class="p-lab">Type</div>
  <div class="p-cpick" role="radiogroup" aria-label="Type">
    {#each TYPES as [k, label] (k)}
      <button class="p-chip" role="radio" aria-checked={type === k} class:on={type === k} onclick={() => (type = k)}>{label}</button>
    {/each}
  </div>

  {#if type === 'select'}
    <div class="p-lab">Options</div>
    <input class="p-fld" bind:this={optionsEl} bind:value={options} placeholder="Comma-separated" aria-label="Options" enterkeyhint="done"
      onkeydown={e => e.key === 'Enter' && save()} />
  {/if}

  <button class="p-go" use:needsInput={!name.trim() ? { why: 'Name the field first', field: () => input } : { why: type === 'select' && !parse(options).length && 'Add at least one option', field: () => optionsEl }} disabled={busy} onclick={save}>{editing ? 'Save' : 'Add field'}</button>

  {#if editing}
    <div class="p-group rm"><button class="p-row danger" disabled={busy} onclick={remove}>Remove field</button></div>
  {/if}
</Sheet>

<style>
  .rm { margin-top: 14px; }
</style>
