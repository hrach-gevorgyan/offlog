#!/usr/bin/env node
// Writes public/licenses.txt: the license text of everything that ships in the
// apps. Settings → Privacy shows it on both shells. Run after any dependency
// change (tests/notices.test.ts says when a package is missing):
//   node scripts/notices.js        needs cargo, for the Windows app's crates
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const app = resolve(import.meta.dirname, '..');
// Bundled into the page, though package.json lists them for development.
const BUNDLED = ['svelte', 'esm-env', 'clsx', 'pouchdb'];
// In the Android app through Gradle. All Apache-2.0.
const ANDROID = ['AndroidX (appcompat, biometric, coordinatorlayout, core, core-splashscreen) — The Android Open Source Project',
  'JmDNS — The JmDNS authors', 'Kotlin standard library — JetBrains s.r.o. and contributors'];

const tidy = s => s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
const same = s => s.replace(/\s+/g, ' ').toLowerCase();
const isNotice = f => /^(licen[sc]e|copying|notice)/i.test(f) && !/\.spdx$/i.test(f);

// A package offered under MIT or something longer is used under MIT.
function texts(dir) {
  const files = existsSync(dir) ? readdirSync(dir).filter(f => isNotice(f) && statSync(join(dir, f)).isFile()) : [];
  const mit = files.filter(f => /mit/i.test(f));
  return (mit.length ? mit : files).map(f => tidy(readFileSync(join(dir, f), 'utf8')));
}

const groups = new Map();
const unnamed = [];
function add(name, license, list, author) {
  if (!list.length) { unnamed.push(`${name} (${license})${author ? ` — ${author}` : ''}`); return; }
  for (const t of list) {
    const g = groups.get(same(t)) ?? { text: t, names: new Set() };
    g.names.add(name);
    groups.set(same(t), g);
  }
}

const lock = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8')).packages;
for (const [path, p] of Object.entries(lock)) {
  const name = path.split('node_modules/').at(-1);
  if (!path || (p.dev && !BUNDLED.includes(name))) continue;
  const author = JSON.parse(readFileSync(join(app, path, 'package.json'), 'utf8')).author;
  add(`${name} ${p.version}`, p.license, texts(join(app, path)), typeof author === 'string' ? author : author?.name);
}

function addCrates(dir) {
  const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'x86_64-pc-windows-msvc'],
    { cwd: dir, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }));
  const packages = new Map(meta.packages.map(p => [p.id, p])), nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
  const seen = new Set(), walk = id => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some(k => k.kind === null)) walk(d.pkg);
  };
  for (const id of meta.resolve.root ? [meta.resolve.root] : meta.workspace_members) walk(id);
  for (const p of [...seen].map(id => packages.get(id)).filter(p => p.source))
    add(`${p.name} ${p.version}`, p.license, texts(dirname(p.manifest_path)), p.authors.join(', '));
}
addCrates(resolve(app, '../offlog-desktop/src-tauri'));

// NyxDB, the sync server inside the Windows app, with its own crates: built from
// the commit fetch-nyxdb-win.ps1 pins.
const ps = readFileSync(resolve(app, '../offlog-desktop/scripts/fetch-nyxdb-win.ps1'), 'utf8');
const pin = name => ps.match(new RegExp(`\\$${name} = "([^"]+)"`))[1];
const src = mkdtempSync(join(tmpdir(), 'nyxdb-'));
try {
  execFileSync('git', ['clone', '--quiet', '--depth', '1', '--branch', pin('Ref'), pin('RepoUrl'), src], { stdio: 'ignore' });
  const at = execFileSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (at !== pin('Commit')) throw new Error(`NyxDB ${pin('Ref')} is at ${at}, not the pinned commit`);
  add(`NyxDB ${pin('Ref')}`, 'MIT', texts(src));
  addCrates(src);
} finally { rmSync(src, { recursive: true, force: true }); }

const apache = texts(join(app, 'node_modules/pouchdb-find'))[0];
for (const name of ANDROID) add(name, 'Apache-2.0', [apache]);
const ofl = tidy(readFileSync(join(app, 'public/fonts/OFL.txt'), 'utf8'));

const line = '-'.repeat(60);
const out = [
  'Offlog is built with the open-source work below. Thank you to everyone who made it.',
  `${line}\nHanken Grotesk, the app's font\n\n${ofl}`,
  ...[...groups.values()].sort((a, b) => b.names.size - a.names.size).map(g => `${line}\n${[...g.names].sort().join(', ')}\n\n${g.text}`),
  ...(unnamed.length ? [`${line}\nThese name their license without including its text:\n\n${unnamed.sort().join('\n')}`] : []),
].join('\n\n') + '\n';
writeFileSync(join(app, 'public/licenses.txt'), out);
console.log(`public/licenses.txt: ${groups.size} texts, ${Math.round(out.length / 1024)} KB, ${unnamed.length} without a text`);
