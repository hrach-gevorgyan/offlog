#!/usr/bin/env node
// Takes the pictures for offlog.io/guide from the demo build: each one in
// light and dark, cropped to the part that matters, with a ring around the
// control the answer talks about. Pictures are of the app page only.
//
//   npm run build:demo -- --outDir <dir>
//   node scripts/guide-shots.js --dist <dir> [--only name,name] [--port 4410]
//
// scripts/guide-shots.json lists the pictures:
//   { "name": "pc-add-status", "shell": "pc" | "phone", "steps": [...],
//     "ring": [...], "ringGroup": true (one ring around them all),
//     "height": 360 (a "full" crop cut to the top 360 points),
//     "crop": ["css:.board"] | "full", "pad": 24 }
// Steps: { "click" | "tap" | "hold" | "hover": name }, { "press": "Ctrl+N" },
//   { "type": "text" }, { "eval": "js" }, { "scroll": "end" }, { "wait": ms }.
// A name is an aria-label, else visible text, else its start; "css:…" is a
// selector. "ring" and "crop" take names the same way.
// Writes site/img/guide/<name>-light.webp and -dark.webp.
//
// Safety as in audit-shots.js: sync is off before the app loads, every
// request outside the preview origin fails, each picture has its own storage.

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pretendWindows } from './audit-page.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const EDGE = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stop = m => { console.error(m); process.exit(2); };

const dist = resolve(arg('dist', 'dist'));
const out = resolve('../site/img/guide');
const only = arg('only')?.split(',');
const plan = JSON.parse(readFileSync('scripts/guide-shots.json', 'utf8')).filter(p => !only || only.includes(p.name));
const port = Number(arg('port', '4410')), origin = `http://127.0.0.1:${port}`;
if (!existsSync(join(dist, 'index.html'))) stop(`No build at ${dist}`);
if (await fetch(origin).then(() => true, () => false)) stop(`Port ${port} is in use; pass another with --port`);
mkdirSync(out, { recursive: true });

const SHELLS = {
  pc: { width: 1280, height: 800, mobile: false, titleBar: true, device: 'PC' },
  phone: { width: 390, height: 844, mobile: true, titleBar: false, device: 'Phone' },
};
const STEPS = ['click', 'tap', 'hold', 'hover', 'press', 'type', 'eval', 'scroll', 'wait'];

let said = '';
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', dist, '--port', String(port), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], { stdio: ['ignore', 'ignore', 'pipe'] });
preview.stderr.on('data', d => { said += d; });
const profile = mkdtempSync(join(tmpdir(), 'offlog-guide-'));
const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--edge-skip-compat-layer-relaunch', 'about:blank'], { stdio: 'ignore' });
const edgeGone = new Promise(r => { edge.on('exit', r); edge.on('error', r); });
let cdp;

async function cleanUp() {
  if (cdp) await Promise.race([cdp.send('Browser.close').catch(() => {}), sleep(2000)]);
  const still = await Promise.race([edgeGone.then(() => false), sleep(3000).then(() => true)]);
  if (still && process.platform === 'win32') spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  else if (still) edge.kill();
  preview.kill();
  for (let i = 0; i < 10; i++) { try { rmSync(profile, { recursive: true, force: true }); return; } catch { await sleep(300); } }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => cleanUp().finally(() => process.exit(130)));

let failed = 0;
try {
  cdp = await connect();
  for (let i = 0; i < 300; i++) {
    if (preview.exitCode !== null) throw new Error(`The preview server stopped: ${said.trim()}`);
    if (await fetch(`${origin}/`).then(r => r.ok, () => false)) break;
    await sleep(200);
  }
  for (const p of plan) {
    for (const theme of ['light', 'dark']) {
      const problems = await take(p, theme);
      console.log(`${problems.length ? 'FAIL' : 'ok  '} ${p.name}-${theme}${problems.length ? `: ${problems.join(' | ')}` : ''}`);
      if (problems.length) failed++;
    }
  }
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await cleanUp();
}
process.exit(failed ? 1 : 0);

