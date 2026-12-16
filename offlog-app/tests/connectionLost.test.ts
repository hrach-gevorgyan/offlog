import { expect, it } from 'vitest';
import { connectionLost } from '../src/lib/app/connectionLost';

it('a dropped connection is being away; any other failure still shows', () => {
  for (const m of ['Failed to fetch', 'fetch failed', 'network error', 'Load failed']) expect(connectionLost(new TypeError(m)), m).toBe(true);
  for (const e of [new TypeError("Cannot read properties of undefined (reading 'fetch')"), new Error('Failed to fetch'), new TypeError('x is not a function'), 'fetch failed', null, undefined]) expect(connectionLost(e)).toBe(false);
});
