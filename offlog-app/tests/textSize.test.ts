import { describe, expect, it, vi, beforeEach } from 'vitest';
const setZoom = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ setZoom }) }));
import { installTextSize, storedZoom, zoomFor, followStoredZoom } from '../src/lib/desktop/textSize';

const key = (k: string, over = {}) => new KeyboardEvent('keydown', { key: k, ctrlKey: true, cancelable: true, ...over });
beforeEach(() => { localStorage.clear(); setZoom.mockClear(); });

describe('page size on the PC', () => {
  it('steps within its ends, and 0 is normal', () => {
    expect([zoomFor(key('+'), 1), zoomFor(key('='), 1.1), zoomFor(key('-'), 1), zoomFor(key('0'), 1.5)]).toEqual([1.1, 1.25, 0.9, 1]);
    expect([zoomFor(key('+'), 1.5), zoomFor(key('-'), 0.8)]).toEqual([1.5, 0.8]);
  });
  it('leaves AltGr and plain keys to typing', () => {
    expect([zoomFor(key('+', { ctrlKey: false }), 1), zoomFor(key('-', { altKey: true }), 1), zoomFor(key('k'), 1)]).toEqual([null, null, null]);
  });
  it('is kept for the next start', () => {
    const off = installTextSize();
    expect(setZoom).not.toHaveBeenCalled();
    window.dispatchEvent(key('+'));
    expect([storedZoom(), setZoom.mock.lastCall]).toEqual([1.1, [1.1]]);
    off();
    installTextSize()();
    expect(setZoom).toHaveBeenCalledTimes(2);
    localStorage.setItem('offlog_page_zoom', '40');
    expect(storedZoom()).toBe(1);
  });
  // Quick Add's own window ignored the size set in the main one.
  it('a second window takes on the stored size, and only when it changed', () => {
    localStorage.setItem('offlog_page_zoom', '1.25');
    expect(followStoredZoom(1)).toBe(1.25);
    expect(setZoom.mock.lastCall).toEqual([1.25]);
    expect(followStoredZoom(1.25)).toBe(1.25);
    expect(setZoom).toHaveBeenCalledTimes(1);
  });
});
