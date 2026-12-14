#!/usr/bin/env node
// Renders the demo build through a plan of journeys and saves, per journey,
// a PNG of the app page plus a layout report (clipped text, small targets,
// sideways page overflow, console errors). Used by the deep audit
// (docs/maintenance.md); the PNGs are the page only, never the screen.
//
//   npm run build:demo -- --outDir <dir>
//   node scripts/audit-shots.js --dist <dir> --plan plan.json --out <dir> [--port 4400]
//
// plan.json: [{ "name": "phone-home-dark", "width": 412, "height": 915,
//   "mobile": true, "theme": "dark", "fontScale": 1.3, "reducedMotion": false,
//   "steps": [{ "click": "Agenda" }, { "press": "Escape" }, { "type": "Milk" },
//             { "wait": 400 }, { "shot": "after-open" }] }]
// "click" matches an aria-label exactly, then visible text exactly, then a
// visible-text prefix, among buttons, links and role=button/tab/option.
//
// Safety: sync is switched off before the app loads, and every request
// outside the preview origin is failed, so no run can reach a real server.
// Each run gets a fresh browser profile, so journeys start from the seed.

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const dist = resolve(arg('dist', 'dist'));
const plan = JSON.parse(readFileSync(arg('plan'), 'utf8'));
const out = resolve(arg('out', 'audit-shots'));
const port = Number(arg('port', '4400'));
const debugPort = port + 1;
const origin = `http://127.0.0.1:${port}`;
const EDGE = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (!existsSync(join(dist, 'index.html'))) { console.error(`No build at ${dist}`); process.exit(2); }
mkdirSync(out, { recursive: true });

const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', dist, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const profile = mkdtempSync(join(tmpdir(), 'offlog-audit-'));
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });

let exitCode = 0;
try {
  await waitFor(`${origin}/`);
  const ws = await connect();
  const report = [];
  for (const j of plan) report.push(await runJourney(ws, j));
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
  const bad = report.filter(r => r.errors.length || r.failedSteps.length);
  console.log(`${report.length} journeys, ${bad.length} with errors or failed steps -> ${out}`);
  ws.close();
} catch (e) {
  console.error(e); exitCode = 1;
} finally {
  edge.kill(); preview.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Edge may still hold a file */ }
}
process.exit(exitCode);

async function waitFor(url) {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ } await sleep(200); }
  throw new Error(`Preview never answered at ${url}`);
}

async function connect() {
  let info;
  for (let i = 0; i < 100 && !info; i++) { try { info = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(); } catch { await sleep(200); } }
  if (!info) throw new Error('Edge did not open its debugging port');
  const sock = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((ok, no) => { sock.onopen = ok; sock.onerror = no; });
  let id = 0; const waiting = new Map(); const listeners = [];
  sock.onmessage = m => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { const w = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? w.no(new Error(msg.error.message)) : w.ok(msg.result); }
    else listeners.forEach(l => l(msg));
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const i = ++id; waiting.set(i, { ok, no }); sock.send(JSON.stringify({ id: i, method, params, sessionId })); });
  return { send, on: l => listeners.push(l), off: l => listeners.splice(listeners.indexOf(l), 1), close: () => sock.close() };
}

