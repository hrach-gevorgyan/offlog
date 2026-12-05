import { describe, expect, it, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import AppearanceSettings from '../src/lib/shared/AppearanceSettings.svelte';

const noop = () => {};
const props = (phone: boolean) => ({
  phone, themeMode: 'dark' as const, selectThemeMode: noop, weekStartsMonday: true, setWeekStart: noop,
  timeFormat24h: true, setTimeFormat: noop, highContrast: false, toggleHighContrast: noop,
  reduceMotion: false, toggleReduceMotion: noop, reduceTransparency: false, toggleReduceTransparency: noop,
  hapticsEnabled: false, toggleHaptics: noop,
});

afterEach(() => { cleanup(); localStorage.removeItem('offlog_calendar_dots'); });

describe('Settings → Display → Calendar dots', () => {
  for (const phone of [false, true]) {
    it(`${phone ? 'phone' : 'desktop'}: Priority is chosen by default; Space is saved per device`, async () => {
      const { getByRole } = render(AppearanceSettings, { props: props(phone) });
      const group = getByRole('radiogroup', { name: 'Calendar dots' });
      const [priority, space] = [...group.querySelectorAll('button')];
      expect(priority.getAttribute('aria-checked')).toBe('true');
      await fireEvent.click(space);
      expect(localStorage.getItem('offlog_calendar_dots')).toBe('space');
      expect(space.getAttribute('aria-checked')).toBe('true');
      await fireEvent.click(priority);
      expect(localStorage.getItem('offlog_calendar_dots')).toBe('priority');
    });
  }
});
