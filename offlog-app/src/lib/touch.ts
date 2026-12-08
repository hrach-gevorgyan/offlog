import { on } from 'svelte/events';

/** `{@attach nonpassive('touchmove', handler)}`: a touch listener that may stop
    the page from scrolling. Svelte's own touch listeners can't. */
export function nonpassive<K extends 'touchstart' | 'touchmove'>(type: K, handler: (e: TouchEvent & { currentTarget: HTMLElement }) => void) {
  return (node: HTMLElement) => on(node, type, handler as (e: TouchEvent) => void, { passive: false });
}
