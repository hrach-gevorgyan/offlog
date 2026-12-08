import { untrack } from 'svelte';

/** Runs `then` now, and again before the screen updates whenever something
    `what` reads has changed. Whatever `then` itself reads doesn't count. */
export function watch(what: () => unknown, then: () => void): void {
  $effect.pre(() => {
    what();
    untrack(then);
  });
}
