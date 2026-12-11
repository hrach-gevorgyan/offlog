// Low is deliberately colorless: green means done and synced elsewhere.
export const PRIORITY_COLOR: Record<number, string> = { 1: 'var(--border-strong)', 2: 'var(--prio-medium)', 3: 'var(--prio-high)' };
export const PRIORITY_LABEL: Record<number, string> = { 1: 'Low', 2: 'Medium', 3: 'High' };

// Search renders at most this many task rows, after ranking: thousands of
// rows hold the main thread for a noticeable moment on every keystroke.
export const SEARCH_RESULT_LIMIT = 100;
export const searchCapNote = (total: number) =>
  `Showing ${SEARCH_RESULT_LIMIT} of ${total.toLocaleString('en-US')} — keep typing to narrow it down`;
