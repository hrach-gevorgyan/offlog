<script lang="ts">
  import { watch } from '../../watch.svelte';
  import { onMount } from 'svelte';
  import { getTagColorOverrides, ensureFreshTagColor } from '../../db';
  import { resolveTagColor, soften } from '../../tagColors';

  interface Props {
    tags: string[];
    allTags: string[];
    /** Tags already used in this project: suggested first. */
    projectTags: string[];
  }

  let { tags = $bindable(), allTags, projectTags }: Props = $props();

  // The same per-tag color used everywhere else (Board cards, filters) --
  // one-time fetch, not a live subscribe, since an override changing while
  // this exact card is open is not worth the extra machinery.
  let tagColorOverrides = $state.raw<Record<string, string>>({});
  onMount(() => { getTagColorOverrides().then(o => tagColorOverrides = o).catch(() => {}); });

  let tagInput = $state('');
  let tagSuggestions = $state.raw<string[]>([]);
  let otherTagSuggestions = $state.raw<string[]>([]);

  /** Adds what is typed but not entered yet; the editor's save calls it too. */
  export async function addTag() {
    const t = tagInput.trim().toLowerCase().replace(/\s+/g, '-');
    if (t && !tags.includes(t)) {
      const others = tags; // before the push -- tags already on this card
      tags = [...tags, t];
      // Best-effort: a genuinely new tag gets a color that isn't already
      // used by another tag already on this card (or the workspace's
      // most-used, otherwise), so it reads as distinct rather than
      // whatever the hash happened to land on. Never blocks adding the
      // tag itself if this fails.
      try {
        await ensureFreshTagColor(t, others);
        tagColorOverrides = await getTagColorOverrides();
      } catch (e) { console.warn('tag color assignment failed', e); }
    }
    tagInput = '';
  }

  function removeTag(tag: string) { tags = tags.filter(t => t !== tag); }

  function onTagKey(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    // A held Backspace repeats: only a fresh press may take a tag off.
    if (e.key === 'Backspace' && !e.repeat && !tagInput && tags.length) { tags = tags.slice(0, -1); }
  }

  // Tags already used in *this* project are the most likely match, so
  // they're suggested first; tags from elsewhere are still offered, as a
  // clearly separate secondary group rather than one flat list.
  watch(() => [tagInput, projectTags, tags, allTags], () => {
    const q = tagInput.trim().toLowerCase();
    if (q) {
      tagSuggestions = projectTags.filter(t => t.startsWith(q) && !tags.includes(t));
      otherTagSuggestions = allTags.filter(t => t.startsWith(q) && !tags.includes(t) && !projectTags.includes(t));
    } else {
      tagSuggestions = [];
      otherTagSuggestions = [];
    }
  });
</script>

<div class="tags-field">
  <span class="sr">Tags</span>
  <div class="tags-input-row">
    {#each tags as tag}
      <span class="tag-chip" style="background:color-mix(in srgb, {soften(resolveTagColor(tag, tagColorOverrides))} 45%, transparent)">
        <span class="tag-name" title={tag}>{tag}</span>
        <button class="tag-remove" onclick={() => removeTag(tag)} aria-label="Remove tag {tag}">×</button>
      </span>
    {/each}
    <input
      class="tag-input"
      aria-label="Add a tag"
      bind:value={tagInput}
      placeholder={tags.length ? '' : 'Add tag…'}
      enterkeyhint="done"
      onkeydown={onTagKey}
      onblur={() => setTimeout(addTag, 150)}
    />
  </div>
  {#if tagSuggestions.length || otherTagSuggestions.length}
    <div class="tag-suggestions">
      {#each tagSuggestions as s}
        <!-- mousedown (not click) so it fires before the tag input's blur -->
        <button class="tag-suggestion" onmousedown={(e) => { e.preventDefault(); tags = [...tags, s]; tagInput = ''; }}>{s}</button>
      {/each}
      {#if tagSuggestions.length && otherTagSuggestions.length}
        <div class="tag-suggestions-divider">Other tags</div>
      {/if}
      {#each otherTagSuggestions as s}
        <button class="tag-suggestion tag-suggestion-other" onmousedown={(e) => { e.preventDefault(); tags = [...tags, s]; tagInput = ''; }}>{s}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  /* Copied from CardDetail, not shared through :global: a :global() element
     selector would also reach nested components' buttons. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--glass-edge); cursor: pointer;
    background: var(--sel-fill); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }

  .tags-field { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .22rem; }
  .tags-input-row {
    display: flex; flex-wrap: wrap; gap: 5px; align-items: center;
    padding: .35rem .5rem; border: 1px solid transparent;
    border-radius: var(--radius-sm); background: var(--field-bg); min-height: 34px;
    cursor: text;
  }
  .tags-input-row:focus-within { border-color: var(--glass-edge-hover); box-shadow: var(--sel-ring); }
  /* The same pill as the choices above; its background is the tag's own
     colour (resolveTagColor), set inline. */
  .tag-chip {
    display: inline-flex; align-items: center; gap: 2px;
    border: 0; color: var(--text); border-radius: 999px;
    font-size: var(--fs-s); font-weight: 600; height: 28px; padding: 0 2px 0 10px;
    max-width: 100%; min-width: 0; box-sizing: border-box;
  }
  /* A long tag is cut, never the × beside it. */
  .tag-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  /* 24x24 hit box, not a 24px glyph: the × glyph stays small and the chip
     keeps its height. Below 24 this fails WCAG 2.2's minimum target size
     (2.5.8). */
  .tag-remove {
    display: inline-flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; border-radius: 999px; flex-shrink: 0;
    cursor: pointer; font-size: var(--fs-l); line-height: 1; color: var(--muted);
    background: none; border: none;
    /* Box-centered math already puts it dead center of its own 24x24 --
       but a symbol glyph's own vertical center sits higher than a
       lowercase word's optical center, so dead-center reads as too low
       next to the tag text. Nudged up, not down. */
    padding: 0 0 2px;
    transition: color var(--dur-hover) var(--ease-hover);
  }
  :global(body.dark) .tag-remove { color: var(--text); } /* --muted sinks into the chip's color */
  .tag-remove:hover, :global(body.dark) .tag-remove:hover { color: var(--danger); }
  .tag-input {
    border: none; background: none; outline: none; min-height: 24px;
    font-size: var(--fs-m); color: var(--text); min-width: 80px; flex: 1;
  }
  .tag-input::placeholder { color: var(--faint); }

  .tag-suggestions {
    display: flex; flex-wrap: wrap; gap: 5px; padding: 6px 2px;
  }
  .tag-suggestion {
    background: var(--sel-fill); color: var(--text); border-radius: 5px;
    font-size: var(--fs-s); font-weight: 500; padding: 2px 9px; cursor: pointer;
    border: 1px solid transparent; transition: background var(--dur-hover) var(--ease-hover);
  }
  .tag-suggestion:hover { background: var(--hover); }
  .tag-suggestion-other { color: var(--muted); }
  .tag-suggestions-divider {
    width: 100%; font-size: var(--fs-xs); color: var(--faint); font-weight: 600;
    text-transform: uppercase; letter-spacing: .04em; padding: 2px 2px 0;
  }
</style>
