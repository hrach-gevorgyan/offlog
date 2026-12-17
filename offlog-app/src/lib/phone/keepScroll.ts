// Where a phone screen was scrolled to, kept while something is opened over
// it or another tab is shown, and put back when it returns. Screens are drawn
// anew each time, and a long list draws more rows only as it scrolls, so the
// position is set again each frame for a moment until it holds. Any touch,
// wheel or key ends that at once: the person has taken over.

type Spot = { i: number; top: number; left: number };
const kept = new Map<string, Spot[]>();
const SETTLE_MS = 1500;

function scrollers(root: Element): HTMLElement[] {
  return [root, ...root.querySelectorAll('*')].filter((el): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    const s = getComputedStyle(el);
    return /auto|scroll/.test(s.overflowY + ' ' + s.overflowX);
  });
}

export function saveScroll(key: string, root: Element): void {
  const spots = scrollers(root).map((el, i) => ({ i, top: el.scrollTop, left: el.scrollLeft })).filter(s => s.top || s.left);
  if (spots.length) kept.set(key, spots); else kept.delete(key);
}

export function forgetScroll(key: string): void { kept.delete(key); }

export function restoreScroll(key: string, root: Element): () => void {
  const spots = kept.get(key);
  kept.delete(key);
  if (!spots) return () => {};
  const until = performance.now() + SETTLE_MS;
  let frame = 0, stopped = false;
  const stop = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    for (const ev of ['pointerdown', 'wheel', 'keydown'] as const) root.removeEventListener(ev, stop, true);
  };
  for (const ev of ['pointerdown', 'wheel', 'keydown'] as const) root.addEventListener(ev, stop, true);
  const step = () => {
    if (stopped) return;
    const els = scrollers(root);
    let held = true;
    for (const s of spots) {
      const el = els[s.i];
      if (!el) { held = false; continue; }
      if (Math.abs(el.scrollTop - s.top) > 1) el.scrollTop = s.top;
      if (Math.abs(el.scrollLeft - s.left) > 1) el.scrollLeft = s.left;
      if (Math.abs(el.scrollTop - s.top) > 1 || Math.abs(el.scrollLeft - s.left) > 1) held = false;
    }
    if (held || performance.now() > until) stop(); else frame = requestAnimationFrame(step);
  };
  step();
  return stop;
}
