// When and where Offlog may remind.

// "Remind me on the due date" derives reminder_at from due_date at this
// time-of-day, so the exact date+time doesn't need picking twice in the
// common case. Per-device (not synced) — a phone and a PC may reasonably
// want a different default nudge time.
const DEFAULT_REMINDER_TIME_KEY = 'offlog_default_reminder_time';

export function getDefaultReminderTime(): string {
  return localStorage.getItem(DEFAULT_REMINDER_TIME_KEY) ?? '10:00';
}

export function setDefaultReminderTime(time: string) {
  localStorage.setItem(DEFAULT_REMINDER_TIME_KEY, time);
}

// Master in-app toggle for task reminders, independent of the OS-level
// notification permission -- which can only ever be *granted* from inside the
// app, since no platform lets you programmatically revoke it (hence Settings'
// "Enable" button having no "Disable" counterpart). This flag is the actual
// on/off switch: rescheduleAll() (notifications.ts) treats it as "no tasks to
// schedule" when off, cancelling anything already pending.
const NOTIFICATIONS_ENABLED_KEY = 'offlog_notifications_enabled';

export function getNotificationsEnabled(): boolean {
  const raw = localStorage.getItem(NOTIFICATIONS_ENABLED_KEY);
  return raw === null ? true : raw === 'true';
}

export function setNotificationsEnabled(enabled: boolean) {
  localStorage.setItem(NOTIFICATIONS_ENABLED_KEY, String(enabled));
}

// Quiet hours: reminders due inside this local wall-clock window queue
// until the window ends instead of firing (notifications.ts's
// applyQuietHours). `start`/`end` are 'HH:MM' 24h strings (same storage
// format TimePicker/CalendarPicker already use) — start > end means the
// window wraps past midnight (e.g. 22:00 -> 07:00), the common case.
export interface QuietHours { enabled: boolean; start: string; end: string; }
const QUIET_HOURS_KEY = 'offlog_quiet_hours';
const DEFAULT_QUIET_HOURS: QuietHours = { enabled: false, start: '22:00', end: '07:00' };

export function getQuietHours(): QuietHours {
  try {
    const raw = localStorage.getItem(QUIET_HOURS_KEY);
    return raw ? { ...DEFAULT_QUIET_HOURS, ...JSON.parse(raw) } : DEFAULT_QUIET_HOURS;
  } catch {
    return DEFAULT_QUIET_HOURS;
  }
}

export function setQuietHours(q: QuietHours) {
  localStorage.setItem(QUIET_HOURS_KEY, JSON.stringify(q));
}

// Today's Focus on Android's lock screen. Off by default: it shows task names there.
const FOCUS_CARD_KEY = 'offlog_focus_card';
export function isFocusCardEnabled(): boolean { return localStorage.getItem(FOCUS_CARD_KEY) === 'true'; }
export function setFocusCardEnabled(enabled: boolean): void { localStorage.setItem(FOCUS_CARD_KEY, String(enabled)); }
