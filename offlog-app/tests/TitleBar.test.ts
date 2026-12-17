import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';

// The Windows app's own title bar: caption buttons drive the Tauri window,
// failures surface, and the app's portalled buttons go inert while the lock
// screen or a modal covers the page.
const win = {
  minimize: vi.fn().mockResolvedValue(undefined),
  toggleMaximize: vi.fn().mockResolvedValue(undefined),
  close: vi.fn().mockResolvedValue(undefined),
  isMaximized: vi.fn().mockResolvedValue(false),
  onResized: vi.fn().mockResolvedValue(() => {}),
  onScaleChanged: vi.fn().mockResolvedValue(() => {}),
};
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => win }));
const invokeTauri = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/config', () => ({ invokeTauri: (...a: unknown[]) => invokeTauri(...a) }));
let hoverHandler: ((e: { payload: boolean }) => void) | null = null;
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (_n: string, h: (e: { payload: boolean }) => void) => { hoverHandler = h; return () => {}; }) }));

vi.mock('../src/lib/store', () => ({ showError: vi.fn() }));
vi.mock('../src/lib/modalStack', async () => {
  const { writable: w } = await import('svelte/store');
  return { openLayers: w(0) };
});

// The bar measures its parts with bind:clientWidth, which needs ResizeObserver (absent in jsdom).
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

import TitleBar from '../src/lib/desktop/TitleBar.svelte';
import { showError } from '../src/lib/store';
import { openLayers } from '../src/lib/modalStack';

beforeEach(() => { vi.clearAllMocks(); win.isMaximized.mockResolvedValue(false); openLayers.set(0); });
afterEach(cleanup);

const isInert = (el: HTMLElement) => el.inert === true || el.hasAttribute('inert');

async function ready() {
  const r = render(TitleBar);
  await waitFor(() => expect(win.onResized).toHaveBeenCalled());
  return r;
}

describe('TitleBar', () => {
  it('places the snap overlay over the maximize button and mirrors its hover', async () => {
    const { getByLabelText } = await ready();
    expect(invokeTauri).toHaveBeenCalledWith('set_snap_overlay', expect.objectContaining({ x: expect.any(Number), width: expect.any(Number) }));
    await waitFor(() => expect(hoverHandler).not.toBeNull());
    hoverHandler!({ payload: true });
    await waitFor(() => expect(getByLabelText('Maximize').classList.contains('hover')).toBe(true));
  });

  it('places the snap overlay again when the window moves to a monitor with another scale', async () => {
    await ready();
    await waitFor(() => expect(win.onScaleChanged).toHaveBeenCalled());
    invokeTauri.mockClear();
    win.onScaleChanged.mock.calls.at(-1)![0]();
    expect(invokeTauri).toHaveBeenCalledWith('set_snap_overlay', expect.objectContaining({ width: expect.any(Number) }));
  });

  it('minimizes, maximizes and closes the window', async () => {
    const { getByLabelText } = await ready();
    await fireEvent.click(getByLabelText('Minimize'));
    await fireEvent.click(getByLabelText('Maximize'));
    await fireEvent.click(getByLabelText('Close'));
    expect(win.minimize).toHaveBeenCalledTimes(1);
    expect(win.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(win.close).toHaveBeenCalledTimes(1);
  });

  // The start-up error screen offered a search with nothing to search.
  it('has no search before the app is up', () => {
    const { getByLabelText } = render(TitleBar, { props: { ready: false } });
    expect(getByLabelText('Commands and search (Ctrl+K)').classList.contains('gone')).toBe(true);
  });

  it('opens search from the bar', async () => {
    const onSearch = vi.fn();
    const { getByLabelText } = render(TitleBar, { props: { onsearch: onSearch } });
    await fireEvent.click(getByLabelText('Commands and search (Ctrl+K)'));
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('shows Restore when the window is maximized', async () => {
    win.isMaximized.mockResolvedValue(true);
    const { findByLabelText } = await ready();
    expect(await findByLabelText('Restore')).toBeTruthy();
  });

  it('surfaces a failed window action', async () => {
    win.toggleMaximize.mockRejectedValueOnce(new Error('denied'));
    const { getByLabelText } = await ready();
    await fireEvent.click(getByLabelText('Maximize'));
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not change the window. Please try again.'));
  });

  it('makes the app slots inert while locked or a modal is open, never the caption buttons', async () => {
    const { container, getByLabelText, rerender } = await ready();
    const slots = () => [...container.querySelectorAll('.slot')] as HTMLElement[];
    expect(slots().every(s => !isInert(s))).toBe(true);
    openLayers.set(1);
    await waitFor(() => expect(slots().every(s => isInert(s))).toBe(true));
    openLayers.set(0);
    await waitFor(() => expect(slots().every(s => !isInert(s))).toBe(true));
    await rerender({ locked: true });
    await waitFor(() => expect(slots().every(s => isInert(s))).toBe(true));
    expect(slots().some(s => s.contains(getByLabelText('Close')))).toBe(false);
    expect(isInert(getByLabelText('Close').parentElement as HTMLElement)).toBe(false);
  });

  // jsdom has no layout, so each measured part reports a fixed width by class.
  function withWidths(w: Record<string, number>) {
    const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const hit = Object.keys(w).find(c => this.classList.contains(c));
      return hit ? w[hit] : 0;
    });
    return () => spy.mockRestore();
  }
  const searchLeft = (c: HTMLElement) => (c.querySelector('.search') as HTMLElement).style.left;

  it('centres search on the whole window, whatever the sidebar\'s width', async () => {
    const restore = withWidths({ titlebar: 1600, 'slot-left': 240, search: 400, 'slot-right': 160, caption: 138 });
    const { container } = await ready();
    // The window's middle, not the page's (14 + 240 .. 1586, middle 920).
    await waitFor(() => expect(searchLeft(container)).toBe('800px'));
    restore();
  });

  it('keeps search clear of the right-hand buttons in a narrow window', async () => {
    const restore = withWidths({ titlebar: 900, 'slot-left': 100, search: 250, 'slot-right': 240, caption: 138 });
    const { container } = await ready();
    // Centred would be 450; the right-hand items start at 900 - 138 - 10 - 240 = 512,
    // so its centre stops at 512 - 12 - 125 = 375.
    await waitFor(() => expect(searchLeft(container)).toBe('375px'));
    restore();
  });

  it('shrinks search to the room between the two sides in the smallest window', async () => {
    const restore = withWidths({ titlebar: 640, 'slot-left': 248, search: 250, 'slot-right': 136, caption: 138 });
    const { container } = await ready();
    // 640 - 14 - 248 - 136 - 10 - 138 - 2 * 12
    await waitFor(() => expect((container.querySelector('.search') as HTMLElement).style.maxWidth).toBe('70px'));
    restore();
  });
});
