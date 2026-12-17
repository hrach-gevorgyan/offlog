// tech.md's theme table is the only copy of the tokens people read: a hex in
// it that drifts from app.css gets copied back as a regression.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.resolve(__dirname, '../src/app.css'), 'utf8');
const doc = fs.readFileSync(path.resolve(__dirname, '../../docs/tech.md'), 'utf8');

function block(selector: string): Map<string, string> {
  const start = css.search(new RegExp('^' + selector.replace(/[.]/g, '\\.') + ' \\{', 'm'));
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('\n}', start));
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)) out.set(m[1], m[2].toLowerCase());
  return out;
}

describe('tech.md theme table', () => {
  const light = block(':root'), dark = block('body.dark');
  const rows = [...doc.matchAll(/^\| `(--[\w-]+)` \| `(#[0-9a-fA-F]{3,8})` \| `(#[0-9a-fA-F]{3,8})` \|/gm)];

  it('lists hex tokens', () => expect(rows.length).toBeGreaterThan(15));

  it.each(rows.map(r => [r[1], r[2].toLowerCase(), r[3].toLowerCase()]))('%s matches app.css', (token, l, d) => {
    if (light.has(token)) expect(light.get(token), token + ' light').toBe(l);
    if (dark.has(token)) expect(dark.get(token), token + ' dark').toBe(d);
    expect(light.has(token) || dark.has(token), token + ' is in app.css').toBe(true);
  });
});
