import { describe, expect, it, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { calendarDotColor, calendarDots } from '../src/lib/shared/calendarDots';
import { setCalendarDots, getCalendarDots } from '../src/config';
import type { SpaceDoc } from '../src/lib/types';

const school = { _id: 'space:school', type: 'space', name: 'School', color: '#e0a33c', position: 0, updated_at: '', source: 'PC' } as SpaceDoc;

afterEach(() => localStorage.removeItem('offlog_calendar_dots'));

describe('calendar dots', () => {
  it('defaults to priority on a fresh device', () => {
    expect(getCalendarDots()).toBe('priority');
  });

  it('priority mode colors by priority, whatever the space', () => {
    expect(calendarDotColor({ priority: 3, space_id: 'space:school' }, 'priority', [school])).toBe('var(--prio-high)');
    expect(calendarDotColor({ priority: 2, space_id: 'space:school' }, 'priority', [school])).toBe('var(--prio-medium)');
    expect(calendarDotColor({ priority: 1 }, 'priority', [school])).toBe('var(--border-strong)');
  });

  it("space mode uses the task's space color, else falls back to priority", () => {
    expect(calendarDotColor({ priority: 3, space_id: 'space:school' }, 'space', [school])).toContain('#e0a33c');
    expect(calendarDotColor({ priority: 3, space_id: 'space:gone' }, 'space', [school])).toBe('var(--prio-high)');
  });

  it('the store follows the setting live', () => {
    const seen: string[] = [];
    const stop = calendarDots.subscribe(v => seen.push(v));
    setCalendarDots('space');
    setCalendarDots('priority');
    stop();
    expect(seen).toEqual(['priority', 'space', 'priority']);
    expect(get(calendarDots)).toBe('priority');
  });
});
