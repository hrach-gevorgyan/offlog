import { writable } from 'svelte/store';

// The panels drawn over the page (Settings, History, the Recycle bin, Search,
// Quick Add, the shortcuts list), each with the number it was opened at.
// A task open before one steps under it; a task opened from inside one (a
// History entry) stays on top.
const panels = writable<number[]>([]);
let last = 0;

export function panelOpened(): () => void {
  const n = ++last;
  panels.update(p => [...p, n]);
  return () => panels.update(p => p.filter(x => x !== n));
}

// For a task window, called as it opens: whether a panel has opened since.
export function underPanel() {
  const at = last;
  return { subscribe: (run: (under: boolean) => void) => panels.subscribe(p => run(p.some(n => n > at))) };
}
