import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';

// confirm.ts and modalStack.ts are used for real here: the thing worth
// testing is that the promise handed to the caller actually settles with the
// right value once it has been through the history.back() -> popstate
// round-trip that modalStack drives.
import ConfirmDialog from '../src/lib/desktop/ConfirmDialog.svelte';
import { get } from 'svelte/store';
import { expectNoAxeViolations } from './axe';
import { confirmAction, confirmRequest } from '../src/lib/confirm';

const panel = (c: HTMLElement) => c.querySelector('.confirm-panel') as HTMLDivElement | null;
const okBtn = (c: HTMLElement) => c.querySelector('.ok-btn') as HTMLButtonElement;
const cancelBtn = (c: HTMLElement) => c.querySelector('.cancel-btn') as HTMLButtonElement;
const scrim = (c: HTMLElement) => c.querySelector('.confirm-scrim') as HTMLDivElement;

// The pending promise is boxed: returning it bare from an async helper would
// flatten into the caller's own await and hang until the dialog is answered.
async function ask(c: HTMLElement, opts?: Parameters<typeof confirmAction>[1]) {
  const answer = confirmAction('Delete this task?', opts);
  await waitFor(() => { if (!panel(c)) throw new Error('dialog did not appear'); });
  return { answer };
}

beforeEach(() => confirmRequest.set(null));
afterEach(cleanup);

describe('ConfirmDialog result', () => {
  it('passes the automatic accessibility checks while open', async () => {
    const { container } = render(ConfirmDialog);
    await ask(container);
    await expectNoAxeViolations(container);
  });

  it('resolves true when the confirm button is pressed', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container);
    await fireEvent.click(okBtn(container));
    await expect(p).resolves.toBe(true);
  });

  it('a dialog dismissed with back answers no, even after an earlier one was confirmed', async () => {
    const { container } = render(ConfirmDialog);
    const first = await ask(container);
    await fireEvent.click(okBtn(container));
    await expect(first.answer).resolves.toBe(true);
    await waitFor(() => expect(get(confirmRequest)).toBeNull());
    const second = await ask(container, { danger: true });
    window.dispatchEvent(new PopStateEvent('popstate', { state: null })); // Android back
    await expect(second.answer).resolves.toBe(false);
  });

  it('resolves false when the cancel button is pressed', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container);
    await fireEvent.click(cancelBtn(container));
    await expect(p).resolves.toBe(false);
  });

  it('resolves false on Escape and true on Enter', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container);
    await fireEvent.keyDown(window, { key: 'Escape' });
    await expect(p).resolves.toBe(false);

    const { answer: p2 } = await ask(container);
    await fireEvent.keyDown(window, { key: 'Enter' });
    await expect(p2).resolves.toBe(true);
  });

  // Enter on a focused Cancel is the button's own: it must never confirm.
  it('Enter on a focused Cancel does not confirm', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container);
    let settled: boolean | null = null;
    p.then(v => (settled = v));
    await fireEvent.keyDown(cancelBtn(container), { key: 'Enter' });
    await new Promise(r => setTimeout(r, 0));
    expect(settled).toBeNull();
    await fireEvent.click(cancelBtn(container));
    await expect(p).resolves.toBe(false);
  });

  // Cancelling by clicking the backdrop must not read as a confirm — this is
  // the path guarding destructive actions.
  it('resolves false on a scrim click', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container);
    await fireEvent.click(scrim(container));
    await expect(p).resolves.toBe(false);
  });

  // The dialog is mounted permanently and gated on the store, so a stale
  // request left behind would keep it on screen forever.
  it('clears the pending request once answered', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container);
    await fireEvent.click(okBtn(container));
    await p;
    expect(get(confirmRequest)).toBeNull();
  });

  // The dialog only ever resolves the store's *current* request, so an
  // overwritten one has to be settled as an implicit cancel or its caller
  // waits forever.
  it('resolves a superseded request false rather than leaving it hanging', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: first } = await ask(container);
    const second = confirmAction('Second question?');
    await expect(first).resolves.toBe(false);

    await waitFor(() => {
      if (!container.querySelector('.confirm-msg')!.textContent!.includes('Second')) {
        throw new Error('second message not shown');
      }
    });
    await fireEvent.click(okBtn(container));
    await expect(second).resolves.toBe(true);
  });
});

describe('ConfirmDialog content', () => {
  it('renders the message and the default labels', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container);

    expect(container.querySelector('.confirm-msg')!.textContent).toBe('Delete this task?');
    expect(okBtn(container).textContent!.trim()).toBe('Confirm');
    expect(cancelBtn(container).textContent!.trim()).toBe('Cancel');

    await fireEvent.click(cancelBtn(container));
    await p;
  });

  it('uses caller-supplied labels', async () => {
    const { container } = render(ConfirmDialog);
    const { answer: p } = await ask(container, { confirmLabel: 'Delete', cancelLabel: 'Keep', danger: true });

    expect(okBtn(container).textContent!.trim()).toBe('Delete');
    expect(cancelBtn(container).textContent!.trim()).toBe('Keep');

    await fireEvent.click(okBtn(container));
    await expect(p).resolves.toBe(true);
  });

  it('renders nothing while no request is pending', () => {
    const { container } = render(ConfirmDialog);
    expect(panel(container)).toBeNull();
    expect(container.querySelector('.confirm-scrim')).toBeNull();
  });
});

// A delete question open when the app locked was answered Yes by the PIN's Enter.
describe('ConfirmDialog takes only its own keys', () => {
  it('ignores Enter pressed in a field outside the dialog', async () => {
    const { container } = render(ConfirmDialog);
    const outside = document.body.appendChild(document.createElement('input'));
    const { answer } = await ask(container);
    let settled = false; answer.then(() => { settled = true; });
    await fireEvent.keyDown(outside, { key: 'Enter' });
    await new Promise(r => setTimeout(r, 20));
    expect(settled).toBe(false);
    outside.remove();
    await fireEvent.click(cancelBtn(container));
    await expect(answer).resolves.toBe(false);
  });

  it('ignores an Enter something else already handled', async () => {
    const { container } = render(ConfirmDialog);
    const { answer } = await ask(container);
    let settled = false; answer.then(() => { settled = true; });
    const ev = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
    ev.preventDefault();
    window.dispatchEvent(ev);
    await new Promise(r => setTimeout(r, 20));
    expect(settled).toBe(false);
    await fireEvent.click(cancelBtn(container));
  });

  it('answers no as soon as the app locks', async () => {
    const { container, rerender } = render(ConfirmDialog, { props: { locked: false } });
    const { answer } = await ask(container, { danger: true });
    await rerender({ locked: true });
    await expect(answer).resolves.toBe(false);
  });

  it('answers no to a question asked while locked', async () => {
    render(ConfirmDialog, { props: { locked: true } });
    await expect(confirmAction('Delete project?')).resolves.toBe(false);
  });
});
