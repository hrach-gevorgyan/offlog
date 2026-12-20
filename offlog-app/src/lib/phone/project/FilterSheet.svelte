<script lang="ts">
  import { needsInput } from '../../shared/needsInput';
  let nameEl = $state<HTMLInputElement>();
  // Filter a project's board and list. Choices are a draft until "Show N
  // tasks"; a saved filter applies at once. Mount behind a {#key} bumped per open.
  import { onMount, untrack } from 'svelte';
  import type { CustomFieldDef, ProjectDoc, TaskDoc } from '../../types';
  import { PRIORITY_LABEL } from '../../constants';
  import { applyFilter, activeCount, loadSaved, saveFilter, deleteSaved, EMPTY, type Filter } from './filter';
  import { I } from '../icons';
  import { shortDate } from '../format';
  import Sheet from '../Sheet.svelte';
  import { moveLocalSavedFilters } from '../../shared/savedFilters';
  import { showError } from '../../store';
  import { showToast } from '../nav';

  interface Props {
    project: ProjectDoc;
    tasks: TaskDoc[];
    filter: Filter;
    customFields?: CustomFieldDef[];
    // List keeps its search in its own field, which Clear leaves alone.
    list?: boolean;
    onapply?: (detail: Filter) => void;
    onclose?: () => void;
  }

  let {
    project,
    tasks,
    filter,
    customFields = [],
    list = false,
    onapply,
    onclose
  }: Props = $props();

  let sheet = $state<Sheet>()!;
  let draft = $state.raw<Filter>(untrack(() => ({ ...filter, fields: filter.fields.map(f => ({ ...f })) })));
  let saved = $state.raw<Awaited<ReturnType<typeof loadSaved>>>([]);
  onMount(async () => {
    await moveLocalSavedFilters(project._id);
    try { saved = await loadSaved(project._id); } catch { /* shows none; nothing the user did failed */ }
  });
  let name = $state('');

  const PRIOS: (1 | 2 | 3)[] = [3, 2, 1];
  let tags = $derived([...new Set(tasks.flatMap(t => t.tags))].sort());
  // Only fields some task here has a value for, each with the values in use.
  let fieldValues = $derived(customFields
    .map(f => ({ f, values: [...new Set(tasks.map(t => t.custom_values?.[f.id]).filter(v => v !== undefined && v !== null && v !== '').map(String))].sort() }))
    .filter(x => x.values.length));
  let n = $derived(applyFilter(tasks, draft, project.columns).length);
  let chosen = $derived(activeCount(draft) > 0);
  let dirty = $derived(chosen || (!list && !!draft.search));
  // What each chip would show if picked, the rest of the draft kept; a chip
  // that would show nothing is dimmed but still tappable.
  let count = $derived((patch: Partial<Filter>) => applyFilter(tasks, { ...draft, ...patch }, project.columns).length);
  let fieldCount = $derived((id: string, v: string) => count({ fields: [...draft.fields.filter(f => f.fieldId !== id), { fieldId: id, value: v }] }));

  const pick = <K extends 'col' | 'tag'>(k: K, v: string) => { draft = { ...draft, [k]: draft[k] === v ? '' : v }; };
  const pickPrio = (v: number) => { draft = { ...draft, prio: draft.prio === v ? 0 : v }; };
  const fieldValue = (id: string) => draft.fields.find(f => f.fieldId === id)?.value ?? '';
  function pickField(id: string, v: string) {
    const rest = draft.fields.filter(f => f.fieldId !== id);
    draft = { ...draft, fields: fieldValue(id) === v ? rest : [...rest, { fieldId: id, value: v }] };
  }

  function apply(f: Filter) { onapply?.(f); sheet.close(); }
  async function save() {
    const nm = name.trim();
    if (!nm) return;
    try {
      saved = await saveFilter(project._id, nm, draft);
      name = '';
    } catch {
      showError('Could not save the filter. Please try again.');
    }
  }
  async function remove(s: { name: string; filter: Filter }) {
    const pid = project._id;
    try { saved = await deleteSaved(pid, s.name); }
    catch { showError('Could not delete the filter. Please try again.'); return; }
    showToast('Filter deleted', async () => {
      try { saved = await saveFilter(pid, s.name, s.filter); }
      catch { showError('Could not undo. Please try again.'); }
    });
  }
</script>

