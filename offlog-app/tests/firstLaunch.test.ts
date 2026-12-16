import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';

// First launch on a phone: the welcome page shows while the database is still
// being set up behind it. The status bar once flipped back and forth there
// until Svelte gave up (docs/escaped-bugs.md, 2026-12-09).
const onHero = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/theme', async orig => ({ ...await orig<typeof import('../src/lib/theme')>(), setStatusBarOnHero: onHero }));
vi.mock('../src/lib/app/startup', async orig => ({ ...await orig<typeof import('../src/lib/app/startup')>(), startApp: async () => {} }));
vi.mock('../src/lib/phone/nav', async orig => ({ ...await orig<typeof import('../src/lib/phone/nav')>(), isPhone: (await import('svelte/store')).writable(true) }));
vi.mock('../src/lib/phone/PhoneApp.svelte', () => ({ default: () => {} }));
vi.mock('../src/config', async orig => ({ ...await orig<typeof import('../src/config')>(), hasShownNamePrompt: () => false }));
import App from '../src/App.svelte';

afterEach(cleanup);

it('sets the status bar once each way while the welcome page waits for the database', async () => {
  const { findByText } = render(App);
  await findByText('Welcome to Offlog', {}, { timeout: 10_000 });
  await waitFor(() => expect(onHero).toHaveBeenLastCalledWith(false));
  await new Promise(r => setTimeout(r, 100));
  expect(onHero.mock.calls).toEqual([[true], [false]]);
}, 20_000);
