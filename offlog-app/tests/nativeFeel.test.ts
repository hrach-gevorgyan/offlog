import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installNativeFeel, isBrowserKey } from '../src/lib/desktop/nativeFeel';

const key = (key: string, mod: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, ...mod });

describe('isBrowserKey', () => {
  it.each([['F5', {}], ['F5', { ctrlKey: true }], ['r', { ctrlKey: true }], ['R', { ctrlKey: true }], ['F3', {}], ['F7', {}], ['g', { ctrlKey: true }], ['ArrowRight', { altKey: true }]])(
    'takes %s %o', (k, mod) => expect(isBrowserKey(key(k, mod))).toBe(true));
  // Typing, editing, Offlog's own shortcuts, and AltGr letters.
  it.each([['r', {}], ['c', { ctrlKey: true }], ['v', { ctrlKey: true }], ['x', { ctrlKey: true }], ['z', { ctrlKey: true }], ['a', { ctrlKey: true }], ['f', { ctrlKey: true }], ['k', { ctrlKey: true }],
    ['n', { ctrlKey: true }], ['p', { ctrlKey: true }], ['ArrowRight', {}], ['ArrowRight', { ctrlKey: true }], ['ArrowLeft', { altKey: true }], ['s', { ctrlKey: true, altKey: true }]])(
    'leaves %s %o', (k, mod) => expect(isBrowserKey(key(k, mod))).toBe(false));
});

describe('installNativeFeel', () => {
  let off = () => {};
  const went = (el: Element, e: Event) => el.dispatchEvent(e);
  const press = (el: Element) => went(el, new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true }));
  const menu = (sel: string) => went(document.querySelector(sel)!, new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  beforeEach(() => {
    document.body.innerHTML = '<button>x</button><input class="t"><input type="checkbox"><textarea></textarea><div contenteditable="true"><p>note</p></div><div contenteditable="plaintext-only" class="md"><span>notes editor</span></div>';
    off = installNativeFeel();
  });
  afterEach(() => { off(); document.body.innerHTML = ''; });

  it('stops a reload, even where something swallows the key', () => {
    document.querySelector('button')!.addEventListener('keydown', e => e.stopPropagation());
    expect(press(document.querySelector('button')!)).toBe(false);
  });
  it('shows the browser menu only where text is typed', () => {
    for (const s of ['button', 'input[type=checkbox]']) expect(menu(s)).toBe(false);
    for (const s of ['.t', 'textarea', 'p', '.md span']) expect(menu(s)).toBe(true);
  });
  it('stops the mouse Forward button, not Back', () => {
    const up = (button: number) => went(document.body, new MouseEvent('mouseup', { button, bubbles: true, cancelable: true }));
    expect([up(4), up(3)]).toEqual([false, true]);
  });
  it('leaves nothing behind when removed', () => {
    off();
    expect(press(document.body)).toBe(true);
    expect(menu('button')).toBe(true);
    expect(document.body.classList.contains('native-feel')).toBe(false);
  });
});

it('catches a reload typed with Caps Lock or on a Russian layout', () => {
  const k = (key: string, code: string) => isBrowserKey({ key, code, ctrlKey: true, altKey: false, metaKey: false });
  expect(k('R', 'KeyR')).toBe(true);
  expect(k('к', 'KeyR')).toBe(true);
  expect(k('т', 'KeyN')).toBe(false);
});
