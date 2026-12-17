import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';

// App.svelte before the app is up and with a menu open, with startApp() stood
// in for: it only reports failure, or readiness.
const m = vi.hoisted(() => ({ fail: true }));
vi.mock('../src/config', async (orig) => ({ ...(await orig<object>()), hasShownNamePrompt: () => true, isAppLockEnabled: () => false }));
vi.mock('../src/lib/app/startup', () => ({
  startApp: async (s: import('../src/lib/app/startup').Startup) => {
    await s.loadDesktop();
    if (m.fail) s.failed('The database could not be opened.'); else s.ready();
  },
}));

import App from '../src/App.svelte';
import { holdMenu } from '../src/lib/desktop/openPanels';
import { showUpdateModal } from '../src/lib/desktop/updateChecker';

afterEach(cleanup);
const fab = () => document.querySelector('.fab');

// The start-up error screen offered Add task, which then said there were no projects.
describe('the start-up error screen', () => {
  it('offers no + button, search, Quick Add or shortcut list', async () => {
    m.fail = true;
    const { container } = render(App);
    await waitFor(() => expect(container.querySelector('.crash-recovery')).not.toBeNull());
    await new Promise(r => setTimeout(r, 50));
    expect(fab()).toBeNull();
    await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    await fireEvent.keyDown(document.body, { key: '?' });
    await new Promise(r => setTimeout(r, 50));
    expect(document.querySelector('.search-panel')).toBeNull();
    expect(document.querySelector('[role="dialog"][aria-label="Quick Add"]')).toBeNull();
    expect(document.querySelector('.shortcuts-panel')).toBeNull();
  });
});

// The + sat on a long menu's last rows.
describe('the floating + button', () => {
  it('steps aside while a menu is open', async () => {
    m.fail = false;
    render(App);
    await waitFor(() => expect(fab()).not.toBeNull());
    const release = holdMenu();
    await waitFor(() => expect(fab()).toBeNull());
    release();
    await waitFor(() => expect(fab()).not.toBeNull());
  });
});

// Focus fell out of the update window, and Ctrl+N then opened Quick Add under it.
describe('the update window', () => {
  it('lets no shortcut open anything under it', async () => {
    m.fail = false;
    render(App);
    await waitFor(() => expect(fab()).not.toBeNull());
    showUpdateModal.set(true);
    try {
      await fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
      await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
      await new Promise(r => setTimeout(r, 50));
      expect(document.querySelector('[role="dialog"][aria-label="Quick Add"]')).toBeNull();
      expect(document.querySelector('.search-panel')).toBeNull();
    } finally { showUpdateModal.set(false); }
  });
});