async function connect() {
  let at;
  for (let i = 0; i < 150 && !at?.[1]; i++) {
    try { at = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/); } catch { /* not yet */ }
    if (!at?.[1]) await sleep(200);
  }
  if (!at?.[1]) throw new Error(`Edge did not start from ${EDGE} (EDGE_PATH changes it)`);
  const sock = new WebSocket(`ws://127.0.0.1:${at[0]}${at[1]}`);
  await new Promise((ok, no) => { sock.onopen = ok; sock.onerror = () => no(new Error('Could not talk to Edge')); });
  let id = 0;
  const waiting = new Map(), listeners = [];
  sock.onmessage = m => {
    const msg = JSON.parse(m.data);
    const w = msg.id && waiting.get(msg.id);
    if (!w) { listeners.forEach(l => l(msg)); return; }
    waiting.delete(msg.id);
    if (msg.error) w.no(new Error(msg.error.message)); else w.ok(msg.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++id, { ok, no }); sock.send(JSON.stringify({ id, method, params, sessionId })); });
  return { send, on: l => listeners.push(l), off: l => listeners.splice(listeners.indexOf(l), 1) };
}

// Runs in the page: the visible element a name means, as in audit-page.js.
function find(name) {
  const shown = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert]'); };
  const text = e => (e.innerText || '').trim().replace(/\s+/g, ' ');
  const css = name.startsWith('css:');
  const els = [...document.querySelectorAll(css ? name.slice(4) : 'button, a, input, textarea, select, [role=button], [role=tab], [role=option], [role=menuitem], label, summary')].filter(shown);
  return css ? els[0] : els.find(e => e.getAttribute('aria-label') === name) ?? els.find(e => text(e) === name) ?? els.find(e => text(e).startsWith(name));
}

