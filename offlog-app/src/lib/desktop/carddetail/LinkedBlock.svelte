<script lang="ts">
  // Both kinds of link in one place: one search, and each result says how to
  // link it. The data stays two separate fields (related, blocked_by).
  import { ICON } from '../../shared/iconPaths';
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import type { TaskDoc } from '../../types';
  import { isBlockerResolved } from '../../db';

  interface Props {
    showLinkedBlock: boolean;
    relatedTasks: TaskDoc[];
    blockingTasks: TaskDoc[];
    unresolvedBlockers: TaskDoc[];
    lastColByProject: Record<string, string | undefined>;
    linkInput: string;
    linkSuggestions: TaskDoc[];
    projectNameFor: (t: TaskDoc) => string;
    addLink: (kind: 'related' | 'blocked', otherId: string) => void;
    removeLink: (kind: 'related' | 'blocked', otherId: string) => void;
    onopenRelated?: (detail: string) => void;
  }

  let {
    showLinkedBlock = $bindable(),
    relatedTasks,
    blockingTasks,
    unresolvedBlockers,
    lastColByProject,
    linkInput = $bindable(),
    linkSuggestions,
    projectNameFor,
    addLink,
    removeLink,
    onopenRelated
  }: Props = $props();

  let groups = $derived(([['blocked', 'Blocked by', blockingTasks], ['related', 'Related', relatedTasks]] as const).filter(g => g[2].length));
  let total = $derived(relatedTasks.length + blockingTasks.length);
  const has = (list: TaskDoc[], t: TaskDoc) => list.some(x => x._id === t._id);
</script>

          <div class="extra-block">
            <button type="button" class="extra-block-toggle" onclick={() => showLinkedBlock = !showLinkedBlock} aria-expanded={showLinkedBlock}>
              <span class="xb-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.related}</svg></span><span class="field-label">
                Linked tasks{#if total} <span class="checklist-progress" class:blocked-badge-active={unresolvedBlockers.length}>{total}</span>{/if}
              </span>
              <svg class="section-chevron" class:open={showLinkedBlock} viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,1 7,5 2,9"/></svg>
            </button>
            {#if showLinkedBlock}
              <div class="extra-block-body related-field" in:slide={revealIn} out:slide={revealOut}>
                {#each groups as [kind, label, list] (kind)}
                  <div class="link-kind">{label}</div>
                  {#each list as t (t._id)}
                    <div class="related-row" class:related-deleted={t.deleted}>
                      {#if t.deleted}
                        <span class="related-title">{t.title} (deleted)</span>
                      {:else}
                        <button type="button" class="related-title related-title-link" onclick={() => onopenRelated?.(t._id!)}>{t.title}</button>
                      {/if}
                      {#if kind === 'blocked'}
                        {@const resolved = isBlockerResolved(t, lastColByProject)}
                        <span class="blocked-status" class:blocked-status-done={resolved}>{resolved ? 'Done' : 'Not done'}</span>
                      {/if}
                      <span class="related-proj">{projectNameFor(t)}</span>
                      <button type="button" class="checklist-remove" onclick={() => removeLink(kind, t._id!)} aria-label="Remove link to {t.title}, {label.toLowerCase()}">×</button>
                    </div>
                  {/each}
                {/each}
                <input
                  class="checklist-input"
                  bind:value={linkInput}
                  placeholder="Find a task to link…"
                  aria-label="Find a task to link"
                />
                {#each linkSuggestions as s (s._id)}
                  <div class="related-row link-result">
                    <span class="related-title">{s.title}</span>
                    <span class="related-proj">{projectNameFor(s)}</span>
                    {#if !has(relatedTasks, s)}<button type="button" class="repeat-pill" onclick={() => addLink('related', s._id!)} aria-label="Link {s.title} as related">+ Related</button>{/if}
                    {#if !has(blockingTasks, s)}<button type="button" class="repeat-pill" onclick={() => addLink('blocked', s._id!)} aria-label="Link {s.title} as blocked by">+ Blocked by</button>{/if}
                  </div>
                {/each}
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
  .link-kind { margin-top: 2px; font-size: var(--fs-s); color: var(--faint); }
  .link-result .related-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* 24 px targets (WCAG 2.5.8): a linked title and the two ways to link a result. */
  .related-title-link { min-height: 24px; }
  .link-result .repeat-pill { height: 24px; }
</style>
