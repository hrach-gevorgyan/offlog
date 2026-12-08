<script lang="ts">
  import { onMount } from 'svelte';
  import { projects, showError } from '../store';
  import ProjectNote from '../shared/ProjectNote.svelte';
  import TopBar from './TopBar.svelte';
  import { loadNoteEditor } from './noteEditor';
  import { openLink } from './openLink';

  interface Props {
    id: string;
  }

  let { id }: Props = $props();

  let project = $derived($projects.find(p => p._id === id) ?? null);

  let editor = $state.raw<Awaited<ReturnType<typeof loadNoteEditor>>['default'] | null>(null);
  onMount(() => { loadNoteEditor().then(m => (editor = m.default), () => showError('Could not open the note editor. Please try again.')); });
</script>

{#if project}
  <div class="notes">
    <TopBar title="Notes" sub={project.name} />
    <ProjectNote projectId={id} {editor} onLink={openLink} />
  </div>
{:else}
  <TopBar title="Notes" /><p class="p-empty">This project no longer exists.</p>
{/if}

<style>
  .notes { min-height: 100%; display: flex; flex-direction: column; }
  .notes :global(.project-note), .notes :global(.project-note .md-editor) { min-height: auto; }
  .notes :global(.project-note .cm-editor) { flex: 1; height: auto; }
  .notes :global(.project-note .cm-scroller) { flex: 1; height: auto; align-items: stretch !important; }
  .notes :global(.project-note .md-editor) { display: flex; flex-direction: column; }
  .notes :global(.project-note .cm-content) { font-size: var(--p-fs-m); padding: 4px 2px 12px; }
</style>
