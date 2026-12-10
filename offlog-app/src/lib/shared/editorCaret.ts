// Text offsets <-> DOM positions for the note editor's editable element.
// Reading accepts whatever the browser built while typing: block elements
// and <br> are line breaks, everything else is its text; a block's trailing
// <br> (or newline) only holds the line open, as the browser draws it.

export interface DomPoint { node: Node; offset: number }

const BLOCK = /^(DIV|P|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER|TABLE|TR)$/;
const isBlock = (n: Node) => BLOCK.test(n.nodeName);

/** The text `root` shows, and where each of `points` falls in it (-1 when a
    point is outside root). `known(line)` may give a top-level line's text
    without reading it; it is skipped for lines holding a point. */
export function readText(root: HTMLElement, points: DomPoint[] = [], known?: (line: Element) => string | undefined): { text: string; offsets: number[] } {
  // Pieces are joined once at the end, and the length and last character are
  // tracked here: asking a string being built for its end flattens it, which
  // made every keystroke in a long note quadratic.
  const parts: string[] = [];
  let len = 0, nl = false;
  const push = (t: string) => { if (t) { parts.push(t); len += t.length; nl = t.charCodeAt(t.length - 1) === 10; } };
  const offsets = points.map(() => -1);
  // The top-level lines holding a point are read in full.
  const holders = new Set<Node>();
  for (const p of points) {
    let n: Node | null = p.node;
    while (n && n.parentNode !== root) n = n.parentNode;
    if (n) holders.add(n);
  }
  const at = (node: Node, index: number, pos: number) => {
    for (let k = 0; k < points.length; k++) if (offsets[k] < 0 && points[k].node === node && points[k].offset === index) offsets[k] = pos;
  };
  const visit = (n: Node) => {
    let i = 0, last: Node | null = null;
    for (let c = n.firstChild; c; c = c.nextSibling, i++) {
      last = c;
      if (points.length) at(n, i, len);
      if (c.nodeType === Node.TEXT_NODE) {
        const d = (c as Text).data;
        for (let k = 0; k < points.length; k++) if (offsets[k] < 0 && points[k].node === c) offsets[k] = len + Math.min(points[k].offset, d.length);
        push(d);
      } else if (c.nodeName === 'BR') {
        push('\n');
      } else if (c.nodeType === Node.ELEMENT_NODE) {
        const t = n === root && known && !holders.has(c) ? known(c as Element) : undefined;
        if (t !== undefined) { if (len && !nl) push('\n'); push(t); push('\n'); continue; }
        const block = isBlock(c);
        if (block && len && !nl) push('\n');
        visit(c);
        if (block && !nl) push('\n');
      }
    }
    if (points.length) at(n, i, last && last.nodeName === 'BR' && (n === root || isBlock(n)) ? len - 1 : len);
  };
  visit(root);
  let s = parts.join('');
  if (nl) s = s.slice(0, -1);
  return { text: s, offsets: offsets.map(o => (o < 0 ? -1 : Math.min(o, s.length))) };
}

/** The DOM position of text offset `offset` in a root holding one block per
    line, as the editor renders it. */
export function pointAt(root: HTMLElement, offset: number, known?: (line: Element) => string | undefined): DomPoint {
  const lines = root.children;
  let acc = 0;
  for (let i = 0; i < lines.length; i++) {
    const el = lines[i];
    const len = (known?.(el) ?? el.textContent ?? '').length;
    if (offset <= acc + len || i === lines.length - 1) return pointInLine(el, Math.max(0, Math.min(offset - acc, len)));
    acc += len + 1;
  }
  return { node: root, offset: 0 };
}

function pointInLine(el: Element, k: number): DomPoint {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (k <= n.data.length) return { node: n, offset: k };
    k -= n.data.length;
    last = n;
  }
  return last ? { node: last, offset: last.data.length } : { node: el, offset: 0 };
}
