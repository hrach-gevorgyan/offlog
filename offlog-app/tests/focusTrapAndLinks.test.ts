import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Keyboard focus in modals (Tab cycles inside, focus returns to the opener)
// and opening web links from the phone shell without navigating the app away.
const showError = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/store', () => ({ showError }));
const launcher = vi.hoisted(() => ({ openUrl: vi.fn() }));
vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl: (o: unknown) => launcher.openUrl(o) } }));

import { trapFocus, keyboardScroll } from '../src/lib/focusTrap';
import { openLink } from '../src/lib/phone/openLink';

// jsdom does no layout, so offsetParent is always null and every element
// would count as hidden; visible ones get a parent here, hidden ones keep null.
function visible(el: HTMLElement) { Object.defineProperty(el, 'offsetParent', { get: () => document.body, configurable: true }); return el; }
const tab = (node: HTMLElement, shiftKey = false) => {
  const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  node.dispatchEvent(e);
  return e;
};

describe('trapFocus', () => {
  let opener: HTMLButtonElement, panel: HTMLDivElement, a: HTMLButtonElement, hidden: HTMLButtonElement, b: HTMLInputElement;
  beforeEach(() => {
    document.body.innerHTML = '';
    opener = visible(document.body.appendChild(document.createElement('button'))) as HTMLButtonElement;
    opener.focus();
    panel = document.body.appendChild(document.createElement('div'));
    a = visible(panel.appendChild(document.createElement('button'))) as HTMLButtonElement;
    hidden = panel.appendChild(document.createElement('button'));
    b = visible(panel.appendChild(document.createElement('input'))) as HTMLInputElement;
  });

  it('lands on the panel itself, not on the first field', () => {
    const t = trapFocus(panel);
    expect(document.activeElement).toBe(panel);
    expect(panel.tabIndex).toBe(-1);
    t.destroy();
  });

  it('an explicit autofocus field gets focus instead', () => {
    b.setAttribute('autofocus', '');
    const t = trapFocus(panel);
    expect(document.activeElement).toBe(b);
    t.destroy();
  });

  it('Tab from the last visible element wraps to the first, Shift+Tab the other way, hidden ones skipped', () => {
    const t = trapFocus(panel);
    b.focus();
    expect(tab(panel).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(a);
    expect(tab(panel, true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(b);
    // In the middle, Tab is left to the browser.
    hidden.focus();
    expect(tab(panel).defaultPrevented).toBe(false);
    t.destroy();
  });

  it('closing returns focus to the opener and stops trapping', () => {
    const t = trapFocus(panel);
    t.destroy();
    expect(document.activeElement).toBe(opener);
    b.focus();
    expect(tab(panel).defaultPrevented).toBe(false);
  });

  it('an opener removed meanwhile is not focused', () => {
    const t = trapFocus(panel);
    opener.remove();
    b.focus();
    t.destroy();
    expect(document.activeElement).toBe(b);
  });

  // Quick Add opened while a task window was still fading out lost its focus.
  it('a closing dialog leaves focus in a dialog opened meanwhile', () => {
    const t = trapFocus(panel);
    const next = document.body.appendChild(document.createElement('div'));
    const field = next.appendChild(document.createElement('input'));
    field.setAttribute('autofocus', '');
    const t2 = trapFocus(next);
    expect(document.activeElement).toBe(field);
    t.destroy();
    expect(document.activeElement).toBe(field);
    t2.destroy();
  });

  it('a redraw that removes the focused button puts focus on the dialog', async () => {
    const t = trapFocus(panel);
    a.focus();
    a.remove();
    await new Promise(r => setTimeout(r, 0));
    expect(document.activeElement).toBe(panel);
    t.destroy();
  });

  it('Tab with focus on the page goes into the dialog, not behind it', () => {
    const t = trapFocus(panel);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    expect(tab(document.body).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(a);
    t.destroy();
    (document.activeElement as HTMLElement).blur();
    expect(tab(document.body).defaultPrevented).toBe(false);
  });
});

describe('keyboardScroll', () => {
  // A dialog part that scrolls was out of keyboard reach (Connect a phone at large text).
  it('Tab reaches the part only while it overflows', () => {
    document.body.innerHTML = '';
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    const body = dialog.appendChild(document.createElement('div'));
    let content = 100;
    Object.defineProperty(body, 'scrollHeight', { get: () => content, configurable: true });
    Object.defineProperty(body, 'clientHeight', { get: () => 100, configurable: true });
    const off = keyboardScroll(body);
    tab(dialog);
    expect(body.tabIndex).toBe(-1);
    content = 400;
    tab(dialog);
    expect(body.tabIndex).toBe(0);
    off();
  });
});

describe('openLink', () => {
  beforeEach(() => { showError.mockReset(); launcher.openUrl.mockReset(); });
  afterEach(() => { delete (window as { Capacitor?: unknown }).Capacitor; vi.restoreAllMocks(); });

  it('on the phone, hands the address to the system browser', async () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    const open = vi.spyOn(window, 'open');
    await openLink('https://offlog.io');
    expect(launcher.openUrl).toHaveBeenCalledWith({ url: 'https://offlog.io' });
    expect(open).not.toHaveBeenCalled();
  });

  it('in a browser, opens a new tab without an opener', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await openLink('https://offlog.io/privacy');
    expect(open).toHaveBeenCalledWith('https://offlog.io/privacy', '_blank', 'noopener');
  });

  it('a link that cannot open says so', async () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    launcher.openUrl.mockRejectedValue(new Error('no browser'));
    await openLink('https://offlog.io');
    expect(showError).toHaveBeenCalledWith('Could not open the link. Please try again.');
  });
});
