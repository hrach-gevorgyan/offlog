import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
vi.mock('../src/lib/haptics', () => ({ haptic: vi.fn(), hapticFailed: vi.fn() }));
import { haptic, hapticFailed } from '../src/lib/haptics';
import Wheel from '../src/lib/phone/Wheel.svelte';
import Sheet from '../src/lib/phone/Sheet.svelte';
import { showError } from '../src/lib/store';

afterEach(() => { cleanup(); vi.mocked(haptic).mockClear(); });
const kinds = () => vi.mocked(haptic).mock.calls.map(c => c[0]);

// Where the motion itself is felt: a wheel's notches, a sheet's closing point.
describe('felt as it moves', () => {
  it('a time wheel ticks once per number it passes, and opening it is silent', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ value: i, label: String(i) }));
    const { getByRole } = render(Wheel, { items, value: 3, label: 'Hour' });
    const wheel = getByRole('spinbutton');
    await fireEvent.scroll(wheel);
    expect(kinds()).toEqual([]);
    for (const top of [3 * 44 + 10, 4 * 44, 4 * 44 + 5, 5 * 44]) { wheel.scrollTop = top; await fireEvent.scroll(wheel); }
    expect(kinds()).toEqual(['dial', 'dial']);
  });

  it('dragging a sheet down past its closing point ticks, and back up ticks again', async () => {
    const { container } = render(Sheet, { title: 'Task' });
    await waitFor(() => expect(container.ownerDocument.querySelector('.grab-zone')).not.toBeNull());
    const grab = container.ownerDocument.querySelector<HTMLElement>('.grab-zone')!;
    const at = (y: number) => ({ pointerId: 1, clientX: 5, clientY: y });
    await fireEvent.pointerDown(grab, at(100));
    await fireEvent.pointerMove(grab, at(150));
    expect(kinds()).toEqual([]);
    await fireEvent.pointerMove(grab, at(200));
    await fireEvent.pointerMove(grab, at(230));
    expect(kinds()).toEqual(['edge']);
    await fireEvent.pointerMove(grab, at(120));
    expect(kinds()).toEqual(['edge', 'unedge']);
  });

  it('an error toast asks for the "no" click, which follows a touch only', () => {
    showError('Could not save. Please try again.');
    expect(hapticFailed).toHaveBeenCalled();
  });
});