async function runJourney(cdp, j) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (m, p) => cdp.send(m, p, sessionId);
  const errors = [], failedSteps = [], shots = [];
  const onMsg = msg => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map(a => a.value ?? a.description).join(' '));
    if (msg.method === 'Fetch.requestPaused') {
      const u = msg.params.request.url;
      const local = u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:');
      s(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', local ? { requestId: msg.params.requestId } : { requestId: msg.params.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    }
  };
  cdp.on(onMsg);
  await s('Runtime.enable'); await s('Page.enable');
  await s('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  const width = j.width ?? 1280, height = j.height ?? 800;
  await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !!j.mobile });
  if (j.mobile) await s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await s('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: j.theme === 'dark' ? 'dark' : 'light' },
    { name: 'prefers-reduced-motion', value: j.reducedMotion ? 'reduce' : 'no-preference' },
  ] });
  const pre = `localStorage.setItem('offlog_sync_enabled','false');localStorage.setItem('offlog_sync_url','');localStorage.setItem('theme_mode',${JSON.stringify(j.theme ?? 'light')});`
    + (j.fontScale ? `document.addEventListener('DOMContentLoaded',()=>{document.documentElement.style.fontSize='${Math.round(16 * j.fontScale)}px';});` : '');
  await s('Page.addScriptToEvaluateOnNewDocument', { source: pre });
  await s('Page.navigate', { url: `${origin}/` });
  await waitReady(s);

  const shot = async label => {
    await sleep(500);
    const file = `${j.name}${label ? `--${label}` : ''}.png`;
    const { data } = await s('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, file), Buffer.from(data, 'base64'));
    const layout = (await s('Runtime.evaluate', { expression: `(${layoutReport})()`, returnByValue: true })).result.value;
    shots.push({ file, layout });
  };
  for (const [i, step] of (j.steps ?? []).entries()) {
    try {
      if (step.click) {
        const r = (await s('Runtime.evaluate', { expression: `(${clickByName})(${JSON.stringify(step.click)})`, returnByValue: true })).result.value;
        if (!r) throw new Error(`nothing named "${step.click}"`);
        await sleep(step.wait ?? 450);
      } else if (step.press) {
        await s('Input.dispatchKeyEvent', { type: 'keyDown', key: step.press, code: step.press });
        await s('Input.dispatchKeyEvent', { type: 'keyUp', key: step.press, code: step.press });
        await sleep(step.wait ?? 300);
      } else if (step.type) {
        await s('Input.insertText', { text: step.type }); await sleep(step.wait ?? 200);
      } else if (step.wait) {
        await sleep(step.wait);
      } else if (step.shot) {
        await shot(step.shot);
      }
    } catch (e) { failedSteps.push({ step: i, ...step, error: e.message }); }
  }
  await shot('');
  cdp.off(onMsg);
  await cdp.send('Target.closeTarget', { targetId });
  return { name: j.name, width, height, theme: j.theme ?? 'light', errors, failedSteps, shots };
}

async function waitReady(s) {
  for (let i = 0; i < 100; i++) {
    const v = (await s('Runtime.evaluate', { expression: `!!document.querySelector('.layout, .phone, main')`, returnByValue: true })).result.value;
    if (v) { await sleep(800); return; }
    await sleep(200);
  }
}

// Runs in the page.
function clickByName(name) {
  const els = [...document.querySelectorAll('button, a, [role=button], [role=tab], [role=option], [role=menuitem], label, summary')]
    .filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert]'); });
  const text = e => (e.innerText || '').trim().replace(/\s+/g, ' ');
  const hit = els.find(e => e.getAttribute('aria-label') === name) ?? els.find(e => text(e) === name) ?? els.find(e => text(e).startsWith(name));
  if (!hit) return false;
  hit.click();
  return true;
}

// Runs in the page.
function layoutReport() {
  const vw = document.documentElement.clientWidth;
  const label = e => (e.getAttribute('aria-label') || e.innerText || e.className || e.tagName).toString().trim().slice(0, 60);
  const visible = e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 1 && r.height > 1 && cs.clip === 'auto' && cs.clipPath === 'none' && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[inert],[aria-hidden=true]'); };
  const clipped = [], small = [], offscreen = [];
  for (const e of document.querySelectorAll('body *')) {
    if (!visible(e) || !e.childNodes.length) continue;
    const cs = getComputedStyle(e);
    const hasText = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (hasText && cs.textOverflow !== 'ellipsis' && (cs.overflowX === 'hidden' || cs.overflow === 'hidden') && e.scrollWidth > e.clientWidth + 1) clipped.push(label(e));
  }
  for (const e of document.querySelectorAll('button, a[href], [role=button], input, select, textarea, [role=tab]')) {
    if (!visible(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) small.push(`${label(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (r.right > vw + 1 || r.left < -1) offscreen.push(label(e));
  }
  const tally = a => Object.entries(a.reduce((m, x) => (m[x] = (m[x] ?? 0) + 1, m), {})).map(([k, n]) => n > 1 ? `${k} (x${n})` : k);
  return { pageScrollsSideways: document.documentElement.scrollWidth > vw + 1, clipped: tally(clipped), smallTargets: tally(small), offscreenControls: tally(offscreen) };
}
