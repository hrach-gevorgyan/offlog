import { describe, it, expect } from 'vitest';
import { renderLines, renderInline, escapeHtml, newlineEdit, codeBlockLines } from '../src/lib/shared/markdownLive';
import { readText } from '../src/lib/shared/editorCaret';

// Draws lines into a real element, so the HTML parser's view is what is checked.
function draw(src: string): HTMLDivElement {
  const el = document.createElement('div');
  el.innerHTML = renderLines(src.split('\n')).join('');
  return el;
}
const inline = (s: string) => { const el = document.createElement('div'); el.innerHTML = renderInline(s); return el; };
const texts = (el: Element, sel: string) => [...el.querySelectorAll(sel)].map(n => n.textContent);

describe('renderLines', () => {
  it('one block per line, an empty line holds a <br>', () => {
    const el = draw('a\n\nb');
    expect(el.children.length).toBe(3);
    expect(el.children[1].innerHTML).toBe('<br>');
    expect([...el.children].every(c => c.classList.contains('md-ln'))).toBe(true);
  });

  it('headings by level, markers dimmed, 5 and 6 drawn as 4', () => {
    const el = draw('# One\n## Two\n### Three\n#### Four\n###### Six\n#NoSpace\n# Closed ##');
    expect([...el.children].map(c => c.className)).toEqual([
      'md-ln md-h md-h1', 'md-ln md-h md-h2', 'md-ln md-h md-h3', 'md-ln md-h md-h4', 'md-ln md-h md-h4', 'md-ln', 'md-ln md-h md-h1',
    ]);
    expect(el.children[0].querySelector('.md-mark')!.textContent).toBe('#');
    expect(texts(el.children[6], '.md-mark')).toEqual(['#', '##']);
  });

  it('blockquote lines, with a lazy continuation line', () => {
    const el = draw('> quoted\nstill quoted\n\nplain\n>> nested');
    expect([...el.children].map(c => c.classList.contains('md-quote'))).toEqual([true, true, false, false, true]);
    expect(texts(el.children[4], '.md-mark')).toEqual(['>', '>']);
  });

  it('list markers for - * + and numbers', () => {
    const el = draw('- a\n* b\n+ c\n12. d\n3) e\n-not a list\n  - nested');
    expect(texts(el, '.md-list')).toEqual(['-', '*', '+', '12.', '3)', '-']);
  });

  it('fenced code: every line in the block, no inline formatting inside', () => {
    const el = draw('```js\nconst a = **b**;\n```\n**after**');
    expect([...el.children].map(c => c.classList.contains('md-codeblock'))).toEqual([true, true, true, false]);
    expect(el.children[1].querySelector('.md-strong')).toBeNull();
    expect(texts(el.children[0], '.md-mark')).toEqual(['```', 'js']);
    expect(el.children[3].querySelector('.md-strong')).toBeTruthy();
  });

  it('an unclosed fence runs to the end; ~~~ fences and longer closers work', () => {
    expect(codeBlockLines(['```', 'a', 'b'])).toEqual([true, true, true]);
    expect(codeBlockLines(['~~~', '```', '~~~~', 'x'])).toEqual([true, true, true, false]);
  });

  it('horizontal rules, which win over a list marker', () => {
    const el = draw('---\n* * *\n___\n--');
    expect(texts(el, '.md-hr')).toEqual(['---', '* * *', '___']);
    expect(el.querySelector('.md-list')).toBeNull();
  });
});

