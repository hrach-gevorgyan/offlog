import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import DueSheet from '../src/lib/phone/task/DueSheet.svelte';

// A due-date sheet left open past midnight offered yesterday as "Today".
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('date shortcuts left open overnight', () => {
  it('"Today" is the new day after midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 17, 23, 59));
    const onpick = vi.fn();
    const { getByRole } = render(DueSheet, { value: null, onpick });
    await fireEvent.click(getByRole('button', { name: 'Today' }));
    expect(onpick).toHaveBeenLastCalledWith('2026-12-17');
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await fireEvent.click(getByRole('button', { name: 'Today' }));
    expect(onpick).toHaveBeenLastCalledWith('2026-12-18');
  });
});
