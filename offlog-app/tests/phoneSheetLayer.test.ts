import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { openLayers } from '../src/lib/modalStack';
import Sheet from '../src/lib/phone/Sheet.svelte';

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
