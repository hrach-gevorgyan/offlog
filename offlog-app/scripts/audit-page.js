// The parts of audit-shots.js that run inside the page. Each is sent as text,
// so none may use anything from outside itself.

// What a step can name: an aria-label exactly, then visible text exactly, then
// a visible-text prefix; "css:" for a selector. `click` clicks the element
// itself; otherwise the answer is where a finger would go.
export function locate(name, click) {
  const shown = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert]'); };
  const text = e => (e.innerText || '').trim().replace(/\s+/g, ' ');
  const css = name.startsWith('css:');
  const els = [...document.querySelectorAll(css ? name.slice(4) : 'button, a, input, textarea, select, [role=button], [role=tab], [role=option], [role=menuitem], label, summary')].filter(shown);
  const hit = css ? els[0]
    : els.find(e => e.getAttribute('aria-label') === name) ?? els.find(e => text(e) === name) ?? els.find(e => text(e).startsWith(name));
  if (!hit) return null;
  if (click) { hit.click(); return true; }
  hit.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = hit.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
  return { x, y, coveredBy: top && (hit.contains(top) || top.contains(hit)) ? null : (top?.className || top?.tagName || 'the edge').toString().slice(0, 40) };
}

// Android's text zoom multiplies every font size; so does this, once per rule,
// custom properties included. Called again after each step, for the styles a
// lazily loaded screen brings.
export function scaleText(k) {
  const done = (window.__auditScaled ??= new WeakSet());
  const times = v => { const m = /^\s*([\d.]+)(px|rem)\s*$/.exec(v ?? ''); return m && `${parseFloat(m[1]) * k}${m[2]}`; };
  const walk = rules => {
    for (const r of rules) {
      if (r.cssRules) walk(r.cssRules);
      if (!r.style || done.has(r)) continue;
      done.add(r);
      for (const p of ['font-size', ...[...r.style].filter(p => /^--(.*-)?fs-/.test(p))]) {
        const v = times(r.style.getPropertyValue(p));
        if (v) r.style.setProperty(p, v, r.style.getPropertyPriority(p));
      }
    }
  };
  for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* not ours */ } }
}

export function scrollMain(where) {
  const els = [...document.querySelectorAll('*')].filter(e => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2 && e.clientHeight > 100);
  const main = els.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0];
  if (!main) return false;
  main.scrollTop = where === 'end' ? main.scrollHeight : where === 'top' ? 0 : where;
  return true;
}

