import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, it } from 'vitest';

// tech.md's Source File Map says it names every file. A file is named when its
// name before the first dot appears in the map as a word. Screens and sheets
// under phone/ and the Settings categories and modals under desktop/settings/
// are covered by their summary line instead.
const COVERED = /^src\/lib\/(phone\/.*|desktop\/settings\/[^/]*)\.svelte$/;

function files(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? files(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`]);
}

it('every source file is in tech.md\'s Source File Map', () => {
  const doc = readFileSync('../docs/tech.md', 'utf8');
  const start = doc.indexOf('## Source File Map');
  const map = doc.slice(start, doc.indexOf('\n## ', start + 1));
  const words = new Set(map.match(/[\w-]+/g));
  expect(words.size).toBeGreaterThan(100);

  const app = files('src').map(f => `src/${f}`).filter(f => !COVERED.test(f));
  const rust = files('../offlog-desktop/src-tauri/src');
  expect(app.length).toBeGreaterThan(100);
  expect(rust.length).toBeGreaterThan(10);
  const missing = [...app, ...rust].filter(f => !words.has(basename(f).split('.')[0]));
  expect(missing).toEqual([]);
});
