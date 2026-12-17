// Phone navigation: four tabs, each a stack of screens.
//
// Every pushed screen owns one modalStack history entry, registered here at
// push time (not in a component's setup), so Android back pops screens in
// the same LIFO order as overlays and the {#key} remount rule in
// modalStack.ts does not apply to screens.
import { writable, readable, get } from 'svelte/store';
import { closeOnBack, closeAll, closeTop, closeThrough } from '../modalStack';
import type { TaskDoc } from '../types';

// Same breakpoint as the desktop layout's own mobile rules (App.svelte,
// Sidebar.svelte): a landscape phone is still a phone.
export const PHONE_QUERY = '(max-width: 768px), (max-height: 500px) and (orientation: landscape)';

// On Android it goes by the screen's shorter side, at Android's own line
// between phone and tablet, so turning a small tablet never swaps the app for
// another one mid-task. A sliver of a tablet's split screen is phone-sized.
const PHONE_SIDE = 600, SLIVER = 480;
export const phoneSized = (w: number, h: number, windowWidth: number): boolean => Math.min(w, h) < PHONE_SIDE || windowWidth < SLIVER;

// Never in the desktop app: a narrow Tauri window keeps the desktop layout.
export const isPhone = readable(false, set => {
  if (typeof window === 'undefined' || !window.matchMedia || window.__TAURI_INTERNALS__) return;
  if (window.Capacitor?.isNativePlatform?.()) {
    const check = () => set(phoneSized(screen.width, screen.height, window.innerWidth));
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }
  const mq = window.matchMedia(PHONE_QUERY);
  set(mq.matches);
  const on = (e: MediaQueryListEvent) => set(e.matches);
  mq.addEventListener?.('change', on);
  return () => mq.removeEventListener?.('change', on);
});

import type { SharedDraft } from '../share';

export type Tab = 'home' | 'today' | 'agenda' | 'search';
export type Screen =
  | { k: Tab }
  | { k: 'late' | 'pinned' | 'focus' }
  | { k: 'project'; id: string }
  | { k: 'task'; id: string }
  | { k: 'statuses'; id: string }
  | { k: 'notes'; id: string }
  | { k: 'settings' }
  | { k: 'set'; page: string };
type Entry = Screen & { requestClose?: () => void };

// Openers other modules call (quick add, a task, Settings); PhoneApp fills
// these in when it mounts.
export const actions = {
  // Until the shell has mounted (a widget tap on a cold start), a quick add
  // is queued and the shell opens it on mount.
  quickAdd: (due: string | null = null, shared: SharedDraft | null = null) => { queuedAdd = { due, shared }; },
  openTask: (_task: TaskDoc) => {},
  openSettings: () => {},
};

let queuedAdd: { due: string | null; shared: SharedDraft | null } | null = null;
export function takeQueuedAdd() { const q = queuedAdd; queuedAdd = null; return q; }
// For the next shell to mount, whatever actions.quickAdd still points at.
export function queueQuickAdd() { queuedAdd = { due: null, shared: null }; }

export const TABS: Tab[] = ['home', 'today', 'agenda', 'search'];
export const tab = writable<Tab>('home');
export const stack = writable<Entry[]>([{ k: 'home' }]);
// How the screen now on top arrived; the shell picks its transition from it.
export const arrival = writable<'push' | 'pop' | 'tab' | 'none'>('none');

export function push(screen: Screen) {
  const entry: Entry = { ...screen };
  entry.requestClose = closeOnBack(() => {
    stack.update(s => (s.at(-1) === entry ? s.slice(0, -1) : s.filter(x => x !== entry)));
    arrival.set('pop');
  });
  arrival.set('push');
  stack.update(s => [...s, entry]);
}

// On-screen back arrow: goes through history so hardware back and the arrow
// share one path (see modalStack.ts on why requestClose is the only door).
// Leave the screen on top after an action (archive, delete), closing any
// sub-mode or sheet still open above it in the same step.
export function popScreen() {
  const req = get(stack).at(-1)?.requestClose;
  if (req && !closeThrough(req)) req();
}

export function back() {
  if (!closeTop()) get(stack).at(-1)?.requestClose?.();
}

// Bumped when the current tab is tapped again while already at its root;
// the shell scrolls that screen back to the top.
export const reselect = writable(0);

// A tab switch starts the new tab at its root; tapping the current tab
// returns it to its root, or to its top when it is already there. Either way
// the old stack's history entries are unwound in one synchronous step.
export function switchTab(t: Tab) {
  const same = get(tab) === t;
  if (same && get(stack).length === 1) reselect.update(n => n + 1);
  // A jump still waiting on its popstate (navigate) is superseded by this
  // switch; left armed, it would later push onto the new tab.
  pendingNav = null;
  closeAll(); // screens above the root and any sheet still open
  tab.set(t);
  stack.set([{ k: t }]);
  arrival.set(same ? 'none' : 'tab');
}

