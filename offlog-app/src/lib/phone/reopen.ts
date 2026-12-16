// What was open when the app was left. Android may close it in the background
// (opening the camera is enough) and start it again as if nothing happened;
// MainActivity then opens com.offlog.app://restore and this puts the screens
// back. A start of the person's own begins on Home.
import { get } from 'svelte/store';
import { actions, arrival, navigate, push, stack, tab, TABS, type Screen, type Tab } from './nav';

const KEY = 'offlog_phone_open';
interface Kept { tab: Tab; screens: Screen[]; adding?: string }

// Quick add's text, while it is open.
let typed: (() => string) | null = null;
export function watchTyped(read: () => string): () => void {
  typed = read;
  return () => { if (typed === read) typed = null; };
}
let restored = '';
export function takeRestoredText(): string { const t = restored; restored = ''; return t; }

export function keepOpen(): void {
  const screens = get(stack).slice(1).map(s => ({ k: s.k, ...('id' in s ? { id: s.id } : {}), ...('page' in s ? { page: s.page } : {}) }) as Screen);
  const kept: Kept = { tab: get(tab), screens, ...(typed ? { adding: typed() } : {}) };
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* it starts on Home then */ }
}

export function reopen(): void {
  let kept: Kept | null = null;
  try { kept = JSON.parse(localStorage.getItem(KEY) ?? 'null'); localStorage.removeItem(KEY); } catch { /* nothing to put back */ }
  if (!kept || !TABS.includes(kept.tab)) return;
  navigate(kept.tab, undefined, () => {
    for (const s of kept.screens ?? []) push(s);
    arrival.set('none');
    if (kept.adding === undefined) return;
    restored = kept.adding;
    actions.quickAdd();
  });
}
