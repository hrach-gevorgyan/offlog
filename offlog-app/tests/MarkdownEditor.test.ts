import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/svelte';
import MarkdownEditor from '../src/lib/shared/MarkdownEditor.svelte';
import Host from './MarkdownEditorHost.svelte';
import { editorEl, editorText, placeCaret, caret, typeText, compose, backspace, enter, historyKey, paste, replaceAll, enterInput } from './editorDriver';

afterEach(cleanup);

function open(value: string, extra: Record<string, unknown> = {}) {
  const r = render(MarkdownEditor, { value, ...extra });
  return { ...r, el: editorEl(r.container) };
}

// Reads the bound value through a parent that binds it.
async function bound(initial: string, extra: Record<string, unknown> = {}) {
  let current = initial;
  const r = render(Host, { initial, onvalue: (v: string) => { current = v; }, ...extra });
  return { ...r, el: editorEl(r.container), value: () => current };
}

describe('MarkdownEditor', () => {
  it('shows the value as one line per block, editable as plain text', async () => {
    const { el } = open('# Heading\n- item');
    expect(el.getAttribute('contenteditable')).toBe('plaintext-only');
    expect(el.children.length).toBe(2);
    expect(editorText(el)).toBe('# Heading\n- item');
    expect(el.querySelector('.md-h1')).toBeTruthy();
  });

  it('names its typing area for screen readers', () => {
    const { el } = open('');
    expect(el.getAttribute('role')).toBe('textbox');
    expect(el.getAttribute('aria-multiline')).toBe('true');
    expect(el.getAttribute('aria-label')).toBe('Notes');
    cleanup();
    expect(open('', { label: 'Description' }).el.getAttribute('aria-label')).toBe('Description');
  });

  it('shows the placeholder only while empty', async () => {
    const b = await bound('', { placeholderText: 'Notes…' });
    expect(b.el.classList.contains('empty')).toBe(true);
    expect(b.el.getAttribute('data-placeholder')).toBe('Notes…');
    placeCaret(b.el, 0);
    typeText(b.el, 'x');
    await Promise.resolve();
    expect(b.el.classList.contains('empty')).toBe(false);
  });

  it('formats in place, keeping the markers as typed', () => {
    const { el } = open('**bold**');
    expect(el.querySelector('.md-strong')!.textContent).toBe('**bold**');
    expect(el.querySelector('strong')).toBeNull();
  });

  it('typing emits the new text, redraws the line and keeps the caret', async () => {
    const b = await bound('one\n**two**');
    placeCaret(b.el, 6);
    const untouched = b.el.children[0];
    typeText(b.el, 'X');
    expect(b.value()).toBe('one\n**Xtwo**');
    expect(caret(b.el)).toEqual({ start: 7, end: 7 });
    expect(b.el.children[0]).toBe(untouched);
    expect(b.el.children[1].querySelector('.md-strong')!.textContent).toBe('**Xtwo**');
  });

  it('typing a fence redraws the lines it turns into code', async () => {
    const b = await bound('``\n**a**');
    placeCaret(b.el, 2);
    typeText(b.el, '`');
    expect(b.el.children[1].classList.contains('md-codeblock')).toBe(true);
    expect(b.el.querySelector('.md-strong')).toBeNull();
  });

  it('Enter inserts a line itself, continuing a list', async () => {
    const b = await bound('- milk');
    placeCaret(b.el, 6);
    expect(enter(b.el)).toBe(false);
    expect(b.value()).toBe('- milk\n- ');
    expect(caret(b.el)).toEqual({ start: 9, end: 9 });
    expect(enter(b.el)).toBe(false);
    expect(b.value()).toBe('- milk\n');
    expect(enter(b.el, true)).toBe(false);
    expect(b.value()).toBe('- milk\n\n');
    expect(b.el.children.length).toBe(3);
  });

  it('Shift+Enter is a bare line break; Enter without a keydown still continues a list', async () => {
    const b = await bound('- a');
    placeCaret(b.el, 3);
    enter(b.el, true);
    expect(b.value()).toBe('- a\n');
    historyKey(b.el, 'z');
    expect(enterInput(b.el)).toBe(false);
    expect(b.value()).toBe('- a\n- ');
  });

  it('Enter with a selection across lines replaces it', async () => {
    const b = await bound('abc\ndef');
    placeCaret(b.el, 1, 5);
    enter(b.el);
    expect(b.value()).toBe('a\nef');
    expect(caret(b.el)).toEqual({ start: 2, end: 2 });
  });

  it('nothing is redrawn during a composition; its end commits once', async () => {
    const b = await bound('ab');
    placeCaret(b.el, 2);
    const line = b.el.children[0];
    let midLine: Element | null = null;
    b.el.addEventListener('input', () => { midLine = b.el.children[0]; });
    compose(b.el, ['k', 'ka', 'kan']);
    expect(midLine).toBe(line);
    expect(b.value()).toBe('abkan');
    expect(b.el.children[0]).not.toBe(line);
    expect(caret(b.el)).toEqual({ start: 5, end: 5 });
    historyKey(b.el, 'z');
    expect(b.value()).toBe('ab');
  });

  it('the word being composed is saved as it grows', async () => {
    const b = await bound('ab');
    placeCaret(b.el, 2);
    compose(b.el, ['k', 'ka'], false);
    await Promise.resolve();
    expect(b.value()).toBe('abka');
    b.el.dispatchEvent(new CompositionEvent('compositionend', { data: 'ka', bubbles: true }));
    expect(b.value()).toBe('abka');
  });

  it('a change from another device mid-word waits for the word, then both are kept', async () => {
    const b = await bound('hello\nworld');
    placeCaret(b.el, 5);
    compose(b.el, [' fr', ' fro'], false);
    await b.rerender({ initial: 'hello\nworld from the other device' });
    expect(editorText(b.el)).toBe('hello fro\nworld');
    b.el.dispatchEvent(new CompositionEvent('compositionend', { data: ' fro', bubbles: true }));
    expect(b.value()).toBe('hello fro\nworld from the other device');
    expect(editorText(b.el)).toBe('hello fro\nworld from the other device');
  });

  it('leaving mid-word ends the composition, so later typing is saved', async () => {
    const b = await bound('ab');
    placeCaret(b.el, 2);
    compose(b.el, ['c'], false);
    b.el.dispatchEvent(new FocusEvent('blur'));
    placeCaret(b.el, 3);
    typeText(b.el, 'd');
    expect(b.value()).toBe('abcd');
  });

  it('a value from outside above the caret keeps the caret on its word', async () => {
    const b = await bound('one\ntwo');
    placeCaret(b.el, 6);
    await b.rerender({ initial: 'zero\none\ntwo' });
    expect(caret(b.el)).toEqual({ start: 11, end: 11 });
  });

  it('dragging a word along its own line moves it as one edit', async () => {
    const b = await bound('Buy milk and bread');
    placeCaret(b.el, 4, 9);
    const text = b.el.children[0].firstChild!;
    const at = (offset: number) => Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: () => ({ offsetNode: text, offset }) });
    const drag = (type: string) => { const ev = new Event(type, { bubbles: true, cancelable: true }); b.el.dispatchEvent(ev); return ev; };
    drag('dragstart');
    at(13);
    expect(drag('drop').defaultPrevented).toBe(true);
    expect(b.value()).toBe('Buy and milk bread');
    expect(caret(b.el)).toEqual({ start: 8, end: 13 });
    historyKey(b.el, 'z');
    expect(b.value()).toBe('Buy milk and bread');
    // Dropped back onto itself: nothing changes.
    placeCaret(b.el, 4, 9);
    drag('dragstart');
    at(6);
    drag('drop');
    expect(b.value()).toBe('Buy milk and bread');
    delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
  });

  it('paste inserts plain text with \\r\\n made \\n, replacing the selection', async () => {
    const b = await bound('hello world');
    placeCaret(b.el, 6, 11);
    expect(paste(b.el, 'there\r\n- x')).toBe(false);
    expect(b.value()).toBe('hello there\n- x');
    expect(caret(b.el)).toEqual({ start: 15, end: 15 });
    expect(b.el.querySelector('.md-list')).toBeTruthy();
  });

  it('undo and redo by key and by the input menu, typing grouped', async () => {
    const b = await bound('');
    placeCaret(b.el, 0);
    for (const ch of 'hi') typeText(b.el, ch);
    typeText(b.el, ' ');
    typeText(b.el, 'yo');
    enter(b.el);
    expect(b.value()).toBe('hi yo\n');
    expect(historyKey(b.el, 'z')).toBe(false);
    expect(b.value()).toBe('hi yo');
    expect(caret(b.el)).toEqual({ start: 5, end: 5 });
    historyKey(b.el, 'z');
    expect(b.value()).toBe('hi');
    historyKey(b.el, 'y');
    expect(b.value()).toBe('hi yo');
    historyKey(b.el, 'z');
    historyKey(b.el, 'z', true);
    expect(b.value()).toBe('hi yo');
    b.el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true }));
    expect(b.value()).toBe('hi');
    b.el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true }));
    expect(b.value()).toBe('hi yo');
  });

  it('a backspace that joins lines is read back from the DOM', async () => {
    const b = await bound('ab\ncd');
    // The browser moves line 2's text into line 1 and drops line 2.
    placeCaret(b.el, 3);
    const [l1, l2] = [...b.el.children];
    l1.append(...l2.childNodes);
    l2.remove();
    b.el.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true }));
    expect(b.value()).toBe('abcd');
    expect(b.el.children.length).toBe(1);
    placeCaret(b.el, 4);
    backspace(b.el);
    expect(b.value()).toBe('abc');
  });

  it('a native replace of everything is normalized back to lines', async () => {
    const b = await bound('old');
    replaceAll(b.el, '# new');
    expect(b.value()).toBe('# new');
    expect(b.el.children[0].classList.contains('md-h1')).toBe(true);
    expect(caret(b.el)).toEqual({ start: 5, end: 5 });
  });

  it('a value from outside replaces the text, keeps focus where it was and resets undo', async () => {
    const b = await bound('first');
    placeCaret(b.el, 5);
    typeText(b.el, '!');
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    await b.rerender({ initial: 'second **b**' });
    expect(editorText(b.el)).toBe('second **b**');
    expect(document.activeElement).toBe(other);
    expect(b.el.querySelector('.md-strong')).toBeTruthy();
    historyKey(b.el, 'z');
    expect(editorText(b.el)).toBe('second **b**');
    other.remove();
  });

  it('copy and cut give the source text', async () => {
    const b = await bound('**a**\nb');
    placeCaret(b.el, 1, 7);
    const data: Record<string, string> = {};
    const ev = (type: string) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'clipboardData', { value: { setData: (k: string, v: string) => { data[k] = v; } } });
      return e;
    };
    b.el.dispatchEvent(ev('copy'));
    expect(data['text/plain']).toBe('*a**\nb');
    b.el.dispatchEvent(ev('cut'));
    expect(b.value()).toBe('*');
  });

  it('a link opens through onLink while not editing; other schemes are not handed out', async () => {
    const onLink = vi.fn();
    const { el } = open('[site](https://offlog.io) and [x](javascript:alert(1)) https://a.io/b.', { onLink });
    const links = el.querySelectorAll('.md-link');
    expect(await fireEvent.mouseDown(links[0])).toBe(false);
    expect(onLink).toHaveBeenCalledWith('https://offlog.io');
    await fireEvent.mouseDown(links[1]);
    expect(onLink).toHaveBeenCalledTimes(1);
    await fireEvent.mouseDown(links[2]);
    expect(onLink).toHaveBeenLastCalledWith('https://a.io/b');
  });

  // A right click (for Copy) opened the website.
  it('a right click on a link opens nothing', async () => {
    const onLink = vi.fn();
    const { el } = open('[site](https://offlog.io)', { onLink });
    await fireEvent.mouseDown(el.querySelector('.md-link')!, { button: 2 });
    expect(onLink).not.toHaveBeenCalled();
    expect(el.querySelector('.md-link')!.getAttribute('role')).toBe('link');
  });

  // A link could only be opened with a mouse.
  it('Ctrl+Enter opens the link the cursor is in', async () => {
    const onLink = vi.fn();
    const b = await bound('see [site](https://offlog.io) now', { onLink });
    placeCaret(b.el, 6);
    await fireEvent.keyDown(b.el, { key: 'Enter', ctrlKey: true });
    expect(onLink).toHaveBeenCalledWith('https://offlog.io');
    expect(b.value()).toBe('see [site](https://offlog.io) now');
  });

  // With a Russian layout Ctrl+Z arrives as "я": Undo did nothing.
  it('Undo and Redo work by key position under any layout', async () => {
    const b = await bound('ab');
    placeCaret(b.el, 2);
    typeText(b.el, 'c');
    await fireEvent.keyDown(b.el, { key: 'я', code: 'KeyZ', ctrlKey: true });
    expect(b.value()).toBe('ab');
    await fireEvent.keyDown(b.el, { key: 'н', code: 'KeyY', ctrlKey: true });
    expect(b.value()).toBe('abc');
  });

  it('while editing, a plain click places the caret and Ctrl/Cmd+click opens', async () => {
    const onLink = vi.fn();
    const { el } = open('[site](https://offlog.io)', { onLink });
    el.focus();
    const link = el.querySelector('.md-link')!;
    expect(await fireEvent.mouseDown(link)).toBe(true);
    expect(onLink).not.toHaveBeenCalled();
    await fireEvent.mouseDown(link, { ctrlKey: true });
    await fireEvent.mouseDown(link, { metaKey: true });
    expect(onLink).toHaveBeenCalledTimes(2);
  });

  it('without onLink links are only styled', async () => {
    const { el } = open('https://offlog.io');
    expect(await fireEvent.mouseDown(el.querySelector('.md-link')!)).toBe(true);
  });
});
