import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const updateTask = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/lib/db', async orig => ({ ...await orig<typeof import('../src/lib/db')>(), updateTask }));
import { finishOnce } from '../src/lib/completion';
import { toggleDone } from '../src/lib/phone/project/actions';
import type { ProjectDoc, TaskDoc } from '../src/lib/types';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('a double click finishes a repeating task once; later it can be finished again', async () => {
  const t = { _id: 'task:r', recurrence: 'daily' } as TaskDoc, write = vi.fn(async () => true);
  expect(await finishOnce(t, write)).toBe(true);
  await vi.advanceTimersByTimeAsync(300);
  expect(await finishOnce(t, write)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(400);
  await finishOnce(t, write);
  expect(write).toHaveBeenCalledTimes(2);
});

it('a task that does not repeat is held only while its write runs, a failed one too', async () => {
  const t = { _id: 'task:n' } as TaskDoc;
  let fail!: (e: Error) => void;
  const first = finishOnce(t, () => new Promise((_, r) => { fail = r; }));
  const second = vi.fn(async () => true);
  await finishOnce(t, second);
  expect(second).not.toHaveBeenCalled();
  fail(new Error('boom'));
  await expect(first).rejects.toThrow('boom');
  await finishOnce(t, second);
  expect(second).toHaveBeenCalledTimes(1);
});

it('the phone rows hold a double tap the same way', async () => {
  const p = { _id: 'project:p', columns: [{ id: 'a' }, { id: 'z' }] } as ProjectDoc;
  const t = { _id: 'task:phone', title: 'Water plants', column_id: 'a', recurrence: 'daily' } as TaskDoc;
  expect(await toggleDone(t, p)).toBe(true);
  expect(await toggleDone(t, p)).toBe(false);
  expect(updateTask).toHaveBeenCalledTimes(1);
});
