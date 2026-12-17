import { getDefaultReminderTime, setDefaultReminderTime, getWeekStartsMonday, setWeekStartsMonday, getTimeFormat24h, setTimeFormat24h, getQuietHours, setQuietHours, getNotificationsEnabled, setNotificationsEnabled, isHapticsEnabled, setHapticsEnabled } from '../../../config';
import { getThemeMode, setThemeMode, getHighContrast, setHighContrast, getReduceMotion, setReduceMotion, getReduceTransparency, setReduceTransparency, type ThemeMode } from '../../theme';
import { rescheduleAll } from '../../notifications';

// The Appearance and Notifications settings on both shells. Each applies and
// persists the moment it changes; the PC's home tiles read the same values.
// Methods are arrow fields: the pages receive them as plain callbacks.
export class DisplayPrefs {
  // ── Appearance ──
  // Three-way Light/Dark/System, not a boolean toggle — System is the
  // default for anyone who's never touched this setting (see theme.ts's
  // migration). High contrast is a separate toggle, layered on top of
  // whichever of Light/Dark is currently effective.
  themeMode = $state.raw<ThemeMode>(getThemeMode());
  selectThemeMode = (mode: ThemeMode) => {
    this.themeMode = mode;
    setThemeMode(mode);
  };
  highContrast = $state.raw(getHighContrast());
  toggleHighContrast = () => {
    this.highContrast = !this.highContrast;
    setHighContrast(this.highContrast);
  };

  // Manual override on top of OS-level prefers-reduced-motion (see
  // theme.ts's prefersReducedMotion(), read live by motion.ts) — for
  // anyone who finds motion distracting but hasn't touched that system
  // setting. Takes effect on the next transition trigger, no reload needed.
  reduceTransparency = $state.raw(getReduceTransparency());
  toggleReduceTransparency = () => {
    this.reduceTransparency = !this.reduceTransparency;
    setReduceTransparency(this.reduceTransparency);
  };
  reduceMotion = $state.raw(getReduceMotion());
  toggleReduceMotion = () => {
    this.reduceMotion = !this.reduceMotion;
    setReduceMotion(this.reduceMotion);
  };

  // Android only (haptics.ts also checks isNativePlatform(); this toggle
  // just decides whether to show the control at all). Defaults on — see
  // config.ts.
  hapticsEnabled = $state.raw(isHapticsEnabled());
  toggleHaptics = () => {
    this.hapticsEnabled = !this.hapticsEnabled;
    setHapticsEnabled(this.hapticsEnabled);
  };

  weekStartsMonday = $state.raw(getWeekStartsMonday());
  setWeekStart = (monday: boolean) => {
    this.weekStartsMonday = monday;
    setWeekStartsMonday(monday);
  };

  // Every clock-time display reads getTimeFormat24h() fresh via utils.ts's
  // fmtTime(), so views already open pick it up on their next render.
  timeFormat24h = $state.raw(getTimeFormat24h());
  setTimeFormat = (is24h: boolean) => {
    this.timeFormat24h = is24h;
    setTimeFormat24h(is24h);
  };

  // ── Notifications ──
  // Master in-app toggle -- same pattern as the Sync tab's own
  // enabled/disabled switch gating its sub-settings.
  // Independent of the OS permission: that one can only ever be
  // *granted* from in-app (no platform lets you revoke it programmatically,
  // hence no "Disable" button next to "Enable" there) — this is the real
  // on/off switch, config.ts's getNotificationsEnabled().
  notificationsEnabled = $state.raw(getNotificationsEnabled());
  toggleNotificationsEnabled = () => {
    this.notificationsEnabled = !this.notificationsEnabled;
    setNotificationsEnabled(this.notificationsEnabled);
    rescheduleAll().catch(() => {});
  };
  // Default time-of-day used when a task's "remind me on the due date"
  // toggle derives reminder_at — per-device, like the app's other
  // localStorage preferences (see config.ts's getDefaultReminderTime()).
  defaultReminderTime = $state.raw(getDefaultReminderTime());
  saveDefaultReminderTime = (time: string) => {
    this.defaultReminderTime = time;
    setDefaultReminderTime(this.defaultReminderTime);
  };

  // Quiet hours: reminders due inside this window queue until it ends
  // instead of firing (notifications.ts's applyQuietHours). rescheduleAll()
  // re-applies immediately to any already-pending reminder, same
  // cancel-then-reschedule-from-scratch pattern used after every task
  // write — cheap at this scale, avoids a separate "does this change
  // affect already-scheduled timers" special case.
  quietHours = $state.raw(getQuietHours());
  saveQuietHours = (patch: Partial<ReturnType<typeof getQuietHours>>) => {
    this.quietHours = { ...this.quietHours, ...patch };
    setQuietHours(this.quietHours);
    rescheduleAll().catch(() => {});
  };
}
