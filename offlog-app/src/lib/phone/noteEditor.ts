// The note editor is only needed on the task and notes screens, so it is a
// separate chunk: fetched once the app has drawn (warmNoteEditor) and awaited
// by those screens. It is small now (a few kB, no library), so this only
// keeps start-up from waiting on it; keep it out of every static import on
// the phone path all the same.
type EditorModule = typeof import('../shared/MarkdownEditor.svelte');

let loading: Promise<EditorModule> | null = null;

export function loadNoteEditor(): Promise<EditorModule> {
  // A failed load is forgotten so the next open tries again.
  loading ??= import('../shared/MarkdownEditor.svelte').catch(e => { loading = null; throw e; });
  return loading;
}

export function warmNoteEditor(): void {
  setTimeout(() => loadNoteEditor().catch(() => {}), 1500);
}
