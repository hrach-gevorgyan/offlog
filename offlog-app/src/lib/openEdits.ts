// Editors that hold unsaved typing. Windows can end the app at any time after
// its window is left, and the page is told nothing, so App.svelte has them
// save on every way out of the window, and Quit and an update wait for it.
type Save = (quitting: boolean) => unknown;
const open = new Set<Save>();

/** Returns the release, for onDestroy. */
export function keepOnLeave(save: Save): () => void {
  open.add(save);
  return () => { open.delete(save); };
}

/** `quitting`: the editor will not come back, so half-entered fields count too. */
export async function saveOpenEdits(quitting = false): Promise<void> {
  await Promise.allSettled([...open].map(async save => save(quitting)));
}
