import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// With reminders turned off in Settings, a task's reminder looked as if it
// would ring.
const cfg = vi.hoisted(() => ({ on: false }));
vi.mock('../src/config', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/config')>()), getNotificationsEnabled: () => cfg.on }));
import ReminderSheet from '../src/lib/phone/task/ReminderSheet.svelte';
import type { TaskDoc } from '../src/lib/types';

afterEach(cleanup);
const task = { _id: 'task:t', due_date: '2030-01-02', reminder_at: new Date(2030, 0, 2, 9).toISOString() } as Partial<TaskDoc> as TaskDoc;

describe('a reminder while reminders are off', () => {
  it('says it will not pop up, and points to Settings', () => {
    cfg.on = false;
    const r = render(ReminderSheet, { task, save: vi.fn() } as never);
    expect(r.getByText("Reminders are off in Settings → Notifications, so this one won't pop up.")).toBeTruthy();
  });
  it('says nothing of the kind when they are on', () => {
    cfg.on = true;
    const r = render(ReminderSheet, { task, save: vi.fn() } as never);
    expect(r.queryByText(/Reminders are off/)).toBeNull();
  });
});
