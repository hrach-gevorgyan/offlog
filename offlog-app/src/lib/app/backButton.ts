// Android hardware/gesture Back. @capacitor/app is a no-op import on web, so
// this only ever runs on native.
import { get } from 'svelte/store';
import { openLayers } from '../modalStack';
import { isPhone, backAtRoot } from '../phone/nav';
import { backInReach } from '../discovery';

// Only where predictive back exists (Android 13+): before that, a Back the
// app does not claim finishes the activity, so the next open is cold.
export const predictiveBack = Number(/Android (\d+)/.exec(navigator.userAgent)?.[1] ?? 0) >= 13;

/** Back goes to browser history when an overlay registered through
    closeOnBack has pushed an entry (modalStack.ts), then closes the sidebar
    drawer (a near-universal convention; it stays off that history path, see
    App.svelte's closeSidebar()), and only then backgrounds the app.
    minimizeApp(), never exitApp(): Android 12+ backgrounds a root activity on
    Back, and finishing it turns the next open into a cold start that loses
    the open screens. `sethandler` receives the switch that hands Back to the
    system for its predictive-back preview. */
export async function setupBackButton(t: { locked: () => boolean; sidebarOpen: () => boolean; closeSidebar: () => void; sethandler: (fn: (enabled: boolean) => void) => void }): Promise<void> {
  if (!window.Capacitor?.isNativePlatform?.()) return;
  const { App: CapApp } = await import('@capacitor/app');
  CapApp.addListener('backButton', ({ canGoBack }) => {
    // Nothing behind the lock screen may close: what was typed there is kept.
    if (t.locked()) { CapApp.minimizeApp(); return; }
    // Our own layer count as well as canGoBack: Chrome marks history entries
    // pushed without a user gesture (a sheet opened from the widget or a
    // notification) as skippable, and canGoBack ignores them.
    if (canGoBack || get(openLayers) > 0) window.history.back();
    else if (t.sidebarOpen()) t.closeSidebar();
    else if (get(isPhone) && backAtRoot()) return;
    else CapApp.minimizeApp();
  });
  t.sethandler((enabled: boolean) => { CapApp.toggleBackButtonHandler({ enabled }).catch(() => {}); });
  CapApp.addListener('resume', backInReach);
}
