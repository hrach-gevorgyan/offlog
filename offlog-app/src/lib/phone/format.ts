import { WD, dayOf, daysDiff, fmtDay, fmtTime, localDateStr, overdueBy } from '../utils';
import { formatExtrasSummary } from '../shared/taskHelpers';

// The phone's one date wording ("Sun 4 Oct"), with the year only when it
// isn't this year — a date a year out must not read as this year.
export function shortDate(iso: string, today = new Date()): string {
  return fmtDay(dayOf(iso), { weekday: true }, today);
}

export type DueTone = 'late' | 'today' | '';

// The date on a phone card. A finished task's date is history: it is
// never "overdue" (done is positional, so the caller decides).
export function duePill(due: string | null | undefined, done = false, today = localDateStr(new Date())): { text: string; tone: DueTone } | null {
  if (!due) return null;
  const n = daysDiff(due, today);
  if (n < 0 && !done) return { text: overdueBy(-n), tone: 'late' };
  if (n === 0) return { text: 'Today', tone: 'today' };
  if (n === 1) return { text: 'Tomorrow', tone: '' };
  if (n > 1 && n < 7) return { text: WD[new Date(due + 'T12:00:00').getDay()], tone: '' };
  return { text: shortDate(due, new Date(today + 'T12:00:00')), tone: '' };
}

export function greeting(hour = new Date().getHours()): string {
  return hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

// A reminder, day first like every date: "Today, 16:05", "Tomorrow, 9:00",
// "Tue 20 Oct, 16:05".
export function reminderWhen(iso: string, today = localDateStr(new Date())): string {
  const d = new Date(iso), day = localDateStr(d), n = daysDiff(day, today);
  const word = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : shortDate(day, new Date(today + 'T12:00:00'));
  return `${word}, ${fmtTime(d)}`;
}

// A card's repeat mark, in the task window's summary-line words.
export function repeatsLabel(t: { recurrence?: string | null; recurrenceInterval?: number; recurrenceWeekdaysOnly?: boolean }): string {
  if (!t.recurrence) return '';
  return formatExtrasSummary('', t.recurrence, t.recurrenceInterval ?? 1, !!t.recurrenceWeekdaysOnly, [], [], [], 0, [], '')[0];
}
