import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { openLayers } from '../src/lib/modalStack';
import Sheet from '../src/lib/phone/Sheet.svelte';
import { createRawSnippet } from 'svelte';

afterEach(cleanup);

// A sheet taken away with its item (deleted on another device) left its Back
// step behind, so the next Back did nothing.
describe('phone Sheet', () => {
  it('removed without closing, it takes its Back step with it', () => {
    const before = get(openLayers);
    const r = render(Sheet, { title: 'Project' });
    expect(get(openLayers)).toBe(before + 1);
    r.unmount();
    expect(get(openLayers)).toBe(before);
  });
});

// A hold opens a sheet under the finger; lifting it must not press a row.
describe('phone Sheet taps', () => {
  const body = createRawSnippet(() => ({ render: () => '<button id="row">Move</button>' }));
  it('a click with no press inside the sheet does nothing; a real tap or a keyboard press does', async () => {
    render(Sheet, { title: 'Task', children: body });
    const row = document.getElementById('row')!;
    const hit = vi.fn();
    row.addEventListener('click', hit);
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(hit).not.toHaveBeenCalled();
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(hit).toHaveBeenCalledTimes(1);
    row.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(hit).toHaveBeenCalledTimes(2);
  });
});
