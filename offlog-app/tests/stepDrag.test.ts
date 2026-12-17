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

// Steps moved, or one above removed on another device, while a step was being
// edited: the text went onto whichever step then held that place.
describe.each([['phone', 'items', 'onchange'], ['PC', 'checklist', 'setChecklist']] as const)('editing a step on the %s while the list changes', (_n, list, cb) => {
  const mount = () => {
    const save = vi.fn();
    const props = { showChecklistBlock: true, duplicateChecklistItems: [], [list]: [{ text: 'Call Ann', done: false }, { text: 'Buy milk', done: false }, { text: 'Pay rent', done: false }], [cb]: save };
    const r = render((list === 'items' ? Steps : ChecklistBlock) as never, props as never);
    return { ...r, save, items: props[list] as { text: string; done: boolean }[] };
  };
  async function edit(c: HTMLElement, from: string, to: string) {
    await fireEvent.click(c.querySelector<HTMLElement>(`[aria-label="Edit step: ${from}"]`)!);
    const box = c.querySelector<HTMLInputElement>('[aria-label="Edit step"]')!;
    await fireEvent.input(box, { target: { value: to } });
    return box;
  }

  it('a move during the edit saves the text on the step that was opened', async () => {
    const { container, rerender, save, items } = mount();
    await edit(container, 'Pay rent', 'Pay rent today');
    await rerender({ [list]: [items[2], items[0], items[1]] } as never);
    const box = container.querySelector<HTMLInputElement>('[aria-label="Edit step"]')!;
    expect(box.value).toBe('Pay rent today');
    expect(document.activeElement).toBe(box);
    await fireEvent.keyDown(box, { key: 'Enter' });
    expect(save).toHaveBeenLastCalledWith([{ text: 'Pay rent today', done: false }, items[0], items[1]]);
  });

  it('a step removed above it on another device leaves the right one edited', async () => {
    const { container, rerender, save } = mount();
    await edit(container, 'Buy milk', 'Buy oat milk');
    await rerender({ [list]: [{ text: 'Buy milk', done: false }, { text: 'Pay rent', done: false }] } as never);
    await fireEvent.keyDown(container.querySelector('[aria-label="Edit step"]')!, { key: 'Enter' });
    expect(save).toHaveBeenLastCalledWith([{ text: 'Buy oat milk', done: false }, { text: 'Pay rent', done: false }]);
  });

  it('a step removed meanwhile comes back with the typing at the end', async () => {
    const { container, rerender, save } = mount();
    await edit(container, 'Call Ann', 'Call Ann at 5');
    await rerender({ [list]: [{ text: 'Buy milk', done: false }] } as never);
    await fireEvent.keyDown(container.querySelector('[aria-label="Edit step"]')!, { key: 'Enter' });
    expect(save).toHaveBeenLastCalledWith([{ text: 'Buy milk', done: false }, { text: 'Call Ann at 5', done: false }]);
  });
});
