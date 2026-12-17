import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';

const ev = vi.hoisted(() => ({ handlers: new Map<string, (e: { payload: unknown }) => void>() }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: (e: { payload: unknown }) => void) => { ev.handlers.set(name, fn); return () => {}; },
  emitTo: vi.fn().mockResolvedValue(undefined),
}));
const setZoom = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ setZoom }) }));
const invokeTauri = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('../src/config', async (orig) => ({ ...(await orig<object>()), invokeTauri }));
vi.mock('../src/lib/desktop/nativeFeel', () => ({ installNativeFeel: () => () => {} }));

import QuickAddWindow from '../src/lib/desktop/QuickAddWindow.svelte';

afterEach(() => { cleanup(); localStorage.clear(); });

describe('Quick Add window text size', () => {
  it('takes on the main window\'s text size and sizes itself for it', async () => {
    localStorage.setItem('offlog_page_zoom', '1.5');
    render(QuickAddWindow);
    await waitFor(() => expect(ev.handlers.has('quick-data')).toBe(true));
    ev.handlers.get('quick-data')!({ payload: { projects: [], spaces: [], activeProjectId: '' } });
    await waitFor(() => expect(setZoom).toHaveBeenCalledWith(1.5));
    await waitFor(() => expect(invokeTauri).toHaveBeenCalledWith('size_quick_add', expect.objectContaining({ zoom: 1.5 })));
  });
});
