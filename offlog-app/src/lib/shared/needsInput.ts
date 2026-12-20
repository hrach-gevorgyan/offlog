// A button that needs a field filled first never just sits there dead: it
// stays tappable, looks dimmed (aria-disabled), and a tap too early puts the
// cursor in that field with the reason written where its placeholder was.
// `why` is the reason while the button can't act yet, or false once it can.
// With no field to point at, `onblocked` runs instead.
export type Needs = { why: string | false; field?: () => HTMLInputElement | HTMLTextAreaElement | null | undefined; onblocked?: () => void };

export function needsInput(node: HTMLButtonElement, params: Needs) {
  let p = params;
  let nudged: { field: HTMLInputElement | HTMLTextAreaElement; placeholder: string } | null = null;
  const restore = () => {
    if (!nudged) return;
    nudged.field.placeholder = nudged.placeholder;
    nudged.field.classList.remove('needs-nudge');
    nudged.field.removeEventListener('input', restore);
    nudged = null;
  };
  const sync = () => {
    if (p.why) node.setAttribute('aria-disabled', 'true');
    else { node.removeAttribute('aria-disabled'); restore(); }
  };
  // Capture, so the button's own click handler never runs while it can't act.
  const onClick = (e: Event) => {
    if (!p.why) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const f = p.field?.();
    if (!f) { p.onblocked?.(); return; }
    if (!nudged) {
      nudged = { field: f, placeholder: f.placeholder };
      f.addEventListener('input', restore);
    }
    f.placeholder = p.why;
    f.classList.add('needs-nudge');
    f.focus();
  };
  node.addEventListener('click', onClick, true);
  sync();
  return {
    update(next: Needs) { p = next; sync(); },
    destroy() { node.removeEventListener('click', onClick, true); restore(); },
  };
}
