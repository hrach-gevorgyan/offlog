import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// src/lib/phone and src/lib/shared must never reach into src/lib/desktop:
// a shared piece moves to shared/, or the desktop code lands in the phone chunk.
const lib = path.resolve(__dirname, '../src/lib');
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : /\.(ts|svelte)$/.test(e.name) ? [path.join(dir, e.name)] : []);
const reachesDesktop = (file: string) => [...fs.readFileSync(file, 'utf8').matchAll(/['"`](\.{1,2}\/[^'"`]+)['"`]/g)]
  .some(m => path.resolve(path.dirname(file), m[1]).startsWith(path.join(lib, 'desktop') + path.sep));

describe('source layout', () => {
  it('nothing in phone/ or shared/ imports from desktop/', () => {
    const offenders = [...files(path.join(lib, 'phone')), ...files(path.join(lib, 'shared'))]
      .filter(reachesDesktop).map(f => path.relative(lib, f));
    expect(offenders).toEqual([]);
  });

  // The phone shell never renders in the Windows app (phone/nav.ts's isPhone
  // gate is the one place that checks), so Windows-only code under phone/
  // can never run.
  it('nothing in phone/ checks for or calls the Windows app', () => {
    const offenders = files(path.join(lib, 'phone'))
      .filter(f => path.relative(lib, f) !== path.join('phone', 'nav.ts'))
      .filter(f => /\bisTauri\b|\binvokeTauri\b|@tauri-apps\/|__TAURI/.test(fs.readFileSync(f, 'utf8')))
      .map(f => path.relative(lib, f));
    expect(offenders).toEqual([]);
  });
});

// A command missing from build.rs can be called by any window; one missing
// from capabilities/ is refused when the app runs, and nothing says so before.
describe('Windows commands', () => {
  const tauri = path.resolve(__dirname, '../../offlog-desktop/src-tauri');
  const read = (f: string) => fs.readFileSync(path.join(tauri, f), 'utf8');
  const commands = read('src/lib.rs').match(/generate_handler!\[([^\]]*)\]/)![1].split(',').map(c => c.trim().split('::').pop()!).filter(Boolean).sort();
  const allowed = (file: string) => (JSON.parse(read(`capabilities/${file}.json`)).permissions as unknown[])
    .filter((p): p is string => typeof p === 'string' && p.startsWith('allow-')).map(p => p.slice(6).replace(/-/g, '_')).sort();

  // Reading Windows' first day and clock changes nothing, so both windows may.
  const shared = ['get_region'];

  it('are all declared, and each belongs to one window', () => {
    expect([...read('build.rs').matchAll(/^ {4}"(\w+)",$/gm)].map(m => m[1]).sort()).toEqual(commands);
    expect([...allowed('default'), ...allowed('quickadd').filter(c => !shared.includes(c))].sort()).toEqual(commands);
  });

  it('Quick Add may only show, size and hide itself, and read the region', () => {
    expect(allowed('quickadd')).toEqual(['get_region', 'hide_quick_add', 'show_quick_add', 'size_quick_add']);
  });
});