// What a person would call broken, measured. Leads, not verdicts: look at the
// picture before reporting one.
export function layoutReport() {
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  const label = e => (e.getAttribute('aria-label') || e.innerText || e.className || e.tagName).toString().trim().replace(/\s+/g, ' ').slice(0, 60);
  const nameOf = e => (e.getAttribute('class') || e.tagName).split(' ')[0];
  const opacity = e => { let o = 1; for (let p = e; p; p = p.parentElement) o *= parseFloat(getComputedStyle(p).opacity); return o; };
  const visible = e => {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && cs.clip === 'auto' && cs.clipPath === 'none' && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[inert],[aria-hidden=true]') && opacity(e) > 0.1;
  };
  const inView = (x, y) => x >= 0 && y >= 0 && x < vw && y < vh;
  const scrolls = v => /(auto|scroll)/.test(v), clips = v => v === 'hidden' || v === 'clip';
  const CONTROLS = 'button, a[href], [role=button], input, select, textarea, [role=tab], [role=switch]';
  // With a dialog open, what it covers is meant to be covered.
  const root = [...document.querySelectorAll('[aria-modal=true], [role=dialog], [role=alertdialog]')].filter(visible).at(-1) ?? document.body;
  const all = [...root.querySelectorAll('*')].filter(visible);
  const controls = all.filter(e => e.matches(CONTROLS));
  const texts = all.filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !e.closest('[role=status], [role=alert]'));
  // Its own words only: a child can hold text meant for screen readers. One
  // Range for the whole report: the page keeps every Range it ever made up to
  // date on each later change until it is collected, which slows the page
  // being measured.
  const g = document.createRange();
  const textBox = e => {
    const rs = [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).flatMap(n => { g.selectNodeContents(n); return [...g.getClientRects()]; });
    let left = Math.min(...rs.map(r => r.left)), right = Math.max(...rs.map(r => r.right)), top = Math.min(...rs.map(r => r.top)), bottom = Math.max(...rs.map(r => r.bottom));
    // Shortened with an ellipsis, the words still measure their full length.
    if (clips(getComputedStyle(e).overflowX)) { const b = e.getBoundingClientRect(); left = Math.max(left, b.left); right = Math.min(right, b.right); top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  };
  const scroller = e => { for (let p = e.parentElement; p; p = p.parentElement) if (scrolls(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 2) return p; return null; };
  const out = { clipped: [], smallTargets: [], offscreenControls: [], covered: [], overlaps: [], cutRings: [], pageScrolls: [] };
  // Only lists scroll in Offlog; the page itself is exactly the window.
  const page = document.documentElement;
  if (page.scrollHeight > page.clientHeight || page.scrollWidth > page.clientWidth) out.pageScrolls.push(`${page.scrollWidth}x${page.scrollHeight} in ${page.clientWidth}x${page.clientHeight}`);

  for (const e of texts) {
    const cs = getComputedStyle(e), r = textBox(e);
    if (cs.textOverflow === 'ellipsis') continue;
    if (clips(cs.overflowX) && e.scrollWidth > e.clientWidth + 1) { out.clipped.push(label(e)); continue; }
    // Text that runs past a box further out that clips it.
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const ps = getComputedStyle(p), pr = p.getBoundingClientRect();
      if (scrolls(ps.overflowX) || scrolls(ps.overflowY)) break;
      if (!clips(ps.overflowX) && !clips(ps.overflowY)) continue;
      if (ps.textOverflow !== 'ellipsis' && ((clips(ps.overflowX) && (r.right > pr.right + 1.5 || r.left < pr.left - 1.5)) || (clips(ps.overflowY) && (r.bottom > pr.bottom + 2.5 || r.top < pr.top - 2.5)))) out.clipped.push(`${label(e)} (by ${nameOf(p)})`);
      break;
    }
  }

  // Something floating over the page, where the eye or the finger goes. In a
  // list, only what no scrolling brings clear: rows always pass under a bar.
  for (const e of new Set([...controls, ...texts])) {
    const r = e.matches(CONTROLS) ? e.getBoundingClientRect() : textBox(e), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (!inView(x, y)) continue;
    const s = scroller(e), sr = s?.getBoundingClientRect();
    if (sr && (y < sr.top || y > sr.bottom || x < sr.left || x > sr.right)) continue; // scrolled out of it
    if (s && (y < (sr.top + sr.bottom) / 2 ? s.scrollTop > 2 : s.scrollTop + s.clientHeight < s.scrollHeight - 2)) continue;
    const top = document.elementFromPoint(x, y);
    if (!top || e.contains(top) || top.contains(e)) continue;
    if (s ? s.contains(top) : !e.matches(CONTROLS) || top.closest('label')) continue;
    out.covered.push(`${label(e)} under ${nameOf(top)}`);
  }

  const boxes = texts.map(e => ({ e, s: scroller(e), r: textBox(e) })).filter(({ r }) => r.width > 2 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw).slice(0, 500);
  for (let i = 0; i < boxes.length; i++) for (let k = i + 1; k < boxes.length; k++) {
    const a = boxes[i], b = boxes[k];
    if (a.s !== b.s || a.e.contains(b.e) || b.e.contains(a.e)) continue;
    if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 3 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 5) out.overlaps.push(`${label(a.e)} × ${label(b.e)}`);
  }

  const scrollsSideways = e => { for (let p = e.parentElement; p; p = p.parentElement) if (scrolls(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 2) return true; return false; };
  for (const e of controls) {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if ((r.right > vw + 1 || r.left < -1) && !scrollsSideways(e)) out.offscreenControls.push(label(e));
    if ((r.width >= 24 && r.height >= 24) || !inView(x, y) || !e.contains(document.elementFromPoint(x, y))) continue;
    // The tap area can be larger than the box: a ::before around it, a label.
    const bigger = [[-11, 0], [11, 0], [0, -11], [0, 11]].every(([dx, dy]) => {
      const h = inView(x + dx, y + dy) ? document.elementFromPoint(x + dx, y + dy) : null;
      return h && (e.contains(h) || !!h.closest('label')?.contains(e));
    });
    if (!bigger) out.smallTargets.push(`${label(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }

  // A ring drawn outside its box (a selected pill's) with no room to show.
  const ringOf = e => Math.max(...getComputedStyle(e).boxShadow.split(/,(?![^(]*\))/).map(s => {
    const m = /(-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px/.exec(s);
    return m && !s.includes('inset') && !+m[1] && !+m[2] && !+m[3] ? +m[4] : 0;
  }));
  for (const e of all) {
    const ring = ringOf(e);
    if (!(ring >= 1)) continue;
    const r = e.getBoundingClientRect();
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.overflowX === 'visible' && ps.overflowY === 'visible') continue;
      const pr = p.getBoundingClientRect();
      const room = Math.min(r.left - pr.left, pr.right - r.right, r.top - pr.top, pr.bottom - r.bottom);
      if (room > -0.5 && room < ring - 0.5) out.cutRings.push(label(e)); // less than 0: scrolled out, not cut
      break;
    }
  }

  const tally = a => Object.entries(a.reduce((m, x) => (m[x] = (m[x] ?? 0) + 1, m), {})).map(([k, n]) => n > 1 ? `${k} (x${n})` : k);
  return { pageScrollsSideways: document.documentElement.scrollWidth > vw + 1, ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, tally(v)])) };
}

// Runs before the app: an error shown to the person is an error of the run.
export function watchToasts() {
  new MutationObserver(list => {
    for (const m of list) for (const n of m.addedNodes) {
      const t = n.nodeType === 1 && (n.matches('.error-toast') ? n : n.querySelector('.error-toast'));
      if (t) console.error(`Error shown: ${t.textContent.trim()}`);
    }
  }).observe(document, { childList: true, subtree: true });
}

// Runs before the app: just enough of Windows for it to draw its title bar.
export function pretendWindows() {
  const cbs = {};
  let n = 0;
  const invoke = async cmd => {
    if (cmd === 'plugin:event|listen') return ++n;
    if (cmd === 'get_sync_info') throw 'no sync server in an audit';
    if (cmd === 'get_device_name') return 'AUDIT-PC';
    if (cmd === 'plugin:app|version') return '0.0.0';
    if (cmd === 'get_detected_other_hosts' || cmd === 'plugin:fs|read_dir') return [];
    if (/is_|exists|enabled/.test(cmd)) return false;
    return null;
  };
  window.__TAURI_INTERNALS__ = {
    invoke, transformCallback: f => { cbs[++n] = f; return n; }, unregisterCallback: id => { delete cbs[id]; }, convertFileSrc: p => p,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
}
