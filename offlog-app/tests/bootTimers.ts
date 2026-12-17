import { afterAll, beforeAll, vi } from 'vitest';

// Imported by a test file that boots the whole app. Starting it sets timers
// that repeat every minute or hour (the wake watch, looking for the PC,
// housekeeping); left running they outlive the file and touch the next one's
// globals. Faking setInterval instead would also stop waitFor's own polling.
const LONG_MS = 60_000;
const long: ReturnType<typeof setInterval>[] = [];
let spy: { mockRestore: () => void } | null = null;

beforeAll(() => {
  const real = globalThis.setInterval;
  spy = vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...args: unknown[]) => {
    const id = real(fn, ms, ...args);
    if ((ms ?? 0) >= LONG_MS) long.push(id);
    return id;
  }) as typeof setInterval);
});

afterAll(() => {
  for (const id of long.splice(0)) clearInterval(id);
  spy?.mockRestore();
});
