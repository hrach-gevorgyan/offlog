// Svelte action: `use:trapFocus` on a modal/panel's outer container.
//
// Every overlay in the app (ConfirmDialog, Settings and its sub-panels,
// Maintenance, Recycle bin, History, CardDetail, QuickAdd, GlobalSearch) is a
// real modal that visually blocks the rest of the app, so each must also trap
// keyboard focus: without it Tab cycles out into the dimmed page behind the
// scrim, and closing the modal drops keyboard users at the top of the page
// instead of back on the button that opened it.
//
// On mount: remembers whatever had focus (the trigger element), moves
// focus into the panel (first focusable element, or the panel itself if
// none), and keeps Tab/Shift+Tab cycling within the panel's focusable
// elements instead of escaping to the page behind the scrim.
// On destroy: returns focus to the trigger element, if it's still in the
// document (it usually is — the parent view stays mounted underneath) and
// no newer dialog has taken focus meanwhile.

const FOCUSABLE_SELECTOR = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled])',
  'select:not([disabled])', 'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusable(node: HTMLElement): HTMLElement[] {
  return Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter(el => el.offsetParent !== null); // skip hidden elements
}

/** A dialog's window-level key handler acts only on keys meant for it: not
    already taken by something else (the lock screen's PIN box), and pressed
    inside the dialog or with nothing focused, never in a panel opened over it. */
export function keyIsFor(e: KeyboardEvent, panel: HTMLElement | undefined): boolean {
  if (e.defaultPrevented || !panel) return false;
  const t = e.target;
  // The window itself (a key with nothing focused) is not a Node.
  return !(t instanceof Node) || t === document.body || panel.contains(t);
}

// Open traps, newest last.
const traps: HTMLElement[] = [];
const focusLost = () => !document.activeElement || document.activeElement === document.body;
function focusPanel(node: HTMLElement) {
  if (!node.hasAttribute('tabindex')) node.tabIndex = -1;
  node.focus();
}
// Focus on <body> (the focused button was taken away by a redraw): Tab goes
// into the newest dialog, never to the page behind it.
function onDocumentTab(e: KeyboardEvent) {
  const top = traps.at(-1);
  if (e.key !== 'Tab' || !top || !focusLost()) return;
  e.preventDefault();
  const focusable = getFocusable(top);
  const to = e.shiftKey ? focusable.at(-1) : focusable[0];
  if (to) to.focus(); else focusPanel(top);
}

export function trapFocus(node: HTMLElement) {
  const trigger = document.activeElement as HTMLElement | null;
  if (traps.length === 0) document.addEventListener('keydown', onDocumentTab, true);
  traps.push(node);
  // A redraw inside the dialog that removes the focused control (Update,
  // Keep this, New code) puts focus back on the dialog, not on <body>.
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
    if (traps.at(-1) === node && node.isConnected && focusLost()) focusPanel(node);
  });
  observer?.observe(node, { childList: true, subtree: true });

  // Don't steal focus from an element that already has it inside this
  // panel (e.g. an input with the existing a11y-autofocus pattern) —
  // only move focus in if it's currently outside the panel entirely.
  if (!node.contains(document.activeElement)) {
    // Only jump into an inner field if it explicitly opted in via
    // `autofocus` (e.g. a rename/add-item input) — otherwise land on the
    // panel itself. Focusing "whatever is first in the DOM" would put the
    // caret straight into CardDetail's title textarea on every card open,
    // silently entering edit mode with no intent to do so.
    const explicit = node.querySelector<HTMLElement>('[autofocus]');
    if (explicit) {
      explicit.focus();
    } else {
      if (!node.hasAttribute('tabindex')) node.tabIndex = -1;
      node.focus();
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key !== 'Tab') return;
    const focusable = getFocusable(node);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      e.stopPropagation(); // don't also let an ancestor trap (a nested mini-modal) act on this Tab
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      e.stopPropagation();
      first.focus();
    }
  }

  node.addEventListener('keydown', onKeydown);

  return {
    destroy() {
      node.removeEventListener('keydown', onKeydown);
      observer?.disconnect();
      const i = traps.indexOf(node);
      if (i !== -1) traps.splice(i, 1);
      if (traps.length === 0) document.removeEventListener('keydown', onDocumentTab, true);
      // Focus goes back to the trigger only if it is still here, in the
      // closing dialog or lost: a dialog that opened meanwhile keeps it.
      const now = document.activeElement;
      if (trigger && document.contains(trigger) && (focusLost() || node.contains(now))) trigger.focus();
    },
  };
}

/** Attachment for a part of a dialog that scrolls on its own: while it
    overflows, Tab reaches it so the arrow keys can scroll it. Decided as Tab
    is pressed, so a part that fits adds no stop. */
export function keyboardScroll(el: HTMLElement) {
  const host: HTMLElement | Document = el.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? el.ownerDocument;
  const update = (e: Event) => {
    if ((e as KeyboardEvent).key === 'Tab') el.tabIndex = el.scrollHeight > el.clientHeight ? 0 : -1;
  };
  host.addEventListener('keydown', update, true);
  return () => host.removeEventListener('keydown', update, true);
}