describe('renderInline', () => {
  it('strong, em, strike and code, markers kept and dimmed', () => {
    const el = inline('**b** __b2__ *i* _i2_ ~~s~~ `c`');
    expect(texts(el, '.md-strong')).toEqual(['**b**', '__b2__']);
    expect(texts(el, '.md-em')).toEqual(['*i*', '_i2_']);
    expect(texts(el, '.md-strike')).toEqual(['~~s~~']);
    expect(texts(el, '.md-code')).toEqual(['`c`']);
    expect(texts(el.querySelector('.md-strong')!, '.md-mark')).toEqual(['**', '**']);
  });

  it('nests and follows CommonMark flanking', () => {
    expect(inline('***both***').querySelector('.md-em .md-strong')).toBeTruthy();
    expect(inline('**bold *and em***').querySelector('.md-strong .md-em')!.textContent).toBe('*and em*');
    expect(inline('snake_case_name').querySelector('.md-em')).toBeNull();
    expect(inline('2 * 3 * 4').querySelector('.md-em')).toBeNull();
    expect(inline('~single~').querySelector('.md-strike')).toBeNull();
    expect(inline('\\*not em\\*').querySelector('.md-em')).toBeNull();
    expect(inline('**[a](https://x.io)**').querySelector('.md-strong .md-link')).toBeTruthy();
  });

  it('code spans hold no formatting and need a matching run', () => {
    const el = inline('``a ` **b**`` and `unclosed');
    expect(texts(el, '.md-code')).toEqual(['``a ` **b**``']);
    expect(el.querySelector('.md-strong')).toBeNull();
  });

  it('[text](url): text is the link, the address dimmed, data-u only for http(s)', () => {
    const el = inline('[site *x*](https://offlog.io "t") [bad](javascript:alert(1)) [no link]');
    const links = el.querySelectorAll('.md-link');
    expect([...links].map(l => l.textContent)).toEqual(['site *x*', 'bad']);
    expect(links[0].getAttribute('data-u')).toBe('https://offlog.io');
    expect(links[0].querySelector('.md-em')).toBeTruthy();
    expect(links[1].hasAttribute('data-u')).toBe(false);
    expect(texts(el, '.md-link-url')).toEqual(['https://offlog.io "t"', 'javascript:alert(1)']);
  });

  it('<url> autolinks and bare addresses; www, email and other schemes are not links', () => {
    const el = inline('See https://offlog.io/a_(b). Or me@x.io, www.x.io, file://c <https://a.io/x> <mailto:a@b.c>');
    expect(texts(el, '.md-link')).toEqual(['https://offlog.io/a_(b)', 'https://a.io/x']);
    expect([...el.querySelectorAll('.md-link')].map(l => l.getAttribute('data-u'))).toEqual(['https://offlog.io/a_(b)', 'https://a.io/x']);
  });

  it('escapes markup, ampersands and quotes', () => {
    expect(escapeHtml(`<script>&"'`)).toBe('&lt;script&gt;&amp;&quot;&#39;');
    const el = inline('<script>alert(1)</script> & "q" \'s\' [x](https://a.io/?a=1&b="2")');
    expect(el.querySelector('script')).toBeNull();
    expect(el.textContent).toBe('<script>alert(1)</script> & "q" \'s\' [x](https://a.io/?a=1&b="2")');
    expect(el.querySelector('.md-link')!.getAttribute('data-u')).toBe('https://a.io/?a=1&b="2"');
  });
});

describe('the drawn text is the source text', () => {
  it('for a large mixed note, line by line and as a whole', () => {
    const parts = [
      '# Title #', '## Sub **bold** and `code`', '', '> quote with *em*', 'lazy line', '>', '- item [l](https://a.io/(x))',
      '  * nested ~~gone~~', '1. one', '10) ten', '---', '```ts', 'let a = "<b>" && 1 < 2;', '  **not bold**', '```',
      'tab\tbetween', 'CR\rinside', '<script>x</script>', '&amp; stays &amp;', 'https://x.io/a?b=c&d=e.', '***', '_a_ __b__ *c* **d**',
      '\\*esc\\* `` ` `` <https://x.io>', '    four spaces', '#### Four', '~~~', 'unclosed code',
    ];
    const src = Array.from({ length: 40 }, (_, k) => parts.map(p => p + (k % 3 ? '' : ' ' + k)).join('\n')).join('\n');
    const el = draw(src);
    const lines = src.split('\n');
    expect(el.children.length).toBe(lines.length);
    lines.forEach((l, k) => expect(el.children[k].textContent).toBe(l));
    expect(readText(el).text).toBe(src);
  });
});

describe('newlineEdit', () => {
  const at = (text: string, caret = text.length) => newlineEdit(text, caret, caret);
  it('continues bullets, numbers and quotes', () => {
    expect(at('- a').insert).toBe('\n- ');
    expect(at('  * a').insert).toBe('\n  * ');
    expect(at('9. a').insert).toBe('\n10. ');
    expect(at('1) a').insert).toBe('\n2) ');
    expect(at('> a').insert).toBe('\n> ');
    expect(at('> - a').insert).toBe('\n> - ');
  });
  it('an empty item or quote line ends it', () => {
    expect(at('x\n- ')).toEqual({ from: 2, to: 4, insert: '' });
    expect(at('> - ')).toEqual({ from: 0, to: 4, insert: '> ' });
    expect(at('> ')).toEqual({ from: 0, to: 2, insert: '' });
  });
  it('plain lines, a caret inside the marker and selections get a bare newline', () => {
    expect(at('plain').insert).toBe('\n');
    expect(at('- a', 1).insert).toBe('\n');
    expect(newlineEdit('- abc', 2, 4)).toEqual({ from: 2, to: 4, insert: '\n' });
  });
  it('inside fenced code keeps the indent only', () => {
    expect(at('```\n    code').insert).toBe('\n    ');
    expect(at('```\n- not a list').insert).toBe('\n');
  });
});
