import { readFileSync } from 'node:fs';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/svelte';
vi.mock('../src/lib/store', () => ({ showError: vi.fn() }));
import { showError } from '../src/lib/store';
import Licenses from '../src/lib/shared/Licenses.svelte';

const file = readFileSync('public/licenses.txt', 'utf8');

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
});

describe('the licenses on the Privacy page', () => {
  afterEach(() => vi.unstubAllGlobals());
  const open = async (c: HTMLElement) => { const d = c.querySelector('details')!; d.open = true; await fireEvent(d, new Event('toggle')); return d; };
  it('load when opened', async () => {
    const fetch = vi.fn(async () => new Response('MIT text'));
    vi.stubGlobal('fetch', fetch);
    const { container } = render(Licenses);
    expect(fetch).not.toHaveBeenCalled();
    await open(container);
    await waitFor(() => expect(container.textContent).toContain('MIT text'));
  });
  it('say so when they cannot be read, and can be opened again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    const { container } = render(Licenses);
    const d = await open(container);
    await waitFor(() => expect(showError).toHaveBeenCalled());
    expect(d.open).toBe(false);
  });
});
