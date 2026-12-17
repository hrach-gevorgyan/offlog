// Drives the note editor in jsdom the way a browser does: the DOM is edited
// natively, then beforeinput/input fire. jsdom has no editing of its own.
import { readText, pointAt } from '../src/lib/shared/editorCaret';

export const editorEl = (root: ParentNode = document): HTMLElement => {
  const el = root.querySelector<HTMLElement>('.md-content');
  if (!el) throw new Error('no editor');
  return el;
};

export const editorText = (el: HTMLElement): string => readText(el).text;

export function placeCaret(el: HTMLElement, anchor: number, focus = anchor): void {
  el.focus();
  const a = pointAt(el, anchor), f = pointAt(el, focus);
  document.getSelection()!.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
}

export function caret(el: HTMLElement): { start: number; end: number } {
  const sel = document.getSelection()!;
  const { offsets } = readText(el, [{ node: sel.anchorNode!, offset: sel.anchorOffset }, { node: sel.focusNode!, offset: sel.focusOffset }]);
  return { start: Math.min(...offsets), end: Math.max(...offsets) };
}

const before = (el: HTMLElement, inputType: string, data: string | null = null, isComposing = false) =>
  el.dispatchEvent(new InputEvent('beforeinput', { inputType, data, isComposing, bubbles: true, cancelable: true }));
const input = (el: HTMLElement, inputType: string, data: string | null = null, isComposing = false) =>
  el.dispatchEvent(new InputEvent('input', { inputType, data, isComposing, bubbles: true }));

// Inserts at the collapsed caret like a browser: into the text node there,
// or a new text node.
function insertAtCaret(text: string): void {
  const sel = document.getSelection()!;
  const r = sel.getRangeAt(0);
  if (!r.collapsed) r.deleteContents();
  const node = r.startContainer;
  if (node.nodeType === Node.TEXT_NODE) {
    const t = node as Text;
    t.insertData(r.startOffset, text);
    sel.setBaseAndExtent(t, r.startOffset + text.length, t, r.startOffset + text.length);
  } else {
    const t = document.createTextNode(text);
    const ref = node.childNodes[r.startOffset] ?? null;
    if (ref?.nodeName === 'BR') node.replaceChild(t, ref); else node.insertBefore(t, ref);
    sel.setBaseAndExtent(t, text.length, t, text.length);
  }
}

export function typeText(el: HTMLElement, text: string): void {
  if (!before(el, 'insertText', text)) return;
  insertAtCaret(text);
  input(el, 'insertText', text);
}

export function compose(el: HTMLElement, steps: string[], finish = true): void {
  el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  let last = '';
  let start: { node: Text | null; offset: number } = { node: null, offset: 0 };
  for (const s of steps) {
    before(el, 'insertCompositionText', s, true);
    if (start.node) {
      start.node.replaceData(start.offset, last.length, s);
      document.getSelection()!.setBaseAndExtent(start.node, start.offset + s.length, start.node, start.offset + s.length);
    } else {
      insertAtCaret(s);
      const sel = document.getSelection()!;
      start = { node: sel.anchorNode as Text, offset: sel.anchorOffset - s.length };
    }
    last = s;
    input(el, 'insertCompositionText', s, true);
  }
  if (finish) el.dispatchEvent(new CompositionEvent('compositionend', { data: last, bubbles: true }));
}

// Backspace at a collapsed caret inside a text node.
export function backspace(el: HTMLElement): void {
  if (!before(el, 'deleteContentBackward')) return;
  const sel = document.getSelection()!;
  const t = sel.anchorNode as Text;
  const o = sel.anchorOffset;
  t.deleteData(o - 1, 1);
  sel.setBaseAndExtent(t, o - 1, t, o - 1);
  input(el, 'deleteContentBackward');
}

export const enter = (el: HTMLElement, shift = false): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: shift, bubbles: true, cancelable: true }));
// Enter as some Android keyboards send it: no keydown, only beforeinput.
export const enterInput = (el: HTMLElement): boolean => before(el, 'insertLineBreak');
export const historyKey = (el: HTMLElement, key: string, shift = false): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true }));

export function paste(el: HTMLElement, text: string): boolean {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? text : '') } });
  return el.dispatchEvent(e);
}

/** Replaces the whole text natively, as select-all then typing would. */
export function replaceAll(el: HTMLElement, text: string): void {
  el.focus();
  before(el, 'insertText', text);
  el.textContent = text;
  const t = el.firstChild!;
  document.getSelection()!.setBaseAndExtent(t, text.length, t, text.length);
  input(el, 'insertText', text);
}

/** Appends at the very end, as typing at the end of the note would. */
export function typeAtEnd(el: HTMLElement, text: string): void {
  el.focus();
  placeCaret(el, editorText(el).length);
  typeText(el, text);
}
