// Text shared into Offlog from another Android app, made into a Quick add
// draft. MainActivity turns the share into com.offlog.app://share?… . Any app
// can send one, so it only fills in Quick add: nothing is saved until Add.
import { parseQuickAdd } from './nlpParse';
import type { ProjectDoc } from './types';

export interface SharedDraft { title: string; body: string }

const TITLE_MAX = 120, BODY_MAX = 20_000;
const URL_RE = /https?:\/\/[^\s<>"]+/gi;
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function shorten(s: string): string {
  if (s.length <= TITLE_MAX) return s;
  const cut = s.slice(0, TITLE_MAX), space = cut.lastIndexOf(' ');
  // Never between the halves of an emoji.
  return (space > TITLE_MAX / 2 ? cut.slice(0, space) : cut.replace(/[\uD800-\uDBFF]$/, '')) + '…';
}

// Title: the subject the app sent, else the first line with words in it, else
// the site a lone link points to. The note keeps whatever the title doesn't say.
export function draftFrom(subject: string, shared: string): SharedDraft | null {
  let text = shared.replace(/\r\n?/g, '\n').trim().slice(0, BODY_MAX);
  const subj = oneLine(subject);
  if (subj && text.startsWith(subj) && !/^[\p{L}\p{N}]/u.test(text.slice(subj.length))) text = text.slice(subj.length).replace(/^[\s:–—-]+/, '');
  const worded = text.split('\n').map(l => oneLine(l.replace(URL_RE, ' '))).find(l => /[\p{L}\p{N}]/u.test(l)) ?? '';
  // A browser quotes the passage it shares.
  const line = worded.replace(/^["“](.*)["”]$/, '$1');
  const full = subj || line || hostOf(text.match(URL_RE)?.[0] ?? '') || oneLine(text);
  if (!full) return null;
  const body = oneLine(text) === full && full.length <= TITLE_MAX ? '' : text;
  return { title: shorten(full), body };
}

// The app can hand over one share twice (as the launch link and as an event,
// and again after a page reload, even once newer ones came). `n` is when it was
// shared, so anything up to the last one handled is old.
const SEEN_KEY = 'offlog_share_seen';
export function draftFromUrl(url: string): SharedDraft | null {
  const q = new URL(url).searchParams, n = Number(q.get('n')) || 0;
  try {
    if (n && n <= Number(sessionStorage.getItem(SEEN_KEY))) return null;
    if (n) sessionStorage.setItem(SEEN_KEY, String(n));
  } catch { /* storage unavailable: at worst it opens twice */ }
  return draftFrom(q.get('subject') ?? '', q.get('text') ?? '');
}

// Someone else's words are not commands: "Black Friday deals" must not set a
// date. Each word Quick add would act on gets its own \ escape, so what the
// user types after it still works.
export function literalTitle(title: string, projects: ProjectDoc[]): string {
  let t = title;
  for (let i = 0; i < 20; i++) {
    const { spans } = parseQuickAdd(t, projects);
    if (!spans.length) break;
    for (const s of [...spans].reverse()) t = t.slice(0, s.start) + '\\' + t.slice(s.start);
  }
  const p = parseQuickAdd(t, projects);
  return !p.spans.length && oneLine(p.title) === oneLine(title) ? t : `"${title}"`;
}
