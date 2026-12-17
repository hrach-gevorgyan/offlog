import { vi } from 'vitest';
import { flushSync } from 'svelte';

// jsdom has no IntersectionObserver, so a Grows list draws every row there.
// This stands one in and lets a test bring the list's end into view.
export function stubScrolling() {
  const live = new Set<(e: { isIntersecting: boolean }[]) => void>();
  vi.stubGlobal('IntersectionObserver', class {
    cb: (e: { isIntersecting: boolean }[]) => void;
    constructor(cb: (e: { isIntersecting: boolean }[]) => void) { this.cb = cb; live.add(cb); }
    observe() {}
    disconnect() { live.delete(this.cb); }
  });
  return {
    /** How many list ends are being watched: one while rows are still to come. */
    get ends() { return live.size; },
    reachEnd() { for (const cb of [...live]) cb([{ isIntersecting: true }]); flushSync(); },
  };
}
