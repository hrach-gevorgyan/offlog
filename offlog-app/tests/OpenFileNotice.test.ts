import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';

// openNotice.ts and modalStack.ts are real: the answer must survive the
// history.back() -> popstate round-trip, as ConfirmDialog's does.
import OpenFileNotice from '../src/lib/desktop/OpenFileNotice.svelte';
import { askOpenFile, openNoticeRequest } from '../src/lib/desktop/openNotice';
import { expectNoAxeViolations } from './axe';

const panel = (c: HTMLElement) => c.querySelector('.notice-panel') as HTMLDivElement | null;

// Boxed so the pending promise isn't flattened into the helper's own await.
async function ask(c: HTMLElement, name = 'budget.xlsx', size = 86 * 1024, thumb: string | null = null) {
  const answer = askOpenFile(name, size, thumb);
  await waitFor(() => { if (!panel(c)) throw new Error('notice did not appear'); });
  return { answer };
}

beforeEach(() => openNoticeRequest.set(null));
afterEach(cleanup);

describe('OpenFileNotice', () => {
  it('passes the automatic accessibility checks while open', async () => {
    const { container } = render(OpenFileNotice);
    await ask(container);
    await expectNoAxeViolations(container);
  });

  it('names the file, its size and type', async () => {
    const { container, getByText } = render(OpenFileNotice);
    await ask(container);
    expect(getByText('budget.xlsx')).toBeTruthy();
    expect(getByText('86 KB')).toBeTruthy();
    expect(getByText('XLSX')).toBeTruthy();
  });

  it('shows an image attachment by its thumbnail', async () => {
    const { container } = render(OpenFileNotice);
    await ask(container, 'kitchen.jpg', 1000, 'blob:thumb');
    expect((container.querySelector('.notice-thumb') as HTMLImageElement).getAttribute('src')).toBe('blob:thumb');
    expect(container.querySelector('.notice-ext')).toBeNull();
  });

  it('Open answers yes, with the tick when it is set', async () => {
    const { container, getByText, getByLabelText } = render(OpenFileNotice);
    const { answer } = await ask(container);
    await fireEvent.click(getByLabelText("Don't ask again"));
    await fireEvent.click(getByText('Open'));
    await expect(answer).resolves.toEqual({ open: true, dontAsk: true });
  });

  it('Open without the tick asks again next time', async () => {
    const { container, getByText } = render(OpenFileNotice);
    const { answer } = await ask(container);
    await fireEvent.click(getByText('Open'));
    await expect(answer).resolves.toEqual({ open: true, dontAsk: false });
  });

  it('Cancel and Escape answer no, even with the box ticked', async () => {
    const { container, getByText, getByLabelText } = render(OpenFileNotice);
    const first = await ask(container);
    await fireEvent.click(getByLabelText("Don't ask again"));
    await fireEvent.click(getByText('Cancel'));
    await expect(first.answer).resolves.toEqual({ open: false, dontAsk: false });

    const second = await ask(container);
    await fireEvent.keyDown(window, { key: 'Escape' });
    await expect(second.answer).resolves.toEqual({ open: false, dontAsk: false });
  });

  it('Enter on a focused Cancel does not open; Enter elsewhere does', async () => {
    const { container, getByText } = render(OpenFileNotice);
    const { answer } = await ask(container);
    let settled: unknown = null;
    answer.then(v => (settled = v));
    await fireEvent.keyDown(getByText('Cancel'), { key: 'Enter' });
    await new Promise(r => setTimeout(r, 0));
    expect(settled).toBeNull();
    await fireEvent.keyDown(window, { key: 'Enter' });
    await expect(answer).resolves.toEqual({ open: true, dontAsk: false });
  });

  it('a second ask answers the first one no', async () => {
    const { container } = render(OpenFileNotice);
    const first = await ask(container, 'a.pdf');
    askOpenFile('b.pdf', 1);
    await expect(first.answer).resolves.toEqual({ open: false, dontAsk: false });
  });
});
