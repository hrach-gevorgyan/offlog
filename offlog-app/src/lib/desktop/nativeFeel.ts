// The Windows app is a page in a browser engine; this keeps the browser's own
// habits out of it. Windows app only: in a real browser they belong to the user.

import { shortcutLetter } from '../utils';

// Shortcuts the engine would act on. A reload is the one that costs data: an
// open task is saved only when it closes. Ctrl+F, Ctrl+K, Ctrl+N and Ctrl+P are
// Offlog's own (App.svelte).
const PLAIN = new Set(['F3', 'F5', 'F7', 'BrowserRefresh', 'BrowserForward', 'BrowserSearch']);
const WITH_CTRL = new Set(['r', 'g', 'u', 's', 'o', 'j', 'h']);
export function isBrowserKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'> & { code?: string }): boolean {
  if (PLAIN.has(e.key)) return true;
  // AltGr arrives as Ctrl+Alt and types letters in many layouts.
  if (e.ctrlKey && !e.altKey && !e.metaKey) return WITH_CTRL.has(shortcutLetter(e));
  // Forward would reopen the history entry of a panel that is gone. Back stays:
  // it closes the open panel.
  return e.altKey && !e.ctrlKey && e.key === 'ArrowRight';
}

// Where the engine's menu is wanted: it has Cut, Copy and Paste.
export const isTextField = (el: EventTarget | null) =>
  el instanceof Element && !!el.closest('input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, [contenteditable="true"]');

export function installNativeFeel(): () => void {
  const onKey = (e: KeyboardEvent) => { if (isBrowserKey(e)) e.preventDefault(); };
  const onMenu = (e: MouseEvent) => { if (!isTextField(e.target)) e.preventDefault(); };
  // The mouse's Forward button.
  const onMouse = (e: MouseEvent) => { if (e.button === 4) e.preventDefault(); };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('contextmenu', onMenu);
  window.addEventListener('mousedown', onMouse, true);
  window.addEventListener('mouseup', onMouse, true);
  document.body.classList.add('native-feel'); // app.css: text selection
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('contextmenu', onMenu);
    window.removeEventListener('mousedown', onMouse, true);
    window.removeEventListener('mouseup', onMouse, true);
    document.body.classList.remove('native-feel');
  };
}
