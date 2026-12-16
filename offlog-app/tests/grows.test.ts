import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';

let seen: ((on: boolean) => void) | null = null, root: Element | null = null;
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (e: { isIntersecting: boolean }[]) => void, o: { root: Element | null }) { seen = on => cb([{ isIntersecting: on }]); root = o.root; }
    observe() {} disconnect() { seen = null; }
  });
});
afterEach(() => vi.unstubAllGlobals());

it('draws a long list as far as it was scrolled, and all of a short one', async () => {
  const { Grows } = await import('../src/lib/shared/grows.svelte');
  const rows = Array.from({ length: 150 }, (_, i) => i), long = new Grows();
  expect([long.of(rows).length, long.more(rows), long.of([1, 2]).length, long.more([1, 2])]).toEqual([60, true, 2, false]);
  const box = document.createElement('div'), end = box.appendChild(document.createElement('div'));
  box.style.overflowY = 'auto';
  document.body.append(box);
  const stop = long.end(end) as () => void;
  expect(root).toBe(box);
  seen!(false); flushSync();
  expect(long.of(rows)).toHaveLength(60);
  seen!(true); seen!(true); flushSync();
  expect([long.of(rows).length, long.more(rows), long.revealing]).toEqual([150, false, true]);
  await vi.waitFor(() => expect(long.revealing).toBe(false));
  long.restart();
  expect(long.of(rows)).toHaveLength(60);
  stop();
  box.remove();
});

it('where nothing tells what is in view, everything is drawn', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const { Grows } = await import('../src/lib/shared/grows.svelte');
  const long = new Grows();
  long.restart();
  expect(long.of(Array(5000).fill(0))).toHaveLength(5000);
});
