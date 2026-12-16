import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
vi.mock('../src/lib/haptics', () => ({ hapticDragStart: vi.fn(), hapticDragDrop: vi.fn(), hapticToggle: vi.fn() }));
import Steps from '../src/lib/phone/task/Steps.svelte';
import ChecklistBlock from '../src/lib/desktop/carddetail/ChecklistBlock.svelte';

const steps = () => [{ text: 'One', done: false }, { text: 'Two', done: false }];
const phone = () => render(Steps, { items: steps(), onchange: vi.fn() } as never);
const pc = () => render(ChecklistBlock, { showChecklistBlock: true, checklist: steps(), duplicateChecklistItems: [] } as never);
const editing = (c: HTMLElement) => !!c.querySelector('[aria-label="Edit step"]');
const label = (c: HTMLElement) => c.querySelector<HTMLElement>('[aria-label="Edit step: One"]')!;
afterEach(() => { vi.useRealTimers(); cleanup(); });

// A finger that holds lifts the step; one that moves first is scrolling.
describe.each([['phone', phone], ['PC', pc]])('steps on the %s, by touch', (_n, open) => {
  async function press(c: HTMLElement, moveFirst: boolean) {
    vi.useFakeTimers();
    const el = label(c), at = (y: number) => ({ pointerId: 1, pointerType: 'touch', button: 0, clientX: 5, clientY: y });
    await fireEvent.pointerDown(el, at(5));
    if (moveFirst) await fireEvent.pointerMove(el, at(60));
    await vi.advanceTimersByTimeAsync(600);
    const lifted = !!c.querySelector('.lifted');
    await fireEvent.pointerUp(el, at(5));
    await fireEvent.click(el);
    await vi.advanceTimersByTimeAsync(50);
    return lifted;
  }
  it('letting go after a drag does not open the editor; a plain tap does', async () => {
    const { container } = open();
    expect(await press(container, false)).toBe(true);
    expect(editing(container)).toBe(false);
    await fireEvent.click(label(container));
    await vi.advanceTimersByTimeAsync(50);
    expect(editing(container)).toBe(true);
  });
  it('moving before the hold is a scroll, not a lift', async () => {
    const { container } = open();
    expect(await press(container, true)).toBe(false);
  });
});
