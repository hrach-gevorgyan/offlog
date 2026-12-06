import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/svelte';

// The notes editor is the one place the app hands a live CodeMirror
// instance real user text, and it had no test at all — so a CodeMirror
// bump could break note editing while every other gate stayed green.
// These assert the wiring across the four @codemirror/* packages the
// component composes (view, state, commands, lang-markdown), not
// CodeMirror's own behaviour.
import MarkdownEditor from '../src/lib/shared/MarkdownEditor.svelte';

afterEach(cleanup);

describe('MarkdownEditor', () => {
  it('mounts a CodeMirror editor showing the initial value', () => {
    const { container } = render(MarkdownEditor, { value: '# Heading\n- item' });

    const editor = container.querySelector('.cm-editor');
    expect(editor).toBeTruthy();
    // contenteditable is what makes it typable at all — a mounted-but-dead
    // editor would still match .cm-editor.
    expect(editor!.querySelector('.cm-content[contenteditable="true"]')).toBeTruthy();
    expect(editor!.textContent).toContain('# Heading');
    expect(editor!.textContent).toContain('- item');
  });

  it('names its typing area for screen readers', () => {
    const { container } = render(MarkdownEditor, { value: '' });
    expect(container.querySelector('.cm-content')!.getAttribute('aria-label')).toBe('Notes');
    cleanup();
    const other = render(MarkdownEditor, { value: '', label: 'Description' });
    expect(other.container.querySelector('.cm-content')!.getAttribute('aria-label')).toBe('Description');
  });

  it('renders the placeholder when empty', () => {
    const { container } = render(MarkdownEditor, { value: '', placeholderText: 'Notes…' });

    expect(container.querySelector('.cm-placeholder')?.textContent).toBe('Notes…');
  });

  // markdownLiveView() styles markdown in place instead of rendering it to
  // HTML (see its own comment) — the decorations are the formatting the
  // user sees while typing, so losing them is a silent regression.
  it('decorates markdown syntax in place rather than producing HTML', () => {
    const { container } = render(MarkdownEditor, { value: '**bold**' });

    const editor = container.querySelector('.cm-editor')!;
    expect(editor.querySelector('.cm-md-strong')).toBeTruthy();
    // the source characters stay put; nothing is converted to a <strong>
    expect(editor.textContent).toContain('**bold**');
    expect(editor.querySelector('strong')).toBeNull();
  });

  it('a plain web address is a link too; an email or other scheme is not', async () => {
    const onLink = vi.fn();
    const { container } = render(MarkdownEditor, { value: 'See https://offlog.io/a_(b). Or me@x.io, www.x.io, file://c [t](https://c.io)', onLink });
    const links = [...container.querySelectorAll('.cm-md-link')];
    expect(links.map(l => l.textContent)).toEqual(['https://offlog.io/a_(b)', 't']);
    await fireEvent.mouseDown(links[0]);
    expect(onLink).toHaveBeenCalledWith('https://offlog.io/a_(b)');
  });

  it('a tap on a link opens its address through onLink; other schemes are not handed out', async () => {
    const onLink = vi.fn();
    const { container } = render(MarkdownEditor, { value: '[site](https://offlog.io) and [x](javascript:alert(1))', onLink });
    const links = container.querySelectorAll('.cm-md-link');
    await fireEvent.mouseDown(links[0]);
    expect(onLink).toHaveBeenCalledWith('https://offlog.io');
    await fireEvent.mouseDown(links[1]);
    expect(onLink).toHaveBeenCalledTimes(1);
  });
});
