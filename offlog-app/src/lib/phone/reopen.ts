// What was open when the app was left. Android may close it in the background
// (opening the camera is enough) and start it again as if nothing happened;
// MainActivity then opens com.offlog.app://restore and this puts the screens
// back. A start of the person's own begins on Home.
import { get } from 'svelte/store';
import { actions, arrival, navigate, push, queueQuickAdd, stack, tab, TABS, type Screen, type Tab } from './nav';

const KEY = 'offlog_phone_open';

// Everything Quick add holds before Add: the text and note, each choice made
// in a panel (undefined = never picked), and where it was opened from.
export interface QuickDraft {
  text: string;
  body?: string;
  pickedProject?: string;
  pickedDue?: string | null;
  pickedPriority?: 1 | 2 | 3 | null;
  pickedReminder?: string | null;
  addedTags?: string[];
  removedTags?: string[];
  from?: { projectId: string | null; columnId: string | null; dueDate: string | null };
}
// `adding` was once only the text.
interface Kept { tab: Tab; screens: Screen[]; adding?: QuickDraft | string }

// Quick add's draft, while it is open.
let typed: (() => QuickDraft) | null = null;
export function watchTyped(read: () => QuickDraft): () => void {
  typed = read;
  return () => { if (typed === read) typed = null; };
}
let restored: QuickDraft | null = null;
export function takeRestoredDraft(): QuickDraft | null { const d = restored; restored = null; return d; }

// The phone layout is going away under an open Quick add (a foldable opened
// out, a window widened): the next phone layout opens it again as it was.
export function keepForPhoneLayout(draft: QuickDraft): void {
  restored = draft;
  queueQuickAdd();
}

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
    restored = typeof kept.adding === 'string' ? { text: kept.adding } : kept.adding;
    actions.quickAdd();
  });
}
