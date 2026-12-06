// Feeds Android's Today widget (TodayWidgetProvider). The widget can't read the
// database, so every reload hands it the open dated tasks; it works out today
// and overdue itself, and so stays right past midnight with the app closed.
import { registerPlugin } from '@capacitor/core';
import { getAllTasksDue } from './db';
import { isAppLockEnabled, isNativePlatform, APP_LOCK_CHANGED } from '../config';
import { fmtTime, localDateStr } from './utils';
import type { SpaceDoc, TaskDoc } from './types';

const TodayWidget = registerPlugin<{ update(o: { data: string }): Promise<void> }>('TodayWidget');

// Far enough that a phone left alone for a month still shows the right day.
const DAYS_AHEAD = 31;

interface Item { d: string; id?: string; t?: string; c?: string; r?: string }

// The time of a reminder set for the day itself.
function reminderTime(t: TaskDoc): string | undefined {
  const at = t.reminder_at ? new Date(t.reminder_at) : null;
  return at && localDateStr(at) === t.due_date ? fmtTime(at) : undefined;
}

// With App Lock on, only the dates leave the app: the home screen is not behind
// the PIN. An overdue task is only counted, so it is a date too.
export async function widgetData(spaces: SpaceDoc[], now = new Date()): Promise<string> {
  const locked = isAppLockEnabled(), today = localDateStr(now);
  const until = localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + DAYS_AHEAD));
  const color = new Map(spaces.map(s => [s._id, s.color]));
  const items: Item[] = (await getAllTasksDue())
    .filter(t => t.due_date! <= until)
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!) || b.priority - a.priority)
    .map(t => locked || t.due_date! < today ? { d: t.due_date! } : { d: t.due_date!, id: t._id!, t: t.title, c: color.get(t.space_id) ?? '', r: reminderTime(t) });
  return JSON.stringify({ locked, items });
}

let sent = '', latest: SpaceDoc[] = [], seq = 0;
export async function updateTodayWidget(spaces: SpaceDoc[]): Promise<void> {
  if (!isNativePlatform()) return;
  latest = spaces;
  const n = ++seq;
  const data = await widgetData(spaces);
  if (n !== seq || data === sent) return;
  await TodayWidget.update({ data });
  sent = data;
}

if (typeof window !== 'undefined') window.addEventListener(APP_LOCK_CHANGED, () => { updateTodayWidget(latest).catch(() => {}); });
