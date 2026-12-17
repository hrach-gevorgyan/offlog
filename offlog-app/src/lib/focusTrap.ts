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
// document (it usually is — the parent view stays mounted underneath).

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

export function trapFocus(node: HTMLElement) {
  const trigger = document.activeElement as HTMLElement | null;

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
      if (trigger && document.contains(trigger)) trigger.focus();
    },
  };
}
