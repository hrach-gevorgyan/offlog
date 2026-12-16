// Room for the floating + button under the last row of a scrolling list: without
// it the button covers that row with no way to scroll past. Only where the list
// scrolls; a short one stays as tall as its rows.
const ROOM = 64;

export function fabRoom(node: HTMLElement) {
  const fit = () => {
    const has = node.style.paddingBottom !== '';
    const scrolls = node.scrollHeight - (has ? ROOM : 0) > node.clientHeight;
    if (scrolls !== has) node.style.paddingBottom = scrolls ? `${ROOM}px` : '';
  };
  if (typeof ResizeObserver === 'undefined') return {};
  const ro = new ResizeObserver(fit);
  ro.observe(node);
  if (node.firstElementChild) ro.observe(node.firstElementChild);
  return { destroy: () => ro.disconnect() };
}