<Sheet bind:this={sheet} title="Filter" onclose={() => onclose?.()}>
  {#if saved.length}
    <div class="p-lab">Saved</div>
    <div class="p-cpick">
      {#each saved as s (s.name)}
        <span class="saved">
          <button class="p-chip" onclick={() => apply(s.filter)}>{s.name}</button>
          <button class="del" aria-label="Delete filter {s.name}" onclick={() => remove(s)}>{@html I.x}</button>
        </span>
      {/each}
    </div>
  {/if}

  <div class="p-lab">Status</div>
  <div class="p-cpick">
    {#each project.columns as c (c.id)}
      {@const k = count({ col: c.id })}
      <button class="p-chip" class:on={draft.col === c.id} class:none={!k} aria-pressed={draft.col === c.id} onclick={() => pick('col', c.id)}>{c.name}<i>{k}</i></button>
    {/each}
  </div>

  <div class="p-lab">Priority</div>
  <div class="p-cpick">
    {#each PRIOS as v}
      {@const k = count({ prio: v })}
      <button class="p-chip" class:on={draft.prio === v} class:none={!k} aria-pressed={draft.prio === v} onclick={() => pickPrio(v)}>{PRIORITY_LABEL[v]}<i>{k}</i></button>
    {/each}
  </div>

  {#if tags.length}
    <div class="p-lab">Tags</div>
    <div class="p-cpick">
      {#each tags as g}
        {@const k = count({ tag: g })}
        <button class="p-chip" class:on={draft.tag === g} class:none={!k} aria-pressed={draft.tag === g} onclick={() => pick('tag', g)}>{g}<i>{k}</i></button>
      {/each}
    </div>
  {/if}

  {#each fieldValues as { f, values } (f.id)}
    <div class="p-lab">{f.name}</div>
    <div class="p-cpick">
      {#each values as v}
        {@const k = fieldCount(f.id, v)}
        <button class="p-chip" class:on={fieldValue(f.id) === v} class:none={!k} aria-pressed={fieldValue(f.id) === v} onclick={() => pickField(f.id, v)}>{f.type === 'date' ? shortDate(v) : v}<i>{k}</i></button>
      {/each}
    </div>
  {/each}

  {#if draft.search}<p class="p-say">Also matching “{draft.search}”.</p>{/if}

  {#if chosen}
    <div class="p-lab save-lab">Save this filter</div>
    <div class="save">
      <input class="p-fld" bind:this={nameEl} bind:value={name} placeholder="Name this filter" aria-label="Filter name" onkeydown={e => e.key === 'Enter' && save()} />
      <button class="p-tbtn" use:needsInput={{ why: !name.trim() && 'Name the filter first', field: () => nameEl }} onclick={save}>Save</button>
    </div>
  {/if}

  <div class="foot">
    <button class="p-go" onclick={() => apply(draft)}>Show {n} {n === 1 ? 'task' : 'tasks'}</button>
    {#if dirty}<button class="p-tbtn" onclick={() => apply({ ...EMPTY, search: list ? draft.search : '' })}>Clear</button>{/if}
  </div>
</Sheet>

<style>
  .saved { display: inline-flex; align-items: center; }
  .del { width: 44px; height: 44px; margin-left: -6px; display: flex; align-items: center; justify-content: center; background: none; border: 0; padding: 0; color: var(--faint); cursor: pointer; border-radius: 50%; }
  .del:active { background: var(--col-bg); }
  .del :global(svg.i) { width: 15px; height: 15px; }
  .p-chip i { font-style: normal; font-size: var(--p-fs-xs); }
  .p-chip.none:not(.on) { color: var(--faint); }
  /* Stays at the sheet's bottom edge while the choices scroll. As the last
     child it stands in for the sheet's own bottom padding. */
  .foot {
    position: sticky; z-index: 1; bottom: calc(-16px - env(safe-area-inset-bottom, 0px));
    display: flex; align-items: center; gap: 8px; background: inherit; box-shadow: 0 -1px 0 var(--line);
    margin: 14px 0 calc(-16px - env(safe-area-inset-bottom, 0px)); padding: 10px 0 calc(16px + env(safe-area-inset-bottom, 0px));
  }
  .foot .p-go { flex: 1; }
  .save-lab { margin-top: 18px; }
  .save { display: flex; gap: 8px; align-items: flex-start; }
  .save .p-fld { flex: 1; }
  .save .p-tbtn { margin-top: 4px; }
</style>
