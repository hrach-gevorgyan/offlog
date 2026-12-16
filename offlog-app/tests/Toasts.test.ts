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
