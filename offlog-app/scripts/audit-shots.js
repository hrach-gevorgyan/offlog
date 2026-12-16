#!/usr/bin/env node
// Renders the demo build through a plan of journeys and saves, per journey,
// PNGs of the app page plus a layout report (audit-page.js layoutReport) and
// every error. Used by the deep audit (docs/maintenance.md); the PNGs are the
// page only, never the screen.
//
//   npm run build:demo -- --outDir <dir>
//   node scripts/audit-shots.js --dist <dir> --plan plan.json --out <dir> [--port 4400]
//   node scripts/audit-shots.js --self-test     does it still see what it should?
//
// plan.json: [{ "name": "phone-home-dark", "width": 412, "height": 915,
//   "mobile": true, "theme": "dark", "fontScale": 1.3, "reducedMotion": true,
//   "titleBar": false, "steps": [...] }]
//   fontScale  Android's text size, 1.3 or 2
//   scale      pixels per point in the picture, 1.5 for the README's phone
//   titleBar   the Windows app's own title bar, over a stand-in for Windows
// Steps, each with an optional "wait" (ms) for after it:
//   { "click": "Agenda" }    by aria-label, then text, then text prefix;
//                            "css:.card" for a selector
//   { "tap": "Agenda" }      a real touch there; { "hold": "Agenda" } a long one
//   { "press": "Shift+Tab" } a key
//   { "type": "Milk" }       { "wait": 400 }
//   { "scroll": "end" }      "top", "end" or a number, in the main scroller
//   { "resize": [915, 412] } turn the phone, or narrow the window
//   { "eval": "expr", "label": "x" }   its value goes in the report's notes
//   { "shot": "after-open" } a picture is also taken at the end
// Exits 1 when any journey had an error or a failed step.
//
// Safety: sync is switched off before the app loads, and every request
// outside the preview origin is failed, so no run can reach a real server.
// Every journey has its own browser storage, so each starts from the seed.

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { layoutReport, locate, pretendWindows, scaleText, scrollMain, watchToasts } from './audit-page.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const EDGE = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stop = message => { console.error(message); process.exit(2); };

const STEPS = ['click', 'tap', 'hold', 'press', 'type', 'scroll', 'resize', 'eval', 'shot', 'wait'];
const OPTIONS = ['name', 'width', 'height', 'mobile', 'theme', 'fontScale', 'reducedMotion', 'titleBar', 'scale', 'steps'];
// A misspelled step or option would otherwise do nothing and look fine.
function checkPlan(plan) {
  const wrong = [], names = new Set();
  for (const j of plan) {
    if (!j.name || names.has(j.name)) wrong.push(`a name is missing or used twice: ${j.name}`);
    names.add(j.name);
    for (const k of Object.keys(j)) if (!OPTIONS.includes(k)) wrong.push(`${j.name}: unknown option "${k}"`);
    (j.steps ?? []).forEach((s, i) => {
      const keys = Object.keys(s).filter(k => k !== 'label' && !(k === 'wait' && Object.keys(s).length > 1));
      if (keys.length !== 1 || !STEPS.includes(keys[0])) wrong.push(`${j.name}, step ${i}: ${JSON.stringify(s)}`);
    });
  }
  return wrong;
}

const selfTest = process.argv.includes('--self-test');
const port = Number(arg('port', '4400')), origin = `http://127.0.0.1:${port}`;
let plan = [], out = '', preview, said = '';
if (!selfTest) {
  if (!arg('plan')) stop('Usage: audit-shots.js --dist <dir> --plan <plan.json> --out <dir>');
  const dist = resolve(arg('dist', 'dist'));
  plan = JSON.parse(readFileSync(arg('plan'), 'utf8'));
  out = resolve(arg('out', 'audit-shots'));
  const wrong = checkPlan(plan);
  if (wrong.length) stop(`The plan has mistakes, so nothing was run:\n  ${wrong.join('\n  ')}`);
  if (!existsSync(join(dist, 'index.html'))) stop(`No build at ${dist}`);
  mkdirSync(out, { recursive: true });
  // Something else answering there would be audited in the app's place.
  if (await fetch(origin).then(() => true, () => false)) stop(`Port ${port} is in use; pass another with --port`);
  // --bypass-lock: Vite otherwise allows one preview per project at a time.
  preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', dist, '--port', String(port), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], { stdio: ['ignore', 'ignore', 'pipe'] });
  preview.stderr.on('data', d => { said += d; });
}
const profile = mkdtempSync(join(tmpdir(), 'offlog-audit-'));
// Port 0: Edge picks one and writes it into this run's own profile, so a run
// can never end up driving another's browser.
const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--edge-skip-compat-layer-relaunch', 'about:blank'], { stdio: 'ignore' });
const edgeGone = new Promise(r => { edge.on('exit', r); edge.on('error', r); });
let cdp;