// Hardware back with no history left: a non-Home tab goes Home before the
// app goes to the background (Material's navigation-bar convention).
export function backAtRoot(): boolean {
  if (get(tab) === 'home') return false;
  switchTab('home');
  return true;
}

// A snackbar above the navigation bar. Reversible actions act at once and
// offer Undo here instead of asking first.
// `action` is a labelled button other than Undo (e.g. a settings fix).
export interface Toast { id: number; text: string; undo?: () => void | Promise<void>; action?: { label: string; run: () => void } }
// Tasks are being selected: the select bar takes the tab menu's place.
export const picking = writable(false);

export const toast = writable<Toast | null>(null);
let toastSeq = 0, toastTimer: ReturnType<typeof setTimeout> | undefined;
// Undo toasts that arrive while one is still up merge into it, so a quick
// second change never takes the first one's Undo away: 'Finished "A"' then
// 'Finished "B"' reads "2 tasks finished", mixed kinds "2 changes", and Undo
// reverts all of them, newest first. Kind is the word before a quoted name,
// else the text before ": ", else all of it; only the task kinds in PLURAL
// count as tasks.
let group: { kind: string | null; n: number; undos: NonNullable<Toast['undo']>[] } | null = null;
const kindOf = (text: string) => { const q = /^([^"]+?) "/.exec(text); if (q) return q[1]; const i = text.indexOf(': '); return i > 0 ? text.slice(0, i) : text; };
const PLURAL: Record<string, string> = { 'Finished': 'finished', 'Deleted': 'deleted', 'Archived': 'archived', 'Removed from focus': 'removed from focus' };
// A write that offers no Undo of its own ends the merge and retires a live
// Undo: every Undo restores a snapshot, so one reaching past such a write
// would silently revert it too.
export function sealUndo() {
  group = null;
  if (get(toast)?.undo) { clearTimeout(toastTimer); toast.set(null); }
}
export function showToast(text: string, undo?: Toast['undo'], action?: Toast['action']) {
  clearTimeout(toastTimer);
  const live = get(toast);
  if (undo && !action && live?.undo && group) {
    const kind = kindOf(text);
    const same = kind !== null && kind === group.kind;
    group = { kind: same ? kind : null, n: group.n + 1, undos: [...group.undos, undo] };
    const word = same && PLURAL[kind!];
    text = word ? `${group.n} tasks ${word}` : `${group.n} changes`;
    const undos = group.undos;
    undo = async () => { for (const u of [...undos].reverse()) await u(); };
  } else {
    group = undo && !action ? { kind: kindOf(text), n: 1, undos: [undo] } : null;
  }
  const t = { id: ++toastSeq, text, undo, action };
  toast.set(t);
  held = false;
  timeToast(t);
}
// Longer when it carries a button, so there is time to reach it.
function timeToast(t: Toast) {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.update(c => (c?.id === t.id ? null : c)), t.undo || t.action ? 6000 : 4000);
}
// While its button has focus the message stays; let go, it gets its full time again.
let held = false;
export function holdToast(on: boolean) {
  const t = get(toast);
  if (!t || on === held) return;
  held = on;
  if (on) clearTimeout(toastTimer); else timeToast(t);
}

// What a screen reader hears: that a message can be undone, not only what it says.
export function toastSpeech(t: Toast | null): string {
  if (!t) return '';
  return t.undo ? `${t.text}${/[.!?]$/.test(t.text) ? ' ' : '. '}Undo available.` : t.text;
}

// Where the + button should add: a project screen sets this to its project
// and the status on show, so a new task lands where the user is looking.
export const addContext = writable<{ projectId: string; columnId: string | null } | null>(null);

// State a screen wants back when the user returns to it (a board's status,
// filters, a search query). Only the top screen is mounted, so the screen
// below is rebuilt on back; it reads what it left here on its stack entry.
export function memo<T extends object>(init: T): T {
  const top = get(stack).at(-1) as (Entry & { mem?: object }) | undefined;
  if (!top) return init;
  top.mem ??= { ...init };
  return top.mem as T;
}

// Jump somewhere from outside the stacks (widget, notification): unwind
// every open layer (screens and sheets), then push once that history jump
// has landed — pushing straight away lets the late popstate pop it again.
let pendingNav: (() => void) | null = null;
export function navigate(t: Tab, screen?: Screen, then?: () => void) {
  // A second jump before the first one's popstate lands reuses that wait
  // instead of pushing early.
  const waiting = !!pendingNav;
  const closed = closeAll() + (waiting ? 1 : 0);
  tab.set(t);
  stack.set([{ k: t }]);
  arrival.set('none');
  const go = () => { if (screen) push(screen); then?.(); };
  if (!closed) { go(); return; }
  if (waiting) { pendingNav = go; return; }
  pendingNav = go;
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', once);
    const run = pendingNav; pendingNav = null; run?.();
  };
  window.addEventListener('popstate', once);
  setTimeout(once, 400);
}
