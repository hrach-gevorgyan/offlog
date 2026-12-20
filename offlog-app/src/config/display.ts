// How things look and feel on this device, and the region defaults behind them.
import { createSubscriber } from 'svelte/reactivity';

// A first-run prompt asks for this device's name once, ever. Set whether the
// user names it or skips — skipping is as valid a choice as naming it.
// Separate key from DEVICE_NAME_KEY, since getDeviceName() auto-generates a
// default on first call and so can't signal "has this device been asked yet."
const NAME_PROMPTED_KEY = 'offlog_name_prompted';

export function hasShownNamePrompt(): boolean {
  return localStorage.getItem(NAME_PROMPTED_KEY) === '1';
}

export function markNamePromptShown() {
  // Decided while this still says which: marked, every install looks old.
  settleDateDefaults();
  localStorage.setItem(NAME_PROMPTED_KEY, '1');
}

// Week-start preference, consumed by Agenda's Month view (day-of-week column
// order) and AgendaView's "this week" grouping — neither may assume a
// Sunday start (note `getDay()` is 0-indexed from Sunday). Per-device, like
// the reminder time: a display preference, not data, so it doesn't sync.
//
// There is deliberately no timezone setting. The app uses the device's local
// time throughout (`new Date()`, no UTC conversion layer anywhere), which is
// correct for a local single-user task manager; a timezone setting would only
// matter if a due date had to mean the same instant across devices in
// different zones.
const WEEK_STARTS_MONDAY_KEY = 'offlog_week_starts_monday';

// Unset, both defaults follow the device locale; an explicit choice in
// Settings -> Appearance always wins. Only Sunday and Monday exist as
// choices, so any other first day (Saturday) maps to Monday.
// Intl.Locale's weekInfo is a getter in some engines and getWeekInfo() in
// others; without either, Monday.
export function localeWeekStartsMonday(): boolean {
  try {
    const loc = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & {
      weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number };
    };
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    return info ? info.firstDay !== 7 : true;
  } catch {
    return true;
  }
}

// Installs that predate locale defaults keep what they always had (Monday,
// 24h) instead of silently switching; decided once, the first time either
// value is read. The locale is read once per session (Intl objects aren't free
// and fmtTime() asks on every call).
const DATE_DEFAULTS_KEY = 'offlog_date_defaults_settled';
function settleDateDefaults() {
  if (localStorage.getItem(DATE_DEFAULTS_KEY)) return;
  localStorage.setItem(DATE_DEFAULTS_KEY, '1');
  if (!hasShownNamePrompt()) return;
  if (localStorage.getItem(WEEK_STARTS_MONDAY_KEY) === null) localStorage.setItem(WEEK_STARTS_MONDAY_KEY, 'true');
  if (localStorage.getItem(TIME_FORMAT_24H_KEY) === null) localStorage.setItem(TIME_FORMAT_24H_KEY, 'true');
}
let localeMonday: boolean | undefined, locale24h: boolean | undefined;

// On Android the phone's own settings stand in for the locale (deviceRegion.ts).
export function setDeviceDateDefaults(d: { monday: boolean; h24: boolean }) {
  localeMonday = d.monday;
  locale24h = d.h24;
}

export function getWeekStartsMonday(): boolean {
  settleDateDefaults();
  const stored = localStorage.getItem(WEEK_STARTS_MONDAY_KEY);
  return stored === null ? (localeMonday ??= localeWeekStartsMonday()) : stored === 'true';
}

// An open Agenda listens for this and re-lays its weeks.
export const WEEK_START_CHANGED = 'offlog:week-start-changed';

export function setWeekStartsMonday(monday: boolean) {
  localStorage.setItem(WEEK_STARTS_MONDAY_KEY, String(monday));
  window.dispatchEvent(new Event(WEEK_START_CHANGED));
}

// What the Agenda month's dots are colored by, per device. Priority unless
// the user picked Space in Settings → Display.
export type CalendarDots = 'priority' | 'space';
const CALENDAR_DOTS_KEY = 'offlog_calendar_dots';
export const CALENDAR_DOTS_CHANGED = 'offlog:calendar-dots-changed';
export function getCalendarDots(): CalendarDots {
  return localStorage.getItem(CALENDAR_DOTS_KEY) === 'space' ? 'space' : 'priority';
}
export function setCalendarDots(mode: CalendarDots) {
  localStorage.setItem(CALENDAR_DOTS_KEY, mode);
  window.dispatchEvent(new Event(CALENDAR_DOTS_CHANGED));
}

// Same per-device override pattern as WEEK_STARTS_MONDAY_KEY above,
// defaulting to the locale's clock; 24h when the locale gives no answer.
const TIME_FORMAT_24H_KEY = 'offlog_time_format_24h';

export function localeTimeFormat24h(): boolean {
  try {
    const hc = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
    return hc ? hc === 'h23' || hc === 'h24' : true;
  } catch {
    return true;
  }
}

// Whatever shows a time re-renders when the format changes: reading it in a
// template or derived subscribes to this event, and does nothing elsewhere.
export const TIME_FORMAT_CHANGED = 'offlog:time-format';
const trackTimeFormat = createSubscriber(update => {
  window.addEventListener(TIME_FORMAT_CHANGED, update);
  return () => window.removeEventListener(TIME_FORMAT_CHANGED, update);
});

export function getTimeFormat24h(): boolean {
  trackTimeFormat();
  settleDateDefaults();
  const stored = localStorage.getItem(TIME_FORMAT_24H_KEY);
  return stored === null ? (locale24h ??= localeTimeFormat24h()) : stored === 'true';
}

export function setTimeFormat24h(is24h: boolean) {
  localStorage.setItem(TIME_FORMAT_24H_KEY, String(is24h));
  window.dispatchEvent(new Event(TIME_FORMAT_CHANGED));
}

// Tactile feedback on checkbox/drag/toggle actions. Defaults ON (unlike App
// Lock's biometric, which defaults off as a security-relevant opt-in) — this
// is pure polish with no downside to a first-time user; the toggle exists for
// the minority who find it distracting, the same role Reduce Motion plays for
// animation. Android only —
// haptics.ts checks isNativePlatform() itself, this flag alone doesn't
// gate platform.
const HAPTICS_KEY = 'offlog_haptics_enabled';

export function isHapticsEnabled(): boolean {
  const stored = localStorage.getItem(HAPTICS_KEY);
  return stored === null ? true : stored === 'true';
}

export function setHapticsEnabled(enabled: boolean): void {
  localStorage.setItem(HAPTICS_KEY, String(enabled));
}