async function cleanUp() {
  // Asked first: killing the process we started can leave its children.
  if (cdp) await Promise.race([cdp.send('Browser.close').catch(() => {}), sleep(2000)]);
  const still = await Promise.race([edgeGone.then(() => false), sleep(3000).then(() => true)]);
  if (still && process.platform === 'win32') spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  else if (still) edge.kill();
  preview?.kill();
  for (let i = 0; i < 10; i++) { try { rmSync(profile, { recursive: true, force: true }); return; } catch { await sleep(300); } }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => cleanUp().finally(() => process.exit(130)));

let exitCode = 0;
try {
  cdp = await connect();
  if (selfTest) exitCode = await runSelfTest();
  else {
    await previewUp();
    const report = [];
    for (const j of plan) report.push(await runJourney(j));
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
    const bad = report.filter(r => r.errors.length || r.failedSteps.length);
    console.log(`${report.length} journeys, ${bad.length} with errors or failed steps -> ${out}`);
    for (const r of bad) console.log(`  ${r.name}: ${[...r.failedSteps.map(f => f.error), ...r.errors].join(' | ').slice(0, 300)}`);
    if (bad.length) exitCode = 1;
  }
} catch (e) {
  console.error(e);
  exitCode = 1;
} finally {
  await cleanUp();
}
process.exit(exitCode);

async function previewUp() {
  for (let i = 0; i < 300; i++) {
    if (preview.exitCode !== null) throw new Error(`The preview server stopped: ${said.trim() || `exit ${preview.exitCode}`}`);
    try { if ((await fetch(`${origin}/`)).ok) return; } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error(`The preview never answered at ${origin}: ${said.trim()}`);
}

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

// A page with its own storage, closed with everything in it.
async function openPage(onMsg) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);
  const hear = msg => { if (msg.sessionId === sessionId) onMsg?.(msg, s); };
  cdp.on(hear);
  await s('Runtime.enable');
  await s('Page.enable');
  const run = async expression => {
    const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const call = (fn, ...args) => run(`(${fn})(${args.map(a => JSON.stringify(a)).join(',')})`);
  return { s, run, call, close: async () => { cdp.off(hear); await cdp.send('Target.disposeBrowserContext', { browserContextId }); } };
}

