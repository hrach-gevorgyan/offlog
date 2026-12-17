import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import Toasts from '../src/lib/app/Toasts.svelte';
import { offerUndo, undoToasts, dismissUndo } from '../src/lib/undoToast';

afterEach(() => { for (const t of get(undoToasts)) dismissUndo(t.key); cleanup(); });
const settle = () => new Promise(r => setTimeout(r, 450));

describe('Undo toast for keyboard and screen reader', () => {
  it('is announced in a region that was already there', async () => {
    const { container } = render(Toasts);
    const region = container.querySelector('[role="status"]')!;
    expect(region.textContent).toBe('');
    offerUndo('a', 'Deleted "Milk"', async () => {});
    await waitFor(() => expect(region.textContent).toBe('Deleted "Milk". Undo is available.'));
    expect(container.querySelector('[role="status"]')).toBe(region);
  });

  it('takes the focus a keyboard delete left behind, never a mouse user\'s', async () => {
    const { container } = render(Toasts);
    const undo = () => container.querySelector('.toast-undo');
    await fireEvent.pointerDown(window);
    offerUndo('mouse', 'Deleted', async () => {});
    await settle();
    expect(document.activeElement).toBe(document.body);
    await fireEvent.keyDown(window, { key: 'Enter' });
    offerUndo('keys', 'Deleted', async () => {});
    await settle();
    expect(document.activeElement).toBe(undo());
  });

  it('leaves focus that is somewhere useful', async () => {
    render(Toasts);
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    await fireEvent.keyDown(window, { key: 'a' });
    offerUndo('b', 'Moved', async () => {});
    await settle();
    expect(document.activeElement).toBe(field);
    field.remove();
  });
});

describe('Undo toast stack', () => {
  // The first toast in an empty stack did not rise in: its container was new too.
  it('the stack is always there, so a first toast is added to it', async () => {
    const { container } = render(Toasts);
    const stack = container.querySelector('.toast-stack');
    expect(stack).not.toBeNull();
    offerUndo('first', 'Moved', async () => {});
    await waitFor(() => expect(container.querySelector('.toast-stack')!.children.length).toBe(1));
    expect(container.querySelector('.toast-stack')).toBe(stack);
  });

  // Undo or ✕ from the keyboard left it on the page's top.
  it('a toast answered from the keyboard hands focus to the next, then back', async () => {
    const { container } = render(Toasts);
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    await fireEvent.keyDown(window, { key: 'Tab' });
    offerUndo('older', 'Archived', async () => {});
    offerUndo('newer', 'Moved', async () => {});
    await waitFor(() => expect(container.querySelectorAll('.toast').length).toBe(2));
    const [first] = container.querySelectorAll<HTMLElement>('.toast-close');
    first.focus();
    await fireEvent.keyDown(first, { key: 'Enter' });
    await fireEvent.click(first);
    await waitFor(() => expect(document.activeElement?.closest('.toast')?.querySelector('.toast-msg')?.textContent).toBe('Archived'));
    const undo = document.activeElement as HTMLElement;
    await fireEvent.keyDown(undo, { key: 'Enter' });
    await fireEvent.click(undo);
    await waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });
});
