<script lang="ts">
  import { watch } from '../watch.svelte';
  // One project's note: loads it, saves as you type, follows other devices.
  // Mount it behind {#key projectId}. The editor comes in as a prop because
  // the phone loads it lazily (phone/noteEditor.ts).
  import { onMount, onDestroy } from 'svelte';
  import { getProjectNote, putProjectNote, subscribe } from '../db';
  import { showError } from '../store';
  import type MarkdownEditor from './MarkdownEditor.svelte';

  interface Props {
    projectId: string;
    editor: typeof MarkdownEditor | null;
    onLink: (url: string) => void;
  }

  let { projectId, editor, onLink }: Props = $props();

  let body = $state('');
  // The text as stored; null until read, and then nothing may be typed or
  // saved, or an unread note would be replaced by an empty one.
  let saved = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writes = 0;

  async function load() {
    const at = writes;
    try {
      const text = await getProjectNote(projectId);
      // Unsaved typing stays; a read older than our own save is dropped.
      if (at !== writes || (saved !== null && body !== saved)) return;
      saved = body = text;
    } catch {
      if (saved === null) showError('Could not open the notes. Please try again.');
    }
  }

  function queue(text: string) {
    if (saved === null || text === saved) return;
    clearTimeout(timer);
    timer = setTimeout(flush, 3000);
  }
  async function flush() {
    clearTimeout(timer);
    if (saved === null || body === saved) return;
    const before = saved, text = body;
    saved = text;
    writes++;
    try {
      await putProjectNote(projectId, text);
    } catch {
      // Unsaved again, so the next pause or blur retries.
      if (saved === text) saved = before;
      showError('Could not save the notes. Please try again.');
    }
  }

  function onHide() { if (document.hidden) flush(); }
  onMount(() => {
    load();
    document.addEventListener('visibilitychange', onHide);
    const unsub = subscribe(load);
    return () => { unsub(); document.removeEventListener('visibilitychange', onHide); };
  });
  onDestroy(flush);
  // Each save is a History entry, so after a pause in typing, not each key.
  watch(() => body, () => queue(body));
</script>

<div class="project-note" role="group" aria-label="Project notes" onfocusout={flush}>
  {#if editor && saved !== null}
    {@const Editor = editor}
    <Editor bind:value={body} placeholderText="Write anything about this project" {onLink} />
  {/if}
</div>

<style>
  /* The whole area is the editor, so a click anywhere in it starts typing. */
  .project-note { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .project-note :global(.md-editor), .project-note:focus-within :global(.md-editor) { flex: 1; min-height: 0; border: 0; border-radius: 0; background: none; }
  .project-note :global(.cm-editor) { display: flex; flex-direction: column; }
  .project-note :global(.cm-scroller) { flex: 1; min-height: 0; overflow-y: auto; }
  .project-note :global(.cm-content) { min-height: 100%; box-sizing: border-box; }
</style>
