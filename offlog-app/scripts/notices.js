#!/usr/bin/env node
// Writes public/licenses.json: every package that ships in the apps, A–Z, with
// its version, license and license text (each text stored once). Settings →
// Privacy lists it on both shells. Run after any dependency
// change (tests/notices.test.ts says when a package is missing):
//   node scripts/notices.js        needs cargo, for the Windows app's crates
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const app = resolve(import.meta.dirname, '..');
// Bundled into the page, though package.json lists them for development.
const BUNDLED = ['svelte', 'esm-env', 'clsx', 'pouchdb'];
// In the Android app through Gradle (the release build's dependency list).
const ANDROID = [['AndroidX libraries', 'The Android Open Source Project'],
  ['Material Components for Android', 'The Android Open Source Project'],
  ['JmDNS', 'The JmDNS authors'], ['Kotlin standard library and kotlinx.coroutines', 'JetBrains s.r.o. and contributors']];
// Gradle's packages are not read here, so these MIT notices are written out.
const ANDROID_MIT = [['SLF4J API (used by JmDNS)', 'Copyright (c) 2004-2023 QOS.ch'], ['ionfilesystem-android (used by @capacitor/filesystem)', 'Copyright (c) 2025 Ionic']];
const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const tidy = s => s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
const same = s => s.replace(/\s+/g, ' ').toLowerCase();
const isNotice = f => /^(licen[sc]e|copying|notice)/i.test(f) && !/\.spdx$/i.test(f);

// A package offered under MIT or something longer is used under MIT.
function texts(dir) {
  const files = existsSync(dir) ? readdirSync(dir).filter(f => isNotice(f) && statSync(join(dir, f)).isFile()) : [];
  const mit = files.filter(f => /mit/i.test(f));
  return (mit.length ? mit : files).map(f => tidy(readFileSync(join(dir, f), 'utf8')));
}

// Entries point into one list of texts, since hundreds share the same few.
const licenseTexts = [], textAt = new Map(), entries = new Map();
function add(name, version, license, list, author) {
  const t = list.join('\n\n' + '-'.repeat(60) + '\n\n');
  if (t && !textAt.has(same(t))) { textAt.set(same(t), licenseTexts.length); licenseTexts.push(t); }
  entries.set(`${name} ${version}`, { name, version, license: license || '', ...(t ? { text: textAt.get(same(t)) } : { author: author || '' }) });
}

const lock = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8')).packages;
for (const [path, p] of Object.entries(lock)) {
  const name = path.split('node_modules/').at(-1);
  if (!path || (p.dev && !BUNDLED.includes(name))) continue;
  const author = JSON.parse(readFileSync(join(app, path, 'package.json'), 'utf8')).author;
  add(name, p.version, p.license, texts(join(app, path)), typeof author === 'string' ? author : author?.name);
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
    add(p.name, p.version, p.license, texts(dirname(p.manifest_path)), p.authors.join(', '));
}
addCrates(resolve(app, '../offlog-desktop/src-tauri'));
// The Setup program every Windows download is wrapped in.
addCrates(resolve(app, '../offlog-desktop/setup'));

// NyxDB, the sync server inside the Windows app, with its own crates: built from
// the commit fetch-nyxdb-win.ps1 pins.
const ps = readFileSync(resolve(app, '../offlog-desktop/scripts/fetch-nyxdb-win.ps1'), 'utf8');
const pin = name => ps.match(new RegExp(`\\$${name} = "([^"]+)"`))[1];
const src = mkdtempSync(join(tmpdir(), 'nyxdb-'));
try {
  execFileSync('git', ['clone', '--quiet', '--depth', '1', '--branch', pin('Ref'), pin('RepoUrl'), src], { stdio: 'ignore' });
  const at = execFileSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (at !== pin('Commit')) throw new Error(`NyxDB ${pin('Ref')} is at ${at}, not the pinned commit`);
  add('NyxDB', pin('Ref'), 'MIT', texts(src));
  addCrates(src);
} finally { rmSync(src, { recursive: true, force: true }); }

const apache = texts(join(app, 'node_modules/pouchdb-find'))[0];
for (const [name, author] of ANDROID) add(name, '', 'Apache-2.0', [`${author}\n\n${apache}`]);
for (const [name, copyright] of ANDROID_MIT) add(name, '', 'MIT', [`MIT License\n\n${copyright}\n\n${MIT_BODY}`]);
add('Hanken Grotesk', '', 'OFL-1.1', [`The app's font.\n\n${tidy(readFileSync(join(app, 'public/fonts/OFL.txt'), 'utf8'))}`]);

const list = [...entries.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.version.localeCompare(b.version, 'en', { numeric: true }));
const out = JSON.stringify({ entries: list, texts: licenseTexts });
writeFileSync(join(app, 'public/licenses.json'), out);
console.log(`public/licenses.json: ${list.length} packages, ${licenseTexts.length} texts, ${Math.round(out.length / 1024)} KB, ${list.filter(e => e.text === undefined).length} without a text`);
