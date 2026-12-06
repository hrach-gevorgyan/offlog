import { beforeEach, describe, expect, it } from 'vitest';
import { draftFrom, draftFromUrl, literalTitle } from '../src/lib/share';
import { parseQuickAdd } from '../src/lib/nlpParse';
import type { ProjectDoc } from '../src/lib/types';

describe('draftFrom', () => {
  it.each([
    ['a page: its title, and the link as the note', 'Sourdough guide', 'https://www.example.com/bread', { title: 'Sourdough guide', body: 'https://www.example.com/bread' }],
    ['a lone link: the site', '', 'https://www.example.com/a?b=1', { title: 'example.com', body: 'https://www.example.com/a?b=1' }],
    ['a short message: just the title', '', 'Call the  plumber ', { title: 'Call the plumber', body: '' }],
    ['a message with a link keeps both', '', 'Look at this https://a.io/x.', { title: 'Look at this', body: 'Look at this https://a.io/x.' }],
    ['a quoted passage loses its quotes', '', '"Knead gently"\n https://a.io/#:~:text=Knead', { title: 'Knead gently', body: '"Knead gently"\n https://a.io/#:~:text=Knead' }],
    ['several lines: first is the title', '', 'Shopping\r\nmilk\r\neggs', { title: 'Shopping', body: 'Shopping\nmilk\neggs' }],
    ['a subject repeated in the text is said once', 'Great talk', 'Great talk - https://a.io', { title: 'Great talk', body: 'https://a.io' }],
    ['but not when it only starts a longer word', 'Buy', 'Buying milk', { title: 'Buy', body: 'Buying milk' }],
    ['a subject alone', 'Only this', '', { title: 'Only this', body: '' }],
  ])('%s', (_what, subject, text, want) => expect(draftFrom(subject, text)).toEqual(want));

  it('nothing shared is no draft', () => expect(draftFrom(' ', ' \n ')).toBeNull());

  it('a long text gets a short title and keeps every word in the note', () => {
    const long = 'word '.repeat(80).trim();
    const d = draftFrom('', long)!;
    expect(d.title.length).toBeLessThanOrEqual(121);
    expect(d.title.endsWith('word…')).toBe(true);
    expect(d.body).toBe(long);
  });

  it('an enormous text is cut', () => expect(draftFrom('s', 'x'.repeat(90_000))!.body.length).toBe(20_000));
});

describe('draftFromUrl', () => {
  beforeEach(() => sessionStorage.clear());
  const url = (n: string, text: string) => `com.offlog.app://share?n=${n}&subject=&text=${encodeURIComponent(text)}`;

  it('reads special characters whole', () => expect(draftFromUrl(url('1', 'Tom & Jerry + 50% = ünïcode 🎉'))!.title).toBe('Tom & Jerry + 50% = ünïcode 🎉'));
  it('hands one share over once, but the same text shared again counts', () => {
    expect(draftFromUrl(url('1', 'Hi'))).not.toBeNull();
    expect(draftFromUrl(url('1', 'Hi'))).toBeNull();
    expect(draftFromUrl(url('2', 'Hi'))).not.toBeNull();
    // A reload replays the link that launched the app, older than the last share.
    expect(draftFromUrl(url('1', 'Hi'))).toBeNull();
  });
});

describe('literalTitle', () => {
  const projects = [{ _id: 'project:f', name: 'Fitness', columns: [] } as unknown as ProjectDoc];
  it.each(['Black Friday deals', 'Meet tomorrow at 5pm!', 'Issue #42 !high @fitness', 'Aug 3 and friday and 17:30', 'C:\\today', '50% off today #sale #sale', 'Plain title'])(
    'takes "%s" as plain words', title => {
      const p = parseQuickAdd(literalTitle(title, projects), projects);
      expect(p.title).toBe(title);
      expect(p).toMatchObject({ due_date: null, reminder_at: null, priority: null, tags: [], projectId: null });
    });
  it('what is typed after it still works', () => {
    const p = parseQuickAdd(literalTitle('Black Friday deals', projects) + ' !high @fitness', projects);
    expect(p).toMatchObject({ title: 'Black Friday deals', priority: 3, projectId: 'project:f', due_date: null });
  });
});
