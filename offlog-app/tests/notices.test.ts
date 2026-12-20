import { readFileSync } from 'node:fs';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/svelte';
vi.mock('../src/lib/store', () => ({ showError: vi.fn() }));
import { showError } from '../src/lib/store';
import Licenses from '../src/lib/shared/Licenses.svelte';

const data = JSON.parse(readFileSync('public/licenses.json', 'utf8')) as { entries: { name: string; version: string; license: string; text?: number }[]; texts: string[] };
// Every name at its version, then every text, as one string to search.
const file = data.entries.map(e => `${e.name} ${e.version}`).join('\n') + '\n' + data.texts.join('\n');

describe('licenses of what ships', () => {
  it('names every package in the app at its version (else run: node scripts/notices.js)', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages as Record<string, { version: string; dev?: boolean }>;
    const missing = Object.entries(lock).filter(([p, v]) => p && !v.dev).map(([p, v]) => `${p.split('node_modules/').at(-1)} ${v.version}`).filter(n => !file.includes(n));
    expect(missing).toEqual([]);
  });
  it('names every direct crate of the app and of Setup, the font and the page\'s own libraries', () => {
    for (const toml of ['../offlog-desktop/src-tauri/Cargo.toml', '../offlog-desktop/setup/Cargo.toml']) {
      // Only what ships: [dependencies] and per-target ones, each up to the next section.
      const cargo = [...readFileSync(toml, 'utf8').replace(/\r\n/g, '\n').matchAll(/^\[(?:target[^\n]*)?dependencies\]\n([\s\S]*?)(?=^\[|(?![\s\S]))/gm)].map(m => m[1]).join('\n');
      const crates = [...cargo.matchAll(/^([a-z][a-z0-9_-]*) = /gm)].map(m => m[1]);
      expect(crates.length).toBeGreaterThan(5);
      expect(crates.filter(c => !new RegExp(`\\b${c} \\d`).test(file)), toml).toEqual([]);
    }
    for (const n of ['The Hanken Grotesk Project Authors', 'SIL OPEN FONT LICENSE', 'svelte 5', 'pouchdb 9', 'AndroidX', 'NyxDB v', 'SLF4J', 'QOS.ch', 'ionfilesystem-android', 'Material Components for Android', 'kotlinx.coroutines']) expect(file).toContain(n);
  });

  it('lists A–Z, each text in reach and stored once', () => {
    const names = data.entries.map(e => e.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
    for (const e of data.entries) if (e.text !== undefined) expect(data.texts[e.text], e.name).toBeTruthy();
    expect(new Set(data.texts).size).toBe(data.texts.length);
  });
});

describe('the licenses on the Privacy page', () => {
  afterEach(() => vi.unstubAllGlobals());
  const open = async (c: HTMLElement) => { const d = c.querySelector('details')!; d.open = true; await fireEvent(d, new Event('toggle')); return d; };
  const sample = { entries: [{ name: 'alpha', version: '1.0.0', license: 'MIT', text: 0 }, { name: 'beta', version: '2.0.0', license: 'Apache-2.0', text: 1 }, { name: 'gamma', version: '3.0.0', license: 'BSD-3-Clause', author: 'G. Author' }], texts: ['MIT text', 'Apache text\nwraps on\n\n    - a list item'] };
  const answer = () => new Response(JSON.stringify(sample));
  it('load when opened', async () => {
    const fetch = vi.fn(async () => answer());
    vi.stubGlobal('fetch', fetch);
    const { container } = render(Licenses);
    expect(fetch).not.toHaveBeenCalled();
    await open(container);
    await waitFor(() => expect(container.textContent).toContain('alpha'));
    expect(container.textContent).toContain('1.0.0 · MIT');
    expect(container.textContent).not.toContain('MIT text');
  });
  it('a row opens its license text, and closes it again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer()));
    const { container, getByText } = render(Licenses);
    await open(container);
    await waitFor(() => getByText('beta'));
    const row = getByText('beta').closest('button')!;
    await fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.text')!.textContent).toBe('Apache text wraps on\n\n- a list item');
    await fireEvent.click(row);
    expect(container.textContent).not.toContain('Apache text');
    await fireEvent.click(getByText('gamma').closest('button')!);
    expect(container.textContent).toContain('names the BSD-3-Clause license without including the text. By G. Author.');
  });
  it('search narrows by name or license', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer()));
    const { container, getByLabelText } = render(Licenses);
    await open(container);
    await waitFor(() => getByLabelText('Search libraries'));
    await fireEvent.input(getByLabelText('Search libraries'), { target: { value: 'apache' } });
    expect([...container.querySelectorAll('.name')].map(n => n.textContent)).toEqual(['beta']);
    await fireEvent.input(getByLabelText('Search libraries'), { target: { value: 'zzz' } });
    expect(container.textContent).toContain('No library matches.');
  });
  it('say so when they cannot be read, and can be opened again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    const { container } = render(Licenses);
    const d = await open(container);
    await waitFor(() => expect(showError).toHaveBeenCalled());
    expect(d.open).toBe(false);
  });
});
