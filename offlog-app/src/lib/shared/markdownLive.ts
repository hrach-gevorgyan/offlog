// Live Markdown for the note editor: each source line becomes one
// `<div class="md-ln">` whose text is exactly the line, with the markers kept
// and wrapped in spans. Every character of untrusted text passes escapeHtml,
// and attributes hold only fixed class names and an escaped http(s) address.
// Subset: ATX headings, blockquotes, - * + and 1. lists, fenced code, rules,
// `code`, **strong**/__strong__, *em*/_em_, ~~strike~~, [text](url), <url>
// and bare http(s) addresses.

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '\r': '&#13;' };
// A raw CR would be turned into LF by the HTML parser and split the line.
export const escapeHtml = (s: string): string => s.replace(/[&<>"'\r]/g, c => ESC[c]);

const WEB_URL = /^https?:\/\/\S+$/i;
/** Only http(s) addresses are handed out: notes arrive by sync. */
export const isWebUrl = (url: string): boolean => WEB_URL.test(url);

const span = (cls: string, inner: string) => `<span class="${cls}">${inner}</span>`;
const mark = (s: string) => (s ? span('md-mark', escapeHtml(s)) : '');
const linkSpan = (href: string, inner: string) =>
  `<span class="md-link"${isWebUrl(href) ? ` data-u="${escapeHtml(href)}" role="link"` : ''}>${inner}</span>`;

const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const isSpace = (c: string) => /\s/.test(c);
const isPunct = (c: string) => /[\p{P}\p{S}]/u.test(c);

interface Delim {
  ch: string; n: number; orig: number; open: boolean; close: boolean; dead: boolean;
  opens: string[]; closes: string[];
}
type Item = string | Delim;

// Returns the end of `[text](dest "title")` starting at `i`, or -1.
function linkAt(s: string, i: number, to: number): { textEnd: number; destEnd: number; end: number; href: string } | null {
  let depth = 0, j = i;
  for (; j < to; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '[') depth++;
    else if (c === ']' && --depth === 0) break;
  }
  if (j >= to || s[j + 1] !== '(') return null;
  const textEnd = j;
  let k = j + 2;
  while (k < to && (s[k] === ' ' || s[k] === '\t')) k++;
  let href = '';
  if (s[k] === '<') {
    const close = s.indexOf('>', k);
    if (close < 0 || close >= to || s.slice(k + 1, close).includes('<')) return null;
    href = s.slice(k + 1, close); k = close + 1;
  } else {
    const start = k;
    let parens = 0;
    for (; k < to; k++) {
      const c = s[k];
      if (c === '\\') { k++; continue; }
      if (isSpace(c)) break;
      if (c === '(') parens++;
      else if (c === ')') { if (parens === 0) break; parens--; }
    }
    if (parens) return null;
    href = s.slice(start, k);
  }
  while (k < to && (s[k] === ' ' || s[k] === '\t')) k++;
  const q = s[k];
  if (q === '"' || q === "'" || q === '(') {
    const closeCh = q === '(' ? ')' : q;
    let m = k + 1;
    for (; m < to && s[m] !== closeCh; m++) if (s[m] === '\\') m++;
    if (m >= to) return null;
    k = m + 1;
    while (k < to && (s[k] === ' ' || s[k] === '\t')) k++;
  }
  if (s[k] !== ')') return null;
  return { textEnd, destEnd: k, end: k + 1, href };
}

// A bare address ends before trailing punctuation and an unbalanced `)`.
function bareUrlAt(s: string, i: number, to: number): number {
  const m = /^https?:\/\/[^\s<]+/i.exec(s.slice(i, to));
  if (!m) return -1;
  let u = m[0];
  for (;;) {
    const last = u[u.length - 1];
    if (/[?!.,:*_~'"]/.test(last)) { u = u.slice(0, -1); continue; }
    if (last === ')' && (u.match(/\)/g)!.length > (u.match(/\(/g)?.length ?? 0))) { u = u.slice(0, -1); continue; }
    const ent = last === ';' ? /&[a-z0-9]+;$/i.exec(u) : null;
    if (ent) { u = u.slice(0, -ent[0].length); continue; }
    break;
  }
  return /^https?:\/\/./i.test(u) ? i + u.length : -1;
}

/** Inline Markdown of s[from, to) as HTML whose text is exactly that slice. */
export function renderInline(s: string, from = 0, to = s.length, links = true): string {
  const items: Item[] = [];
  const delims: Delim[] = [];
  let text = '';
  const flush = () => { if (text) { items.push(escapeHtml(text)); text = ''; } };
  const atom = (html: string) => { flush(); items.push(html); };

  let i = from;
  while (i < to) {
    const c = s[i];
    if (c === '\\' && i + 1 < to && ASCII_PUNCT.test(s[i + 1])) { text += s.slice(i, i + 2); i += 2; continue; }
    if (c === '`') {
      let r = i; while (r < to && s[r] === '`') r++;
      const ticks = s.slice(i, r);
      let k = r, close = -1;
      while (k < to) {
        const at = s.indexOf(ticks, k);
        if (at < 0 || at + ticks.length > to) break;
        let e = at + ticks.length; while (e < to && s[e] === '`') e++;
        if (e - at === ticks.length) { close = at; break; }
        k = e;
      }
      if (close < 0) { text += ticks; i = r; continue; }
      atom(span('md-code', mark(ticks) + escapeHtml(s.slice(r, close)) + mark(ticks)));
      i = close + ticks.length; continue;
    }
    if (links && c === '<') {
      const m = /^<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/i.exec(s.slice(i, to));
      if (m) {
        const url = m[1];
        atom(mark('<') + (isWebUrl(url) ? linkSpan(url, escapeHtml(url)) : escapeHtml(url)) + mark('>'));
        i += m[0].length; continue;
      }
    }
    if (links && c === '[') {
      const l = linkAt(s, i, to);
      if (l) {
        atom(mark('[') + linkSpan(l.href, renderInline(s, i + 1, l.textEnd, false)) + mark('](')
          + (l.destEnd > l.textEnd + 2 ? span('md-link-url', escapeHtml(s.slice(l.textEnd + 2, l.destEnd))) : '') + mark(')'));
        i = l.end; continue;
      }
    }
    if (links && (c === 'h' || c === 'H') && (i === from || /[\s*_~(]/.test(s[i - 1]))) {
      const end = bareUrlAt(s, i, to);
      if (end > 0) { atom(linkSpan(s.slice(i, end), escapeHtml(s.slice(i, end)))); i = end; continue; }
    }
    if (c === '*' || c === '_' || c === '~') {
      let r = i; while (r < to && s[r] === c) r++;
      const before = i > from ? s[i - 1] : ' ', after = r < to ? s[r] : ' ';
      const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      const open = c === '_' ? left && (!right || isPunct(before)) : left;
      const close = c === '_' ? right && (!left || isPunct(after)) : right;
      flush();
      const d: Delim = { ch: c, n: r - i, orig: r - i, open, close, dead: false, opens: [], closes: [] };
      items.push(d); delims.push(d);
      i = r; continue;
    }
    text += c; i++;
  }
  flush();

  // CommonMark's emphasis pairing, plus GFM's ~~strike~~ (exactly two).
  for (let ci = 0; ci < delims.length; ci++) {
    const cl = delims[ci];
    if (!cl.close || cl.dead) continue;
    while (cl.n > 0) {
      let oi = ci - 1;
      for (; oi >= 0; oi--) {
        const o = delims[oi];
        if (o.dead || o.ch !== cl.ch || !o.open || o.n === 0) continue;
        if (cl.ch === '~') { if (o.orig === 2 && cl.orig === 2) break; continue; }
        if ((o.close || cl.open) && (o.orig + cl.orig) % 3 === 0 && !(o.orig % 3 === 0 && cl.orig % 3 === 0)) continue;
        break;
      }
      if (oi < 0) break;
      const o = delims[oi];
      const use = cl.ch === '~' ? 2 : o.n >= 2 && cl.n >= 2 ? 2 : 1;
      const cls = cl.ch === '~' ? 'md-strike' : use === 2 ? 'md-strong' : 'md-em';
      const marks = cl.ch.repeat(use);
      o.opens.unshift(`<span class="${cls}">${mark(marks)}`);
      cl.closes.push(`${mark(marks)}</span>`);
      o.n -= use; cl.n -= use;
      for (let k = oi + 1; k < ci; k++) delims[k].dead = true;
    }
  }

  let out = '';
  for (const it of items) {
    if (typeof it === 'string') { out += it; continue; }
    const rest = escapeHtml(it.ch.repeat(it.n));
    out += it.closes.join('') + rest + it.opens.join('');
  }
  return out;
}

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEADING = /^( {0,3})(#{1,6})(?=[ \t]|$)(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^( {0,3})>/;
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)/;

const line = (cls: string, inner: string) => `<div class="md-ln${cls ? ' ' + cls : ''}">${inner || '<br>'}</div>`;

function listAndInline(t: string): string {
  const m = LIST.exec(t);
  if (!m) return renderInline(t);
  return escapeHtml(m[1]) + span('md-list', escapeHtml(m[2])) + escapeHtml(m[3]) + renderInline(t, m[0].length);
}

// Inline rendering is the costly part and depends only on the text, so a
// re-render after a keystroke reuses every untouched line's result.
const cache = new Map<string, string>();
function cachedBody(t: string): string {
  let h = cache.get(t);
  if (h === undefined) {
    if (cache.size > 5000) cache.clear();
    h = listAndInline(t);
    cache.set(t, h);
  }
  return h;
}

function quoteBody(t: string): string {
  // One or more `>` markers, each with its optional space.
  const m = /^((?: {0,3}>[ \t]?)+)/.exec(t)!;
  const markers = m[1].replace(/[^>]+|>/g, p => (p === '>' ? mark('>') : escapeHtml(p)));
  return markers + cachedBody(t.slice(m[1].length));
}

const isFenceOpen = (m: RegExpExecArray | null): m is RegExpExecArray => !!m && !(m[2][0] === '`' && m[3].includes('`'));

/** For each line, whether it belongs to a fenced code block. */
export function codeBlockLines(lines: string[]): boolean[] {
  const out: boolean[] = [];
  let fence: string | null = null;
  for (const t of lines) {
    if (fence) {
      out.push(true);
      const m = FENCE.exec(t);
      if (m && m[2][0] === fence[0] && m[2].length >= fence.length && !m[3].trim()) fence = null;
      continue;
    }
    const f = FENCE.exec(t);
    if (isFenceOpen(f)) { fence = f[2]; out.push(true); } else out.push(false);
  }
  return out;
}

/** One `<div class="md-ln …">` per source line; its text is the line. */
export function renderLines(lines: string[]): string[] {
  const out: string[] = new Array(lines.length);
  let fence: string | null = null;
  let quote = false; // the previous line was quote text a plain line continues
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i];
    if (fence) {
      const m = FENCE.exec(t);
      if (m && m[2][0] === fence[0] && m[2].length >= fence.length && !m[3].trim()) {
        out[i] = line('md-codeblock', escapeHtml(m[1]) + mark(m[2]) + escapeHtml(m[3]));
        fence = null;
      } else out[i] = line('md-codeblock', escapeHtml(t));
      continue;
    }
    const f = FENCE.exec(t);
    if (isFenceOpen(f)) {
      fence = f[2]; quote = false;
      out[i] = line('md-codeblock', escapeHtml(f[1]) + mark(f[2]) + mark(f[3]));
      continue;
    }
    const h = HEADING.exec(t);
    if (h) {
      quote = false;
      const level = Math.min(h[2].length, 4);
      const closing = /([ \t]+)(#+)([ \t]*)$/.exec(h[3]);
      const body = closing
        ? renderInline(h[3], 0, closing.index) + escapeHtml(closing[1]) + mark(closing[2]) + escapeHtml(closing[3])
        : renderInline(h[3]);
      out[i] = line(`md-h md-h${level}`, escapeHtml(h[1]) + mark(h[2]) + body);
      continue;
    }
    if (RULE.test(t)) { quote = false; out[i] = line('', span('md-hr', escapeHtml(t))); continue; }
    if (QUOTE.test(t)) {
      quote = t.replace(/^(?: {0,3}>[ \t]?)+/, '').trim() !== '';
      out[i] = line('md-quote', quoteBody(t));
      continue;
    }
    if (quote && t.trim() && !LIST.test(t)) { out[i] = line('md-quote', cachedBody(t)); continue; }
    quote = false;
    out[i] = line('', cachedBody(t));
  }
  return out;
}

/** The edit Enter makes at [from, to): lists and quotes continue, and an
    empty item or quote line ends them. */
export function newlineEdit(text: string, from: number, to: number): { from: number; to: number; insert: string } {
  const plain = { from, to, insert: '\n' };
  if (from !== to) return plain;
  const lineStart = text.lastIndexOf('\n', from - 1) + 1;
  let lineEnd = text.indexOf('\n', from); if (lineEnd < 0) lineEnd = text.length;
  const t = text.slice(lineStart, lineEnd);
  const lines = text.slice(0, lineEnd).split('\n');
  if (codeBlockLines(lines)[lines.length - 1]) {
    return { from, to, insert: '\n' + /^[ \t]*/.exec(t)![0] };
  }
  const q = /^(?: {0,3}>[ \t]?)*/.exec(t)![0];
  const rest = t.slice(q.length);
  const li = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+|$)/.exec(rest);
  const prefixLen = q.length + (li ? li[0].length : 0);
  if (!q && !li) return plain;
  if (from - lineStart < prefixLen) return plain;
  if (RULE.test(rest)) return plain;
  if (!t.slice(prefixLen).trim()) {
    // An empty item ends the list; an empty quote line ends the quote.
    const keep = li ? q : '';
    return { from: lineStart, to: lineEnd, insert: keep };
  }
  if (!li) return { from, to, insert: '\n' + q };
  const marker = li[2] ?? `${Number(li[3]) + 1}${li[4]}`;
  return { from, to, insert: '\n' + q + li[1] + marker + (li[5] || ' ') };
}
