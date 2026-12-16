import { describe, it, expect } from 'vitest';
import { readText, pointAt } from '../src/lib/shared/editorCaret';
import { renderLines } from '../src/lib/shared/markdownLive';
import { EditHistory } from '../src/lib/shared/editHistory';

const el = (html: string) => { const d = document.createElement('div'); d.innerHTML = html; return d; };

describe('readText', () => {
  it('reads what browsers build while typing', () => {
    expect(readText(el('')).text).toBe('');
    expect(readText(el('abc')).text).toBe('abc');
    expect(readText(el('<div>a</div><div>b</div>')).text).toBe('a\nb');
    expect(readText(el('<div>a</div><div><br></div>')).text).toBe('a\n');
    expect(readText(el('<div><br></div>')).text).toBe('');
    expect(readText(el('<div>a<br></div>')).text).toBe('a');
    expect(readText(el('<div>a<br><br></div>')).text).toBe('a\n');
    expect(readText(el('<div>a<br>b</div>')).text).toBe('a\nb');
    expect(readText(el('first<div>second</div>')).text).toBe('first\nsecond');
    expect(readText(el('<div>a<div>b</div></div><div>c</div>')).text).toBe('a\nb\nc');
    expect(readText(el('<div><span><b>x</b>y</span></div>')).text).toBe('xy');
    expect(readText(el('<p>p</p><div>&lt;b&gt; &amp;</div>')).text).toBe('p\n<b> &');
  });

  it('places points: text nodes, element boundaries, a line-holding <br>', () => {
    const d = el('<div>ab</div><div><br></div><div>cd</div>');
    const [l0, l1, l2] = [...d.children];
    const { offsets } = readText(d, [
      { node: l0.firstChild!, offset: 1 },
      { node: l1, offset: 0 },
      { node: l1, offset: 1 },
      { node: l2.firstChild!, offset: 2 },
      { node: d, offset: 3 },
      { node: document.body, offset: 0 },
    ]);
    expect(offsets).toEqual([1, 3, 3, 6, 6, -1]);
  });

  it('uses a known line text without reading the line', () => {
    const d = el('<div>stale</div><div>b</div>');
    expect(readText(d, [], l => (l === d.children[0] ? 'fresh' : undefined)).text).toBe('fresh\nb');
  });
});

describe('pointAt and readText round trip', () => {
  it('every offset of a drawn note maps to a DOM point and back', () => {
    const src = '# Head **b**\n\n- [l](https://a.io) `c`\n> q\n```\nx < y\n```\nend';
    const d = el(renderLines(src.split('\n')).join(''));
    for (let o = 0; o <= src.length; o++) {
      const p = pointAt(d, o);
      expect(readText(d, [p]).offsets[0]).toBe(o);
    }
    expect(readText(d, [pointAt(d, 999)]).offsets[0]).toBe(src.length);
  });
});

describe('EditHistory in two places', () => {
  it('typing somewhere else within the half second is its own step', () => {
    const h = new EditHistory(500, () => 0);
    const at = (text: string, i: number) => ({ text, start: i, end: i });
    h.record(at('one two', 3), 'type', 's');
    h.record(at('ones two', 8), 'type', 's');
    expect(h.undo(at('ones twos', 9))!.text).toBe('ones two');
    expect(h.undo(at('ones two', 8))!.text).toBe('one two');
  });
});

describe('EditHistory', () => {
  const snap = (text: string, at = text.length) => ({ text, start: at, end: at });
  it('groups a typing burst, splits on a pause and at a word break', () => {
    let now = 0;
    const h = new EditHistory(500, () => now);
    h.record(snap(''), 'type', 'h'); now += 100;
    h.record(snap('h'), 'type', 'i'); now += 100;
    h.record(snap('hi'), 'type', ' '); now += 100; // a space after a word starts a step
    h.record(snap('hi '), 'type', 'y'); now += 900; // a pause starts a step
    h.record(snap('hi y'), 'type', 'o');
    expect(h.undo(snap('hi yo'))!.text).toBe('hi y');
    expect(h.undo(snap('hi y'))!.text).toBe('hi');
    expect(h.undo(snap('hi'))!.text).toBe('');
    expect(h.undo(snap(''))).toBeNull();
    expect(h.redo(snap(''))!.text).toBe('hi');
  });

  it('typing and deleting are separate steps; other edits never join', () => {
    let now = 0;
    const h = new EditHistory(500, () => now);
    h.record(snap('ab'), 'type', 'c'); now += 10;
    h.record(snap('abc'), 'delete'); now += 10;
    h.record(snap('ab'), 'other', 'x'); now += 10;
    h.record(snap('abx'), 'other', 'y');
    expect([h.undo(snap('abxy'))!.text, h.undo(snap('abx'))!.text, h.undo(snap('ab'))!.text, h.undo(snap('abc'))!.text]).toEqual(['abx', 'ab', 'abc', 'ab']);
  });

  it('a new edit clears redo; reset clears all', () => {
    const h = new EditHistory();
    h.record(snap('a'), 'other');
    h.undo(snap('ab'));
    h.record(snap('a'), 'other');
    expect(h.redo(snap('ac'))).toBeNull();
    h.reset();
    expect(h.undo(snap('ac'))).toBeNull();
  });
});
