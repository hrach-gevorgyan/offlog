import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/svelte';
import Clock from './ClockHost.svelte';
import { setTimeFormat24h } from '../src/config';

describe('switching between 12h and 24h', () => {
  it('updates a time already on screen', async () => {
    setTimeFormat24h(true);
    const { container } = render(Clock, { at: new Date(2026, 0, 1, 14, 43) });
    expect(container.textContent).toContain('14:43');
    setTimeFormat24h(false);
    await waitFor(() => expect(container.textContent).toMatch(/2:43/));
  });
});
