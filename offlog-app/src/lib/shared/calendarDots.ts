import { readable } from 'svelte/store';
import { getCalendarDots, CALENDAR_DOTS_CHANGED, type CalendarDots } from '../../config';
import { PRIORITY_COLOR } from '../constants';
import { soften } from '../tagColors';
import type { SpaceDoc } from '../types';

// The Agenda month's dot color for one task, the same on both shells.
// Space mode falls back to the priority color when the space is unknown.
export function calendarDotColor(task: { priority: number; space_id?: string }, mode: CalendarDots, spaces: SpaceDoc[]): string {
  if (mode === 'space') {
    const c = spaces.find(s => s._id === task.space_id)?.color;
    if (c) return soften(c);
  }
  return PRIORITY_COLOR[task.priority] ?? PRIORITY_COLOR[1];
}

// Follows Settings → Display live, so an open Agenda recolors at once.
export const calendarDots = readable<CalendarDots>(getCalendarDots(), (set) => {
  const sync = () => set(getCalendarDots());
  sync();
  window.addEventListener(CALENDAR_DOTS_CHANGED, sync);
  return () => window.removeEventListener(CALENDAR_DOTS_CHANGED, sync);
});