async function take(p, theme) {
  const shell = SHELLS[p.shell];
  const errors = [];
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);
  const hear = msg => {
    if (msg.sessionId !== sessionId) return;
    const q = msg.params;
    if (msg.method === 'Runtime.exceptionThrown') errors.push(q.exceptionDetails.exception?.description ?? q.exceptionDetails.text);
    if (msg.method === 'Fetch.requestPaused') {
      const u = q.request.url, local = u.startsWith(`${origin}/`) || u.startsWith('data:') || u.startsWith('blob:');
      s(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', local ? { requestId: q.requestId } : { requestId: q.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    }
  };
  cdp.on(hear);
  const run = async expression => {
    const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const call = (fn, ...args) => run(`(${fn})(${args.map(a => JSON.stringify(a)).join(',')})`);
  const where = async name => {
    const r = await call(n => {
      const el = window.__find(n);
      if (!el) return null;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const b = el.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }, name);
    if (!r) throw new Error(`nothing named "${name}"`);
    return r;
  };
  try {
    await s('Runtime.enable');
    await s('Page.enable');
    await s('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await s('Emulation.setDeviceMetricsOverride', { width: shell.width, height: shell.height, deviceScaleFactor: 2, mobile: shell.mobile });
    const features = [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }];
    if (shell.mobile) {
      await s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      features.push({ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' });
    }
    await s('Emulation.setEmulatedMedia', { features });
    await s('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('offlog_sync_enabled','false');localStorage.setItem('offlog_sync_url','');`
        + `localStorage.setItem('offlog_sync_name_asked','1');localStorage.setItem('offlog_name_prompted','1');localStorage.setItem('offlog_device_name',${JSON.stringify(shell.device)});`
        + `if(!localStorage.getItem('theme_mode'))localStorage.setItem('theme_mode',${JSON.stringify(theme)});`
        + (shell.titleBar ? `(${pretendWindows})();` : ''),
    });
    await s('Page.navigate', { url: `${origin}/` });
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { up = await run(`!!document.querySelector('.layout, .phone, main')`).catch(() => false); if (!up) await sleep(200); }
    if (!up) throw new Error('The app never appeared');
    await run(`window.__find = ${find}`);
    await sleep(1200);

    const touch = async (name, ms) => {
      const at = await where(name);
      await s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await sleep(ms);
      await s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const DO = {
      click: async n => { if (!await call(n => { const el = window.__find(n); el?.click(); return !!el; }, n)) throw new Error(`nothing named "${n}"`); },
      tap: n => touch(n, 40),
      hold: n => touch(n, 900),
      hover: async n => { const at = await where(n); await s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }); },
      press: combo => press(s, combo),
      type: text => s('Input.insertText', { text }),
      eval: js => run(js),
      scroll: async to => { await run(`(() => { const els = [...document.querySelectorAll('*')].filter(e => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2 && e.clientHeight > 100); const m = els.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0]; if (m) m.scrollTop = ${JSON.stringify(to)} === 'end' ? m.scrollHeight : ${JSON.stringify(to)} === 'top' ? 0 : ${JSON.stringify(to)}; })()`); },
      wait: ms => sleep(ms),
    };
    for (const step of p.steps ?? []) {
      const what = STEPS.find(k => k in step);
      if (!what) throw new Error(`unknown step ${JSON.stringify(step)}`);
      await DO[what](step[what]);
      await sleep(what === 'wait' ? 0 : step.after ?? 500);
    }
    await sleep(400);

    // The ring sits outside the control so it covers nothing, in the app's own accent.
    const box = await call((rings, crop, pad, group, height) => {
      const pick = n => window.__find(n);
      const boxes = [];
      for (const n of rings) {
        const el = pick(n);
        if (!el) return { missing: n };
        boxes.push(el.getBoundingClientRect());
      }
      const all = group && boxes.length ? [boxes.reduce((a, b) => { const l = Math.min(a.left, b.left), t = Math.min(a.top, b.top); return { left: l, top: t, width: Math.max(a.right, b.right) - l, height: Math.max(a.bottom, b.bottom) - t, right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }; })] : boxes;
      for (const b of all) {
        const r = document.createElement('div');
        r.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;left:${b.left - 6}px;top:${b.top - 6}px;width:${b.width + 12}px;height:${b.height + 12}px;border:3px solid var(--accent);border-radius:12px;box-shadow:0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent)`;
        document.body.append(r);
      }
      if (crop === 'full') return { x: 0, y: 0, width: innerWidth, height: Math.min(innerHeight, height || innerHeight) };
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const n of crop) {
        const el = pick(n);
        if (!el) return { missing: n };
        const b = el.getBoundingClientRect();
        x1 = Math.min(x1, b.left); y1 = Math.min(y1, b.top); x2 = Math.max(x2, b.right); y2 = Math.max(y2, b.bottom);
      }
      x1 = Math.max(0, x1 - pad); y1 = Math.max(0, y1 - pad);
      x2 = Math.min(innerWidth, x2 + pad); y2 = Math.min(innerHeight, y2 + pad);
      return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    }, p.ring ?? [], p.crop ?? 'full', p.pad ?? 24, !!p.ringGroup, p.height ?? 0);
    if (box.missing) throw new Error(`nothing named "${box.missing}" to ring or crop`);
    await sleep(150);
    const { data } = await s('Page.captureScreenshot', { format: 'webp', quality: 82, clip: { ...box, scale: 1 } });
    writeFileSync(join(out, `${p.name}-${theme}.webp`), Buffer.from(data, 'base64'));
  } catch (e) {
    errors.push(e.message);
  } finally {
    cdp.off(hear);
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
  return errors;
}

async function press(s, combo) {
  const CODES = { Tab: 9, Enter: 13, Escape: 27, Space: 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
  const held = combo.split('+'), key = held.pop(), letter = key.length === 1;
  const keyCode = CODES[key] ?? (letter ? key.toUpperCase().charCodeAt(0) : 0);
  if (!keyCode) throw new Error(`unknown key "${key}"`);
  const modifiers = (held.includes('Alt') ? 1 : 0) | (held.includes('Ctrl') ? 2 : 0) | (held.includes('Shift') ? 8 : 0);
  const text = modifiers & 3 ? undefined : key === 'Enter' ? '\r' : key === 'Space' ? ' ' : letter ? key : undefined;
  const base = { key: key === 'Space' ? ' ' : key, code: !letter ? key : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: keyCode, modifiers };
  await s('Input.dispatchKeyEvent', { ...base, type: 'keyDown', text });
  await s('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}
