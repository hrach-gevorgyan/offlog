import { getTimeFormat24h } from '../config';

// Shared by TimeTravelView and TaskHistoryPanel — both render the same
// four changelog action types, so the colors live here and nowhere else.
// CSS var()s here (not fixed hex) so these stay correct across light/dark
// instead of being a frozen snapshot of one theme.
export const ACTION_COLOR: Record<string, string> = {
  create: 'var(--success)', update: 'var(--accent)', move: 'var(--due-soon-ink)', delete: 'var(--danger)',
};

// Single source of truth for "how does a clock time render" across the
// whole app (History, reminders, last-synced, task history) so the
// Settings -> Appearance 24h/12h toggle (config.ts's getTimeFormat24h,
// same per-device-override pattern as week-start-day) actually covers
// every display site instead of just whichever one someone remembered
// to update.
export function fmtTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: getTimeFormat24h() ? '2-digit' : 'numeric', minute: '2-digit', hour12: !getTimeFormat24h() });
}

// The halves of the day as this region writes them ("AM", "am"), for a picker
// beside times from fmtTime.
export function dayHalves(): [string, string] {
  const half = (h: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', hour12: true }).formatToParts(new Date(2026, 0, 1, h)).find(p => p.type === 'dayPeriod')?.value;
  return [half(9) ?? 'AM', half(15) ?? 'PM'];
}

// The stretch of text around the first match, split for marking. `q` is lowercase.
export function snippetAround(text: string, q: string, around = 28): [string, string, string] | null {
  const i = text.toLowerCase().indexOf(q);
  if (!q || i < 0) return null;
  const from = Math.max(0, i - around), to = Math.min(text.length, i + q.length + around);
  const flat = (x: string) => x.replace(/\s+/g, ' ');
  return [(from > 0 ? '…' : '') + flat(text.slice(from, i)), flat(text.slice(i, i + q.length)), flat(text.slice(i + q.length, to)) + (to < text.length ? '…' : '')];
}

// Shared by GlobalSearch (sync-derived, untrusted title text) and
// UpdateModal (own release-notes text) — both feed a `{@html}` sink and
// must escape first, since both were carrying an identical inline copy.
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Local calendar date. Never use toISOString().slice(0,10) for this: it is
// UTC and lands on the wrong day for anyone off UTC (west of UTC during the
// local evening, east of UTC during the local early morning), which disagrees
// with how due_date itself is stored (db.ts's local-date convention) during
// the offset-sized daily window where the two calendar dates differ.
// Every day-boundary calculation in the app must go through this one
// implementation — db.ts imports it from here rather than keeping its own
// copy (and this file must never import db.ts, to keep that acyclic).
export function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// `interval` multiplies the step -- every N days/weeks/months, defaulting to
// 1. `weekdaysOnly` only applies to daily: it skips forward past a landed-on
// Saturday/Sunday to the following Monday. Pure date math (no DB access),
// shared by db/entities/tasks.ts's real recurrence advance and by
// RepeatReminderBlock's "next occurrence" preview -- both need the exact
// same month-clamping behaviour or the preview would lie about what saving
// actually produces.
export function advanceDate(dateStr: string, freq: 'daily' | 'weekly' | 'monthly', interval = 1, weekdaysOnly = false, monthDay?: number): string {
  const step = Math.max(1, interval);
  const d = new Date(`${dateStr}T00:00:00`);
  if (freq === 'daily') {
    d.setDate(d.getDate() + step);
    if (weekdaysOnly) {
      const dow = d.getDay(); // 0 = Sunday, 6 = Saturday
      if (dow === 6) d.setDate(d.getDate() + 2);
      else if (dow === 0) d.setDate(d.getDate() + 1);
    }
    return localDateStr(d);
  }
  if (freq === 'weekly') { d.setDate(d.getDate() + step * 7); return localDateStr(d); }
  // Monthly: plain `d.setMonth(d.getMonth() + step)` overflows into the month
  // after next when the day-of-month doesn't exist there -- Jan 31 + 1 month
  // rolls to Mar 3, skipping February's occurrence entirely. Clamp to the
  // target month's real last day so a task due the 31st recurs on the
  // 28th/29th/30th of a shorter month.
  const day = monthDay ?? d.getDate();
  const targetMonth = d.getMonth() + step; // may exceed 11 -- Date normalizes into a later year
  const daysInTargetMonth = new Date(d.getFullYear(), targetMonth + 1, 0).getDate();
  d.setDate(1); // avoid overflow while still on the original month
  d.setMonth(targetMonth);
  d.setDate(Math.min(day, daysInTargetMonth));
  return localDateStr(d);
}

const TODAY = () => localDateStr(new Date());

// `Date.getDay()` is 0-indexed from Sunday; this converts it to
// "days since the start of the week" for either week-start convention,
// so callers doing `d.getDate() - daysSinceWeekStart(d, monday)` get a
// correct start-of-week regardless of the setting.
export function daysSinceWeekStart(d: Date, mondayStart: boolean): number {
  return mondayStart ? (d.getDay() + 6) % 7 : d.getDay();
}

// `today` is a parameter so a component can pass the reactive `$today`
// store (today.ts) and re-render when the date rolls over.
export function daysDiff(due: string, today = TODAY()): number {
  return Math.round((new Date(due + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000);
}

// Relative-time formatting for "edited on <device>, 2h ago" in CardDetail's
// history panel and Settings' per-device last-seen list — distinct from the
// due-date-specific dueLabel/dueRelative above (which assume a date-only,
// possibly-future value; this takes a full ISO timestamp always in the past).
export function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return fmtDay(new Date(iso));
}

export const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MO_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// One date style on phone and desktop: "Wed 30 Sep" or "30 Sep", in English
// like the rest of the UI. The year is added when it isn't this year (a date
// a year out must not read as this year), or always with `year: true`.
// `long`: a heading's full form, "Saturday, 28 November".
export function fmtDay(d: Date, opts: { weekday?: boolean; year?: boolean; long?: boolean } = {}, today = new Date()): string {
  if (opts.long) {
    const l = `${WD_LONG[d.getDay()]}, ${d.getDate()} ${MO_LONG[d.getMonth()]}`;
    return opts.year || d.getFullYear() !== today.getFullYear() ? `${l} ${d.getFullYear()}` : l;
  }
  const s = `${opts.weekday ? `${WD[d.getDay()]} ` : ''}${d.getDate()} ${MO[d.getMonth()]}`;
  return opts.year || d.getFullYear() !== today.getFullYear() ? `${s} ${d.getFullYear()}` : s;
}
// A bare 'YYYY-MM-DD' at local noon, so no time zone tips it into another day.
export const dayOf = (ymd: string) => new Date(`${ymd.slice(0, 10)}T12:00:00`);

// `done`: a finished task's date is history, not a deadline -- it must never
// read "Overdue". Done is positional (last status), so the caller decides.
export function dueLabel(due: string | null, fallback = '', done = false, today = TODAY()): string {
  if (!due) return fallback;
  const days = daysDiff(due, today);
  const short = fmtDay(dayOf(due));
  if (days < 0) return done ? short : `Overdue · ${short}`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return short;
}

// "3 days overdue", the one phrase for it on both shells.
export function overdueBy(days: number): string {
  return days > 30 ? '30+ days overdue' : `${days} ${days === 1 ? 'day' : 'days'} overdue`;
}

export function dueLabelLong(due: string, today = TODAY()): string {
  const days = daysDiff(due, today);
  const short = fmtDay(dayOf(due), { weekday: true });
  if (days < 0) return `${overdueBy(-days)} · ${short}`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return short;
}

// Plain weekday+date, no relative wording ("Today"/"Tomorrow"/"Nd overdue")
// -- for pairing next to dueRelative() without producing "Tomorrow ·
// Tomorrow" (both functions independently collapse day===1 to the same
// literal word).
export function dueDateShort(due: string): string {
  return fmtDay(dayOf(due), { weekday: true });
}

export function dueRelative(due: string, today = TODAY()): string {
  const days = daysDiff(due, today);
  if (days < 0) return overdueBy(-days);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `in ${days} days`;
}

export function dueInk(due: string | null, done = false, today = TODAY()): string {
  if (!due || done) return 'var(--faint)';
  const days = daysDiff(due, today);
  if (days < 0) return 'var(--overdue-ink)';
  if (days <= 1) return 'var(--due-soon-ink)';
  return 'var(--muted)';
}

// Last-synced display, shared by Sidebar.svelte and SettingsPanel.svelte.
// Same-day shows just the time, otherwise a short date + time.
export function fmtLastSynced(ts: string, today = TODAY()): string {
  const d = new Date(ts);
  return localDateStr(d) === today ? fmtTime(d) : `${fmtDay(d)} ${fmtTime(d)}`;
}

// Full created/updated/history timestamps, shared by CardDetail.svelte and
// TaskHistoryPanel.svelte.
export function fmtFullTimestamp(ts: string): string {
  const d = new Date(ts);
  return `${fmtDay(d, { year: true })}, ${fmtTime(d)}`;
}

// A lightweight "did you mean to do this" nudge for accidental duplicates
// (e.g. two independently-seeded devices merging), never a blocking rule —
// same-name projects/spaces/tasks and similar notes are all legitimate.

// Pure, local word-overlap similarity (Jaccard over normalized word sets):
// no network call, no new dependency. Notes are often the most sensitive text
// in the app, and "is this similar to that" doesn'''t need a network round-trip
// to answer well enough for a soft hint.
export function wordSet(s: string): Set<string> {
  return new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

export function wordSetSimilarity(setA: Set<string>, setB: Set<string>): number {
  if (!setA.size || !setB.size) return 0;
  let shared = 0;
  for (const w of setA) if (setB.has(w)) shared++;
  return shared / new Set([...setA, ...setB]).size;
}

// Exact-duplicate check for a task's checklist — cheap, unambiguous
// (unlike notes, a checklist item is short enough that "similar" isn't
// a useful signal, only "identical" is). Returns the duplicated text
// values (case-insensitive, trimmed), not indices, since CardDetail just
// needs to know *what* text repeats to show a hint.
export function findDuplicateChecklistItems(items: { text: string }[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const item of items) {
    const key = item.text.trim().toLowerCase();
    if (!key) continue;
    if (seen.has(key)) dupes.add(item.text.trim());
    seen.add(key);
  }
  return [...dupes];
}

// The status a card shows under: its own, or the first one when its status
// no longer exists (removed on another device while this task moved there).
// Hiding it would make it vanish from the board until someone ran Repair.
// The same time of day, on another day (YYYY-MM-DD).
export function onDay(iso: string, day: string): string {
  const at = new Date(iso), d = new Date(`${day}T00:00:00`);
  d.setHours(at.getHours(), at.getMinutes(), 0, 0);
  return d.toISOString();
}

// The letter a shortcut was pressed with: Caps Lock and Shift make e.key a
// capital, and a Cyrillic or Armenian layout makes it that script's letter.
export function shortcutLetter(e: { key: string; code?: string }): string {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  return /^Key[A-Z]$/.test(e.code ?? '') ? e.code!.slice(3).toLowerCase() : e.key;
}

export function shownColumnId(task: { column_id: string }, columns: { id: string }[]): string | undefined {
  return columns.some(c => c.id === task.column_id) ? task.column_id : columns[0]?.id;
}

export interface CustomFieldFilter { fieldId: string; value: string }

export function filterTasks<T extends {
  title: string; column_id: string; priority: number; tags: string[];
  custom_values?: Record<string, string | number | null>;
}>(
  tasks: T[],
  search: string,
  filterCol: string,
  filterPrio: number,
  filterTag: string,
  // Exact-match filters against custom field values, same "dropdown of
  // currently-used values" shape as the tag filter above, but a *list*:
  // every entry must match (AND), the same way stacking Status + Tag +
  // Priority does. Defaulted so call sites that don't pass it are unaffected.
  customFieldFilters: CustomFieldFilter[] = [],
  // The project's statuses: a task whose status was removed elsewhere counts
  // as being in the first one (shownColumnId), as the Board shows it, and a
  // status filter on a removed status is off rather than hiding everything.
  columns?: { id: string }[],
): T[] {
  const col = columns && filterCol && !columns.some(c => c.id === filterCol) ? '' : filterCol;
  return tasks.filter(t => {
    if (search && !t.title.toLowerCase().includes(search.toLowerCase())) return false;
    if (col && (columns ? shownColumnId(t, columns) : t.column_id) !== col) return false;
    if (filterPrio && t.priority !== filterPrio) return false;
    if (filterTag && !t.tags.includes(filterTag)) return false;
    for (const f of customFieldFilters) {
      if (f.fieldId && f.value && String(t.custom_values?.[f.fieldId] ?? '') !== f.value) return false;
    }
    return true;
  });
}

// The browser reports a measurement it put off to the next frame as a window
// error. Nothing failed, so nothing may be shown for it.
export const isResizeNotice = (message: string) => message.startsWith('ResizeObserver loop');
