import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// CLAUDE.md rules that can be read straight off the source. Each check is
// kept narrow enough to have no false positives; a rule that needs judgment
// stays a written rule only.
// Reads and parses every source file, several times over.
vi.setConfig({ testTimeout: 30_000 });
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'src');
const files = (dir: string, ext = /\.(ts|svelte|css)$/): string[] => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? files(path.join(dir, e.name), ext) : ext.test(e.name) ? [path.join(dir, e.name)] : []);
const read = (f: string) => fs.readFileSync(f, 'utf8');
const rel = (f: string) => path.relative(src, f).split(path.sep).join('/');
const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

// ── A small JavaScript reader: comments and string literals, nothing else ──
// Template literals give their text parts as strings and their ${} parts as
// code. A `/` starts a regex only where an expression may begin.
function scanJs(code: string): { comments: string[]; strings: string[] } {
  const comments: string[] = [], strings: string[] = [];
  const stack: number[] = [];
  let i = 0, depth = 0, prev = '';
  const n = code.length;
  const regexMayStart = () => prev === '' || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /^(return|typeof|case|in|of|void|delete)$/.test(prev);
  const readTemplate = () => {
    let buf = '';
    while (i < n) {
      const c = code[i];
      if (c === '\\') { buf += code.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { i++; strings.push(buf); prev = 'x'; return; }
      if (c === '$' && code[i + 1] === '{') { strings.push(buf); i += 2; stack.push(depth); depth = 0; prev = '{'; return; }
      buf += c; i++;
    }
    strings.push(buf);
  };
  while (i < n) {
    const c = code[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && code[i + 1] === '/') { const e = code.indexOf('\n', i); const end = e < 0 ? n : e; comments.push(code.slice(i + 2, end)); i = end; continue; }
    if (c === '/' && code[i + 1] === '*') { const e = code.indexOf('*/', i + 2); const end = e < 0 ? n : e; comments.push(code.slice(i + 2, end)); i = end + 2; continue; }
    if (c === '\'' || c === '"') {
      let j = i + 1, buf = '';
      while (j < n && code[j] !== c && code[j] !== '\n') { if (code[j] === '\\') { buf += code[j + 1]; j += 2; } else buf += code[j++]; }
      strings.push(buf); i = j + 1; prev = 'x'; continue;
    }
    if (c === '`') { i++; readTemplate(); continue; }
    if (c === '/' && regexMayStart()) {
      let j = i + 1, inClass = false;
      while (j < n && code[j] !== '\n') {
        if (code[j] === '\\') { j += 2; continue; }
        if (code[j] === '[') inClass = true; else if (code[j] === ']') inClass = false; else if (code[j] === '/' && !inClass) break;
        j++;
      }
      i = j + 1; while (/[a-z]/.test(code[i] ?? '')) i++; prev = 'x'; continue;
    }
    if (c === '{') depth++;
    if (c === '}') { if (depth === 0 && stack.length) { depth = stack.pop()!; i++; readTemplate(); continue; } depth--; }
    if (/[\w$]/.test(c)) { let j = i; while (j < n && /[\w$]/.test(code[j])) j++; prev = code.slice(i, j); i = j; continue; }
    prev = c; i++;
  }
  return { comments, strings };
}

// The end of a `{ … }` expression in markup that starts at `open`.
function closeBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\'' || c === '"' || c === '`') { const e = text.indexOf(c, i + 1); if (e < 0) return text.length; i = e; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return text.length;
}

// Attributes whose value a person reads or hears.
const SPOKEN_ATTRS = /^(title|aria-label|aria-description|aria-roledescription|aria-valuetext|placeholder|alt|label)$/;

interface Parsed {
  file: string;
  comments: string[];
  /** Text a person sees or hears: markup text, spoken attributes, and script strings that read as words. */
  ui: string[];
  /** CSS with comments removed. */
  css: string;
  /** Markup with comments, scripts and styles removed. */
  markup: string;
}

const readsAsWords = (s: string) => /\s/.test(s.trim()) || /^[A-Z][a-z]/.test(s);

