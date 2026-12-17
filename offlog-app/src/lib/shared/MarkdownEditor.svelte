<script lang="ts">
  import { watch } from '../watch.svelte';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { renderLines, isWebUrl, newlineEdit } from './markdownLive';
  import { shortcutLetter } from '../utils';
  import { readText, pointAt, type DomPoint } from './editorCaret';
  import { EditHistory, type EditKind, type Snapshot } from './editHistory';
  import { mergeText } from '../db';

  // The text is a plain string; the editable element only shows it. The
  // browser edits the DOM natively (so keyboards and IMEs behave), then the
  // text is read back and the changed lines are drawn again. Nothing is
  // redrawn mid-composition: Android keyboards compose each word, and
  // replacing the nodes under a composition breaks it.

  interface Props {
    value: string;
    placeholderText?: string;
    // The typing area's spoken name; a placeholder alone is not a name.
    label?: string;
    // Opens a link's address. A tap on a link opens it while the note isn't
    // being edited; while it is, the tap places the cursor and Ctrl/Cmd+click
    // opens. Without a handler links are only styled.
    onLink?: ((url: string) => void) | null;
  }

  let {
    value = $bindable(),
    placeholderText = '',
    label = 'Notes',
    onLink = null
  }: Props = $props();

  let content = $state<HTMLDivElement>()!;
  let empty = $state(untrack(() => !value));

  // Only the outside world (switching to a different task) pushes text in;
  // local typing never round-trips through the binding.
  let lastEmitted = $state.raw(value);
  let model = untrack(() => value) ?? '';

  // What each drawn line was drawn from; an entry is dropped the moment the
  // browser touches that line, so a line with one is known to be untouched.
  const drawn = new WeakMap<Element, { t: string; h: string }>();
  const known = (el: Element) => drawn.get(el)?.t;
  const edits = new EditHistory();
  let observer: MutationObserver | null = null;
  let composing = false;
  // The state a native edit in progress started from, for undo.
  let pending: Snapshot | null = null;
  // Text from outside (another device) that arrived mid-word: merged in once
  // the word is finished, from the text both sides last agreed on.
  let held: { base: string; theirs: string } | null = null;
  // A selection dragged within the note: moved here as one edit, since the
  // browser's delete-then-insert lands in lines already redrawn.
  let dragged: { start: number; end: number } | null = null;

  // Chromium supports plaintext-only; elsewhere the read-back drops any
  // formatting a rich paste or drop brings.
  const mode: 'plaintext-only' | 'true' = (() => {
    const d = document.createElement('div');
    try { d.contentEditable = 'plaintext-only'; } catch { return 'true'; }
    return d.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true';
  })();

  function markTouched(records: MutationRecord[]) {
    for (const r of records) {
      let n: Node | null = r.target;
      while (n && n !== content && n.parentNode !== content) n = n.parentNode;
      if (n && n !== content && n instanceof Element) drawn.delete(n);
    }
  }

  // Redraws the lines that differ from what is on screen, keeping the
  // untouched ones at either end in place.
  function paint() {
    if (!content) return;
    placed = null;
    const lines = model.split('\n');
    const html = renderLines(lines);
    const nodes = content.childNodes;
    const max = Math.min(nodes.length, html.length);
    let head = 0;
    while (head < max && drawn.get(nodes[head] as Element)?.h === html[head]) head++;
    let tail = 0;
    while (tail < max - head && drawn.get(nodes[nodes.length - 1 - tail] as Element)?.h === html[html.length - 1 - tail]) tail++;
    for (let k = nodes.length - tail - 1; k >= head; k--) nodes[k].remove();
    const mid = html.slice(head, html.length - tail).join('');
    if (mid) {
      const ref = tail ? (nodes[head] as Element) : null;
      if (ref) ref.insertAdjacentHTML('beforebegin', mid); else content.insertAdjacentHTML('beforeend', mid);
    }
    for (let k = head; k < html.length - tail; k++) drawn.set(nodes[k] as Element, { t: lines[k], h: html[k] });
    observer?.takeRecords();
    empty = model === '';
  }

  const focused = () => !!content && document.activeElement === content;

  function selectionPoints(): DomPoint[] | null {
    const sel = document.getSelection();
    if (!sel || !sel.rangeCount || !sel.anchorNode || !sel.focusNode) return null;
    if (!content.contains(sel.anchorNode) || !content.contains(sel.focusNode)) return null;
    return [{ node: sel.anchorNode, offset: sel.anchorOffset }, { node: sel.focusNode, offset: sel.focusOffset }];
  }

  // The selection last placed here, so a keystroke right after it needn't
  // measure it again; cleared by any redraw.
  let placed: { pts: DomPoint[]; anchor: number; focus: number } | null = null;

  // Anchor and focus as text offsets, or null when the selection is elsewhere.
  function getSel(): { anchor: number; focus: number } | null {
    const pts = selectionPoints();
    if (!pts) return null;
    if (placed && pts.every((p, k) => p.node === placed!.pts[k].node && p.offset === placed!.pts[k].offset)) return { anchor: placed.anchor, focus: placed.focus };
    const { offsets } = readText(content, pts, known);
    return offsets[0] < 0 || offsets[1] < 0 ? null : { anchor: offsets[0], focus: offsets[1] };
  }

  function snapshot(): Snapshot {
    const s = getSel();
    return s ? { text: model, start: Math.min(s.anchor, s.focus), end: Math.max(s.anchor, s.focus) } : { text: model, start: model.length, end: model.length };
  }

  function setSel(anchor: number, focus = anchor) {
    const sel = document.getSelection();
    if (!sel) return;
    const a = pointAt(content, Math.min(anchor, model.length), known);
    const f = anchor === focus ? a : pointAt(content, Math.min(focus, model.length), known);
    sel.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
    placed = { pts: [a, f], anchor: Math.min(anchor, model.length), focus: Math.min(focus, model.length) };
  }

  // Programmatic selection doesn't scroll, so after an edit made here the
  // caret's line is brought into view.
  function revealCaret() {
    let n = document.getSelection()?.focusNode ?? null;
    while (n && n !== content && n.parentNode !== content) n = n.parentNode;
    if (n && n !== content && n instanceof Element) n.scrollIntoView?.({ block: 'nearest' });
  }

  function emit() {
    lastEmitted = model;
    value = model;
  }

  // Reads back what the browser changed.
  function sync(kind: EditKind, inserted: string) {
    if (!content) return;
    markTouched(observer?.takeRecords() ?? []);
    const pts = selectionPoints();
    const { text, offsets } = readText(content, pts ?? [], known);
    const before = pending;
    pending = null;
    if (text !== model) {
      const caret = Math.min(pts && offsets[0] >= 0 ? offsets[0] : model.length, model.length);
      edits.record(before ?? { text: model, start: caret, end: caret }, kind, inserted);
      model = text;
      emit();
    }
    paint();
    if (pts && offsets[0] >= 0 && offsets[1] >= 0) setSel(offsets[0], offsets[1]);
  }

  // An edit made here rather than by the browser.
  function apply(from: number, to: number, insert: string, kind: EditKind, before: Snapshot) {
    markTouched(observer?.takeRecords() ?? []);
    edits.record(before, kind, insert);
    pending = null;
    model = model.slice(0, from) + insert + model.slice(to);
    emit();
    paint();
    setSel(from + insert.length);
    revealCaret();
  }

  function replaceSelection(insert: string, kind: EditKind) {
    const before = snapshot();
    apply(before.start, before.end, insert, kind, before);
  }

  function travel(back: boolean) {
    if (composing) return;
    const cur = snapshot();
    const s = back ? edits.undo(cur) : edits.redo(cur);
    if (!s) return;
    pending = null;
    model = s.text;
    emit();
    paint();
    setSel(s.start, s.end);
    revealCaret();
  }

  const kindOf = (inputType: string): EditKind =>
    inputType === 'insertText' || inputType === 'insertCompositionText' ? 'type'
    : inputType === 'deleteContentBackward' || inputType === 'deleteContentForward' ? 'delete'
    : 'other';

  function onbeforeinput(e: InputEvent) {
    const t = e.inputType;
    if (t.startsWith('format')) { e.preventDefault(); return; }
    if (t === 'historyUndo' || t === 'historyRedo') { e.preventDefault(); travel(t === 'historyUndo'); return; }
    // Reached only when Enter came without a keydown (some Android keyboards).
    if ((t === 'insertParagraph' || t === 'insertLineBreak') && !e.isComposing && !composing) {
      e.preventDefault();
      newline(true);
      return;
    }
    if (t === 'insertFromPaste' && e.dataTransfer) {
      e.preventDefault();
      replaceSelection(e.dataTransfer.getData('text/plain').replace(/\r\n?/g, '\n'), 'other');
      return;
    }
    pending ??= snapshot();
  }

  // Where an offset in `old` sits in `next`: unchanged before it, or counted
  // from the end when the change was above it.
  function keepOffset(old: string, next: string, at: number): number {
    if (next.startsWith(old.slice(0, at))) return Math.min(at, next.length);
    const after = old.slice(at);
    return next.endsWith(after) ? next.length - after.length : Math.min(at, next.length);
  }

  function endComposition(data: string) {
    composing = false;
    sync('type', data);
    if (!held) return;
    const { base, theirs } = held;
    held = null;
    const mine = model;
    const merged = mergeText(base, mine, theirs);
    if (merged === mine) return;
    const sel = focused() ? getSel() : null;
    model = merged;
    edits.reset();
    pending = null;
    emit();
    paint();
    if (sel) setSel(keepOffset(mine, merged, sel.anchor), keepOffset(mine, merged, sel.focus));
  }

  function oninput(e: Event) {
    if (composing || (e as InputEvent).isComposing) {
      // The word being typed is saved as it grows, without redrawing under it.
      if (!held && content) {
        markTouched(observer?.takeRecords() ?? []);
        const { text } = readText(content, [], known); if (text !== lastEmitted) { lastEmitted = text; value = text; }
      }
      return;
    }
    const ie = e as InputEvent;
    sync(kindOf(ie.inputType ?? ''), ie.data ?? '');
  }

  // plaintext-only reports Enter and Shift+Enter alike as insertLineBreak, so
  // Enter is taken at keydown: Shift+Enter is a bare line break.
  function newline(continueMarkup: boolean) {
    const before = snapshot();
    const edit = continueMarkup ? newlineEdit(model, before.start, before.end) : { from: before.start, to: before.end, insert: '\n' };
    apply(edit.from, edit.to, edit.insert, 'other', before);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing || composing) return;
    // Ctrl+Enter opens the link the cursor is in: the keyboard's way to what a
    // click does.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onLink) {
      const url = linkAtCaret();
      if (url) { e.preventDefault(); onLink(url); return; }
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); newline(!e.shiftKey); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // By key position too: a Russian or Armenian layout sends another letter.
    const k = shortcutLetter(e);
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); travel(true); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); travel(false); }
  }

  function onpaste(e: ClipboardEvent) {
    e.preventDefault();
    const t = e.clipboardData?.getData('text/plain') ?? '';
    if (t) replaceSelection(t.replace(/\r\n?/g, '\n'), 'other');
  }

  // Copy the source text, not the drawn spans.
  function oncopy(e: ClipboardEvent, cut = false) {
    const s = snapshot();
    if (s.start === s.end || !e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', model.slice(s.start, s.end));
    if (cut) replaceSelection('', 'other');
  }

  function dropOffset(e: DragEvent): number {
    let node: Node | null = null, offset = 0;
    // Older WebViews have only the second.
    const p = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    if (p) { node = p.offsetNode; offset = p.offset; }
    else {
      const r = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (r) { node = r.startContainer; offset = r.startOffset; }
    }
    if (!node || !content.contains(node)) return -1;
    return readText(content, [{ node, offset }], known).offsets[0];
  }

  function ondragstart(e: DragEvent) {
    const s = snapshot();
    dragged = s.start < s.end ? { start: s.start, end: s.end } : null;
    if (dragged && e.dataTransfer) e.dataTransfer.setData('text/plain', model.slice(s.start, s.end));
  }

  function ondrop(e: DragEvent) {
    const from = dragged;
    dragged = null;
    const dt = e.dataTransfer;
    const text = from ? model.slice(from.start, from.end) : (dt?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
    if (!text || composing) return;
    let at = dropOffset(e);
    if (at < 0) return;
    e.preventDefault();
    const move = !!from && !(e.ctrlKey || e.altKey);
    if (move && at >= from.start && at <= from.end) return;
    const before = snapshot();
    markTouched(observer?.takeRecords() ?? []);
    edits.record(before, 'other', text);
    pending = null;
    let m = model;
    if (move) { m = m.slice(0, from.start) + m.slice(from.end); if (at > from.end) at -= from.end - from.start; }
    model = m.slice(0, at) + text + m.slice(at);
    emit();
    paint();
    content.focus();
    setSel(at, at + text.length);
  }

  // mousedown, not click: by click time the editor has taken focus.
  function linkAtCaret(): string | null {
    const n = document.getSelection()?.focusNode ?? null;
    const el = n instanceof Element ? n : n?.parentElement;
    const url = el && content.contains(el) ? el.closest('.md-link')?.getAttribute('data-u') : null;
    return url && isWebUrl(url) ? url : null;
  }

  function onmousedown(e: MouseEvent) {
    // The left button only: a right click is for the text menu.
    if (e.button !== 0) return;
    if (!onLink || (focused() && !(e.ctrlKey || e.metaKey))) return;
    const url = (e.target as Element | null)?.closest?.('.md-link')?.getAttribute('data-u');
    if (!url || !isWebUrl(url)) return;
    e.preventDefault();
    onLink(url);
  }

  onMount(() => {
    paint();
    observer = new MutationObserver(markTouched);
    observer.observe(content, { childList: true, subtree: true, characterData: true, attributes: true });
  });

  onDestroy(() => observer?.disconnect());

  watch(() => value, () => {
    if (!content || value === lastEmitted) return;
    if (composing) {
      // The base is the text before this word began: what is saved mid-word
      // is ours alone.
      held = { base: held?.base ?? pending?.text ?? lastEmitted ?? '', theirs: value ?? '' };
      lastEmitted = value;
      return;
    }
    lastEmitted = value;
    const sel = focused() ? getSel() : null;
    const old = model;
    model = value ?? '';
    edits.reset();
    pending = null;
    paint();
    if (sel) setSel(keepOffset(old, model, sel.anchor), keepOffset(old, model, sel.focus));
  });
</script>

<div class="md-editor">
  <div
    class="md-content"
    class:empty
    bind:this={content}
    contenteditable={mode}
    role="textbox"
    tabindex="0"
    aria-multiline="true"
    aria-label={label}
    aria-placeholder={placeholderText || undefined}
    data-placeholder={placeholderText}
    spellcheck="true"
    {onbeforeinput}
    {oninput}
    {onkeydown}
    {onpaste}
    oncopy={(e) => oncopy(e)}
    oncut={(e) => oncopy(e, true)}
    {onmousedown}
    oncompositionstart={() => { composing = true; pending ??= snapshot(); }}
    oncompositionend={(e) => endComposition(e.data ?? '')}
    onblur={() => { if (composing) endComposition(''); }}
    {ondragstart}
    ondragend={() => { dragged = null; }}
    {ondrop}
  ></div>
</div>

<style>
  .md-editor {
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--field-bg);
    min-height: 90px;
    padding: .1rem 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .md-editor:focus-within { border-color: var(--accent); background: var(--surface); }

  /* The box around it shows focus; the text's own ring would only poke out at
     the corners. */
  .md-content {
    flex: 1;
    position: relative;
    outline: none;
    padding: .5rem .65rem;
    font-family: 'Hanken Grotesk', sans-serif;
    font-size: .85rem;
    line-height: 1.5;
    color: var(--text);
    caret-color: var(--accent);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    cursor: text;
  }
  .md-content.empty::before {
    content: attr(data-placeholder);
    position: absolute;
    color: var(--faint);
    pointer-events: none;
  }
  .md-content :global(::selection) { background: color-mix(in srgb, var(--accent) 25%, transparent); }

  .md-content :global(.md-mark) { opacity: .4; }
  .md-content :global(.md-strong) { font-weight: 700; }
  .md-content :global(.md-em) { font-style: italic; }
  .md-content :global(.md-strike) { text-decoration: line-through; opacity: .75; }
  .md-content :global(.md-code) {
    font-family: var(--mono); font-size: .92em; background: var(--col-bg);
    border-radius: 4px; padding: .05em .3em;
  }
  .md-content :global(.md-link) { color: var(--accent); text-decoration: underline; }
  .md-content :global(.md-link-url) { color: var(--muted); font-size: .88em; }
  .md-content :global(.md-list) { color: var(--faint); }
  .md-content :global(.md-hr) { color: var(--border-strong); letter-spacing: .1em; }

  .md-content :global(.md-quote) {
    border-left: 3px solid var(--border-strong);
    padding-left: .6em;
    color: var(--muted);
  }
  .md-content :global(.md-codeblock) {
    background: var(--col-bg);
    font-family: var(--mono);
    font-size: .88em;
  }

  .md-content :global(.md-h) { font-weight: 700; line-height: 1.3; }
  .md-content :global(.md-h1) { font-size: 1.15em; }
  .md-content :global(.md-h2) { font-size: 1.08em; }
  .md-content :global(.md-h3),
  .md-content :global(.md-h4) { font-size: 1em; }
</style>
