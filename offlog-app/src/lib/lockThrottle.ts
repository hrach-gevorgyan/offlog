// Wrong-PIN counting shared by both lock screens and by the PIN asked for in
// Settings. Kept in localStorage, so
// closing and reopening the app neither resets the count nor ends a pause.
const KEY = 'offlog_app_lock_misses';
const MISSES_BEFORE_PAUSE = 3;
export const PAUSE_MS = 3000;
export const WAIT = 'Too many attempts. Wait a few seconds, then try again.';

type State = { misses: number; until: number };

function read(): State {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '');
    if (Number.isFinite(s?.misses) && Number.isFinite(s?.until)) return s;
  } catch { /* missing or unreadable: start clean */ }
  return { misses: 0, until: 0 };
}

function write(s: State) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage full: the pause still runs this session */ }
}

/** Milliseconds left in the current pause, 0 when guessing is allowed. */
export function pauseLeft(now = Date.now()): number {
  // A pause longer than PAUSE_MS means the clock was moved back; never
  // let that lock the user out for longer.
  return Math.min(Math.max(0, read().until - now), PAUSE_MS);
}

/** Counts one wrong PIN; returns the pause it starts, or 0. */
export function recordMiss(now = Date.now()): number {
  const s = read();
  s.misses++;
  if (s.misses >= MISSES_BEFORE_PAUSE) { s.misses = 0; s.until = now + PAUSE_MS; }
  write(s);
  return s.until > now ? s.until - now : 0;
}

export function clearMisses() {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}