function parse(file: string): Parsed {
  const text = read(file);
  const out: Parsed = { file: rel(file), comments: [], ui: [], css: '', markup: '' };
  const takeJs = (code: string) => { const r = scanJs(code); out.comments.push(...r.comments); out.ui.push(...r.strings.filter(readsAsWords)); };
  const takeCss = (css: string) => { out.css += css.replace(/\/\*([\s\S]*?)\*\//g, (_, c) => { out.comments.push(c); return ''; }) + '\n'; };
  if (file.endsWith('.ts')) { takeJs(text); return out; }
  if (file.endsWith('.css')) { takeCss(text); return out; }
  let markup = text
    .replace(/<script[^>]*>([\s\S]*?)<\/script>/g, (_, js) => { takeJs(js); return ''; })
    .replace(/<style[^>]*>([\s\S]*?)<\/style>/g, (_, css) => { takeCss(css); return ''; })
    .replace(/<!--([\s\S]*?)-->/g, (_, c) => { out.comments.push(c); return ''; });
  out.markup = markup;
  // Walk the markup: `{…}` is script, `<…>` a tag, anything else is text.
  let i = 0, buf = '';
  const flush = () => { if (buf.trim()) out.ui.push(buf.trim()); buf = ''; };
  while (i < markup.length) {
    const c = markup[i];
    if (c === '{') {
      flush();
      const e = closeBrace(markup, i);
      const inner = markup.slice(i + 1, e).replace(/^[#:/@]\w+\s*/, '');
      takeJs(inner);
      i = e + 1; continue;
    }
    if (c === '<' && /[a-zA-Z/!]/.test(markup[i + 1] ?? '')) {
      flush();
      let j = i + 1, tag = '';
      while (j < markup.length && markup[j] !== '>') {
        if (markup[j] === '{') { const e = closeBrace(markup, j); takeJs(markup.slice(j + 1, e)); tag += '{}'; j = e + 1; continue; }
        if (markup[j] === '"' || markup[j] === '\'') { const e = markup.indexOf(markup[j], j + 1); tag += markup.slice(j, e + 1); j = e + 1; continue; }
        tag += markup[j++];
      }
      for (const m of tag.matchAll(/([\w:-]+)=(?:"([^"]*)"|'([^']*)')/g)) {
        if (SPOKEN_ATTRS.test(m[1])) out.ui.push((m[2] ?? m[3]).replace(/\{\}/g, ' '));
      }
      i = j + 1; continue;
    }
    buf += c; i++;
  }
  flush();
  return out;
}

const all = files(src).map(parse);
const svelteFiles = files(src, /\.svelte$/);

describe('CLAUDE.md rules', () => {
  // Theming: colors come from tokens. Pure black stays allowed for shadows,
  // scrims and masks (rgba(0,0,0,…), #000).
  it('no hardcoded colors in component styles', () => {
    const PURE_BLACK = /^(#000|#000000|rgba?\(\s*0\s*,\s*0\s*,\s*0\s*(,\s*[\d.]+%?\s*)?\)|rgba?\(\s*0\s+0\s+0\s*(\/\s*[\d.]+%?\s*)?\))$/i;
    const offenders = all.filter(p => p.file.endsWith('.svelte') || (p.file.endsWith('.css') && p.file !== 'app.css'))
      .flatMap(p => {
        const styleAttrs = [...p.markup.matchAll(/\sstyle="([^"]*)"/g)].map(m => m[1]).join('\n');
        return [...(p.css + styleAttrs).matchAll(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^)]*\)/gi)]
          .map(m => m[0]).filter(c => !PURE_BLACK.test(c)).map(c => `${p.file}: ${c}`);
      });
    expect(offenders).toEqual([]);
  });

  // The notes editor is contenteditable="plaintext-only": a check for "true"
  // alone misses it. textField.ts holds the one selector.
  it('no text-field check looks only for contenteditable="true"', () => {
    const offenders = files(src).filter(f => /\[contenteditable="true"\]/.test(read(f))).map(f => path.relative(src, f));
    expect(offenders).toEqual([]);
  });

  // db.find() quietly returns 25 docs unless told otherwise.
  it('every db.find() passes a limit', () => {
    const offenders = files(src, /\.(ts|svelte)$/).flatMap(f => {
      const text = read(f);
      return [...text.matchAll(/\bdb\.find\(/g)].filter(m => {
        const start = m.index! + m[0].length;
        if (text[start] !== '{' && !/^\s*\{/.test(text.slice(start))) return true;
        const open = text.indexOf('{', start);
        return !/\blimit\s*:/.test(text.slice(open, closeBrace(text, open)));
      }).map(m => `${rel(f)}:${lineAt(text, m.index!)}`);
    });
    expect(offenders).toEqual([]);
  });

  // A `:focus` rule beats app.css's :focus-visible ring, so dropping the
  // outline there needs another visible sign: in the same rule, or an
  // accent border/shadow on the element's own base rule.
  it('no outline: none on :focus without a replacement', () => {
    const REPLACEMENT = /\b(border(-[a-z]+)*|box-shadow|background(-color)?|text-decoration|color)\s*:/;
    const offenders = all.flatMap(p => {
      const rules = [...p.css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selectors: m[1].split(',').map(s => s.trim()), body: m[2] }));
      return rules.filter(r => /\boutline\s*:\s*(none|0)\b/.test(r.body) && !REPLACEMENT.test(r.body.replace(/\boutline[^;]*;?/g, '')))
        .flatMap(r => r.selectors.filter(s => /:focus(?![-\w])/.test(s)).filter(s => {
          const base = s.replace(/:focus(?![-\w])/g, '');
          return !rules.some(o => o.selectors.includes(base) && /(border|box-shadow)[^;]*var\(--accent\)/.test(o.body));
        }).map(s => `${p.file}: ${s}`));
    });
    expect(offenders).toEqual([]);
  });

  // The five allowed categories, each matched on the element the comment
  // silences: scrim click-to-close; autofocus on inline editors and dialog
  // primary fields; pointer/touch drag handlers; event-containment wrappers;
  // role="option" rows keyed from their input.
  it('svelte-ignore only for the five allowed categories', () => {
    const interactions = [
      /class="[^"]*\b[\w-]*(scrim|overlay)\b[^"]*"[\s\S]*\bon:?click\b/, // scrim click-to-close
      /\bon:?(mousedown|pointerdown|touchstart|touchmove|touchend|dragover)\b|nonpassive\('touch/, // drag handlers
      /stopPropagation|class="[^"]*\bcard-menu\b/, // event containment
      /role="option"/, // option rows
    ];
    const CATEGORY: Record<string, RegExp[]> = {
      'a11y-autofocus': [/\bautofocus\b/],
      'a11y-click-events-have-key-events': interactions,
      'a11y-no-static-element-interactions': interactions,
    };
    const offenders = svelteFiles.flatMap(f => {
      const text = read(f);
      return [...text.matchAll(/<!--\s*svelte-ignore\s+([^>]*?)\s*-->/g)].flatMap(m => {
        const after = text.slice(m.index! + m[0].length);
        // The silenced element's opening tag, plus its first child's for
        // autofocus on a field inside a small wrapper.
        const tagEnd = (from: number) => {
          let end = after.slice(from).search(/<[a-zA-Z]/) + from;
          while (end < after.length && after[end] !== '>') end = after[end] === '{' ? closeBrace(after, end) + 1 : end + 1;
          return end + 1;
        };
        const first = tagEnd(0);
        const element = (code: string) => code === 'a11y-autofocus' ? after.slice(0, tagEnd(first)) : after.slice(0, first);
        return m[1].split(/[\s,]+/).filter(Boolean).map(code => code.replace(/_/g, '-'))
          .filter(code => !CATEGORY[code]?.some(re => re.test(element(code))))
          .map(code => `${rel(f)}:${lineAt(text, m.index!)} ${code}`);
      });
    });
    expect(offenders).toEqual([]);
  });

  // Errors read "Could not … Please try again.", never "Failed to".
  it('no UI text starts with "Failed to"', () => {
    const offenders = all.flatMap(p => p.ui.filter(s => /(^|[.!?:]\s+)Failed to\b/.test(s)).map(s => `${p.file}: ${s}`));
    expect(offenders).toEqual([]);
  });

  it('UI text uses American spelling', () => {
    const BRITISH = /\b(colour\w*|cancell(ed|ing)|behaviour\w*|favourite\w*|organis(e|ed|es|ing|ation)s?|centre[sd]?)\b/i;
    const offenders = all.flatMap(p => p.ui.filter(s => BRITISH.test(s)).map(s => `${p.file}: ${s}`));
    expect(offenders).toEqual([]);
  });

  // A project's columns are called Statuses on screen. The List view's own
  // table columns are real columns, so only status-shaped phrases count.
  it('UI text says Status, never Column, for a status', () => {
    const LABEL = /\bColumns?\b/;
    const PHRASE = /\b(add|new|rename|delete|remove|last|first|done|next|previous|another)\s+((a|the|this)\s+)?columns?\b/i;
    const offenders = all.flatMap(p => p.ui.filter(s => LABEL.test(s) || PHRASE.test(s)).map(s => `${p.file}: ${s}`));
    expect(offenders).toEqual([]);
  });

  // Comments state the rule, not the story: no ticket ids or "used to be".
  it('comments carry no ticket ids or history', () => {
    const HISTORY = /\b[A-Z]{1,2}\d{1,3}\s*[:—]|\bused to be\b|\bowner feedback\b|\bredesign\/v?\d|\(was\s/;
    const offenders = all.flatMap(p => p.comments.filter(c => HISTORY.test(c)).map(c => `${p.file}: ${c.trim().split('\n')[0].slice(0, 80)}`));
    expect(offenders).toEqual([]);
  });

  // Satisfy tsc with real types, not escape hatches.
  it('no as unknown as, @ts-expect-error or @ts-ignore in src', () => {
    const offenders = files(src, /\.(ts|svelte)$/).flatMap(f => {
      const text = read(f);
      return [...text.matchAll(/\bas unknown as\b|@ts-expect-error|@ts-ignore/g)].map(m => `${rel(f)}:${lineAt(text, m.index!)} ${m[0]}`);
    });
    expect(offenders).toEqual([]);
  });

  // A component that calls closeOnBack() once at setup must mount behind a
  // {#key}: a fast close-reopen revives the outroing instance, whose spent
  // requestClose leaves it stuck open.
  it('every setup-time closeOnBack() component renders under a {#key}', () => {
    const exportsOf = new Map<string, string>(); // desktopViews export name → file
    const views = path.join(src, 'lib/desktop/desktopViews.ts');
    for (const m of read(views).matchAll(/export \{ default as (\w+) \} from '([^']+)'/g)) exportsOf.set(m[1], path.resolve(path.dirname(views), m[2]));
    const aliases = (f: string) => {
      const text = read(f), map = new Map<string, string>();
      const at = (p: string) => path.resolve(path.dirname(f), p);
      for (const m of text.matchAll(/import (\w+) from '([^']+\.svelte)'/g)) map.set(m[1], at(m[2]));
      for (const m of text.matchAll(/(\w+) = \(await import\('([^']+\.svelte)'\)\)\.default/g)) map.set(m[1], at(m[2]));
      for (const m of text.matchAll(/import\('([^']+\.svelte)'\)\.then\(m => \{ (\w+) = m\.default/g)) map.set(m[2], at(m[1]));
      for (const [name, file] of exportsOf) map.set(`Desktop.${name}`, file);
      return map;
    };
    // Markup only: scripts, styles and comments blanked, offsets kept.
    const markupOf = (f: string) => read(f).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, s => s.replace(/[^\n]/g, ' '));
    // 'keyed' inside a {#key} or a keyed {#each … (key)} (a fresh instance per
    // open); 'conditional' inside an {#if}, {#await} or unkeyed {#each}
    // (comes and goes as the same instance: the bug); else 'always'.
    // An {#if} that turns true once per instance and never back, named
    // exactly so an edit to the condition is checked again.
    const ONE_SHOT = new Set([
      // Waits for the project's tasks to load; `project` is a const and
      // `tasks` is only ever set from null to a list.
      'lib/phone/TaskMenu.svelte {#if project && tasks',
    ]);
    // A {#key} renews the instance on every open only if its value folds in a
    // per-open counter (CLAUDE.md: `detailTask._id + ':' + detailOpenSession`);
    // keyed on an id alone, a fast close-reopen of the same task revives the
    // outroing instance. Other {#key} values are neither keyed nor conditional.
    const PER_OPEN = /session/i;
    const NAMED_PER_OPEN = new Set([
      // A new value for every screen pushed, so a reopened screen is a new instance.
      'lib/phone/PhoneApp.svelte {#key key',
      // The phone's first-run page opens once per install and never again.
      "App.svelte {#key 'welcome'",
    ]);
    const placement = (file: string, markup: string, index: number) => {
      const open: string[] = [], kinds: string[] = [];
      for (const m of markup.slice(0, index).matchAll(/\{([#/])(key|each|if|await|snippet)\b/g)) {
        if (m[1] === '/') { const at = kinds.lastIndexOf(m[2]); kinds.length = open.length = Math.max(at, 0); continue; }
        const block = markup.slice(m.index!, closeBrace(markup, m.index!));
        kinds.push(m[2]);
        open.push(m[2] === 'key' ? (PER_OPEN.test(block) || NAMED_PER_OPEN.has(`${rel(file)} ${block}`) ? 'keyed' : 'neutral')
          : (m[2] === 'each' && /\sas\s[\s\S]*\([\s\S]*\)\s*$/.test(block)) ? 'keyed'
          : m[2] === 'snippet' || ONE_SHOT.has(`${rel(file)} ${block}`) ? 'always' : 'conditional');
      }
      return open.includes('keyed') ? 'keyed' : open.includes('conditional') ? 'conditional' : 'always';
    };
    const consumers = new Map(svelteFiles.filter(f => /^ {0,2}(const|let) \w+ = closeOnBack\(/m.test(read(f))).map(f => [f, rel(f)]));
    // An unconditional unkeyed child lives and dies with its parent, so the
    // parent becomes a consumer and its own parents are checked in turn.
    const offenders = new Set<string>();
    for (let grew = true; grew;) {
      grew = false;
      for (const f of svelteFiles) {
        const markup = markupOf(f);
        for (const [alias, target] of aliases(f)) {
          if (!consumers.has(target)) continue;
          const name = alias.replace('.', '\\.');
          for (const m of markup.matchAll(new RegExp(`<${name}[\\s/>]|this=\\{${name}\\}`, 'g'))) {
            const where = placement(f, markup, m.index!);
            const chain = `${rel(f)}:${lineAt(markup, m.index!)} → ${consumers.get(target)}`;
            if (where === 'conditional') offenders.add(chain);
            else if (where === 'always' && !consumers.has(f)) { consumers.set(f, chain); grew = true; }
          }
        }
      }
    }
    expect([...offenders]).toEqual([]);
  });
});

describe('controls that appear on hover', () => {
  it('have a way to show on touch, which cannot hover', () => {
    // Hidden at rest and shown by :hover (or by focus, where the hover that
    // reveals it lives in a parent): a later (hover: none) block must give
    // that same class a visible opacity. Its mere presence proves nothing, and
    // at equal specificity only a rule after the opacity: 0 one wins.
    const offenders = files(path.join(src, 'lib')).filter(f => f.endsWith('.svelte')).flatMap(f => {
      const css = (read(f).split('<style>')[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
      // The class each selector in the list ends on; a ::before or ::after is
      // decoration, not a control.
      const hides = [...css.matchAll(/([^{}]+)\{[^{}]*\bopacity: 0;/g)].flatMap(m => m[1].split(',').filter(sel => !sel.includes('::')).flatMap(sel => {
        const c = [...sel.matchAll(/\.([a-z][\w-]+)/g)].at(-1)?.[1];
        return c ? [{ c, at: m.index! }] : [];
      }));
      const touch = [...css.matchAll(/@media \(hover: none\) \{/g)].map(m => ({ at: m.index!, body: css.slice(m.index!, closeBrace(css, m.index! + m[0].length - 1)) }));
      return [...new Set(hides.map(h => h.c))]
        .filter(c => new RegExp(`(:(hover|focus-visible)[^{},]*\\.${c}\\b|\\.${c}\\b[\\w:-]*:(hover|focus-visible))[^{}]*\\{[^{}]*opacity: (1|\\.\\d)`).test(css))
        .filter(c => !touch.some(t => t.at > Math.max(...hides.filter(h => h.c === c).map(h => h.at))
          && new RegExp(`\\.${c}\\b[^{}]*\\{[^{}]*opacity: (1|\\.\\d)`).test(t.body)))
        .map(c => `${rel(f)} .${c}`);
    });
    expect(offenders).toEqual([]);
  });
});
