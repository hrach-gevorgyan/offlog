<script lang="ts">
  // One tag: rename (onto another tag = merge), colour, merge, remove.
  import { onDestroy, untrack } from 'svelte';
  import { renameTag, deleteTagEverywhere, setTagColor } from '../../../db';
  import { reloadTasks, showError } from '../../../store';
  import { confirmAction } from '../../../confirm';
  import { TAG_PALETTE, hashTagColor, soften, colourName } from '../../../tagColors';
  import Sheet from '../../Sheet.svelte';
  import { showToast } from '../../nav';

  interface Props {
    tag: string;
    items: { tag: string; count: number }[];
    overrides: Record<string, string>;
    onclose?: () => void;
    onchanged?: () => void;
  }

  let { tag, items, overrides, onclose, onchanged }: Props = $props();

  let sheet = $state<Sheet>()!;

  let count = $derived(items.find(i => i.tag === tag)?.count ?? 0);
  let others = $derived(items.map(i => i.tag).filter(t => t !== tag).sort((a, b) => a.localeCompare(b)));
  let current = $derived(overrides[tag] ?? null);
  const tasks = (n: number) => `${n} task${n === 1 ? '' : 's'}`;
  // Tags are stored lowercase with dashes for spaces.
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '-');

  let name = $state.raw(untrack(() => tag));
  let done = false;

  async function rename() {
    const next = norm(name);
    if (!next || next === tag) { name = tag; return; }
    const merging = items.some(i => i.tag === next);
    if (merging) { await merge(next); return; }
    done = true;
    try {
      // No task has it any more (renamed or removed on another device).
      if (!(await renameTag(tag, next))) {
        sheet?.close();
        onchanged?.();
        showError(`Could not rename #${tag}: no task has it any more.`);
        return;
      }
      await reloadTasks();
    } catch {
      done = false;
      name = tag;
      showError('Could not rename tag. Please try again.');
      return;
    }
    sheet?.close();
    onchanged?.();
    const old = tag;
    showToast(`Renamed to #${next}`, async () => {
      try {
        await renameTag(next, old);
        await reloadTasks();
      } catch { showError('Could not rename tag. Please try again.'); }
    });
  }

  // Merging can't be split apart again, so it asks first.
  async function merge(into: string) {
    if (!(await confirmAction(`Merge #${tag} into #${into}? Its ${tasks(count)} will be tagged #${into} instead.`, { danger: true, confirmLabel: 'Merge' }))) { name = tag; return; }
    done = true;
    try {
      await renameTag(tag, into);
      await reloadTasks();
    } catch {
      done = false;
      name = tag;
      showError('Could not rename tag. Please try again.');
      return;
    }
    sheet?.close();
    onchanged?.();
    showToast(`Merged into #${into}`);
  }

  // Android back with the field focused fires no change event.
  onDestroy(() => {
    const next = norm(name);
    if (done || !next || next === tag || items.some(i => i.tag === next)) return;
    renameTag(tag, next).then(() => reloadTasks(), () => showError('Could not rename tag. Please try again.'));
  });

  async function pickColor(c: string | null) {
    try {
      await setTagColor(tag, c);
      onchanged?.();
    } catch {
      showError('Could not update tag color. Please try again.');
    }
  }

  async function remove() {
    if (!(await confirmAction(`Remove #${tag} from ${tasks(count)}? This can't be undone.`, { danger: true, confirmLabel: 'Remove' }))) return;
    done = true;
    try {
      await deleteTagEverywhere(tag);
      await reloadTasks();
    } catch {
      done = false;
      showError('Could not delete tag. Please try again.');
      return;
    }
    sheet?.close();
    onchanged?.();
    showToast(`Tag ${tag} removed everywhere`);
  }
</script>

<Sheet bind:this={sheet} title="#{tag}" onclose={() => onclose?.()}>
  <input class="p-fld" bind:value={name} aria-label="Tag name" enterkeyhint="done" autocapitalize="off"
    onchange={rename} onkeydown={e => e.key === 'Enter' && e.currentTarget.blur()} />

  <div class="p-lab">Color</div>
  <div class="sw" role="radiogroup" aria-label="Color">
    <button role="radio" aria-checked={current === null} aria-label="Automatic" class="auto" class:on={current === null} onclick={() => pickColor(null)}>
      <span style:background={soften(hashTagColor(tag))}>A</span>
    </button>
    {#each TAG_PALETTE as c (c)}
      <button role="radio" aria-checked={current === c} aria-label={colourName(c)} class:on={current === c} onclick={() => pickColor(c)}>
        <span style:background={soften(c)}></span>
      </button>
    {/each}
  </div>

  {#if others.length}
    <div class="p-lab">Merge into</div>
    <div class="p-cpick">
      {#each others as o (o)}
        <button class="p-chip" onclick={() => merge(o)}>{o}</button>
      {/each}
    </div>
  {/if}

  <div class="p-group"><button class="p-row danger" onclick={remove}>Remove from {tasks(count)}</button></div>
</Sheet>

<style>
  .sw { display: flex; flex-wrap: wrap; gap: 0; margin: 0 0 12px; }
  .sw button { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; background: none; border: 0; padding: 0; cursor: pointer; border-radius: 50%; }
  .sw span { width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
  .sw .on span { box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--text); }
  .auto span { font-size: var(--p-fs-xs); font-weight: 700; color: var(--text); }
</style>
