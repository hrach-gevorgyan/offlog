// Today's Focus on Android's lock screen (FocusCard.java). A setting, off
// by default: the card comes up with the day's picks, and goes when all are
// done, at midnight, or for the day when stopped.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { writable } from 'svelte/store';
import { getProjects, getTaskById, subscribe } from './db';
import { APP_LOCK_CHANGED, isAppLockEnabled, isFocusCardEnabled, isNativePlatform, setFocusCardEnabled } from '../config';
import { FOCUS_CHANGED, focusDone, loadFocusLock } from './focusLock';
import { completeTaskFromNotification, notificationActionError, requestPermission } from './notifications';
import type { TaskDoc } from './types';

const Card = registerPlugin<{
  state(): Promise<{ on: boolean; blocked: boolean; stopped: boolean; done: { id: string; date: string }[] }>;
  show(o: { data: string; force: boolean }): Promise<void>;
  hide(): Promise<void>;
  stop(): Promise<void>;
  saved(o: { id: string }): Promise<void>;
  addListener(name: 'changed', fn: () => void): Promise<PluginListenerHandle>;
}>('FocusCard');

// The setting, and whether the card is up right now.
export const focusCardEnabled = writable(isFocusCardEnabled());
export const focusCardOn = writable(false);
// Android keeps it off the screen: notifications, or this kind, are off.
export const focusCardBlocked = writable(false);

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
  focusCardBlocked.set(s.blocked);
  if (s.done.length) {
    try { await finish(s.done); }
    catch { notificationActionError.set('Could not mark that task done. Please try again.'); }
  }
  if (!s.on) sent = '';
  if (s.stopped && !s.on) return;
  const data = isFocusCardEnabled() ? await cardData() : null;
  if (data && data !== sent) {
    await Card.show({ data, force: false });
    sent = data;
    focusCardOn.set((await Card.state()).on);
  } else if (!data && s.on) {
    await Card.hide();
    sent = '';
    focusCardOn.set(false);
  }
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

// After Stop, or on turning the setting on.
export async function showFocusCard(): Promise<void> {
  const data = await cardData();
  if (!data) return;
  await Card.show({ data, force: true });
  sent = data;
  focusCardOn.set(true);
  focusCardBlocked.set((await Card.state()).blocked);
}

// For the rest of the day.
export async function stopFocusCard(): Promise<void> {
  await Card.stop();
  sent = '';
  focusCardOn.set(false);
}

// False: notifications are not allowed, so it stays off.
export async function switchFocusCard(on: boolean): Promise<boolean> {
  if (on && await requestPermission() !== 'granted') return false;
  setFocusCardEnabled(on);
  focusCardEnabled.set(on);
  if (on) await showFocusCard();
  else await refreshFocusCard();
  return true;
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