async function press(s, combo) {
  const CODES = { Tab: 9, Enter: 13, Escape: 27, Space: 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Backspace: 8, Delete: 46 };
  const held = combo.split('+'), key = held.pop(), letter = key.length === 1;
  const keyCode = CODES[key] ?? (letter ? key.toUpperCase().charCodeAt(0) : 0);
  if (!keyCode) throw new Error(`unknown key "${key}"`);
  const modifiers = (held.includes('Alt') ? 1 : 0) | (held.includes('Ctrl') ? 2 : 0) | (held.includes('Shift') ? 8 : 0);
  const text = modifiers & 3 ? undefined : key === 'Enter' ? '\r' : key === 'Space' ? ' ' : letter ? key : undefined;
  const base = { key: key === 'Space' ? ' ' : key, code: !letter ? key : /\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: keyCode, modifiers };
  await s('Input.dispatchKeyEvent', { ...base, type: 'keyDown', text });
  await s('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

async function runJourney(j) {
  const errors = [], failedSteps = [], shots = [], notes = [];
  const page = await openPage((msg, s) => {
    const p = msg.params;
    if (msg.method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args.map(a => a.value ?? a.description).join(' '));
    if (msg.method === 'Fetch.requestPaused') {
      const u = p.request.url, requestId = p.requestId;
      const local = u.startsWith(`${origin}/`) || u.startsWith('data:') || u.startsWith('blob:');
      s(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', local ? { requestId } : { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    }
  });
  const { s, run, call } = page;
  await s('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  const size = (width, height) => s('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: j.scale ?? 1, mobile: !!j.mobile,
    screenOrientation: width > height ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 },
  });
  const width = j.width ?? 1280, height = j.height ?? 800, theme = j.theme ?? 'light';
  await size(width, height);
  const features = [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: j.reducedMotion ? 'reduce' : 'no-preference' }];
  if (j.mobile) {
    await s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    features.push({ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' });
  }
  await s('Emulation.setEmulatedMedia', { features });
  await s('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.setItem('offlog_sync_enabled','false');localStorage.setItem('offlog_sync_url','');`
      + `if(!localStorage.getItem('theme_mode'))localStorage.setItem('theme_mode',${JSON.stringify(theme)});`
      + `(${watchToasts})();${j.titleBar ? `(${pretendWindows})();` : ''}`,
  });
  await s('Page.navigate', { url: `${origin}/` });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { up = await run(`!!document.querySelector('.layout, .phone, main')`).catch(() => false); if (!up) await sleep(200); }
  if (!up) errors.push('The app never appeared');
  await sleep(800);

  const settle = async ms => { if ((j.fontScale ?? 1) !== 1) await call(scaleText, j.fontScale); await sleep(ms); };
  const shot = async label => {
    await settle(500);
    const file = `${j.name}${label ? `--${label}` : ''}.png`;
    const { data } = await s('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, file), Buffer.from(data, 'base64'));
    shots.push({ file, layout: await call(layoutReport) });
  };
  const touch = async (name, ms) => {
    const at = await call(locate, name, false);
    if (!at) throw new Error(`nothing named "${name}"`);
    if (at.coveredBy) throw new Error(`"${name}" can't be touched: ${at.coveredBy} is in the way`);
    await s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
    await sleep(ms);
    await s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const DO = {
    click: async name => { if (!await call(locate, name, true)) throw new Error(`nothing named "${name}"`); },
    tap: name => touch(name, 40),
    hold: name => touch(name, 900),
    press: combo => press(s, combo),
    type: text => s('Input.insertText', { text }),
    scroll: async where => { if (!await call(scrollMain, where)) throw new Error('nothing to scroll'); },
    resize: ([w, h]) => size(w, h),
    shot, wait: () => {},
  };
  const AFTER = { click: 450, tap: 450, hold: 450, press: 300, type: 200, scroll: 500, resize: 800, eval: 200, shot: 0 };

  await settle(0);
  for (const [i, step] of (j.steps ?? []).entries()) {
    const what = STEPS.find(k => k in step);
    try {
      if (what === 'eval') notes.push({ step: i, label: step.label, value: await run(step.eval) });
      else await DO[what](step[what]);
      await settle(step.wait ?? AFTER[what]);
    } catch (e) { failedSteps.push({ step: i, ...step, error: e.message }); }
  }
  await shot('');
  await page.close();
  return { name: j.name, width, height, theme, errors, failedSteps, notes, shots };
}

// Pages with one known fault each: a report that misses one is blind, and one
// that complains about the sound page cries wolf.
async function runSelfTest() {
  const box = (css, html) => `<div style="position:absolute;left:20px;top:20px;width:200px;${css}">${html}</div>`;
  const cases = [
    ['clipped', 'a word cut off', box('overflow:hidden;white-space:nowrap', 'A very long name that does not fit in here at all')],
    ['clipped', 'text cut by a box further out', box('overflow:hidden;height:20px', '<p style="margin:0"><span>one<br>two<br>three</span></p>')],
    ['smallTargets', 'a small button', box('', '<button style="width:16px;height:16px;padding:0" aria-label="Tiny"></button>')],
    ['offscreenControls', 'a button off the side', box('left:350px', '<button style="width:150px;height:40px">Far</button>')],
    ['covered', 'a list row under a floating button', box('height:200px;overflow-y:auto', '<div style="height:190px"></div><button style="width:180px;height:40px">Last row</button><script>document.currentScript.parentElement.scrollTop=999</script>') + '<button style="position:fixed;left:20px;top:150px;width:200px;height:70px" aria-label="Add"></button>'],
    ['overlaps', 'two labels printed over each other', box('', '<span style="position:absolute;left:0;top:0">Settings</span><span style="position:absolute;left:30px;top:2px">Backup</span>')],
    ['pageScrolls', 'a page one pixel too tall', '<div style="height:601px"></div>'],
    ['cutRings', 'a ring with no room', box('overflow-x:auto', '<button style="width:90px;height:40px;border:0;margin:0;box-shadow:0 0 0 2px blue">On</button>')],
  ];
  const sound = box('', '<button style="width:120px;height:40px">Save</button><p>Plain text</p><div style="display:flex"><span style="width:90px;flex-shrink:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A long name cut short on purpose</span><span>Next</span></div><button style="width:18px;height:18px;padding:0;position:relative" aria-label="Done"><i style="position:absolute;inset:-13px"></i></button>');
  let failed = 0;
  const say = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
  const page = await openPage();
  await page.s('Emulation.setDeviceMetricsOverride', { width: 400, height: 600, deviceScaleFactor: 1, mobile: false });
  const { frameTree } = await page.s('Page.getFrameTree');
  const show = html => page.s('Page.setDocumentContent', { frameId: frameTree.frame.id, html: `<!doctype html><body style="margin:0;font:16px sans-serif">${html}</body>` });
  for (const [key, what, html] of cases) {
    await show(html);
    say((await page.call(layoutReport))[key].length > 0, `sees ${what}`);
  }
  await show(sound);
  const found = Object.entries(await page.call(layoutReport)).filter(([, v]) => v === true || v.length);
  say(!found.length, `finds nothing on a sound page${found.length ? `, but: ${JSON.stringify(found)}` : ''}`);
  await show('<style>:root{--p-fs-m:15px}.a{font-size:var(--p-fs-m)}.b{font-size:20px}</style><p class="a">a</p><p class="b">b</p>');
  await page.call(scaleText, 2);
  await page.call(scaleText, 2);
  const sizes = await page.run(`['.a','.b'].map(q=>getComputedStyle(document.querySelector(q)).fontSize).join()`);
  say(sizes === '30px,40px', `doubles text at 200%, once (${sizes})`);
  await page.close();
  const refuses = plan => checkPlan(plan).length > 0;
  say(refuses([{ name: 'x', steps: [{ clik: 'A' }] }]) && refuses([{ name: 'x', zoom: 2 }]) && refuses([{ name: 'x' }, { name: 'x' }]) && !refuses([{ name: 'x', steps: [{ click: 'A', wait: 9 }, { wait: 5 }] }]), 'refuses a misspelled step or option');
  console.log(failed ? `${failed} failed` : 'The audit tool sees what it should.');
  return failed ? 1 : 0;
}
