<script lang="ts">
  import { watch } from '../watch.svelte';
  // One project's note: loads it, saves as you type, follows other devices.
  // Mount it behind {#key projectId}. The editor comes in as a prop because
  // the phone loads it lazily (phone/noteEditor.ts).
  import { onMount, onDestroy, untrack } from 'svelte';
  import { getProjectNote, putProjectNote, subscribe } from '../db';
  import { showError } from '../store';
  import { keepOnLeave } from '../openEdits';
  import type MarkdownEditor from './MarkdownEditor.svelte';

  interface Props {
    projectId: string;
    editor: typeof MarkdownEditor | null;
    onLink: (url: string) => void;
  }

  let { projectId, editor, onLink }: Props = $props();

  // Read once: text typed here belongs to the project it was opened for, also
  // when the last save runs after the screen has moved to another one.
  const id = untrack(() => projectId);

  let body = $state('');
  // The text as stored; null until read, and then nothing may be typed or
  // saved, or an unread note would be replaced by an empty one.
  let saved = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writes = 0, missed = false;

  async function load() {
    const at = writes;
    try {
      const text = await getProjectNote(id);
      // Unsaved typing stays; a read that overlaps our own save may be older
      // than it, so it is dropped and repeated after.
      if (at !== writes) { missed = true; return; }
      if ((saved !== null && body !== saved)) return;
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
      const stored = await putProjectNote(id, text, before);
      // Merged with another device's edit; typing that went on keeps its own base.
      if (body === text && saved === text) saved = body = stored;
    } catch {
      // Unsaved again, so the next pause or blur retries.
      if (saved === text) saved = before;
      showError('Could not save the notes. Please try again.');
    }
    writes++;
    if (missed) { missed = false; load(); }
  }

  onMount(() => {
    load();
    const unsub = subscribe(load), release = keepOnLeave(flush);
    return () => { unsub(); release(); };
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
  .project-note :global(.md-content) { min-height: 0; overflow-y: auto; }
</style>
