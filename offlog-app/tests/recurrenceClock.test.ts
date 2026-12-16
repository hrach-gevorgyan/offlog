import { afterEach, describe, expect, it } from 'vitest';
import { createProject, createTask, updateTask } from '../src/lib/db';

// The clocks change on these nights, so the day between two turns is not 24h.
const TZ = process.env.TZ;
afterEach(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ; });

describe('a repeating reminder across a clock change', () => {
  it.each([
    ['Europe/Berlin', '2026-03-28'], ['Europe/Berlin', '2026-10-24'],
    ['America/New_York', '2026-03-07'], ['America/New_York', '2026-10-31'],
  ])('%s, after %s, rings at the same time of day', async (tz, due) => {
    process.env.TZ = tz;
    const p = await createProject('space:unsorted', tz + due);
    const t = await createTask(p._id!, 'space:unsorted', p.columns[0].id, 'Pills', { due_date: due, recurrence: 'daily', reminder_at: new Date(`${due}T09:00:00`).toISOString() });
    const next = await updateTask(t._id!, { column_id: p.columns.at(-1)!.id });
    const at = new Date(next.reminder_at!);
    expect([at.getHours(), at.getMinutes()]).toEqual([9, 0]);
    expect(at.getDate()).toBe(Number(next.due_date!.slice(8)));
    expect(new Date(`${due}T12:00:00`).getTimezoneOffset()).not.toBe(at.getTimezoneOffset());
  });
});
