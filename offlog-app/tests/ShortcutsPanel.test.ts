import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';

const m = vi.hoisted(() => ({ on: { front: true, quick: false } as Record<string, boolean> }));
vi.mock('../src/config', async (orig) => ({
  ...(await orig<object>()),
  isTauri: () => true,
  invokeTauri: async (_cmd: string, a: { quick: boolean }) => (a.quick ? m.on.quick : m.on.front),
}));

import ShortcutsPanel from '../src/lib/app/ShortcutsPanel.svelte';

afterEach(cleanup);

// The list showed the keys that work from any app even when switched off.
describe('ShortcutsPanel', () => {
  it('lists a key that works from any app only while it is on', async () => {
    m.on = { front: true, quick: false };
    const u = render(ShortcutsPanel, { props: { open: true, onclose: () => {} } });
    await waitFor(() => expect(u.queryByText('Bring Offlog to the front, from any app')).not.toBeNull());
    expect(u.queryByText('Quick Add, from any app')).toBeNull();
    m.on = { front: false, quick: true };
    await u.rerender({ open: false, onclose: () => {} });
    await u.rerender({ open: true, onclose: () => {} });
    await waitFor(() => expect(u.queryByText('Quick Add, from any app')).not.toBeNull());
    expect(u.queryByText('Bring Offlog to the front, from any app')).toBeNull();
  });
});
