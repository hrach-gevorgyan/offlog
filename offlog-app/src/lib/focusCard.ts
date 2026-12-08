// Today's Focus on Android's lock screen (FocusCard.java). Off until the user
// asks for it on the Focus screen; over when all are done, stopped, or at midnight.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { writable } from 'svelte/store';
import { getProjects, getTaskById, subscribe } from './db';
import { APP_LOCK_CHANGED, isAppLockEnabled, isNativePlatform } from '../config';
import { FOCUS_CHANGED, focusDone, loadFocusLock } from './focusLock';
import { completeTaskFromNotification, notificationActionError, requestPermission } from './notifications';
import type { TaskDoc } from './types';

const Card = registerPlugin<{
  state(): Promise<{ on: boolean; done: { id: string; date: string }[] }>;
  show(o: { data: string; start: boolean }): Promise<void>;
  hide(): Promise<void>;
  saved(o: { id: string }): Promise<void>;
  addListener(name: 'changed', fn: () => void): Promise<PluginListenerHandle>;
}>('FocusCard');

export const focusCardOn = writable(false);

const alive = (t: TaskDoc | null): t is TaskDoc => !!t && !t.deleted && !t.archived;
async function lastCols() { return new Map((await getProjects()).map(p => [p._id, p.columns.at(-1)?.id])); }

// With App Lock on, no task name or id leaves the app: the lock screen is not
// behind the PIN.
async function cardData(): Promise<string | null> {
  const lock = loadFocusLock();
  if (!lock) return null;
  const last = await lastCols(), locked = isAppLockEnabled();
  const tasks = (await Promise.all(lock.taskIds.map(id => getTaskById(id)))).filter(alive)
    .map(t => ({ ...(locked ? {} : { id: t._id!, t: t.title }), done: focusDone(t, last.get(t.project_id)) }));
  return tasks.some(t => !t.done) ? JSON.stringify({ date: lock.date, locked, tasks }) : null;
}

// What Done on the card left for the database. One finished elsewhere in the
// meantime is left alone, or a repeating task would skip a turn.
async function finish(done: { id: string; date: string }[]) {
  for (const d of done) {
    const t = await getTaskById(d.id);
    const skip = !alive(t) || focusDone(t, (await lastCols()).get(t.project_id)) || (!!t.recurrence && (t.last_done ?? '') >= d.date);
    if (!skip) await completeTaskFromNotification(d.id);
    await Card.saved({ id: d.id });
  }
}

let sent = '';
async function pass() {
  const s = await Card.state();
  focusCardOn.set(s.on);
  if (s.done.length) {
    try { await finish(s.done); }
    catch { notificationActionError.set('Could not mark that task done. Please try again.'); }
  }
  if (!s.on) { sent = ''; return; }
  const data = await cardData();
  if (data === sent) return;
  if (data) await Card.show({ data, start: false });
  else { await Card.hide(); focusCardOn.set(false); }
  sent = data ?? '';
}

// One pass at a time, or two would finish the same task twice.
let running: Promise<void> | null = null, again = false;
export function refreshFocusCard(): Promise<void> {
  if (!isNativePlatform()) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    try { do { again = false; await pass(); } while (again); }
    finally { running = null; }
  })();
  return running;
}

// False: notifications are not allowed.
export async function showFocusCard(): Promise<boolean> {
  if (await requestPermission() !== 'granted') return false;
  const data = await cardData();
  if (!data) return true;
  await Card.show({ data, start: true });
  sent = data;
  focusCardOn.set(true);
  return true;
}

export async function hideFocusCard(): Promise<void> {
  await Card.hide();
  sent = '';
  focusCardOn.set(false);
}

export async function startFocusCard(): Promise<void> {
  if (!isNativePlatform()) return;
  const go = () => { refreshFocusCard().catch(() => {}); };
  subscribe(go);
  window.addEventListener(FOCUS_CHANGED, go);
  window.addEventListener(APP_LOCK_CHANGED, go);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) go(); });
  await Card.addListener('changed', go);
  await refreshFocusCard();
}
