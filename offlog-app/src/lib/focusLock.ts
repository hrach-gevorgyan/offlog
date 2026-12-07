// The day's Focus commitment lock, shared by FocusView.svelte and
// DashboardView.svelte's "Daily Brief" card so the parsing/date-staleness
// logic isn't duplicated. Kept in localStorage so a view reads it at once;
// focusSync.ts carries it to and from the other devices.
import { localDateStr } from './utils';
import type { TaskDoc } from './types';

const STORAGE_KEY = 'offlog_focus_lock';

export interface FocusLock { date: string; taskIds: string[] }

export function today(): string { return localDateStr(new Date()); }

// Finished today. A repeating task goes straight back to its first status, so
// it is told by last_done.
export function focusDone(t: TaskDoc, lastColId: string | undefined): boolean {
  return (!!lastColId && t.column_id === lastColId) || repeatDoneToday(t);
}
export function repeatDoneToday(t: TaskDoc): boolean { return !!t.recurrence && t.last_done === today(); }

export function loadFocusLock(): FocusLock | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const lock: FocusLock = JSON.parse(raw);
    return lock.date === today() ? lock : null; // stale day → treat as unset
  } catch { return null; }
}

// focusSync.ts: sends a pick made here on its way, and tells the open views
// about one that arrived.
export const FOCUS_CHANGED = 'offlog-focus-changed';
let onSaved: ((lock: FocusLock | null) => void) | null = null;
export function whenFocusSaved(fn: typeof onSaved) { onSaved = fn; }

export function saveFocusLock(lock: FocusLock | null) {
  storeFocusLock(lock);
  onSaved?.(lock);
}

export function storeFocusLock(lock: FocusLock | null) {
  if (lock) localStorage.setItem(STORAGE_KEY, JSON.stringify(lock));
  else localStorage.removeItem(STORAGE_KEY);
}
