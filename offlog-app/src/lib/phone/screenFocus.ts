// Keyboard and screen-reader place across screen changes. A screen opened
// over another puts focus on its title; Back puts it on the control that
// opened that screen. Screens are drawn anew, and lists fill in after a
// load, so the control is found again by its place among the focusable
// ones, tried each frame for a moment.

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable]:not([contenteditable="false"])';
const kept = new Map<string, number>();
const SETTLE_MS = 1000;

const focusables = (root: Element) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
const inside = (root: Element) => !!document.activeElement && document.activeElement !== document.body && root.contains(document.activeElement);

// Called as a screen is covered by another.
export function rememberFocus(key: string, root: Element): void {
  const i = inside(root) ? focusables(root).indexOf(document.activeElement as HTMLElement) : -1;
  if (i >= 0) kept.set(key, i); else kept.delete(key);
}

export function forgetFocus(key: string): void { kept.delete(key); }

function focusTitle(root: Element): boolean {
  const h = root.querySelector<HTMLElement>('h1');
  if (!h) return false;
  if (!h.hasAttribute('tabindex')) h.tabIndex = -1;
  h.focus({ preventScroll: true });
  return true;
}

// Called as a screen is drawn. Leaves alone a screen that has already put
// focus somewhere itself, and stops once the person does anything.
export function placeFocus(key: string, root: Element, how: 'push' | 'pop' | 'tab' | 'none'): () => void {
  const want = how === 'pop' ? kept.get(key) : undefined;
  kept.delete(key);
  if (how !== 'push' && want === undefined) return () => {};
  const until = performance.now() + SETTLE_MS;
  let frame = 0, stopped = false;
  const stop = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    for (const ev of ['pointerdown', 'keydown'] as const) root.removeEventListener(ev, stop, true);
  };
  for (const ev of ['pointerdown', 'keydown'] as const) root.addEventListener(ev, stop, true);
  const step = () => {
    if (stopped) return;
    if (inside(root)) return stop();
    const el = want === undefined ? null : focusables(root)[want];
    if (el) { el.focus({ preventScroll: true }); return stop(); }
    if (performance.now() > until) { focusTitle(root); return stop(); }
    if (want === undefined && focusTitle(root)) return stop();
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return stop;
}
