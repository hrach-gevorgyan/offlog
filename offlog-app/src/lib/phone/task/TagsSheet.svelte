<script lang="ts">
  import { onMount } from 'svelte';
  import type { TaskDoc } from '../../types';
  import { getAllTags, ensureFreshTagColor } from '../../db';
  import { resolveTagColor, soften } from '../../tagColors';
  import { I } from '../icons';

  interface Props {
    task: TaskDoc;
    colors: Record<string, string>;
    save: (changes: Partial<TaskDoc>, err: string) => Promise<boolean>;
    saveUndoable: (changes: Partial<TaskDoc>, text: string, err: string) => void;
    oncolors?: () => void;
  }

  let { task, colors, save, saveUndoable, oncolors }: Props = $props();

  // Fired after a brand-new tag got its colour, so the parent re-reads overrides.
  const ERR = 'Could not save the tags. Please try again.';

  let input = $state('');
  let projectTags = $state.raw<string[]>([]);
  let allTags = $state.raw<string[]>([]);
  onMount(async () => {
    try { [allTags, projectTags] = await Promise.all([getAllTags(), getAllTags(task.project_id)]); }
    catch { /* suggestions are optional; typing a tag still works */ }
  });

  let tags = $derived(task.tags ?? []);
  // This project's tags come first; the rest of the workspace's follow.
  let q = $derived(input.trim().toLowerCase());
  let ours = $derived(projectTags.filter(t => !tags.includes(t) && (!q || t.startsWith(q))));
  let others = $derived(allTags.filter(t => !tags.includes(t) && !projectTags.includes(t) && (!q || t.startsWith(q))));

  let color = $derived((t: string) => soften(resolveTagColor(t, colors)));

  function set(next: string[]) { return save({ tags: next }, ERR); }
  function remove(t: string) { saveUndoable({ tags: tags.filter(x => x !== t) }, `Removed #${t}`, ERR); }

  async function add(raw: string) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, '-');
    input = '';
    if (!t || tags.includes(t)) return;
    const before = tags;
    const isNew = !allTags.includes(t);
    // A new tag gets a colour no tag already on this task uses. Must run before
    // the save: ensureFreshTagColor is a no-op for a tag already persisted on a
    // task. Never blocks the tag itself.
    if (isNew) {
      try { await ensureFreshTagColor(t, before); oncolors?.(); }
      catch (e) { console.warn('tag color assignment failed', e); }
    }
    if (!(await set([...before, t]))) return;
    if (isNew) allTags = [...allTags, t];
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(input); }
    // A held key repeats: only a fresh press takes a tag off.
    else if (e.key === 'Backspace' && !e.repeat && !input && tags.length) remove(tags[tags.length - 1]);
  }
</script>

{#if tags.length}
  <div class="p-cpick">
    {#each [...new Set(tags)] as t (t)}
      <button class="rm" onclick={() => remove(t)} aria-label="Remove tag {t}">
        <span class="p-tag" style="--tag:{color(t)}"><span class="nm">#{t}</span><span class="x">{@html I.x}</span></span>
      </button>
    {/each}
  </div>
{/if}

<input class="p-fld" bind:value={input} onkeydown={onKey} placeholder="Find or add a tag" autocomplete="off" enterkeyhint="done" aria-label="Find or add a tag" />

{#if ours.length || others.length}
  {#if ours.length}
    {#if others.length}<div class="p-lab">In this project</div>{/if}
    <div class="p-group">
      {#each ours as t (t)}
        <button class="p-row" onclick={() => add(t)}><span class="p-dot" style:background={color(t)}></span><span class="p-k"><span>#{t}</span></span></button>
      {/each}
    </div>
  {/if}
  {#if others.length}
    {#if ours.length}<div class="p-lab">Other tags</div>{/if}
    <div class="p-group">
      {#each others as t (t)}
        <button class="p-row" onclick={() => add(t)}><span class="p-dot" style:background={color(t)}></span><span class="p-k"><span>#{t}</span></span></button>
      {/each}
    </div>
  {/if}
{:else if q}
  <p class="p-say">Enter adds #{q.replace(/\s+/g, '-')} as a new tag.</p>
{/if}

<style>
  .rm { max-width: 100%; min-height: 44px; display: inline-flex; align-items: center; background: none; border: 0; padding: 0; font: inherit; cursor: pointer; }
  .rm .p-tag { max-width: 100%; box-sizing: border-box; font-size: var(--p-fs-s); padding: 4px 6px 4px 10px; }
  /* A long name is cut; its × stays whole beside it. */
  .rm .p-tag::before { flex-shrink: 0; }
  .nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rm:active .p-tag { background: color-mix(in srgb, var(--tag, var(--faint)) 30%, transparent); }
  .x { flex-shrink: 0; display: flex; opacity: .6; }
  .x :global(svg.i) { width: 14px; height: 14px; }
</style>
