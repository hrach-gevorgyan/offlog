// Moves an element into `target` while its component keeps owning its state,
// events and scoped styles. Ancestor-dependent selectors (`.sidebar.x .y`)
// stop matching once moved. destroy() removes the node itself: Svelte tears
// a component down through its own root, which no longer contains it.
export function portal(node: HTMLElement, target: HTMLElement | null) {
  const home = node.parentNode;
  const next = node.nextSibling;
  let current: HTMLElement | null = null;
  function move(to: HTMLElement | null) {
    current = to;
    if (to) to.appendChild(node);
    else if (home) home.insertBefore(node, next && next.parentNode === home ? next : null);
  }
  move(target);
  return {
    update(to: HTMLElement | null) { move(to); },
    destroy() { if (current) node.remove(); },
  };
}
