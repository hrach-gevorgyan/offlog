import { afterEach, expect, it, vi } from 'vitest';
import { watchTextSize } from '../src/lib/phone/bigText';

let size = '100px', grew = () => {};
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('follows Android\'s text size, also while the app is open, and leaves the normal size alone', () => {
  vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { grew = cb; } observe() {} disconnect() {} });
  vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ fontSize: size }) as CSSStyleDeclaration);
  const has = (c: string) => document.body.classList.contains(c);
  const stop = watchTextSize();
  expect([has('big-text'), has('huge-text')]).toEqual([false, false]);
  for (const [s, big, huge] of [['115px', false, false], ['130px', true, false], ['200px', true, true], ['100px', false, false]] as const) {
    size = s;
    grew();
    expect([has('big-text'), has('huge-text')], s).toEqual([big, huge]);
  }
  expect(document.body.style.getPropertyValue('--text-zoom')).toBe('1');
  stop();
  expect(document.querySelector('.text-probe')).toBeNull();
});
