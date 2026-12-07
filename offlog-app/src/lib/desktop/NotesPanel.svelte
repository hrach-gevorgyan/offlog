<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import MarkdownEditor from '../shared/MarkdownEditor.svelte';
  import ProjectNote from '../shared/ProjectNote.svelte';
  import { openWebLink } from './openWebLink';
  import type { ProjectDoc } from '../types';

  export let project: ProjectDoc;

  const dispatch = createEventDispatcher<{ close: void }>();
</script>

<aside class="notes-panel glass" aria-label="Notes for {project.name}">
  <div class="head">
    <h2>Notes</h2>
    <button class="close" on:click={() => dispatch('close')} title="Close (Esc)" aria-label="Close notes">✕</button>
  </div>
  {#key project._id}
    <ProjectNote projectId={project._id} editor={MarkdownEditor} onLink={openWebLink} />
  {/key}
</aside>

<style>
  .notes-panel {
    width: var(--notes-w); flex-shrink: 0; box-sizing: border-box;
    margin: 14px 14px 14px 0; border-radius: var(--r-xl);
    display: flex; flex-direction: column; min-height: 0; overflow: hidden;
  }
  .head { display: flex; align-items: center; justify-content: space-between; padding: 12px 12px 6px 18px; flex-shrink: 0; }
  h2 { margin: 0; font-size: var(--fs-l); font-weight: 700; }
  .close {
    width: 28px; height: 28px; border: 0; border-radius: 8px; background: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-m);
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .close:hover { color: var(--text); background: var(--hover); }
  .notes-panel :global(.project-note .cm-content) { padding: 4px 18px 18px; }
</style>
